import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { getGlobalExclusions, putGlobalExclusions, SessionExpired } from '../api';
import { encryptJson, decryptJson } from '../crypto';
import { useVault } from '../context/VaultContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '../lib/errors';
import { t, tx } from '../i18n';

export function GlobalExclusions({ onSessionExpired }: { onSessionExpired?: () => void }) {
  const { session } = useVault();
  const [folders, setFolders] = useState<string[] | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!session) {
      setFolders(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const { blob } = await getGlobalExclusions();
        const f = blob ? (await decryptJson<{ folders: string[] }>(blob, session.metaKey)).folders : [];
        if (!cancelled) setFolders(f);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof SessionExpired) onSessionExpired?.();
        else setError(errorMessage(e, t('common.loadFailed')));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, onSessionExpired]);

  const save = async (next: string[]) => {
    if (!session) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await putGlobalExclusions(await encryptJson({ folders: next }, session.metaKey));
      setFolders(next);
      setSaved(true);
    } catch (e) {
      if (e instanceof SessionExpired) onSessionExpired?.();
      else setError(errorMessage(e, t('common.saveFailed')));
    } finally {
      setBusy(false);
    }
  };

  const add = () => {
    const f = draft.trim().replace(/\/+$/, '');
    if (f && folders && !folders.includes(f)) {
      void save([...folders, f]);
      setDraft('');
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('excl.title')}</CardTitle>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {tx('excl.hint', { none: <strong className="font-medium text-foreground">{t('excl.none')}</strong> })}
        </p>
      </CardHeader>
      <CardContent>
        {!session ? (
          <p className="text-sm text-muted-foreground">{t('common.unlockFirst')}</p>
        ) : folders === null ? (
          <div className="py-2 text-sm text-muted-foreground">{t('common.loading')}</div>
        ) : (
          <>
            {folders.length === 0 ? (
              <div className="py-2 text-sm text-muted-foreground">{t('excl.empty')}</div>
            ) : (
              <ul className="mb-3 divide-y divide-border">
                {folders.map((f) => (
                  <li key={f} className="flex items-center justify-between gap-2 py-2 font-mono text-sm">
                    <span className="truncate">{f}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      title={t('excl.remove', { folder: f })}
                      aria-label={t('excl.remove', { folder: f })}
                      disabled={busy}
                      onClick={() => void save(folders.filter((x) => x !== f))}
                    >
                      <X className="size-3.5!" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <Input
                type="text"
                className="font-mono"
                aria-label={t('excl.path')}
                placeholder={t('excl.placeholder')}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
              />
              <Button type="button" variant="secondary" onClick={add} disabled={busy || !draft.trim()}>
                {t('common.add')}
              </Button>
            </div>
            {saved && <div className="mt-3 text-sm text-success">{t('common.saved')}</div>}
          </>
        )}
        {error && <div className="mt-3 text-sm text-destructive">{error}</div>}
      </CardContent>
    </Card>
  );
}
