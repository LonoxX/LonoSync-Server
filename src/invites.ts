import { randomBytes } from 'node:crypto';
import { statement, transaction } from './db/client';

export interface Invite {
  code: string;
  maxUses: number;
  uses: number;
  note: string | null;
  createdAt: number;
}

const listStmt = statement('SELECT code, max_uses AS "maxUses", uses, note, created_at AS "createdAt" FROM invites ORDER BY created_at DESC');
const insStmt = statement('INSERT INTO invites (code, max_uses, uses, note, created_at) VALUES ($1, $2, 0, $3, $4) ON CONFLICT DO NOTHING');
const delStmt = statement('DELETE FROM invites WHERE code = $1');
const incStmt = statement('UPDATE invites SET uses = uses + 1 WHERE code = $1 AND (max_uses = 0 OR uses < max_uses)');

export async function listInvites(): Promise<Invite[]> {
  return await listStmt.rows() as Invite[];
}

export async function createInvite(code: string, maxUses: number, note: string | null): Promise<boolean> {
  return (await insStmt.write(code, maxUses, note, Date.now())).changes === 1;
}

export async function deleteInvite(code: string): Promise<void> {
  await delStmt.write(code);
}

export function genCode(): string {
  return randomBytes(9).toString('base64url');
}

const insUserStmt = statement('INSERT INTO users (id, username, auth_hash, auth_version, enc_salt, created_at) VALUES ($1, $2, $3, $4, $5, $6)');
const insCounterStmt = statement('INSERT INTO counters (user_id, seq) VALUES ($1, 0) ON CONFLICT DO NOTHING');

export const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === '23505' || err?.cause?.code === '23505';
};

export async function registerWithInvite(
  code: string,
  user: { id: string; username: string; authHash: string; authVersion: number; encSalt: Buffer | null },
): Promise<'ok' | 'invite' | 'taken'> {
  try {
    return await transaction(async () => {
      if ((await incStmt.write(code)).changes !== 1) return 'invite' as const;
      await insUserStmt.write(user.id, user.username, user.authHash, user.authVersion, user.encSalt, Date.now());
      await insCounterStmt.write(user.id);
      return 'ok' as const;
    })();
  } catch (e) {
    if (isUniqueViolation(e)) return 'taken';
    throw e;
  }
}
