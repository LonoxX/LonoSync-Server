import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Trash2, X } from 'lucide-react';
import {
  listMyFolderShares,
  revokeFolderShareMember,
  deleteFolderShare,
  SessionExpired,
  type MyFolderShare,
} from '../api';
import { decryptJson } from '../crypto';
import { useVault } from '../context/VaultContext';
import { useOwnPublicKey } from '../lib/trust';
import { markMemberRemoved } from '../lib/trustSync';
import { SafetyNumber } from './SafetyNumber';
import { relativeTime } from '../format';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { errorMessage } from '../lib/errors';
import { t } from '../i18n';

interface TitleMeta {
  name: string;
}

export function SharedFolders({ onSessionExpired }: { onSessionExpired?: () => void }) {
  const { session } = useVault();
  const ownPub = useOwnPublicKey(session);
  const [shares, setShares] = useState<MyFolderShare[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      const { shares } = await listMyFolderShares();
      setShares(shares);
    } catch (e) {
      if (e instanceof SessionExpired) onSessionExpired?.();
      else setError(errorMessage(e, t('common.loadFailed')));
    }
  }, [onSessionExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!session || !shares) return;
    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = {};
      for (const s of shares) {
        if (!s.titleBlob) continue;
        try {
          next[s.shareId] = (await decryptJson<TitleMeta>(s.titleBlob, session.metaKey)).name;
        } catch {
        }
      }
      if (!cancelled) setNames(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [session, shares]);

  const revokeMember = async (shareId: string, userId: string) => {
    const ok = await confirm({
      title: t('folders.revokeTitle'),
      description: t('folders.revokeBody'),
      confirmLabel: t('folders.revokeConfirm'),
      variant: 'destructive',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      // Record removal in encrypted trust state first to exclude stale members at rotation.
      if (session) await markMemberRemoved(session, shareId, userId);
      await revokeFolderShareMember(shareId, userId);
      await load();
      toast({ title: t('folders.revoked'), variant: 'success' });
    } catch (e) {
      toast({ title: t('folders.revokeFailed'), description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const removeShare = async (shareId: string) => {
    const ok = await confirm({
      title: t('folders.deleteTitle'),
      description: t('folders.deleteBody'),
      confirmLabel: t('common.delete'),
      variant: 'destructive',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await deleteFolderShare(shareId);
      await load();
      toast({ title: t('folders.deleted'), variant: 'success' });
    } catch (e) {
      toast({ title: t('common.deleteFailed'), description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-lg font-bold tracking-[-0.01em]">{t('folders.title')}</h2>
        {shares && shares.length > 0 && <span className="text-sm text-muted-foreground">{shares.length}</span>}
      </div>
      <div className="border border-border">
        {shares === null ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : shares.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t('folders.empty')}
          </p>
        ) : (
          <ul className="divide-y">
            {shares.map((s) => {
              const members = s.members.filter((m) => m.role !== 'owner');
              return (
                <li key={s.shareId} className="flex items-start gap-3 px-4 py-3">
                  <FolderOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">
                      {names[s.shareId] ?? <span className="text-muted-foreground">{session ? t('folders.unnamed') : t('common.locked')}</span>}
                    </div>
                    {members.length === 0 ? (
                      <div className="text-xs text-muted-foreground">{t('folders.noMembers')}</div>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {members.map((m) => (
                          <span
                            key={m.userId}
                            className="inline-flex items-center gap-1.5 rounded-full bg-muted py-0.5 pl-0.5 pr-1 text-xs"
                          >
                            <span className="grid size-5 place-items-center rounded-full bg-peach text-[0.65rem] font-semibold uppercase text-[hsl(var(--peach-foreground))]">
                              {m.username[0]}
                            </span>
                            {m.username}
                            {m.status === 'invited' && <span className="text-muted-foreground">{t('folders.invited')}</span>}
                            <button
                              type="button"
                              className="grid size-4 place-items-center rounded-full text-muted-foreground hover:text-destructive disabled:opacity-50"
                              title={t('folders.revokeFor', { name: m.username })}
                              aria-label={t('folders.revokeFor', { name: m.username })}
                              disabled={busy}
                              onClick={() => void revokeMember(s.shareId, m.userId)}
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                        {members.map((m) => (
                          <SafetyNumber key={`sn-${m.userId}`} ownPub={ownPub} pubKey={m.pubKey} name={m.username} />
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="hidden shrink-0 pt-0.5 text-xs text-muted-foreground sm:inline">{relativeTime(s.updatedAt)}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="-mt-1 size-8 shrink-0 text-muted-foreground hover:text-destructive"
                    title={t('folders.delete')}
                    aria-label={t('folders.delete')}
                    disabled={busy}
                    onClick={() => void removeShare(s.shareId)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {error && <div className="border-t px-4 py-3 text-sm text-destructive">{error}</div>}
      </div>
    </section>
  );
}
