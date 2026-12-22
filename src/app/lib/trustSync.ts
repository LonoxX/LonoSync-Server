import { emptyTrust, openTrust, sealTrust } from '../../shared/crypto/trustState';
import { getTrust, putTrust } from '../api';
import type { VaultSession } from '../crypto';
import { DisplayError } from './errors';
import { t } from '../i18n';

export async function markMemberRemoved(session: VaultSession, shareId: string, userId: string): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const cur = await getTrust();
    const st = cur.blob ? await openTrust(cur.blob, session.metaKey) : emptyTrust();
    const members = (st.members[shareId] ??= {});
    members[userId] = { pubKey: members[userId]?.pubKey ?? '', at: Date.now(), removed: true };
    if (await putTrust(await sealTrust(st, session.metaKey), cur.rev)) return;
  }
  throw new DisplayError(t('error.trustSave'));
}
