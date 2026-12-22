import { fromBase64, toBase64, type Bytes } from '../../shared/encoding';
import type { VaultSession } from '../crypto';

// Algorithm and labels must match the Obsidian plugin byte for byte.

const te = new TextEncoder();
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

async function idkKey(vaultKey: Bytes): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', vaultKey as BufferSource, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: te.encode('obsync:idk:v1') },
    base,
    256,
  );
  return crypto.subtle.importKey('raw', new Uint8Array(bits), { name: 'AES-GCM' }, false, ['decrypt']);
}

function b64urlToBytes(s: string): Bytes {
  return fromBase64(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
}

export async function ownPublicKey(wrappedPrivB64: string, vaultKey: Bytes): Promise<string> {
  const buf = fromBase64(wrappedPrivB64);
  const pkcs8 = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(0, 12) }, await idkKey(vaultKey), buf.subarray(12)),
  );
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, ECDH, true, ['deriveBits']);
  pkcs8.fill(0);
  const jwk = await crypto.subtle.exportKey('jwk', key);
  if (!jwk.x || !jwk.y) throw new Error('identity key without public point');
  const raw = new Uint8Array(65);
  raw[0] = 4;
  raw.set(b64urlToBytes(jwk.x), 1);
  raw.set(b64urlToBytes(jwk.y), 33);
  return toBase64(raw);
}

export async function safetyNumber(pubA: string, pubB: string): Promise<string> {
  const [a, b] = [pubA, pubB].sort();
  const data = new Uint8Array([...te.encode('obsync:safety:v1\0'), ...fromBase64(a), ...fromBase64(b)]);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  const groups: string[] = [];
  for (let i = 0; i < 6; i++) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + h[i * 5 + j];
    groups.push(String(n % 100000).padStart(5, '0'));
  }
  return groups.join(' ');
}

export function useOwnPublicKey(session: VaultSession | null): string | null {
  return session?.ownPub ?? null;
}
