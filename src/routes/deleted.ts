import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { statement } from '../db/client';
import { purgeDeleted, restoreFiles } from '../ws/commit';
import { runChunkGc } from '../gc/chunkGc';
import * as registry from '../ws/registry';
import { memberRole } from '../sync/scope';
import { isHex64, isShareId } from '../validate';
import type { DeletedListResponse, RestoreRequest } from '../shared/protocol';

const listStmt = statement(`
  SELECT path_id, deleted_at, meta_blob, size, ARRAY(SELECT c.chunk_id FROM file_chunks c
      WHERE c.user_id = f.user_id AND c.path_id = f.path_id ORDER BY c.idx) AS chunk_ids
    FROM files f WHERE user_id = $1 AND deleted AND meta_blob IS NOT NULL ORDER BY deleted_at DESC NULLS LAST`);

interface DeletedRow {
  path_id: string;
  chunk_ids: string[];
  deleted_at: number | null;
  meta_blob: Buffer | null;
  size: number | null;
}

export async function resolveScope(req: FastifyRequest, reply: FastifyReply, ownerOnly = false): Promise<{ scopeId: string; scopeKey: string } | null> {
  const scope = (req.query as { scope?: unknown } | undefined)?.scope;
  // Malformed or repeated scope parameters must never select the personal vault.
  if (scope !== undefined && scope !== '') {
    if (typeof scope !== 'string' || !isShareId(scope)) {
      void reply.code(400).send({ error: 'invalid scope' });
      return null;
    }
    const role = await memberRole(scope, req.user.sub);
    if (!role || (ownerOnly && role !== 'owner')) {
      void reply.code(403).send({ error: 'insufficient share permissions' });
      return null;
    }
    return { scopeId: scope, scopeKey: `share:${scope}` };
  }
  return { scopeId: req.user.sub, scopeKey: req.user.sub };
}

export async function deletedRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/deleted', { preHandler: [app.authenticate] }, async (req, reply): Promise<DeletedListResponse | undefined> => {
    const s = await resolveScope(req, reply);
    if (!s) return;
    const rows = await listStmt.rows(s.scopeId) as DeletedRow[];
    return {
      files: rows.map((r) => ({
        pathId: r.path_id,
        deletedAt: r.deleted_at ?? 0,
        metaBlob: r.meta_blob ? Buffer.from(r.meta_blob).toString('base64') : null,
        chunkIds: r.chunk_ids,
        size: r.size ?? 0,
      })),
    };
  });

  app.post('/api/restore', { preHandler: [app.authenticate], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const s = await resolveScope(req, reply);
    if (!s) return;
    const { pathIds } = (req.body ?? {}) as Partial<RestoreRequest>;
    if (!Array.isArray(pathIds) || pathIds.length === 0 || pathIds.length > 1_000 || !pathIds.every(isHex64)) {
      return reply.code(400).send({ error: 'pathIds (hex ids) required' });
    }
    const changes = await restoreFiles(s.scopeId, pathIds, req.user.sub);
    for (const { broadcast } of changes) registry.broadcast(s.scopeKey, '', JSON.stringify({ t: 'change', ...broadcast }));
    return { restored: changes.length };
  });

  app.post('/api/purge', { preHandler: [app.authenticate], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const s = await resolveScope(req, reply, true);
    if (!s) return;
    const { pathIds } = (req.body ?? {}) as { pathIds?: unknown };
    if (!Array.isArray(pathIds) || pathIds.length === 0 || pathIds.length > 10_000 || !pathIds.every(isHex64)) {
      return reply.code(400).send({ error: 'pathIds (1-10000 hex ids) required' });
    }
    const purged = await purgeDeleted(s.scopeId, pathIds as string[], { actor: req.user.sub });
    if (purged > 0) void runChunkGc(10_000).catch((e) => req.log.error(e));
    return { purged };
  });
}
