import { createHmac } from 'node:crypto';
import { env } from '../env';

export const AUTH_V2 = 2;

const AUTH_KEY_BYTES = 32;
const SALT_BYTES = 16;

// Canonical padded base64 gives each key one hashable spelling.
function decodedLength(b64: unknown): number {
  if (typeof b64 !== 'string' || b64.length > 64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return -1;
  const buf = Buffer.from(b64, 'base64');
  return buf.toString('base64') === b64 ? buf.length : -1;
}

export const isAuthKey = (b64: unknown): b64 is string => decodedLength(b64) === AUTH_KEY_BYTES;

export const isSalt = (b64: unknown): b64 is string => decodedLength(b64) === SALT_BYTES;

// Stable per-name HMAC salts hide account existence at prelogin.
export function placeholderSalt(username: string): string {
  return createHmac('sha256', env.JWT_SECRET)
    .update('obsync:prelogin:v1\0' + username)
    .digest()
    .subarray(0, SALT_BYTES)
    .toString('base64');
}
