import { disconnect } from '../ws/registry';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { and, isNull, eq, or, sql } from 'drizzle-orm';
import { bind, revokeSession, sessionKey, type Session } from '../auth/sessions';
import { isSafeId } from '../validate';
import { db, statement, transaction } from '../db/client';
import { users } from '../db/schema';
import { hashPassword, verifyPassword } from '../auth/password';
import { AUTH_V2, isAuthKey, isSalt, placeholderSalt } from '../auth/authKey';
import { isUniqueViolation, registerWithInvite } from '../invites';
import { isSetupCode, registerFirstAdmin } from '../setup';
import { env } from '../env';
import type { LoginResponse, RegisterResponse, VaultInfoResponse, RegisterVaultRequest } from '../shared/protocol';

const DUMMY_HASH = await hashPassword(randomUUID());

const USERNAME_RE = /^[\w.-]{3,32}$/;
const USERNAME_ERROR = 'invalid username (letters, digits, . _ - / 3-32 chars)';

async function usernameTaken(username: string, exceptId?: string): Promise<boolean> {
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username})`)
    .limit(1);
  return !!row && row.id !== exceptId;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.password !== undefined || body.currentPassword !== undefined || body.newPassword !== undefined) {
      return reply.code(400).send({ error: 'use authKey credentials' });
    }
    for (const field of ['authKey', 'currentAuthKey', 'newAuthKey']) {
      const value = body[field];
      if (value !== undefined && (typeof value !== 'string' || value.length > 1024)) {
        return reply.code(400).send({ error: 'invalid credentials' });
      }
    }
    for (const value of [body.wrappedKey, body.encCheck]) {
      if (typeof value === 'string' && Buffer.byteLength(value) > 4096) return reply.code(400).send({ error: 'value too long' });
    }
    if (typeof body.deviceId !== 'string' || !body.deviceId.startsWith('web-')) delete body.deviceId;
    if (body.deviceId !== undefined && !isSafeId(body.deviceId)) return reply.code(400).send({ error: 'invalid device' });
  });

  const issue = transaction(async (sub: string, username: string, generation: number | null, device?: string) => {
    const sid = randomUUID();
    const now = Date.now();
    const jwt = app.jwt.sign({ sub, username, generation: generation ?? 0, sid, issuedMs: now }, { expiresIn: env.JWT_TTL });
    if (device) {
      await statement(`INSERT INTO devices(id,user_id,platform,last_seq,last_seen_at,created_at)
        VALUES ($1,$2,$3,0,$4,$4) ON CONFLICT(user_id,id) DO UPDATE SET last_seen_at=$4,
        pending_action=CASE WHEN EXCLUDED.platform='Web' THEN NULL ELSE devices.pending_action END`)
        .write(device, sub, device.startsWith('web-') ? 'Web' : null, now);
    }
    await bind(app.jwt.verify<Session>(jwt), device ?? '');
    return jwt;
  });

  async function previousDevice(s: Session): Promise<string | undefined> {
    const row = await statement('SELECT device_id FROM device_sessions WHERE session_id=$1').first(sessionKey(s));
    return row?.device_id || undefined;
  }

  app.post('/api/logout', { preHandler: [app.authenticate] }, async req => {
    await revokeSession(req.user);
    disconnect({ userId: req.user.sub, session: sessionKey(req.user) });
    return { ok: true };
  });

  app.post('/api/prelogin', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username } = (req.body ?? {}) as Partial<{ username: string }>;
    if (typeof username !== 'string' || !username || username.length > 64) {
      return reply.code(400).send({ error: 'username required' });
    }
    const [row] = await db
      .select({ authVersion: users.authVersion, encSalt: users.encSalt })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    return {
      version: AUTH_V2,
      salt: row?.authVersion === AUTH_V2 && row.encSalt ? Buffer.from(row.encSalt).toString('base64') : placeholderSalt(username),
    };
  });

  app.post('/api/login', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username, authKey } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof username !== 'string' || !username || !isAuthKey(authKey)) {
      return reply.code(400).send({ error: 'username and authKey required' });
    }
    const row = (await db.select().from(users).where(eq(users.username, username)).limit(1))[0];
    const ok = await verifyPassword(authKey, row?.authVersion === AUTH_V2 ? row.authHash : DUMMY_HASH);
    if (row && row.authVersion !== AUTH_V2) return reply.code(409).send({ error: 'old-sign-in' });
    if (!row || !ok) return reply.code(401).send({ error: 'invalid credentials' });
    const jwt = await issue(row.id, row.username, row.tokensValidAfter, (req.body as { deviceId?: string }).deviceId);
    const res: LoginResponse & { authVersion: number } = { jwt, userId: row.id, authVersion: row.authVersion };
    return res;
  });

  app.post('/api/register', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username, authKey, encSalt, token } = (req.body ?? {}) as Partial<{
      username: string;
      authKey: string;
      encSalt: string;
      token: string;
    }>;
    const setup = isSetupCode(token);
    if (!env.REGISTRATION_ENABLED && !setup) {
      return reply.code(403).send({ error: 'registration is disabled on this server' });
    }
    if (typeof username !== 'string' || !username) return reply.code(400).send({ error: 'username and authKey required' });
    if (token !== undefined && typeof token !== 'string') return reply.code(400).send({ error: 'invalid or exhausted invite code' });
    if (username.length < 3) return reply.code(400).send({ error: 'username too short (min 3 chars)' });
    if (!USERNAME_RE.test(username)) return reply.code(400).send({ error: USERNAME_ERROR });
    if (!isAuthKey(authKey) || !isSalt(encSalt)) return reply.code(400).send({ error: 'authKey and encSalt required' });

    if (await usernameTaken(username)) {
      return reply.code(409).send({ error: 'username already taken' });
    }

    if (!token) return reply.code(403).send({ error: 'invalid or exhausted invite code' });
    const id = randomUUID();
    const account = {
      id,
      username,
      authHash: await hashPassword(authKey),
      authVersion: AUTH_V2,
      encSalt: Buffer.from(encSalt, 'base64'),
    };
    const outcome = setup ? await registerFirstAdmin(account) : await registerWithInvite(token, account);
    if (outcome === 'invite') return reply.code(403).send({ error: 'invalid or exhausted invite code' });
    if (outcome === 'taken') return reply.code(409).send({ error: 'username already taken' });

    const jwt = await issue(id, username, null, (req.body as { deviceId?: string }).deviceId);
    const res: RegisterResponse & { authVersion: number } = { jwt, userId: id, authVersion: AUTH_V2 };
    return reply.code(201).send(res);
  });

  app.post('/api/change-password', { preHandler: [app.authenticate], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = (req.body ?? {}) as Partial<{
      currentAuthKey: unknown;
      newAuthKey: unknown;
      encSalt: unknown;
      wrappedKey: unknown;
    }>;
    if (!isSalt(b.encSalt) || typeof b.wrappedKey !== 'string' || !b.wrappedKey) {
      return reply.code(400).send({ error: 'encSalt and wrappedKey required' });
    }
    const row = (await db.select().from(users).where(eq(users.id, req.user.sub)).limit(1))[0];
    if (!row) return reply.code(404).send({ error: 'user not found' });
    if (row.authVersion !== AUTH_V2) return reply.code(409).send({ error: 'old-sign-in' });
    if (!isAuthKey(b.currentAuthKey) || !isAuthKey(b.newAuthKey)) {
      return reply.code(400).send({ error: 'currentAuthKey and newAuthKey required' });
    }
    if (!(await verifyPassword(b.currentAuthKey, row.authHash))) {
      return reply.code(403).send({ error: 'current authKey is wrong' });
    }
    const generation = Math.max(Date.now(), (row.tokensValidAfter ?? 0) + 1);
    const changed = await db.update(users)
      .set({
        authHash: await hashPassword(b.newAuthKey),
        encSalt: Buffer.from(b.encSalt, 'base64'),
        wrappedKey: Buffer.from(b.wrappedKey, 'base64'),
        tokensValidAfter: generation,
      })
      .where(
        and(
          eq(users.id, row.id),
          eq(users.authVersion, row.authVersion),
          eq(users.authHash, row.authHash),
          row.wrappedKey ? eq(users.wrappedKey, row.wrappedKey) : isNull(users.wrappedKey),
        ),
      )
      .returning({ id: users.id });
    if (changed.length !== 1) return reply.code(409).send({ error: 'account changed meanwhile, try again' });
    disconnect({ userId: row.id });
    const jwt = await issue(row.id, row.username, generation, await previousDevice(req.user));
    return { ok: true, jwt, authVersion: AUTH_V2 };
  });

  app.post('/api/change-username', { preHandler: [app.authenticate], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { username } = (req.body ?? {}) as Partial<{ username: string }>;
    if (typeof username !== 'string' || username.length < 3) return reply.code(400).send({ error: 'username too short (min 3 chars)' });
    if (!USERNAME_RE.test(username)) return reply.code(400).send({ error: USERNAME_ERROR });
    if (await usernameTaken(username, req.user.sub)) return reply.code(409).send({ error: 'username already taken' });
    try {
      await db.update(users).set({ username }).where(eq(users.id, req.user.sub)).execute();
    } catch (e) {
      if (isUniqueViolation(e)) return reply.code(409).send({ error: 'username already taken' });
      throw e;
    }
    return { ok: true, username };
  });

  app.get('/api/me', { preHandler: [app.authenticate] }, async (req) => {
    const [row] = await db
      .select({ username: users.username, role: users.role })
      .from(users)
      .where(eq(users.id, req.user.sub))
      .limit(1);
    return { username: row?.username ?? '', role: row?.role ?? 'user' };
  });

  app.get('/api/vault-info', { preHandler: [app.authenticate] }, async (req): Promise<VaultInfoResponse & { authVersion: number }> => {
    const row = (await db.select().from(users).where(eq(users.id, req.user.sub)).limit(1))[0];
    return {
      authVersion: row?.authVersion ?? AUTH_V2,
      encSalt: row?.encSalt ? Buffer.from(row.encSalt).toString('base64') : null,
      encCheck: row?.encCheck ? Buffer.from(row.encCheck).toString('base64') : null,
      wrappedKey: row?.wrappedKey ? Buffer.from(row.wrappedKey).toString('base64') : null,
    };
  });

  app.post('/api/register-vault', { preHandler: [app.authenticate] }, async (req, reply) => {
    const { encSalt, encCheck, wrappedKey } = (req.body ?? {}) as Partial<RegisterVaultRequest>;
    if (!isSalt(encSalt) || typeof encCheck !== 'string' || !encCheck || typeof wrappedKey !== 'string' || !wrappedKey) {
      return reply.code(400).send({ error: 'encSalt, encCheck and wrappedKey required' });
    }
    const salt = Buffer.from(encSalt, 'base64');
    // CAS on empty wrappedKey and matching salt guards against concurrent vault registrations.
    const updated = await db.update(users)
      .set({
        encSalt: salt,
        encCheck: Buffer.from(encCheck, 'base64'),
        wrappedKey: Buffer.from(wrappedKey, 'base64'),
      })
      .where(and(eq(users.id, req.user.sub), isNull(users.wrappedKey), or(isNull(users.encSalt), eq(users.encSalt, salt))))
      .returning({ id: users.id });
    if (!updated.length) {
      const [row] = await db.select({ id: users.id, wrappedKey: users.wrappedKey }).from(users).where(eq(users.id, req.user.sub));
      if (!row) return reply.code(404).send({ error: 'user not found' });
      if (row.wrappedKey) return reply.code(409).send({ error: 'vault already registered' });
      return reply.code(409).send({ error: 'salt does not match the stored one' });
    }
    return { ok: true };
  });
}
