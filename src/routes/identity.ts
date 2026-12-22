import type { FastifyInstance } from 'fastify';
import { and, isNull, eq } from 'drizzle-orm';
import { db } from '../db/client';
import { users } from '../db/schema';


const MAX_KEY_LEN = 4096;

function validKey(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MAX_KEY_LEN;
}

export async function identityRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/keypair', { preHandler: [app.authenticate] }, async (req) => {
    const [row] = await db
      .select({ pubKey: users.pubKey, wrappedPrivKey: users.wrappedPrivKey })
      .from(users)
      .where(eq(users.id, req.user.sub))
      .limit(1);
    return { pubKey: row?.pubKey ?? null, wrappedPrivKey: row?.wrappedPrivKey ?? null };
  });

  app.post('/api/keypair', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { pubKey, wrappedPrivKey } = (req.body ?? {}) as { pubKey?: unknown; wrappedPrivKey?: unknown };
    if (!validKey(pubKey) || !validKey(wrappedPrivKey)) {
      return reply.code(400).send({ error: 'pubKey and wrappedPrivKey (base64 strings) required' });
    }
    // Replacing a keypair would invalidate existing folder grants.
    const updated = await db.update(users).set({ pubKey, wrappedPrivKey }).where(and(eq(users.id, req.user.sub), isNull(users.pubKey))).returning({ id: users.id });
    if (!updated.length) {
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, req.user.sub));
      if (!row) return reply.code(404).send({ error: 'user not found' });
      return reply.code(409).send({ error: 'keypair already set' });
    }
    return { ok: true };
  });

  app.get('/api/users/:username/pubkey', { preHandler: [app.authenticate], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username } = req.params as { username: string };
    const [row] = await db
      .select({ id: users.id, pubKey: users.pubKey })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    if (!row || !row.pubKey) return reply.code(404).send({ error: 'user has no published key' });
    return { userId: row.id, username, pubKey: row.pubKey };
  });
}
