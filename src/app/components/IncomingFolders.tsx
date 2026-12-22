import { useCallback, useEffect, useState } from 'react';
import { listIncomingFolderShares, SessionExpired, type IncomingFolderShare } from '../api';
import { Icon } from './Icon';
import { Skeleton } from '@/components/ui/skeleton';
import { Invitations, PLUGIN_PATH } from './Invitations';
import { useVault } from '../context/VaultContext';
import { readIncomingNames } from '../lib/folderName';
import { useOwnPublicKey } from '../lib/trust';
import { SafetyNumber } from './SafetyNumber';
import { errorMessage } from '../lib/errors';
import { t, tx } from '../i18n';

export function IncomingFolders({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [shares, setShares] = useState<IncomingFolderShare[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const { session } = useVault();
  const ownPub = useOwnPublicKey(session);

  const load = useCallback(() => {
    listIncomingFolderShares()
      .then((r) => setShares(r.shares))
      .catch((e) => {
        if (e instanceof SessionExpired) onSessionExpired();
        else setError(errorMessage(e, t('common.loadError')));
      });
  }, [onSessionExpired]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!session || !shares) return;
    let alive = true;
    readIncomingNames(session, shares)
      .then((n) => alive && setNames(n))
      .catch((e) => {
        if (alive && e instanceof SessionExpired) onSessionExpired();
      });
    return () => {
      alive = false;
    };
  }, [session, shares, onSessionExpired]);
  const accepted = shares?.filter((s) => s.status !== 'invited') ?? null;
  const hasInvites = !!shares && shares.length > (accepted?.length ?? 0);

  return (
    <>
      {shares && (
        <Invitations shares={shares} names={names} ownPub={ownPub} onChanged={load} onSessionExpired={onSessionExpired} title={t('incoming.pending')} />
      )}
      <section className="min-w-0">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-bold tracking-[-0.01em]">{t('incoming.title')}</h2>
          {accepted && accepted.length > 0 && <span className="text-sm text-muted-foreground">{accepted.length}</span>}
        </div>
        <div className="border border-border">
          {shares === null && !error ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-10 w-full" />
            </div>
          ) : error ? (
            <p className="px-4 py-3 text-sm text-destructive">{error}</p>
          ) : accepted && accepted.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              {hasInvites ? t('incoming.noneAccepted') : t('incoming.none')}
            </p>
          ) : (
            <>
              <ul className="divide-y">
                {accepted!.map((s) => (
                  <li key={s.shareId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
                    <Icon name="folder" className="size-4 text-muted-foreground" />
                    <span className="min-w-0 flex-1 break-words text-sm">
                      {names[s.shareId] ? (
                        <>
                          <span className="font-semibold">{names[s.shareId]}</span>
                          <span className="text-muted-foreground">{t('incoming.byOwner', { owner: s.ownerUsername })}</span>
                        </>
                      ) : (
                        tx('incoming.folderOf', { owner: <span className="font-semibold">{s.ownerUsername}</span> })
                      )}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-sm font-medium text-success">
                      <Icon name="synced" className="size-3.5" />
                      {t('incoming.accepted')}
                    </span>
                    <SafetyNumber ownPub={ownPub} pubKey={s.granterPubKey} name={s.ownerUsername} />
                  </li>
                ))}
              </ul>
              <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                {t('incoming.mountHint', { path: PLUGIN_PATH })}
              </p>
            </>
          )}
        </div>
      </section>
    </>
  );
}
