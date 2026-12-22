import type { FastifyInstance } from 'fastify';
import { transaction, statement } from '../db/client';
import { effectiveQuota, isRole, setTierDefaults, tierDefaults } from '../quota';
import { listInvites, createInvite, deleteInvite, genCode } from '../invites';

const listStmt = statement(`
  SELECT
    u.id, u.username, u.role, u.quota_bytes AS "quotaBytes", u.created_at AS "createdAt",
    a.content_bytes + a.meta_bytes AS "usedBytes", a.meta_bytes AS "metaBytes",
    u.quota_grace_bytes AS "quotaGraceBytes", u.quota_grace_until AS "quotaGraceUntil",
    (SELECT COUNT(*)               FROM files   WHERE user_id = u.id AND deleted=false) AS "fileCount",
    (SELECT COUNT(*)               FROM devices WHERE user_id = u.id)              AS "deviceCount"
  FROM users u JOIN account_usage a USING(id) ORDER BY u.created_at ASC
`);
const lockAdmins = statement(`SELECT id FROM users WHERE role = 'admin' ORDER BY id FOR UPDATE`);
const getUserStmt = statement('SELECT id, role FROM users WHERE id = $1 FOR UPDATE');

interface UserRow {
  id: string;
  username: string;
  role: string;
  quotaBytes: number | null;
  createdAt: number;
  usedBytes: number;
  metaBytes: number;
  quotaGraceBytes: number;
  quotaGraceUntil: number | null;
  fileCount: number;
  deviceCount: number;
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/users', { preHandler: [app.requireAdmin] }, async () => {
    const rows = await listStmt.rows() as UserRow[];
    return { users: (await Promise.all(rows.map(async (r) => ({ ...r, effectiveQuota: await effectiveQuota(r.role, r.quotaBytes) })))) };
  });

  app.patch('/api/admin/users/:id', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { role?: unknown; grace?: unknown; quotaBytes?: unknown };
    const patch: { role?: string; quotaBytes?: number | null } = {};
    if (body.role !== undefined) {
      if (!isRole(body.role)) return reply.code(400).send({ error: 'invalid role' });
      patch.role = body.role;
    }
    if (body.quotaBytes !== undefined) {
      if (body.quotaBytes === null) patch.quotaBytes = null;
      else if (typeof body.quotaBytes === 'number' && Number.isSafeInteger(body.quotaBytes) && body.quotaBytes >= 0)
        patch.quotaBytes = body.quotaBytes;
      else return reply.code(400).send({ error: 'invalid quotaBytes' });
    }
    if (body.grace !== undefined && body.grace !== 'extend' && body.grace !== 'remove')
      return reply.code(400).send({ error: 'invalid grace' });
    if (body.grace === undefined && patch.role === undefined && patch.quotaBytes === undefined) {
      return reply.code(400).send({ error: 'nothing to update' });
    }

    const result = await transaction(async () => {
      const admins = patch.role === undefined ? [] : await lockAdmins.rows();
      const target = await getUserStmt.first(id);
      if (!target) return 'missing';
      if (patch.role !== undefined && patch.role !== 'admin' && target.role === 'admin' && admins.length <= 1)
        return 'last';
      if (body.grace === 'extend') {
        const { changes } = await statement(`UPDATE users SET quota_grace_until =
          least(greatest(quota_grace_until, $2::bigint) + 2592000000, $2::bigint + 31536000000)
          WHERE id=$1 AND quota_grace_bytes>0`).write(id, Date.now());
        if (!changes) return 'no-grace';
      }
      await statement(`UPDATE users SET role = COALESCE($2, role),
        quota_bytes = CASE WHEN $3 THEN $4 ELSE quota_bytes END WHERE id = $1`)
        .write(id, patch.role, patch.quotaBytes !== undefined, patch.quotaBytes);
      if (body.grace === 'remove') await statement('UPDATE users SET quota_grace_until=NULL, quota_grace_bytes=0 WHERE id=$1').write(id);
      return 'ok';
    })();
    if (result === 'missing') return reply.code(404).send({ error: 'user not found' });
    if (result === 'no-grace') return reply.code(409).send({ error: 'no quota grace to extend' });
    if (result === 'last') return reply.code(400).send({ error: 'cannot demote the last admin' });
    return { ok: true };
  });

  app.get('/api/admin/settings', { preHandler: [app.requireAdmin] }, async () => await tierDefaults());

  app.patch('/api/admin/settings', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const body = (req.body ?? {}) as { defaultQuotaUser?: unknown; defaultQuotaPremium?: unknown };
    const patch: { defaultQuotaUser?: number; defaultQuotaPremium?: number } = {};
    for (const k of ['defaultQuotaUser', 'defaultQuotaPremium'] as const) {
      const v = body[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
        return reply.code(400).send({ error: `invalid ${k}` });
      }
      patch[k] = v;
    }
    await setTierDefaults(patch);
    return await tierDefaults();
  });

  app.get('/api/admin/invites', { preHandler: [app.requireAdmin] }, async () => ({ invites: await listInvites() }));

  app.post('/api/admin/invites', { preHandler: [app.requireAdmin] }, async (req, reply) => {
    const body = (req.body ?? {}) as { code?: unknown; maxUses?: unknown; note?: unknown };
    const code = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : genCode();
    let maxUses = 1;
    if (body.maxUses !== undefined) {
      if (typeof body.maxUses !== 'number' || !Number.isSafeInteger(body.maxUses) || body.maxUses < 0 || body.maxUses > 2_147_483_647) {
        return reply.code(400).send({ error: 'invalid maxUses' });
      }
      maxUses = body.maxUses;
    }
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    if (!await createInvite(code, maxUses, note)) {
      return reply.code(409).send({ error: 'invite code already exists' });
    }
    return reply.code(201).send({ code, maxUses, uses: 0, note });
  });

  app.delete('/api/admin/invites/:code', { preHandler: [app.requireAdmin] }, async (req) => {
    const { code } = req.params as { code: string };
    await deleteInvite(code);
    return { ok: true };
  });
}
