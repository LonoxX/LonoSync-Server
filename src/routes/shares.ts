import { queueDeletes, scheduleDeletes } from '../gc/storageDeletes';
import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { statement, transaction, withStorageLock } from '../db/client';
import { lockQuota, ownerUsedBytes } from '../quota';
import { putShareMedia, getShareMedia } from '../storage/s3';
import { isHex64 } from '../validate';


const insertStmt = statement('INSERT INTO note_shares (token, user_id, cipher, title_blob, view_count, max_views, expires_at, created_at, updated_at) VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $7)', ["token", "user", "cipher", "titleBlob", "maxViews", "expiresAt", "now"]);
const updateStmt = statement('UPDATE note_shares SET cipher = $1, title_blob = $2, updated_at = $3 WHERE token = $4 AND user_id = $5', ["cipher", "titleBlob", "now", "token", "user"]);
const deleteStmt = statement('DELETE FROM note_shares WHERE token = $1 AND user_id = $2', ["token", "user"]);
const listStmt = statement('SELECT token, title_blob AS "titleBlob", view_count AS "viewCount", max_views AS "maxViews", expires_at AS "expiresAt", created_at AS "createdAt", updated_at AS "updatedAt" FROM note_shares WHERE user_id = $1 ORDER BY updated_at DESC');
// Check and increment atomically to enforce limits under concurrent requests.
const viewStmt = statement(`UPDATE note_shares SET view_count = view_count + 1,
    exhausted_at = CASE WHEN max_views IS NOT NULL AND view_count + 1 >= max_views THEN $2 ELSE exhausted_at END
  WHERE token = $1 AND (max_views IS NULL OR view_count < max_views) AND (expires_at IS NULL OR expires_at > $2)
  RETURNING cipher, created_at AS "createdAt", updated_at AS "updatedAt"`);
const limitStateStmt = statement('SELECT expires_at, max_views, view_count FROM note_shares WHERE token = $1');
const setLimitsStmt = statement(`UPDATE note_shares SET
    max_views = CASE WHEN $3 THEN $4::int ELSE max_views END,
    expires_at = CASE WHEN $5 THEN $6::bigint ELSE expires_at END,
    exhausted_at = CASE WHEN (CASE WHEN $3 THEN $4::int ELSE max_views END) IS NOT NULL
      AND view_count >= (CASE WHEN $3 THEN $4::int ELSE max_views END) THEN coalesce(exhausted_at, $7) ELSE NULL END
  WHERE token = $1 AND user_id = $2
  RETURNING view_count AS "viewCount", max_views AS "maxViews", expires_at AS "expiresAt"`);
const mediaStateStmt = statement(`SELECT s.expires_at, s.max_views, s.view_count FROM note_share_media m
  JOIN note_shares s ON s.token = m.token WHERE m.token = $1 AND m.media_id = $2`);

const lockNote = statement('SELECT 1 FROM note_shares WHERE token = $1 AND user_id = $2 FOR UPDATE');
const ownerStmt = statement('SELECT user_id FROM note_shares WHERE token = $1');
const mediaListStmt = statement('SELECT media_id FROM note_share_media WHERE token = $1');
const mediaHasStmt = statement('SELECT 1 FROM note_share_media WHERE token = $1 AND media_id = $2');
const mediaInsStmt = statement('INSERT INTO note_share_media (token, media_id, user_id, size, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING');
const mediaDelStmt = statement('DELETE FROM note_share_media WHERE token = $1 AND media_id = $2');

const MAX_CIPHER_LEN = 6 * 1024 * 1024;
const MAX_MEDIA_PART = 4 * 1024 * 1024 + 64;
const MAX_MEDIA_IDS = 5000;
const MEDIA_RATE = { rateLimit: { max: 600, timeWindow: '1 minute' } };

function validCipher(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_CIPHER_LEN;
}

const MAX_VIEWS = 1_000_000;
const MAX_LIFETIME = 366 * 24 * 60 * 60 * 1000;
type Limits = { maxViews?: number | null; expiresAt?: number | null };
// undefined means omitted, null removes the limit.
function parseLimits(body: unknown, now: number): Limits | 'invalid' {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) return 'invalid';
  const { maxViews, expiresAt } = body as { maxViews?: unknown; expiresAt?: unknown };
  if (maxViews != null && !(Number.isInteger(maxViews) && (maxViews as number) >= 1 && (maxViews as number) <= MAX_VIEWS)) return 'invalid';
  if (expiresAt != null && !(Number.isInteger(expiresAt) && (expiresAt as number) > now && (expiresAt as number) <= now + MAX_LIFETIME)) return 'invalid';
  return { maxViews: maxViews as number | null | undefined, expiresAt: expiresAt as number | null | undefined };
}
export function limitError(row: { expires_at: number | string | null; max_views: number | null; view_count: number }, now: number): string | null {
  if (row.expires_at !== null && Number(row.expires_at) <= now) return 'share expired';
  if (row.max_views !== null && row.view_count >= row.max_views) return 'view limit reached';
  return null;
}
function validIds(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= MAX_MEDIA_IDS && v.every(isHex64);
}

