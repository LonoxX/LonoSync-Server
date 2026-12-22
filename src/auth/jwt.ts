import { revoked, type Session } from './sessions';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { eq } from 'drizzle-orm';
import { db, statement } from '../db/client';
import { users } from '../db/schema';
import { env } from '../env';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: Omit<Session, 'exp' | 'iat'> & { username: string };
    user: Session & { username: string };
  }
}

const validAfterStmt = statement('SELECT tokens_valid_after FROM users WHERE id = $1');

export async function loginStillValid(s: Session): Promise<boolean> {
  const row = await validAfterStmt.first(s.sub) as { tokens_valid_after: number | null } | undefined;
  if (!row || typeof s.sid !== 'string' || typeof s.issuedMs !== 'number' || typeof s.exp !== 'number') return false;
  return s.generation === (row.tokens_valid_after ?? 0);
}

export async function registerAuth(app: FastifyInstance): Promise<void> {
  await app.register(fastifyJwt, { secret: env.JWT_SECRET });

  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    if (!await loginStillValid(req.user) || await revoked(req.user)) return reply.code(401).send({ error: 'unauthorized' });
  });

  app.decorate('requireAdmin', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    if (!await loginStillValid(req.user) || await revoked(req.user)) return reply.code(401).send({ error: 'unauthorized' });
    const row = (await db.select({ role: users.role }).from(users).where(eq(users.id, req.user.sub)).limit(1))[0];
    if (row?.role !== 'admin') {
      return reply.code(403).send({ error: 'admin only' });
    }
  });
}
