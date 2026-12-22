import { queueDeletes, scheduleDeletes } from '../gc/storageDeletes';
import type { FastifyInstance } from 'fastify';
import { statement, transaction, withStorageLock } from '../db/client';
import { chunkExists, putChunk, getChunk } from '../storage/s3';
import { lockQuotaIfPresent, ownerUsedBytes, shareOwnerId } from '../quota';
import { canAccessShare } from '../sync/scope';
import { isHex64, isShareId } from '../validate';
import { FRAME_NOT_FOUND, FRAME_OMITTED } from '../shared/blobframe';

const touchChunk = statement('UPDATE chunks SET created_at = $1 WHERE chunk_id = $2 AND user_id = $3');
const insChunkStmt = statement('INSERT INTO chunks (chunk_id, user_id, size, refcount, created_at) VALUES ($1, $2, $3, 0, $4)');
const delChunkRowStmt = statement('DELETE FROM chunks WHERE chunk_id = $1 AND user_id = $2 AND refcount = 0');

// Lock share FOR SHARE before owner FOR UPDATE to serialize quota checks.
export const reserveChunk = transaction(async (chunkId: string, storeId: string, billId: string, size: number, actor: string): Promise<'reserved' | 'exists' | 'quota' | 'denied'> => {
  if (storeId !== billId) {
    const share = await statement('SELECT owner_id FROM folder_shares WHERE share_id = $1 FOR SHARE').first(storeId);
    if (share?.owner_id !== billId || !await canAccessShare(storeId, actor)) return 'denied';
  }
  const quota = await lockQuotaIfPresent(billId);
  if (quota == null) return 'denied';
  if ((await touchChunk.write(Date.now(), chunkId, storeId)).changes) return 'exists';
  if (quota > 0 && await ownerUsedBytes(billId) + size > quota) return 'quota';
  await insChunkStmt.write(chunkId, storeId, size, Date.now());
  return 'reserved';
});

const BLOB_RATE = { rateLimit: { max: 600, timeWindow: '1 minute' } };

const MAX_BULK_IDS = 64;
const MAX_BULK_BYTES = 16 * 1024 * 1024;
const S3_WAVE = 8;

async function resolveChunkScope(
  scope: string | undefined,
  userId: string,
  reply: { code: (c: number) => { send: (b: unknown) => unknown } },
): Promise<{ storeId: string; billId: string } | null> {
  if (scope === undefined || scope === '') return { storeId: userId, billId: userId };
  if (!isShareId(scope)) {
    reply.code(400).send({ error: 'invalid scope' });
    return null;
  }
  if (!await canAccessShare(scope, userId)) {
    reply.code(403).send({ error: 'not a member of this share' });
    return null;
  }
  const owner = await shareOwnerId(scope);
  if (!owner) {
    reply.code(404).send({ error: 'share not found' });
    return null;
  }
  return { storeId: scope, billId: owner };
}

function parseIds(
  body: unknown,
  reply: { code: (c: number) => { send: (b: unknown) => unknown } },
): string[] | null {
  const ids = (body as { ids?: unknown } | undefined)?.ids;
  if (!Array.isArray(ids) || ids.length === 0) {
    reply.code(400).send({ error: 'ids must be a non-empty array' });
    return null;
  }
  if (ids.length > MAX_BULK_IDS) {
    reply.code(400).send({ error: `at most ${MAX_BULK_IDS} ids per request` });
    return null;
  }
  if (!ids.every(isHex64)) {
    reply.code(400).send({ error: 'invalid chunkId' });
    return null;
  }
  return ids as string[];
}

export async function blobRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.put('/api/blob/:chunkId', { preHandler: [app.authenticate], config: BLOB_RATE }, async (req, reply) => {
    const userId = req.user.sub;
    const { scope } = req.query as { scope?: string };
    const resolved = await resolveChunkScope(scope, userId, reply);
    if (!resolved) return reply;
    const { storeId, billId } = resolved;
    const { chunkId } = req.params as { chunkId: string };
    if (!isHex64(chunkId)) return reply.code(400).send({ error: 'invalid chunkId' });
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      return reply.code(400).send({ error: 'empty or non-binary body' });
    }

    const upload = () => withStorageLock('chunk:' + storeId + ':' + chunkId, async () => {
      const state = await reserveChunk(chunkId, storeId, billId, body.length, userId);
      if (state === 'denied') return reply.code(403).send({ error: 'scope unavailable' });
      if (state === 'quota') return reply.code(413).send({ error: 'storage limit reached' });
      if (state === 'exists' && await chunkExists(storeId, chunkId)) return { stored: false };
      try {
        await putChunk(storeId, chunkId, body);
      } catch (e) {
        if (state === 'reserved') {
          await transaction(async () => {
            if ((await delChunkRowStmt.write(chunkId, storeId)).changes) await queueDeletes('chunk', storeId, [chunkId]);
          })();
          scheduleDeletes();
        }
        throw e;
      }
      return { stored: true };
    });
    return scope ? withStorageLock('folder:' + storeId, upload, true) : upload();
  });

  app.get('/api/blob/:chunkId', { preHandler: [app.authenticate], config: BLOB_RATE }, async (req, reply) => {
    const resolved = await resolveChunkScope((req.query as { scope?: string }).scope, req.user.sub, reply);
    if (!resolved) return reply;
    const { chunkId } = req.params as { chunkId: string };
    if (!isHex64(chunkId)) return reply.code(400).send({ error: 'invalid chunkId' });
    const bytes = await getChunk(resolved.storeId, chunkId);
    if (!bytes) return reply.code(404).send({ error: 'not found' });
    reply.header('content-type', 'application/octet-stream');
    return reply.send(bytes);
  });

  app.post('/api/blobs', { preHandler: [app.authenticate], config: BLOB_RATE }, async (req, reply) => {
    const resolved = await resolveChunkScope((req.query as { scope?: string }).scope, req.user.sub, reply);
    if (!resolved) return reply;
    const ids = parseIds(req.body, reply);
    if (!ids) return reply;

    const frames: Buffer[] = [];
    let budget = MAX_BULK_BYTES;
    // Bound peak memory even when all 64 chunks are at maximum size.
    for (let i = 0; i < ids.length; i += S3_WAVE) {
      const wave = ids.slice(i, i + S3_WAVE);
      const bodies = budget > 0 ? await Promise.all(wave.map((id) => getChunk(resolved.storeId, id))) : [];
      for (let j = 0; j < wave.length; j++) {
        const header = Buffer.allocUnsafe(4);
        const bytes = bodies[j];
        if (budget <= 0) {
          header.writeUInt32BE(FRAME_OMITTED, 0);
          frames.push(header);
        } else if (!bytes) {
          header.writeUInt32BE(FRAME_NOT_FOUND, 0);
          frames.push(header);
        } else {
          header.writeUInt32BE(bytes.length, 0);
          frames.push(header, bytes);
          budget -= bytes.length;
        }
      }
    }
    reply.header('content-type', 'application/octet-stream');
    return reply.send(Buffer.concat(frames));
  });

  app.post('/api/blobs/have', { preHandler: [app.authenticate], config: BLOB_RATE }, async (req, reply) => {
    const resolved = await resolveChunkScope((req.query as { scope?: string }).scope, req.user.sub, reply);
    if (!resolved) return reply;
    const ids = parseIds(req.body, reply);
    if (!ids) return reply;
    const present = await Promise.all(ids.map(async (id) =>
      !!(await touchChunk.write(Date.now(), id, resolved.storeId)).changes && await chunkExists(resolved.storeId, id)));
    return { missing: ids.filter((_, i) => !present[i]) };
  });
}