async function fits(userId: string, cipher: string, title: unknown, previous = 0): Promise<boolean> {
  const delta = Buffer.byteLength(cipher) + (typeof title === 'string' ? Buffer.byteLength(title) : 0) - previous;
  const quota = await lockQuota(userId);
  return delta <= 0 || !quota || await ownerUsedBytes(userId) + delta <= quota;
}

async function isOwner(token: string, userId: string): Promise<boolean> {
  return (await ownerStmt.first(token) as { user_id: string } | undefined)?.user_id === userId;
}

// Serialize quota reservations on the owner row.
const reserveMedia = transaction(async (token: string, mediaId: string, userId: string, size: number): Promise<'reserved' | 'exists' | 'missing' | 'quota'> => {
  if (!await lockNote.first(token, userId)) return 'missing';
  const quota = await lockQuota(userId);
  if (await mediaHasStmt.first(token, mediaId)) return 'exists';
  if (quota > 0 && await ownerUsedBytes(userId) + size > quota) return 'quota';
  await mediaInsStmt.write(token, mediaId, userId, size, Date.now());
  return 'reserved';
});

export async function shareRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.post('/api/shares/note', { preHandler: [app.authenticate], config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { cipher, titleBlob, maxViews, expiresAt } = (req.body ?? {}) as { cipher?: unknown; titleBlob?: unknown; maxViews?: unknown; expiresAt?: unknown };
    const now = Date.now();
    const limits = parseLimits({ maxViews, expiresAt }, now);
    if (limits === 'invalid') return reply.code(400).send({ error: 'invalid limits' });
    const { maxViews: views = null, expiresAt: expiry = null } = limits;
    if (titleBlob != null && (typeof titleBlob !== 'string' || Buffer.byteLength(titleBlob) > 4096)) {
      return reply.code(400).send({ error: 'invalid titleBlob' });
    }
    if (!validCipher(cipher)) return reply.code(400).send({ error: 'cipher (base64 string) required' });
    const token = randomBytes(16).toString('base64url');
    const stored = await transaction(async () => {
      if (!await fits(req.user.sub, cipher, titleBlob)) return false;
      await insertStmt.write({ token, user: req.user.sub, cipher, titleBlob: typeof titleBlob === 'string' ? titleBlob : null, maxViews: views, expiresAt: expiry, now });
      return true;
    })();
    if (!stored) return reply.code(413).send({ error: 'storage limit reached' });
    return { token };
  });

  app.put('/api/shares/note/:token', { preHandler: [app.authenticate], config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const { cipher, titleBlob, media } = (req.body ?? {}) as { cipher?: unknown; titleBlob?: unknown; media?: unknown };
    if (titleBlob != null && (typeof titleBlob !== 'string' || Buffer.byteLength(titleBlob) > 4096)) {
      return reply.code(400).send({ error: 'invalid titleBlob' });
    }
    if (!validCipher(cipher)) return reply.code(400).send({ error: 'cipher (base64 string) required' });
    if (!validIds(media)) return reply.code(400).send({ error: 'media must be an array of part ids' });
    const ids = await withStorageLock('note:' + token, transaction(async () => {
      const old = await statement("SELECT octet_length(cipher) + octet_length(coalesce(title_blob,'')) AS size FROM note_shares WHERE token=$1 AND user_id=$2 FOR UPDATE").first(token, req.user.sub);
      if (!old) return null;
      if (!await fits(req.user.sub, cipher, titleBlob, old.size)) return 'quota';
      const res = await updateStmt.write({ token, user: req.user.sub, cipher, titleBlob: typeof titleBlob === 'string' ? titleBlob : null, now: Date.now() });
      if (!res.changes) return null;
      const keep = new Set(media);
      const stale = (await mediaListStmt.rows(token)).map(r => r.media_id as string).filter(id => !keep.has(id));
      if (stale.length) await statement('DELETE FROM note_share_media WHERE token=$1 AND media_id=ANY($2::text[])').write(token, stale);
      await queueDeletes('media', token, stale);
      return stale;
    }));
    if (ids === 'quota') return reply.code(413).send({ error: 'storage limit reached' });
    if (!ids) return reply.code(404).send({ error: 'share not found' });
    if (ids.length) scheduleDeletes();
    return { ok: true };
  });

  app.delete('/api/shares/note/:token', { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const ids = await withStorageLock('note:' + token, transaction(async () => {
      if (!await lockNote.first(token, req.user.sub)) return null;
      const rows = await mediaListStmt.rows(token);
      await deleteStmt.write({ token, user: req.user.sub });
      const removed = rows.map(r => r.media_id as string);
      await queueDeletes('media', token, removed);
      return removed;
    }));
    if (!ids) return reply.code(404).send({ error: 'share not found' });
    if (ids.length) scheduleDeletes();
    return { ok: true };
  });

  app.patch('/api/shares/note/:token/limits', { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token } = req.params as { token: string };
    const now = Date.now();
    const limits = parseLimits(req.body, now);
    if (limits === 'invalid' || (limits.maxViews === undefined && limits.expiresAt === undefined)) {
      return reply.code(400).send({ error: 'invalid limits' });
    }
    const row = await setLimitsStmt.first(token, req.user.sub,
      limits.maxViews !== undefined, limits.maxViews ?? null, limits.expiresAt !== undefined, limits.expiresAt ?? null, now);
    if (!row) return reply.code(404).send({ error: 'share not found' });
    return row;
  });
  app.get('/api/shares/notes', { preHandler: [app.authenticate] }, async (req) => {
    return { shares: await listStmt.rows(req.user.sub) };
  });

  app.post('/api/shares/note/:token/media/missing', { preHandler: [app.authenticate], config: MEDIA_RATE }, async (req, reply) => {
    const { token } = req.params as { token: string };
    if (!await isOwner(token, req.user.sub)) return reply.code(404).send({ error: 'share not found' });
    const ids = (req.body as { ids?: unknown } | undefined)?.ids;
    if (!validIds(ids)) return reply.code(400).send({ error: 'ids must be an array of part ids' });
    const found = await statement('SELECT media_id FROM note_share_media WHERE token=$1 AND media_id=ANY($2::text[])')
      .rows(token, ids) as { media_id: string }[];
    const present = new Set(found.map(row => row.media_id));
    return { missing: ids.filter(id => !present.has(id)) };
  });

  app.put('/api/shares/note/:token/media/:mediaId', { preHandler: [app.authenticate], config: MEDIA_RATE }, async (req, reply) => {
    const { token, mediaId } = req.params as { token: string; mediaId: string };
    const userId = req.user.sub;
    if (!isHex64(mediaId)) return reply.code(400).send({ error: 'invalid media id' });
    if (!await isOwner(token, userId)) return reply.code(404).send({ error: 'share not found' });
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) return reply.code(400).send({ error: 'empty or non-binary body' });
    if (body.length > MAX_MEDIA_PART) return reply.code(413).send({ error: 'media part too large' });
    if (createHash('sha256').update(body).digest('hex') !== mediaId) {
      return reply.code(400).send({ error: 'media id does not match content' });
    }
    return withStorageLock('note:' + token, () => withStorageLock('media:' + token + ':' + mediaId, async () => {
      const state = await reserveMedia(token, mediaId, userId, body.length);
      if (state === 'missing') return reply.code(404).send({ error: 'share not found' });
      if (state === 'exists') return { stored: false };
      if (state === 'quota') return reply.code(413).send({ error: 'storage limit reached' });
      try {
        await putShareMedia(token, mediaId, body);
      } catch (e) {
        await transaction(async () => {
          await mediaDelStmt.write(token, mediaId);
          await queueDeletes('media', token, [mediaId]);
        })();
        scheduleDeletes();
        throw e;
      }
      return { stored: true };
    }), true);
  });

  app.get(
    '/api/shares/note/:token',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const { token } = req.params as { token: string };
      for (let attempt = 0; attempt < 2; attempt++) {
        const now = Date.now();
        const row = await viewStmt.first(token, now) as
          | { cipher: string; createdAt: number; updatedAt: number }
          | undefined;
        if (row) return row;
        const state = await limitStateStmt.first(token) as Parameters<typeof limitError>[0] | undefined;
        if (!state) break;
        const error = limitError(state, now);
        if (error) return reply.code(410).send({ error });
        // Retry once if the limit just increased.
      }
      return reply.code(404).send({ error: 'share not found' });
    },
  );

  app.get('/api/shares/note/:token/media/:mediaId', { config: MEDIA_RATE }, async (req, reply) => {
    const { token, mediaId } = req.params as { token: string; mediaId: string };
    const state = isHex64(mediaId) ? await mediaStateStmt.first(token, mediaId) as Parameters<typeof limitError>[0] | undefined : undefined;
    if (!state) return reply.code(404).send({ error: 'not found' });
    if (limitError(state, Date.now()) === 'share expired') return reply.code(410).send({ error: 'share expired' });
    const bytes = await getShareMedia(token, mediaId);
    if (!bytes) return reply.code(404).send({ error: 'not found' });
    reply.header('content-type', 'application/octet-stream');
    reply.header('cache-control', 'private, max-age=300');
    return reply.send(bytes);
  });
}
