import { quotaCheck } from '../quota';
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { statement, transaction, withStorageLock } from '../db/client';
import { queueDeletes, scheduleDeletes } from '../gc/storageDeletes';
import { disconnect, sendToShareMember, broadcast as broadcastToScope } from '../ws/registry';
import { canAccessShare } from '../sync/scope';
import { isNewShareId, isShareId } from '../validate';
import { isUniqueViolation } from '../invites';

const REVOKED_MSG = JSON.stringify({ t: 'share-revoked' });


const MAX_MEMBERS = 100;
const MAX_BLOB = 4096;
const validStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && Buffer.byteLength(v) <= MAX_BLOB;
const validGrant = (v: unknown): v is string => validStr(v) && /^g2\.(0|[1-9]\d{0,14})\.[A-Za-z0-9+/=]+$/.test(v);
const validPath = (v: unknown) => validStr(v) && /^p2\.[A-Za-z0-9+/=]+$/.test(v);
const optStr = (v: unknown): string | null => (typeof v === 'string' && Buffer.byteLength(v) <= MAX_BLOB ? v : null);

const insShare = statement('INSERT INTO folder_shares (share_id, owner_id, title_blob, name_blob, owner_path_blob, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)', ["shareId", "owner", "titleBlob", "nameBlob", "ownerPathBlob", "now"]);
const insMember = statement('INSERT INTO folder_share_members (share_id, user_id, role, wrapped_folder_key, granter_pub_key, status, added_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', ["shareId", "userId", "role", "wrappedFolderKey", "granterPubKey", "status", "now"]);
const seedCounter = statement('INSERT INTO counters (user_id, seq) VALUES ($1, 0) ON CONFLICT DO NOTHING RETURNING user_id');
const lockShare = statement('SELECT * FROM folder_shares WHERE share_id = $1 FOR UPDATE');
const getShare = statement('SELECT * FROM folder_shares WHERE share_id = $1');
const getMember = statement('SELECT role, status FROM folder_share_members WHERE share_id = $1 AND user_id = $2');
const userById = statement('SELECT id, username FROM users WHERE id = $1');
const userByName = statement('SELECT id, username, pub_key AS "pubKey" FROM users WHERE username = $1');
const acceptMember = statement(`UPDATE folder_share_members SET status = 'accepted' WHERE share_id = $1 AND user_id = $2`);
const delMember = statement('DELETE FROM folder_share_members WHERE share_id = $1 AND user_id = $2');
const bumpShare = statement('UPDATE folder_shares SET updated_at = GREATEST(updated_at + 1, $1) WHERE share_id = $2');

const sharesOwnedBy = statement('SELECT * FROM folder_shares WHERE owner_id = $1 ORDER BY updated_at DESC');
const memberCount = statement('SELECT count(*) AS n FROM folder_share_members WHERE share_id = $1');
const membersOf = statement(`SELECT m.user_id AS "userId", u.username AS username, m.role AS role, m.status AS status, m.added_at AS "addedAt",
          u.pub_key AS "pubKey"
     FROM folder_share_members m JOIN users u ON u.id = m.user_id
    WHERE m.share_id = $1 ORDER BY m.added_at ASC`);
const myMembership = statement('SELECT share_id AS "shareId", role, wrapped_folder_key AS "wrappedFolderKey", granter_pub_key AS "granterPubKey", status FROM folder_share_members WHERE user_id = $1');

const lockScopeStmt = statement('SELECT seq FROM counters WHERE user_id = $1 FOR UPDATE');
const delScopeChunks = statement('DELETE FROM chunks WHERE user_id = $1 RETURNING chunk_id');

const cascadeDelete = transaction(async (shareId: string): Promise<string[]> => {
  await lockScopeStmt.first(shareId);
  await statement('DELETE FROM file_chunks WHERE user_id = $1').write(shareId);
  await statement('DELETE FROM files WHERE user_id = $1').write(shareId);
  await statement('DELETE FROM file_versions WHERE user_id = $1').write(shareId);
  await statement('DELETE FROM changelog WHERE user_id = $1').write(shareId);
  const chunkIds = (await delScopeChunks.rows(shareId) as { chunk_id: string }[]).map((r) => r.chunk_id);
  await statement('DELETE FROM counters WHERE user_id = $1').write(shareId);
  await statement('DELETE FROM scope_cursors WHERE scope_id = $1').write(shareId);
  await statement('DELETE FROM folder_share_members WHERE share_id = $1').write(shareId);
  await statement('DELETE FROM folder_shares WHERE share_id = $1').write(shareId);
  return chunkIds;
});

