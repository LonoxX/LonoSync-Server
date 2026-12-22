import type { FastifyInstance } from 'fastify';
import { quotaCheck } from '../quota';
import { statement, transaction } from '../db/client';

const getStmt = statement('SELECT global_exclusions_blob AS blob, rev FROM user_settings WHERE user_id = $1');
const upsertStmt = statement(`
  INSERT INTO user_settings (user_id, global_exclusions_blob, rev, updated_at)
  VALUES ($1, $2, 1, $3)
  ON CONFLICT(user_id) DO UPDATE SET global_exclusions_blob = $2, rev = user_settings.rev + 1, updated_at = $3
`, ["u", "blob", "now"]);

interface Row {
  blob: string | null;
  rev: number;
}

const getTrust = statement('SELECT trust_blob AS blob, trust_rev AS rev FROM user_settings WHERE user_id = $1');
const insTrust = statement(`
  INSERT INTO user_settings (user_id, trust_blob, trust_rev, updated_at) VALUES ($1, $2, 1, $3)
  ON CONFLICT(user_id) DO UPDATE SET trust_blob = $2, trust_rev = 1, updated_at = $3
  WHERE user_settings.trust_rev = 0
  RETURNING trust_rev AS rev
`, ["u", "blob", "now"]);
const updTrust = statement(`
  UPDATE user_settings SET trust_blob = $2, trust_rev = trust_rev + 1, updated_at = $3
  WHERE user_id = $1 AND trust_rev = $4
  RETURNING trust_rev AS rev
`, ["u", "blob", "now", "rev"]);
const MAX_TRUST = 262144;

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/settings/trust', { preHandler: [app.authenticate] }, async (req) => {
    const row = await getTrust.first(req.user.sub) as Row | undefined;
    return { blob: row?.blob ?? null, rev: row?.rev ?? 0 };
  });

  app.put('/api/settings/trust', { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { blob, rev } = (req.body ?? {}) as { blob?: unknown; rev?: unknown };
    if (typeof blob !== 'string' || !blob || Buffer.byteLength(blob) > MAX_TRUST) return reply.code(400).send({ error: 'blob (base64 string) required' });
    if (!Number.isSafeInteger(rev) || (rev as number) < 0) return reply.code(400).send({ error: 'rev required' });
    const row = await transaction(async () => {
      const check = await quotaCheck(req.user.sub, true);
      const result = rev === 0
        ? await insTrust.first({ u: req.user.sub, blob, now: Date.now() })
        : await updTrust.first({ u: req.user.sub, blob, now: Date.now(), rev });
      await check();
      return result;
    })();
    if (!row || row.rev !== (rev as number) + 1) {
      const cur = await getTrust.first(req.user.sub) as Row | undefined;
      return reply.code(409).send({ error: 'trust state changed', rev: cur?.rev ?? 0 });
    }
    return { ok: true, rev: row.rev };
  });

  app.get('/api/settings/global-exclusions', { preHandler: [app.authenticate] }, async (req) => {
    const row = await getStmt.first(req.user.sub) as Row | undefined;
    return { blob: row?.blob ?? null, rev: row?.rev ?? 0 };
  });

  app.put('/api/settings/global-exclusions', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { blob } = (req.body ?? {}) as { blob?: unknown };
    if (typeof blob !== 'string' || Buffer.byteLength(blob) > 65536) return reply.code(400).send({ error: 'blob (base64 string) required' });
    await transaction(async () => {
      const check = await quotaCheck(req.user.sub, true);
      await upsertStmt.write({ u: req.user.sub, blob, now: Date.now() });
      await check();
    })();
    const row = await getStmt.first(req.user.sub) as Row;
    return { ok: true, rev: row.rev };
  });
}
