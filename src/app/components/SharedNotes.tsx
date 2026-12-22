import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, FileText, Timer, Trash2 } from 'lucide-react';
import { listMyNoteShares, revokeNoteShare, SessionExpired, setNoteShareLimits, type MyNoteShare } from '../api';
import { decryptJson } from '../crypto';
import { useVault } from '../context/VaultContext';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { errorMessage } from '../lib/errors';
import { limitsText, limitState, type ShareLimits } from '../lib/shareLimits';
import { ShareLimitsDialog } from './ShareLimitsDialog';
import { t } from '../i18n';

interface TitleMeta {
  title: string;
  path: string;
  key?: string;
}

export function SharedNotes({ onSessionExpired }: { onSessionExpired?: () => void }) {
  const { session } = useVault();
  const [shares, setShares] = useState<MyNoteShare[] | null>(null);
  const [meta, setMeta] = useState<Record<string, TitleMeta>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [editing, setEditing] = useState<MyNoteShare | null>(null);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      const { shares } = await listMyNoteShares();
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
      const next: Record<string, TitleMeta> = {};
      for (const s of shares) {
        if (!s.titleBlob) continue;
        try {
          next[s.token] = await decryptJson<TitleMeta>(s.titleBlob, session.metaKey);
        } catch {
        }
      }
      if (!cancelled) setMeta(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [session, shares]);

  const linkFor = (token: string): string | null => {
    const key = meta[token]?.key;
    return key ? `${window.location.origin}/s/${token}#${key}` : null;
  };

  const copy = async (token: string) => {
    const link = linkFor(token);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(token);
      setTimeout(() => setCopied((c) => (c === token ? null : c)), 2000);
    } catch {
      toast({ title: t('notes.copyFailed'), description: link });
    }
  };

  const revoke = async (token: string) => {
    const ok = await confirm({
      title: t('notes.deleteTitle'),
      description: t('notes.deleteBody'),
      confirmLabel: t('common.delete'),
      variant: 'destructive',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await revokeNoteShare(token);
      await load();
      toast({ title: t('notes.deleted'), variant: 'success' });
    } catch (e) {
      toast({ title: t('common.deleteFailed'), description: errorMessage(e), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const saveLimits = async (s: MyNoteShare, limits: ShareLimits): Promise<string | null> => {
    try {
      await setNoteShareLimits(s.token, limits);
    } catch (e) {
      if (e instanceof SessionExpired) {
        setEditing(null);
        onSessionExpired?.();
        return null;
      }
      return errorMessage(e, t('common.saveFailedDot'));
    }
    setEditing(null);
    toast({ title: t('notes.limitsSaved'), variant: 'success' });
    await load();
    return null;
  };

  const now = Date.now();
  return (
    <section className="min-w-0">
      {editing && (
        <ShareLimitsDialog
          title={meta[editing.token]?.title?.replace(/\.md$/i, '') ?? t('notes.note')}
          initial={{ maxViews: editing.maxViews ?? null, expiresAt: editing.expiresAt ?? null }}
          viewCount={editing.viewCount}
          onSave={(limits) => saveLimits(editing, limits)}
          onClose={() => setEditing(null)}
        />
      )}
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-lg font-bold tracking-[-0.01em]">{t('notes.title')}</h2>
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
            {t('notes.empty')}
          </p>
        ) : (
          <ul className="divide-y">
            {shares.map((s) => {
              const m = meta[s.token];
              const link = linkFor(s.token);
              const limits = { maxViews: s.maxViews ?? null, expiresAt: s.expiresAt ?? null, viewCount: s.viewCount };
              const inactive = limitState(limits, now) !== 'active';
              return (
                <li key={s.token} className={'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3' + (inactive ? ' text-muted-foreground' : '')}>
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="truncate text-sm font-medium">
                      {m?.title?.replace(/\.md$/i, '') ?? <span className="text-muted-foreground">{session ? t('notes.untitled') : t('common.locked')}</span>}
                    </div>
                    {link && (
                      <div className="truncate font-mono text-xs text-muted-foreground">{link.replace(/^https?:\/\//, '')}</div>
                    )}
                    <div className={'text-xs ' + (inactive ? 'text-destructive' : 'text-muted-foreground')}>{limitsText(limits, now)}</div>
                  </div>
                  <div className="ml-auto flex shrink-0 items-center gap-0.5">
                  {link && (
                    <>
                      <Button variant="ghost" size="icon" className="size-8 shrink-0" title={t('notes.copy')} aria-label={t('notes.copy')} onClick={() => void copy(s.token)}>
                        {copied === s.token ? <Check className="text-success" /> : <Copy />}
                      </Button>
                      <Button variant="ghost" size="icon" className="size-8 shrink-0" title={t('notes.open')} aria-label={t('notes.openLink')} asChild>
                        <a href={link} target="_blank" rel="noreferrer">
                          <ExternalLink />
                        </a>
                      </Button>
                    </>
                  )}
                  <Button variant="ghost" size="icon" className="size-8 shrink-0" title={t('notes.limits')} aria-label={t('notes.limits')} disabled={busy} onClick={() => setEditing(s)}>
                    <Timer />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                    title={t('notes.delete')}
                    aria-label={t('notes.delete')}
                    disabled={busy}
                    onClick={() => void revoke(s.token)}
                  >
                    <Trash2 />
                  </Button>
                  </div>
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