interface ShareRow {
  share_id: string;
  owner_id: string;
  title_blob: string | null;
  name_blob: string | null;
  owner_path_blob: string | null;
  key_epoch: number;
  rotation_pending: boolean;
  created_at: number;
  updated_at: number;
}

export async function folderShareRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/folder-shares', { preHandler: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b.ownerPathBlob !== undefined && !validPath(b.ownerPathBlob)) return reply.code(400).send({ error: 'invalid ownerPathBlob' });
    if (b.titleBlob != null && !validStr(b.titleBlob)) return reply.code(400).send({ error: 'invalid titleBlob' });
    if (!validGrant(b.selfWrappedFolderKey) || !validStr(b.ownerPubKey)) {
      return reply.code(400).send({ error: 'selfWrappedFolderKey and ownerPubKey required' });
    }
    if (b.shareId != null && !isNewShareId(b.shareId)) return reply.code(400).send({ error: 'invalid shareId' });
    const owner = req.user.sub;
    const shareId = typeof b.shareId === 'string' ? b.shareId : randomBytes(16).toString('base64url');
    const now = Date.now();
    const create = transaction(async () => {
      const check = await quotaCheck(owner);
      if (await statement('SELECT 1 FROM folder_shares WHERE owner_id=$1 OFFSET 199 LIMIT 1').first(owner)) return false;
      if (await getShare.first(shareId) || await userById.first(shareId)) return null;
      if (!await seedCounter.first(shareId)) return null;
      await insShare.write({
        shareId,
        owner,
        titleBlob: optStr(b.titleBlob),
        nameBlob: optStr(b.nameBlob),
        ownerPathBlob: optStr(b.ownerPathBlob),
        now,
      });
      await insMember.write({
        shareId,
        userId: owner,
        role: 'owner',
        wrappedFolderKey: b.selfWrappedFolderKey,
        granterPubKey: b.ownerPubKey,
        status: 'accepted',
        now,
      });
      await check();
      return true;
    });
    let created: boolean | null;
    try {
      created = await create();
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      created = null;
    }
    if (created === null) return reply.code(409).send({ error: 'shareId taken' });
    if (!created) return reply.code(403).send({ error: 'folder share limit reached' });
    broadcastToScope(owner, '', JSON.stringify({ t: 'shares-changed' }));
    return { shareId };
  });

  app.post('/api/folder-shares/:shareId/members', { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    const result = await transaction(async () => {
      const share = await lockShare.first(shareId) as ShareRow | undefined;
      if (!share) return { code: 404, body: { error: 'share not found' } } as const;
      if (share.owner_id !== req.user.sub) return { code: 403, body: { error: 'only the owner can add members' } } as const;

      const b = (req.body ?? {}) as Record<string, unknown>;
      if (typeof b.username !== 'string' || !validGrant(b.wrappedFolderKey) || !validStr(b.granterPubKey)) {
        return { code: 400, body: { error: 'username, wrappedFolderKey and granterPubKey required' } } as const;
      }
      if ((await memberCount.first(shareId)).n >= MAX_MEMBERS) {
        return { code: 409, body: { error: 'member limit reached' } } as const;
      }
      const target = await userByName.first(b.username) as { id: string; username: string; pubKey: string | null } | undefined;
      if (!target) return { code: 404, body: { error: 'user not found' } } as const;
      if (target.id === share.owner_id) return { code: 409, body: { error: 'owner is already a member' } } as const;
      if (await getMember.first(shareId, target.id)) return { code: 409, body: { error: 'already a member' } } as const;

      const check = await quotaCheck(share.owner_id, true);
      await insMember.write({
        shareId,
        userId: target.id,
        role: 'editor',
        wrappedFolderKey: b.wrappedFolderKey,
        granterPubKey: b.granterPubKey,
        status: 'invited',
        now: Date.now(),
      });
      await bumpShare.write(Date.now(), shareId);
      await check();
      return { userId: target.id };
    })();
    if (result.code) return reply.code(result.code).send(result.body);
    return { ok: true, userId: result.userId };
  });

  app.get('/api/folder-shares/mine', { preHandler: [app.authenticate] }, async (req) => {
    const owner = req.user.sub;
    const rows = await sharesOwnedBy.rows(owner) as ShareRow[];
    const shares = (await Promise.all(rows.map(async (s) => {
      const self = await getMember.first(s.share_id, owner) as { role: string; status: string } | undefined;
      const mine = await myGrant(s.share_id, owner);
      return {
        shareId: s.share_id,
        titleBlob: s.title_blob,
        nameBlob: s.name_blob,
        ownerPathBlob: s.owner_path_blob,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
        keyEpoch: s.key_epoch,
        rotationPending: s.rotation_pending,
        role: self?.role ?? 'owner',
        wrappedFolderKey: mine?.wrappedFolderKey ?? null,
        granterPubKey: mine?.granterPubKey ?? null,
        members: (await membersOf.rows(s.share_id) as MemberRow[]).map((m) => ({
          userId: m.userId,
          username: m.username,
          role: m.role,
          status: m.status,
          pubKey: m.pubKey,
        })),
      };
    })));
    return { shares };
  });

  app.get('/api/folder-shares/incoming', { preHandler: [app.authenticate] }, async (req) => {
    const me = req.user.sub;
    const rows = await myMembership.rows(me) as {
      shareId: string;
      role: string;
      wrappedFolderKey: string;
      granterPubKey: string;
      status: string;
    }[];
    const shares = (await Promise.all(rows
      .map(async (r) => {
        const s = await getShare.first(r.shareId) as ShareRow | undefined;
        if (!s || s.owner_id === me) return null;
        const ownerRow = await userById.first(s.owner_id) as { username: string } | undefined;
        return {
          shareId: r.shareId,
          ownerId: s.owner_id,
          ownerUsername: ownerRow?.username ?? '',
          role: r.role,
          status: r.status,
          wrappedFolderKey: r.wrappedFolderKey,
          granterPubKey: r.granterPubKey,
          keyEpoch: s.key_epoch,
          nameBlob: s.name_blob,
        };
      })))
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return { shares };
  });

  app.get('/api/folder-shares/:shareId/members', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    if (!isShareId(shareId)) return reply.code(400).send({ error: 'invalid shareId' });
    if (!await canAccessShare(shareId, req.user.sub)) {
      return reply.code(403).send({ error: 'not a member of this share' });
    }
    const rows = await membersOf.rows(shareId) as { userId: string; username: string; role: string; status: string }[];
    return { members: rows.map((m) => ({ userId: m.userId, username: m.username, role: m.role, status: m.status })) };
  });

  app.patch('/api/folder-shares/:shareId', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    const result = await transaction(async () => {
      const share = await lockShare.first(shareId) as ShareRow | undefined;
      if (!share) return { code: 404, body: { error: 'share not found' } };
      if (share.owner_id !== req.user.sub) return { code: 403, body: { error: 'only the owner can update' } };
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (b.ownerPathBlob !== undefined && !validPath(b.ownerPathBlob)) return { code: 400, body: { error: 'invalid ownerPathBlob' } };
      if (b.titleBlob != null && !validStr(b.titleBlob)) return { code: 400, body: { error: 'invalid titleBlob' } };
      const ownerPathBlob = optStr(b.ownerPathBlob);
      const titleBlob = optStr(b.titleBlob);
      if (ownerPathBlob === null && titleBlob === null) return { code: 400, body: { error: 'nothing to update' } };
      const check = await quotaCheck(share.owner_id, true);
      const now = Date.now();
      if (ownerPathBlob !== null) {
        await statement('UPDATE folder_shares SET owner_path_blob = $1, updated_at = $2 WHERE share_id = $3').write(ownerPathBlob, now, shareId);
      }
      if (titleBlob !== null) {
        await statement('UPDATE folder_shares SET title_blob = $1, updated_at = $2 WHERE share_id = $3').write(titleBlob, now, shareId);
      }
      await check();
      return { code: 200, body: { ok: true } };
    })();
    return reply.code(result.code).send(result.body);
  });

  app.post('/api/folder-shares/:shareId/accept', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    if (!isShareId(shareId)) return reply.code(400).send({ error: 'invalid shareId' });
    const status = await transaction(async () => {
      if (!await lockShare.first(shareId)) return null;
      const member = await getMember.first(shareId, req.user.sub);
      if (member?.status === 'invited') {
        await acceptMember.write(shareId, req.user.sub);
        await bumpShare.write(Date.now(), shareId);
      }
      return member?.status;
    })();
    if (!status) return reply.code(404).send({ error: 'not invited' });
    if (status === 'invited') broadcastToScope(req.user.sub, '', JSON.stringify({ t: 'shares-changed' }));
    return { ok: true };
  });

  app.delete(
    '/api/folder-shares/:shareId/members/:userId',
    { preHandler: [app.authenticate] },
    async (req, reply) => {
      const { shareId, userId } = req.params as { shareId: string; userId: string };
      const result = await transaction(async () => {
        const share = await lockShare.first(shareId) as ShareRow | undefined;
        if (!share) return { code: 404, body: { error: 'share not found' } } as const;
        const isOwner = share.owner_id === req.user.sub;
        const isSelf = userId === req.user.sub;
        if (!isOwner && !isSelf) return { code: 403, body: { error: 'forbidden' } } as const;
        if (userId === share.owner_id) return { code: 400, body: { error: 'use DELETE /folder-shares/:id to remove the owner' } } as const;
        const res = await delMember.write(shareId, userId);
        if (res.changes === 0) return { code: 404, body: { error: 'member not found' } } as const;
        await statement('DELETE FROM scope_cursors WHERE scope_id = $1 AND user_id = $2').write(shareId, userId);
        await statement('UPDATE folder_shares SET rotation_pending = true WHERE share_id = $1').write(shareId);
        await bumpShare.write(Date.now(), shareId);
        return { code: undefined, ownerId: share.owner_id };
      })();
      if (result.code) return reply.code(result.code).send(result.body);
      await sendToShareMember(shareId, userId, REVOKED_MSG);
      disconnect({ shareId, userId });
      broadcastToScope(result.ownerId, '', JSON.stringify({ t: 'shares-changed' }));
      return { ok: true };
    },
  );

  app.put('/api/folder-shares/:shareId/grants', { preHandler: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    const result = await transaction(async () => {
      const share = await lockShare.first(shareId) as ShareRow | undefined;
      if (!share) return { code: 404, body: { error: 'share not found' } } as const;
      if (share.owner_id !== req.user.sub) return { code: 403, body: { error: 'only the owner can update grants' } } as const;
      const b = (req.body ?? {}) as Record<string, unknown>;
      if (b.expectedEpoch !== share.key_epoch) return { code: 409, body: { error: 'key epoch changed', keyEpoch: share.key_epoch } } as const;
      const grants = Array.isArray(b.grants) ? (b.grants as Record<string, unknown>[]) : [];
      const current = new Set((await membersOf.rows(shareId) as MemberRow[]).map((m) => m.userId));
      const seen = new Set<string>();
      if (grants.length === 0 || grants.length > current.size) return { code: 400, body: { error: 'grants required' } } as const;
      for (const g of grants) {
        if (typeof g?.userId !== 'string' || !current.has(g.userId) || seen.has(g.userId) || !validGrant(g.wrappedFolderKey) || !validStr(g.granterPubKey)) {
          return { code: 400, body: { error: 'each grant needs a distinct member userId, wrappedFolderKey, granterPubKey' } } as const;
        }
        seen.add(g.userId);
      }
      const check = await quotaCheck(share.owner_id, true);
      const upd = statement('UPDATE folder_share_members SET wrapped_folder_key = $1, granter_pub_key = $2 WHERE share_id = $3 AND user_id = $4');
      for (const g of grants) await upd.write(g.wrappedFolderKey, g.granterPubKey, shareId, g.userId);
      await check();
      return { code: undefined };
    })();
    if (result.code) return reply.code(result.code).send(result.body);
    return { ok: true };
  });

  app.post('/api/folder-shares/:shareId/rotate', { preHandler: [app.authenticate], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    const result = await withStorageLock('folder:' + shareId, transaction(async () => {
      const share = await lockShare.first(shareId) as ShareRow | undefined;
      if (!share) return { code: 404, body: { error: 'share not found' } } as const;
      if (share.owner_id !== req.user.sub) return { code: 403, body: { error: 'only the owner can rotate' } } as const;

      const b = (req.body ?? {}) as Record<string, unknown>;
      if (!Number.isSafeInteger(b.expectedEpoch) || Number(b.expectedEpoch) < 0) {
        return { code: 400, body: { error: 'invalid expectedEpoch' } } as const;
      }
      if (b.expectedEpoch !== share.key_epoch) {
        return { code: 409, body: { error: 'key epoch changed', keyEpoch: share.key_epoch } } as const;
      }
      const grants = Array.isArray(b.grants) ? (b.grants as Record<string, unknown>[]) : [];
      const current = (await membersOf.rows(shareId) as MemberRow[]).map((m) => m.userId);
      if (grants.length !== current.length) return { code: 400, body: { error: 'one grant per member required' } } as const;
      for (const g of grants) {
        if (typeof g?.userId !== 'string' || !validGrant(g.wrappedFolderKey) || !validStr(g.granterPubKey)) {
          return { code: 400, body: { error: 'each grant needs userId, wrappedFolderKey, granterPubKey' } } as const;
        }
      }
      const granted = new Set(grants.map((g) => g.userId as string));
      const missing = current.filter((id) => !granted.has(id));
      if (missing.length > 0) return { code: 400, body: { error: 'grants must cover all members', missing } } as const;

      const check = await quotaCheck(share.owner_id, true);
      const nameBlob = optStr(b.nameBlob);
      if (!await lockScopeStmt.first(shareId)) return { code: 404, body: { error: 'scope not found' } } as const;
      await statement('DELETE FROM file_chunks WHERE user_id = $1').write(shareId);
      await statement('DELETE FROM files WHERE user_id = $1').write(shareId);
      await statement('DELETE FROM file_versions WHERE user_id = $1').write(shareId);
      await statement('DELETE FROM changelog WHERE user_id = $1').write(shareId);
      const ids = (await delScopeChunks.rows(shareId) as { chunk_id: string }[]).map((r) => r.chunk_id);
      await statement('DELETE FROM scope_cursors WHERE scope_id = $1').write(shareId);
      await statement('UPDATE counters SET seq = 0 WHERE user_id = $1').write(shareId);
      const updGrant = statement('UPDATE folder_share_members SET wrapped_folder_key = $1, granter_pub_key = $2 WHERE share_id = $3 AND user_id = $4');
      for (const g of grants) await updGrant.write(g.wrappedFolderKey, g.granterPubKey, shareId, g.userId);
      const updated = await statement(`UPDATE folder_shares SET key_epoch = key_epoch + 1, rotation_pending = false, name_blob = COALESCE($1, name_blob), updated_at = $2 WHERE share_id = $3 RETURNING key_epoch`)
        .first(nameBlob, Date.now(), shareId);
      await check();
      await queueDeletes('chunk', shareId, ids);
      return { keyEpoch: updated.key_epoch };
    }));
    if (result.code) return reply.code(result.code).send(result.body);
    broadcastToScope(`share:${shareId}`, '', JSON.stringify({ t: 'share-rotated', shareId }));
    scheduleDeletes();
    return { ok: true, keyEpoch: result.keyEpoch };
  });

  app.delete('/api/folder-shares/:shareId', { preHandler: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { shareId } = req.params as { shareId: string };
    const result = await withStorageLock('folder:' + shareId, transaction(async () => {
      const share = await lockShare.first(shareId) as ShareRow | undefined;
      if (!share) return { code: 404, body: { error: 'share not found' } } as const;
      if (share.owner_id !== req.user.sub) return { code: 403, body: { error: 'only the owner can delete' } } as const;
      const otherMembers = (
        await statement(`SELECT user_id AS "userId" FROM folder_share_members WHERE share_id = $1 AND user_id != $2`)
          .rows(shareId, share.owner_id) as { userId: string }[]
      ).map((r) => r.userId);
      const chunkIds = await cascadeDelete(shareId);
      await queueDeletes('chunk', shareId, chunkIds);
      return { otherMembers };
    }));
    if (result.code) return reply.code(result.code).send(result.body);
    for (const uid of result.otherMembers) sendToShareMember(shareId, uid, REVOKED_MSG);
    disconnect({ shareId });
    scheduleDeletes();
    return { ok: true };
  });
}

interface MemberRow {
  userId: string;
  username: string;
  role: string;
  status: string;
  addedAt: number;
  pubKey: string | null;
}

const grantStmt = statement('SELECT wrapped_folder_key AS "wrappedFolderKey", granter_pub_key AS "granterPubKey" FROM folder_share_members WHERE share_id = $1 AND user_id = $2');
async function myGrant(shareId: string, userId: string): Promise<{ wrappedFolderKey: string; granterPubKey: string } | undefined> {
  return await grantStmt.first(shareId, userId) as { wrappedFolderKey: string; granterPubKey: string } | undefined;
}
