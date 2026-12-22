import { openFolderGrant } from '../../shared/crypto/identity';
import type { IncomingFolderShare } from '../api';
import { decryptJson, type VaultSession } from '../crypto';

export async function readIncomingNames(session: VaultSession, shares: IncomingFolderShare[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const { priv, ownPub } = session;
  if (!priv || !ownPub) return out;
  for (const s of shares) {
    if (!s.nameBlob) continue;
    try {
      const { key: raw } = await openFolderGrant(s.wrappedFolderKey, priv, { shareId: s.shareId, granterPub: s.granterPubKey, recipientPub: ownPub });
      const key = await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
      const data = await decryptJson<{ name?: unknown }>(s.nameBlob, key);
      if (typeof data?.name === 'string' && data.name.trim()) out[s.shareId] = data.name.trim().slice(0, 200);
    } catch {
    }
  }
  return out;
}
