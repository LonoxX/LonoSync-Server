import { isHex64, isSafeId, isShareId } from '../validate';

export const MAX_PAYLOAD = 1024 * 1024;
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

export function validFrame(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case 'auth':
      return typeof m.jwt === 'string' && isSafeId(m.deviceId) &&
        (m.scope == null || isShareId(m.scope)) &&
        [m.deviceLabel, m.hostname, m.platform].every(v => v == null || (typeof v === 'string' && v.length <= 256));
    case 'ping': return true;
    case 'ack': return count(m.seq);
    case 'sync-check': return count(m.lastSeq);
    case 'file-change':
      return (m.op === 'rename' ? isHex64(m.oldPathId) && isHex64(m.newPathId) && m.oldPathId !== m.newPathId :
        (m.op === 'create' || m.op === 'modify' || m.op === 'delete') && isHex64(m.pathId)) &&
        count(m.baseRev) && count(m.size) && (m.mtimeHint == null || count(m.mtimeHint)) &&
        (m.metaBlob == null ? m.op === 'delete' : typeof m.metaBlob === 'string') &&
        Array.isArray(m.chunkIds) && m.chunkIds.length <= 8192 && m.chunkIds.every(isHex64);
    default: return false;
  }
}
