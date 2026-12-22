import { statement } from './db/client';
import { env } from './env';

export type Role = 'user' | 'premium' | 'admin';
export const ROLES: Role[] = ['user', 'premium', 'admin'];
export const isRole = (v: unknown): v is Role => typeof v === 'string' && (ROLES as string[]).includes(v);

const getSetting = statement('SELECT value FROM server_settings WHERE key = $1');
const setSetting = statement('INSERT INTO server_settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
const seedStmt = statement('INSERT INTO server_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING');

async function num(key: string, fallback: number): Promise<number> {
  const row = await getSetting.first(key) as { value: string } | undefined;
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export async function seedSettings(): Promise<void> {
  await seedStmt.write('default_quota_user', String(env.STORAGE_QUOTA_BYTES));
  await seedStmt.write('default_quota_premium', String(env.PREMIUM_QUOTA_BYTES));
}

export async function tierDefaults(): Promise<{ defaultQuotaUser: number; defaultQuotaPremium: number }> {
  return {
    defaultQuotaUser: await num('default_quota_user', env.STORAGE_QUOTA_BYTES),
    defaultQuotaPremium: await num('default_quota_premium', env.PREMIUM_QUOTA_BYTES),
  };
}

export async function setTierDefaults(p: { defaultQuotaUser?: number; defaultQuotaPremium?: number }): Promise<void> {
  if (p.defaultQuotaUser != null) await setSetting.write('default_quota_user', String(Math.max(0, Math.trunc(p.defaultQuotaUser))));
  if (p.defaultQuotaPremium != null) await setSetting.write('default_quota_premium', String(Math.max(0, Math.trunc(p.defaultQuotaPremium))));
}

export async function effectiveQuota(role: string, quotaBytes: number | null | undefined): Promise<number> {
  if (quotaBytes != null) return quotaBytes;
  if (role === 'admin') return 0;
  const d = await tierDefaults();
  return role === 'premium' ? d.defaultQuotaPremium : d.defaultQuotaUser;
}

const ownerUsedStmt = statement('SELECT content_bytes + meta_bytes AS used FROM account_usage WHERE id = $1');
const shareOwnerStmt = statement('SELECT owner_id FROM folder_shares WHERE share_id = $1');

export async function ownerUsedBytes(ownerId: string): Promise<number> {
  return (await ownerUsedStmt.first(ownerId))?.used ?? 0;
}

export async function shareOwnerId(shareId: string): Promise<string | null> {
  return (await shareOwnerStmt.first(shareId) as { owner_id: string } | undefined)?.owner_id ?? null;
}

export class QuotaExceeded extends Error {
  readonly statusCode = 413;
  constructor() { super('quota-exceeded'); }
}

export async function lockQuota(owner: string): Promise<number> {
  const limit = await lockQuotaIfPresent(owner);
  if (limit == null) throw new Error('Missing quota owner');
  return limit;
}

export async function lockQuotaIfPresent(owner: string): Promise<number | null> {
  const row = await statement('SELECT role, quota_bytes, quota_grace_bytes, quota_grace_until FROM users WHERE id=$1 FOR UPDATE').first(owner);
  if (!row) return null;
  const limit = await effectiveQuota(row.role, row.quota_bytes);
  return limit && row.quota_grace_until != null && row.quota_grace_until > Date.now() ? limit + row.quota_grace_bytes : limit;
}

export async function quotaCheck(owner: string, allowReduction = false) {
  const limit = await lockQuota(owner);
  const before = limit && allowReduction ? await ownerUsedBytes(owner) : 0;
  return async () => {
    if (limit && await ownerUsedBytes(owner) > Math.max(limit, before)) throw new QuotaExceeded();
  };
}
