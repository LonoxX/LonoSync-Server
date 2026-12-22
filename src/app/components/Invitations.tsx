import { useEffect, useId, useState } from 'react';
import { acceptFolderShare, HttpError, SessionExpired, type IncomingFolderShare } from '../api';
import { useVault } from '../context/VaultContext';
import { readIncomingNames } from '../lib/folderName';
import { useOwnPublicKey } from '../lib/trust';
import { SafetyNumber } from './SafetyNumber';
import { Icon } from './Icon';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { errorMessage } from '../lib/errors';
import { t, tx } from '../i18n';

export const PLUGIN_PATH = 'Settings → LonoSync → Shared folders → Manage';

export function Invitations({
  shares,
  names: givenNames,
  ownPub: givenOwnPub,
  onChanged,
  onSessionExpired,
  title = t('inv.title'),
}: {
  shares: IncomingFolderShare[];
  names?: Record<string, string>;
  ownPub?: string | null;
  onChanged: () => void;
  onSessionExpired: () => void;
  title?: string;
}) {
  const { session } = useVault();
  const computedOwnPub = useOwnPublicKey(givenOwnPub === undefined ? session : null);
  const ownPub = givenOwnPub === undefined ? computedOwnPub : givenOwnPub;
  const toast = useToast();
  const titleId = useId();
  const [ownNames, setOwnNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const invites = shares.filter((s) => s.status === 'invited');
  const names = givenNames ?? ownNames;

  useEffect(() => {
    if (givenNames || !session || invites.length === 0) return;
    let alive = true;
    readIncomingNames(session, invites)
      .then((n) => alive && setOwnNames(n))
      .catch((e) => {
        if (alive && e instanceof SessionExpired) onSessionExpired();
      });
    return () => {
      alive = false;
    };
  }, [session, shares, givenNames]);

  if (invites.length === 0) return null;

  const setBusyFor = (id: string, on: boolean) =>
    setBusy((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const accept = async (s: IncomingFolderShare) => {
    setBusyFor(s.shareId, true);
    try {
      await acceptFolderShare(s.shareId);
      toast({
        title: t('inv.accepted'),
        description: t('inv.acceptedHint', { path: PLUGIN_PATH }),
        variant: 'success',
      });
      onChanged();
    } catch (e) {
      if (e instanceof SessionExpired) {
        onSessionExpired();
        return;
      }
      const gone = e instanceof HttpError && (e.status === 404 || e.code === 'not invited');
      toast({
        title: gone ? t('inv.gone') : t('inv.acceptFailed'),
        description: gone ? t('inv.goneHint') : errorMessage(e),
        variant: 'destructive',
      });
      if (gone) onChanged();
    } finally {
      setBusyFor(s.shareId, false);
    }
  };

  return (
    <section aria-labelledby={titleId}>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 id={titleId} className="text-lg font-bold tracking-[-0.01em]">{title}</h2>
        <span className="text-sm text-muted-foreground">{invites.length}</span>
      </div>
      <ul className="divide-y border border-border">
        {invites.map((s) => {
          const name = names[s.shareId];
          const running = busy.has(s.shareId);
          return (
            <li key={s.shareId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <Icon name="pending" className="size-4 text-admin" />
              <span className="min-w-0 flex-1 break-words text-sm">
                {name
                  ? tx('inv.sharesFolder', { owner: <span className="font-semibold">{s.ownerUsername}</span>, name: <span className="font-semibold">{name}</span> })
                  : tx('inv.sharesAFolder', { owner: <span className="font-semibold">{s.ownerUsername}</span> })}
              </span>
              <Button
                size="sm"
                disabled={running}
                onClick={() => void accept(s)}
                aria-label={name ? t('inv.acceptNamed', { name, owner: s.ownerUsername }) : t('inv.acceptFrom', { owner: s.ownerUsername })}
              >
                {running ? t('inv.accepting') : t('inv.accept')}
              </Button>
              <SafetyNumber ownPub={ownPub} pubKey={s.granterPubKey} name={s.ownerUsername} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
