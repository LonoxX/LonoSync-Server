import { argon2id } from 'hash-wasm';
import { ARGON2, ENC_CHECK_PLAINTEXT, HKDF_INFO } from '../shared/constants';
import { toBase64, fromBase64, type Bytes } from '../shared/encoding';
import { unwrapPrivateKey } from '../shared/crypto/identity';
import { ownPublicKey } from './lib/trust';
import { DisplayError } from './lib/errors';
import { t } from './i18n';

const te = new TextEncoder();
const td = new TextDecoder();

async function deriveMaster(passphrase: string, salt: Bytes): Promise<Bytes> {
  return (await argon2id({
    password: passphrase,
    salt,
    iterations: ARGON2.iterations,
    parallelism: ARGON2.parallelism,
    memorySize: ARGON2.memorySizeKiB,
    hashLength: ARGON2.hashLength,
    outputType: 'binary',
  })) as Bytes;
}

async function hkdf(master: Bytes, info: string, len = 32): Promise<Bytes> {
  const base = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode(info) },
    base,
    len * 8,
  );
  return new Uint8Array(bits);
}

// The login HKDF label must match the plugin byte for byte.
const AUTH_INFO = 'obsync:auth:v1';

export async function deriveLoginMaster(password: string, saltB64: string): Promise<Bytes> {
  return deriveMaster(password, fromBase64(saltB64));
}

export async function authKeyFromMaster(master: Bytes): Promise<string> {
  return toBase64(await hkdf(master, AUTH_INFO));
}

export async function verifyEncCheck(encCheckB64: string, metaKey: CryptoKey): Promise<boolean> {
  try {
    const buf = fromBase64(encCheckB64);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, metaKey, buf.subarray(12));
    return td.decode(pt) === ENC_CHECK_PLAINTEXT;
  } catch {
    return false;
  }
}

export function newSalt(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(16)));
}

// Keep session keys non-extractable and discard the raw vault key.
export interface VaultSession {
  metaKey: CryptoKey;
  priv: CryptoKey | null;
  ownPub: string | null;
}

export async function unwrapVaultKey(master: Bytes, wrappedKeyB64: string): Promise<Bytes> {
  const wrapRaw = await hkdf(master, HKDF_INFO.wrap);
  const wrappingKey = await crypto.subtle.importKey('raw', wrapRaw, { name: 'AES-GCM' }, false, ['decrypt']);
  const wbuf = fromBase64(wrappedKeyB64);
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wbuf.subarray(0, 12) }, wrappingKey, wbuf.subarray(12)),
  ) as Bytes;
}

export async function metaKeyFromVaultKey(vaultKey: Bytes): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', await hkdf(vaultKey, HKDF_INFO.meta), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function sessionFromVaultKey(vaultKey: Bytes, wrappedPrivKey: string | null): Promise<VaultSession> {
  try {
    const metaKey = await metaKeyFromVaultKey(vaultKey);
    if (!wrappedPrivKey) return { metaKey, priv: null, ownPub: null };
    const priv = await unwrapPrivateKey(wrappedPrivKey, vaultKey);
    const ownPub = await ownPublicKey(wrappedPrivKey, vaultKey);
    return { metaKey, priv, ownPub };
  } finally {
    vaultKey.fill(0);
  }
}

export async function rewrapVaultKey(
  vaultKey: Bytes,
  newPassword: string,
): Promise<{ encSalt: string; wrappedKey: string; authKey: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const master = await deriveMaster(newPassword, salt);
  const wrapRaw = await hkdf(master, HKDF_INFO.wrap);
  const wrappingKey = await crypto.subtle.importKey('raw', wrapRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrappingKey, vaultKey));
  const wrapped = new Uint8Array(12 + ct.byteLength);
  wrapped.set(iv, 0);
  wrapped.set(ct, 12);

  // Verify before upload to prevent permanent lockout from a broken wrappedKey.
  const back = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: wrapped.subarray(0, 12) }, wrappingKey, wrapped.subarray(12)),
  );
  if (back.length !== vaultKey.length || !back.every((v, i) => v === vaultKey[i])) {
    throw new DisplayError(t('error.rewrapSelfTest'));
  }
  return { encSalt: toBase64(salt), wrappedKey: toBase64(wrapped), authKey: await authKeyFromMaster(master) };
}

export async function encryptJson(obj: unknown, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, te.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(ct, 12);
  return toBase64(out);
}

export async function decryptJson<T>(b64: string, key: CryptoKey): Promise<T> {
  const buf = fromBase64(b64);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, key, buf.subarray(12));
  return JSON.parse(td.decode(pt)) as T;
}

function fromBase64url(s: string): Bytes {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return fromBase64(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

export function toBase64url(bytes: Bytes): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Check ciphertext SHA-256 against the part ID to prevent server-side swaps.
export async function decryptShareMediaPart(part: Uint8Array<ArrayBuffer>, rawKeyB64url: string, id: string): Promise<Uint8Array<ArrayBuffer>> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', part));
  if (Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') !== id) throw new Error('media part does not match its id');
  const key = await crypto.subtle.importKey('raw', fromBase64url(rawKeyB64url), { name: 'AES-GCM' }, false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: part.subarray(0, 12) }, key, part.subarray(12)));
}

export async function decryptShare<T>(cipherB64: string, rawKeyB64url: string): Promise<T> {
  const rawKey = fromBase64url(rawKeyB64url);
  const key = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const buf = fromBase64(cipherB64);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, key, buf.subarray(12));
  return JSON.parse(td.decode(pt)) as T;
}
