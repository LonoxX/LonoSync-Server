import type { FastifyInstance } from 'fastify';
import { statement } from '../db/client';
import { restoreVersion } from '../ws/commit';
import * as registry from '../ws/registry';
import { resolveScope } from './deleted';
import { isHex64 } from '../validate';
import type { VersionListResponse, RestoreVersionRequest } from '../shared/protocol';

const listStmt = statement('SELECT rev, size, meta_blob, chunk_ids, device_id, author_id, created_at FROM file_versions WHERE user_id = $1 AND path_id = $2 ORDER BY rev DESC');

interface VersionRow {
  rev: number;
  size: number | null;
  meta_blob: Buffer | null;
  chunk_ids: string;
  device_id: string | null;
  author_id: string | null;
  created_at: number;
}

export async function versionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/versions/:pathId', { preHandler: [app.authenticate] }, async (req, reply): Promise<VersionListResponse | undefined> => {
    const s = await resolveScope(req, reply);
    if (!s) return;
    const { pathId } = req.params as { pathId: string };
    if (!isHex64(pathId)) {
      void reply.code(400).send({ error: 'invalid pathId' });
      return;
    }
    const rows = await listStmt.rows(s.scopeId, pathId) as VersionRow[];
    return {
      versions: rows.map((r) => ({
        rev: r.rev,
        size: r.size ?? 0,
        metaBlob: r.meta_blob ? Buffer.from(r.meta_blob).toString('base64') : null,
        chunkIds: JSON.parse(r.chunk_ids) as string[],
        deviceId: r.device_id,
        authorId: r.author_id,
        createdAt: r.created_at,
      })),
    };
  });

  app.post('/api/restore-version', { preHandler: [app.authenticate], config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const s = await resolveScope(req, reply);
    if (!s) return;
    const { pathId, rev } = (req.body ?? {}) as Partial<RestoreVersionRequest>;
    if (!isHex64(pathId) || typeof rev !== 'number' || !Number.isInteger(rev) || rev < 1 || rev > 2_147_483_647) {
      return reply.code(400).send({ error: 'pathId and rev required' });
    }
    const res = await restoreVersion(s.scopeId, pathId, rev, req.user.sub);
    if (!res || !res.ok) return reply.code(404).send({ error: 'version not found' });
    registry.broadcast(s.scopeKey, '', JSON.stringify({ t: 'change', ...res.broadcast }));
    return { ok: true, rev: res.rev };
  });
}
