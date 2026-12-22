import type { UsageResponse, DevicesResponse, VaultInfoResponse } from '../shared/protocol';
import { clearVaultKey } from './lib/vault/keyStore';
import { DisplayError, serverText, statusText } from './lib/errors';
import { t } from './i18n';

const TOKEN_KEY = 'lonosync_jwt';

export const getToken = (): string | null => localStorage.getItem(TOKEN_KEY);
const setToken = (t: string): void => localStorage.setItem(TOKEN_KEY, t);
const clearToken = (): void => {
  localStorage.removeItem(TOKEN_KEY);
  clearVaultKey();
};

function webDeviceId(): string {
  const id = localStorage.getItem('lonosync_web_device') ?? 'web-' + crypto.randomUUID();
  localStorage.setItem('lonosync_web_device', id);
  return id;
}

export async function logoutSession(): Promise<void> {
  try {
    await request('/api/logout', { method: 'POST', signal: AbortSignal.timeout(5000) });
  } catch {
  } finally {
    clearToken();
  }
}

export class SessionExpired extends DisplayError {}

export class HttpError extends DisplayError {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function fetchOrFail(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new DisplayError(t('error.connection'));
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function storageFetch(path: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetchOrFail(path, init);
    if (response.status !== 409 || !['PUT', 'DELETE', 'POST'].includes(init.method ?? '') ||
        !/^\/api\/(shares\/note|folder-shares)\//.test(path)) return response;
    const body = await response.clone().json().catch(() => null);
    if (body?.error !== 'storage busy') return response;
    if (attempt === 2) throw new DisplayError(t('error.server.busy'));
    await new Promise(resolve => setTimeout(resolve, 150 * 2 ** attempt));
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const hasBody = init?.body != null;
  const res = await storageFetch(path, {
    ...init,
    headers: {
      ...(hasBody ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    clearToken();
    throw new SessionExpired(t('error.sessionExpired'));
  }
  const text = await res.text();
  const data = text ? parseJson(text) : {};
  if (!res.ok) {
    const failure = (data ?? {}) as { message?: string; error?: string };
    const code = res.status === 413 && failure.message === 'quota-exceeded' ? 'quota-exceeded' : failure.error;
    throw new HttpError(serverText(code, res.status), res.status, code);
  }
  if (data === undefined) throw new DisplayError(t('error.unexpected'));
  return data as T;
}

export function prelogin(username: string): Promise<{ version: number; salt: string | null }> {
  return request('/api/prelogin', { method: 'POST', body: JSON.stringify({ username }) });
}

export async function login(username: string, authKey: string): Promise<void> {
  const { jwt } = await request<{ jwt: string }>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username, authKey, deviceId: webDeviceId() }),
  });
  setToken(jwt);
}

export async function register(username: string, authKey: string, encSalt: string, token?: string): Promise<void> {
  const { jwt } = await request<{ jwt: string }>('/api/register', {
    method: 'POST',
    body: JSON.stringify({ username, authKey, encSalt, token, deviceId: webDeviceId() }),
  });
  setToken(jwt);
}

export function getUsage(): Promise<UsageResponse> {
  return request<UsageResponse>('/api/usage');
}

export function getDevices(): Promise<DevicesResponse> {
  return request<DevicesResponse>('/api/devices');
}

export async function logoutDevice(id: string): Promise<void> {
  await request(`/api/devices/${encodeURIComponent(id)}/logout`, { method: 'POST' });
}

export async function wipeDevice(id: string): Promise<void> {
  await request(`/api/devices/${encodeURIComponent(id)}/wipe`, { method: 'POST' });
}

export async function removeDevice(id: string): Promise<void> {
  await request(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function getVaultInfo(): Promise<VaultInfoResponse> {
  return request<VaultInfoResponse>('/api/vault-info');
}

export async function changePassword(body: {
  currentAuthKey: string;
  newAuthKey: string;
  encSalt: string;
  wrappedKey: string;
}): Promise<void> {
  const res = await request<{ ok: true; jwt?: string }>('/api/change-password', { method: 'POST', body: JSON.stringify(body) });
  if (res.jwt) setToken(res.jwt);
}

export async function changeUsername(username: string): Promise<void> {
  await request('/api/change-username', { method: 'POST', body: JSON.stringify({ username }) });
}

export function getGlobalExclusions(): Promise<{ blob: string | null; rev: number }> {
  return request<{ blob: string | null; rev: number }>('/api/settings/global-exclusions');
}

export interface NoteShareResponse {
  cipher: string;
  createdAt: number;
  updatedAt: number;
}

export async function getPublicNoteShare(token: string): Promise<NoteShareResponse> {
  const res = await fetchOrFail(`/api/shares/note/${encodeURIComponent(token)}`);
  if (res.status === 404) throw new DisplayError(t('share.linkGone'));
  if (res.status === 410) {
    const code = (parseJson(await res.text()) as { error?: unknown } | null)?.error;
    throw new DisplayError(serverText(typeof code === 'string' ? code : 'share expired', 410));
  }
  if (!res.ok) throw new HttpError(statusText(res.status), res.status);
  const data = parseJson(await res.text());
  if (!data) throw new DisplayError(t('error.unexpected'));
  return data as NoteShareResponse;
}

export async function getPublicNoteShareMedia(token: string, partId: string, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetchOrFail(`/api/shares/note/${encodeURIComponent(token)}/media/${encodeURIComponent(partId)}`, { signal });
  if (res.status === 410) throw new DisplayError(serverText('share expired', 410));
  if (!res.ok) throw new HttpError(statusText(res.status), res.status);
  return new Uint8Array(await res.arrayBuffer());
}

export interface MyNoteShare {
  token: string;
  titleBlob: string | null;
  viewCount: number;
  maxViews?: number | null;
  expiresAt?: number | null;
  createdAt: number;
  updatedAt: number;
}
export async function setNoteShareLimits(token: string, limits: { maxViews: number | null; expiresAt: number | null }): Promise<void> {
  await request(`/api/shares/note/${encodeURIComponent(token)}/limits`, { method: 'PATCH', body: JSON.stringify(limits) });
}
export function listMyNoteShares(): Promise<{ shares: MyNoteShare[] }> {
  return request<{ shares: MyNoteShare[] }>('/api/shares/notes');
}
export async function revokeNoteShare(token: string): Promise<void> {
  await request(`/api/shares/note/${encodeURIComponent(token)}`, { method: 'DELETE' });
}

interface FolderShareMember {
  userId: string;
  username: string;
  role: string;
  status: string;
  pubKey?: string | null;
}
export interface MyFolderShare {
  shareId: string;
  titleBlob: string | null;
  nameBlob: string | null;
  ownerPathBlob: string | null;
  role: string;
  wrappedFolderKey: string | null;
  granterPubKey: string | null;
  createdAt: number;
  updatedAt: number;
  members: FolderShareMember[];
}
export function listMyFolderShares(): Promise<{ shares: MyFolderShare[] }> {
  return request<{ shares: MyFolderShare[] }>('/api/folder-shares/mine');
}

export interface IncomingFolderShare {
  shareId: string;
  ownerId: string;
  ownerUsername: string;
  role: string;
  status: string;
  wrappedFolderKey: string;
  granterPubKey: string;
  keyEpoch: number;
  nameBlob: string | null;
}
export function listIncomingFolderShares(): Promise<{ shares: IncomingFolderShare[] }> {
  return request<{ shares: IncomingFolderShare[] }>('/api/folder-shares/incoming');
}
export async function acceptFolderShare(shareId: string): Promise<void> {
  await request(`/api/folder-shares/${encodeURIComponent(shareId)}/accept`, { method: 'POST' });
}
export async function revokeFolderShareMember(shareId: string, userId: string): Promise<void> {
  await request(`/api/folder-shares/${encodeURIComponent(shareId)}/members/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}
export async function deleteFolderShare(shareId: string): Promise<void> {
  await request(`/api/folder-shares/${encodeURIComponent(shareId)}`, { method: 'DELETE' });
}

export function getTrust(): Promise<{ blob: string | null; rev: number }> {
  return request<{ blob: string | null; rev: number }>('/api/settings/trust');
}
export async function putTrust(blob: string, rev: number): Promise<boolean> {
  try {
    await request('/api/settings/trust', { method: 'PUT', body: JSON.stringify({ blob, rev }) });
    return true;
  } catch (e) {
    if (e instanceof HttpError && e.code === 'trust state changed') return false;
    throw e;
  }
}

export async function putGlobalExclusions(blob: string): Promise<void> {
  await request('/api/settings/global-exclusions', { method: 'PUT', body: JSON.stringify({ blob }) });
}

export function getKeypair(): Promise<{ pubKey: string | null; wrappedPrivKey: string | null }> {
  return request<{ pubKey: string | null; wrappedPrivKey: string | null }>('/api/keypair');
}

export type Role = 'user' | 'premium' | 'admin';

export interface Me {
  username: string;
  role: Role;
}
export function getMe(): Promise<Me> {
  return request<Me>('/api/me');
}

export interface AdminUser {
  id: string;
  username: string;
  role: Role;
  quotaBytes: number | null;
  effectiveQuota: number;
  createdAt: number;
  usedBytes: number;
  metaBytes: number;
  quotaGraceBytes: number;
  quotaGraceUntil: number | null;
  fileCount: number;
  deviceCount: number;
}
export function adminListUsers(): Promise<{ users: AdminUser[] }> {
  return request<{ users: AdminUser[] }>('/api/admin/users');
}
export async function adminUpdateUser(
  id: string,
  patch: { grace?: 'extend' | 'remove'; role?: Role; quotaBytes?: number | null },
): Promise<void> {
  await request(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export interface AdminSettings {
  defaultQuotaUser: number;
  defaultQuotaPremium: number;
}
export function adminGetSettings(): Promise<AdminSettings> {
  return request<AdminSettings>('/api/admin/settings');
}
export function adminUpdateSettings(patch: Partial<AdminSettings>): Promise<AdminSettings> {
  return request<AdminSettings>('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(patch) });
}

export interface Invite {
  code: string;
  maxUses: number;
  uses: number;
  note: string | null;
  createdAt: number;
}
export function adminListInvites(): Promise<{ invites: Invite[] }> {
  return request<{ invites: Invite[] }>('/api/admin/invites');
}
export function adminCreateInvite(input: { code?: string; maxUses: number; note?: string }): Promise<Invite> {
  return request<Invite>('/api/admin/invites', { method: 'POST', body: JSON.stringify(input) });
}
export async function adminDeleteInvite(code: string): Promise<void> {
  await request(`/api/admin/invites/${encodeURIComponent(code)}`, { method: 'DELETE' });
}
