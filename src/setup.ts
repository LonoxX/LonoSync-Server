import { randomBytes, timingSafeEqual } from 'node:crypto';
import { statement, transaction } from './db/client';
import { isUniqueViolation } from './invites';

let setupCode: string | null = null;

const adminExistsStmt = statement("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
const lockStmt = statement("SELECT pg_advisory_xact_lock(hashtextextended('first-admin', 0))");
const insAdminStmt = statement("INSERT INTO users (id, username, auth_hash, auth_version, enc_salt, role, created_at) VALUES ($1, $2, $3, $4, $5, 'admin', $6)");
const insCounterStmt = statement('INSERT INTO counters (user_id, seq) VALUES ($1, 0) ON CONFLICT DO NOTHING');

export async function prepareSetupCode(): Promise<string | null> {
  setupCode = (await adminExistsStmt.first()) ? null : randomBytes(12).toString('base64url');
  return setupCode;
}

export function isSetupCode(token: unknown): boolean {
  if (!setupCode || typeof token !== 'string') return false;
  const given = Buffer.from(token);
  const expected = Buffer.from(setupCode);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function registerFirstAdmin(
  user: { id: string; username: string; authHash: string; authVersion: number; encSalt: Buffer | null },
): Promise<'ok' | 'invite' | 'taken'> {
  try {
    const outcome = await transaction(async () => {
      await lockStmt.first();
      if (await adminExistsStmt.first()) return 'invite' as const;
      await insAdminStmt.write(user.id, user.username, user.authHash, user.authVersion, user.encSalt, Date.now());
      await insCounterStmt.write(user.id);
      return 'ok' as const;
    })();
    setupCode = null;
    return outcome;
  } catch (e) {
    if (isUniqueViolation(e)) return 'taken';
    throw e;
  }
}
