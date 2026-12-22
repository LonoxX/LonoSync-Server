import { useEffect, useState, type FormEvent } from 'react';
import { getUsage, getVaultInfo, changePassword, changeUsername, SessionExpired } from '../api';
import type { UsageResponse } from '../../shared/protocol';
import { authKeyFromMaster, deriveLoginMaster, rewrapVaultKey, unwrapVaultKey } from '../crypto';
import { useVault } from '../context/VaultContext';
import { UnlockGate } from '../components/UnlockGate';
import { GlobalExclusions } from '../components/GlobalExclusions';
import { PageHeader } from '../components/PageHeader';
import { formatDate, humanBytesStr } from '../format';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast';
import { errorMessage, DisplayError } from '../lib/errors';
import { LANGS, setLang, storedLang, t, useLang, type Lang } from '../i18n';

export function Settings({ onLogout }: { onLogout: () => void }) {
  const [data, setData] = useState<UsageResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getUsage()
      .then(setData)
      .catch((e) => {
        if (e instanceof SessionExpired) onLogout();
        else setError(errorMessage(e, t('common.loadError')));
      });
  }, [onLogout]);

  return (
    <div>
      <PageHeader
        icon="settings"
        title={t('nav.settings')}
        subtitle={t('settings.subtitle')}
      />

      <UnlockGate compact />

      {error && (
        <div className="mb-5 border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="flex flex-col">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('settings.account')}</CardTitle>
          </CardHeader>
          <CardContent>
            {data ? (
              <dl className="flex flex-col">
                <Row label={t('settings.username')} value={data.username} />
                <Row label={t('settings.created')} value={formatDate(data.createdAt)} />
                <Row
                  label={t('settings.quota')}
                  value={data.quotaBytes > 0 ? humanBytesStr(data.quotaBytes) : t('common.noLimit')}
                />
              </dl>
            ) : (
              <div className="space-y-3 py-1">
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-full" />
                <Skeleton className="h-5 w-3/4" />
              </div>
            )}
          </CardContent>
        </Card>

        <LanguageCard />

        <UsernameCard current={data?.username ?? null} onChanged={() => window.location.reload()} onLogout={onLogout} />

        <PasswordCard onLogout={onLogout} />

        <GlobalExclusions onSessionExpired={onLogout} />
      </div>
    </div>
  );
}

function UsernameCard({ current, onChanged, onLogout }: { current: string | null; onChanged: () => void; onLogout: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = name.trim();
    if (!v) return;
    setBusy(true);
    try {
      await changeUsername(v);
      toast({ title: t('username.changed', { name: v }), description: t('username.changedHint'), variant: 'success' });
      setName('');
      onChanged();
    } catch (err) {
      if (err instanceof SessionExpired) onLogout();
      else toast({ title: t('common.changeFailed'), description: errorMessage(err), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('username.title')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('username.hint')}</p>
      </CardHeader>
      <CardContent>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => void submit(e)}>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-username">{t('username.new')}</Label>
            <Input
              id="new-username"
              className="w-56"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={current ?? ''}
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={3}
              maxLength={32}
            />
          </div>
          <Button type="submit" disabled={busy || name.trim().length < 3}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PasswordCard({ onLogout }: { onLogout: () => void }) {
  const { session } = useVault();
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!session) return;
    if (next.length < 8) {
      setError(t('password.tooShort'));
      return;
    }
    if (next !== next2) {
      setError(t('password.mismatch'));
      return;
    }
    setBusy(true);
    try {
      const info = await getVaultInfo();
      if (!info.encSalt || !info.wrappedKey) throw new DisplayError(t('password.noVault'));
      const master = await deriveLoginMaster(cur, info.encSalt);
      let vaultKey;
      let currentAuthKey: string;
      try {
        vaultKey = await unwrapVaultKey(master, info.wrappedKey).catch(() => {
          throw new DisplayError(t('error.server.wrongPassword'));
        });
        currentAuthKey = await authKeyFromMaster(master);
      } finally {
        master.fill(0);
      }
      let rewrapped;
      try {
        rewrapped = await rewrapVaultKey(vaultKey, next);
      } finally {
        vaultKey.fill(0);
      }
      const { encSalt, wrappedKey, authKey } = rewrapped;
      await changePassword({ currentAuthKey, newAuthKey: authKey, encSalt, wrappedKey });
      toast({
        title: t('password.changed'),
        description: t('password.changedHint'),
        variant: 'success',
      });
      setCur('');
      setNext('');
      setNext2('');
    } catch (err) {
      if (err instanceof SessionExpired) onLogout();
      else setError(errorMessage(err, t('password.failed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('password.title')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('password.hint')}</p>
      </CardHeader>
      <CardContent>
        {!session ? (
          <p className="text-sm text-muted-foreground">{t('common.unlockFirst')}</p>
        ) : (
          <form className="grid max-w-md gap-3" onSubmit={(e) => void submit(e)}>
            <div className="grid gap-1.5">
              <Label htmlFor="cur-pw">{t('password.current')}</Label>
              <Input id="cur-pw" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-pw">{t('password.new')}</Label>
              <Input id="new-pw" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={8} required />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-pw2">{t('password.repeat')}</Label>
              <Input id="new-pw2" type="password" autoComplete="new-password" value={next2} onChange={(e) => setNext2(e.target.value)} minLength={8} required />
            </div>
            {error && <div className="text-sm text-destructive">{error}</div>}
            <Button type="submit" className="justify-self-start" disabled={busy || !cur || !next || !next2}>
              {busy ? t('password.changing') : t('password.title')}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

const selectCls =
  'h-9 w-56 rounded-md border border-input bg-background px-2 text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring';

const LANG_NAMES: Record<Lang, string> = { en: 'English', de: 'Deutsch' };

function LanguageCard() {
  useLang();
  const [choice, setChoice] = useState<Lang | ''>(() => storedLang() ?? '');
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          <label htmlFor="language">{t('settings.language')}</label>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <select
          id="language"
          className={selectCls}
          value={choice}
          onChange={(e) => {
            const v = e.target.value as Lang | '';
            setChoice(v);
            setLang(v || null);
          }}
        >
          <option value="">{t('settings.languageAuto')}</option>
          {LANGS.map((l) => (
            <option key={l} value={l} lang={l}>{LANG_NAMES[l]}</option>
          ))}
        </select>
      </CardContent>
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b py-2.5 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value}</dd>
    </div>
  );
}

