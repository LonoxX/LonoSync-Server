import { useState, type FormEvent } from 'react';
import { getKeypair, getVaultInfo, logoutSession, register, SessionExpired } from '../api';
import { signIn } from '../lib/signIn';
import { authKeyFromMaster, deriveLoginMaster, metaKeyFromVaultKey, newSalt, sessionFromVaultKey, unwrapVaultKey, verifyEncCheck } from '../crypto';
import type { Bytes } from '../../shared/encoding';
import { saveSession } from '../lib/vault/keyStore';
import { Logo } from '../components/Logo';
import { Tile } from '../components/Icon';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorMessage, DisplayError } from '../lib/errors';
import { t } from '../i18n';

export function Auth({ onAuthed }: { onAuthed: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let master: { salt: string; key: Bytes };
      if (mode === 'login') {
        master = await signIn(username, password);
      } else {
        if (password.length < 8) throw new DisplayError(t('auth.passwordShort'));
        const salt = newSalt();
        const key = await deriveLoginMaster(password, salt);
        await register(username, await authKeyFromMaster(key), salt, invite || undefined);
        master = { salt, key };
      }
      try {
        await unlockAtLogin(master);
      } finally {
        master.key.fill(0);
      }
      onAuthed();
    } catch (err) {
      if (err instanceof SessionExpired) setError(t('error.server.credentials'));
      else setError(errorMessage(err, t('auth.noResponse')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen" data-zone="blue">
      <div className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center px-6 py-12">
      <div className="auth-rise mb-8">
        <div className="flex items-center gap-2.5">
          <Logo className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">LonoSync</span>
        </div>
      </div>
      <Card className="auth-rise w-full p-7" style={{ animationDelay: '80ms' }}>
        <div className="mb-6 flex items-center gap-3">
          <Tile name={mode === 'login' ? 'unlocked' : 'connect'} zone="blue" />
          <h1 className="text-2xl font-bold tracking-[-0.02em]">
            {mode === 'login' ? t('auth.signIn') : t('auth.register')}
          </h1>
        </div>

        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="username">{t('auth.username')}</Label>
            <Input
              id="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">{t('auth.password')}</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              minLength={mode === 'register' ? 8 : undefined}
            />
          </div>

          {mode === 'register' && (
            <div className="space-y-2">
              <Label htmlFor="invite">{t('auth.invite')}</Label>
              <Input
                id="invite"
                className="font-mono"
                value={invite}
                onChange={(e) => setInvite(e.target.value)}
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </div>
          )}

          {error && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? (mode === 'login' ? t('auth.signingIn') : t('common.creating')) : mode === 'login' ? t('auth.signIn') : t('auth.register')}
          </Button>
        </form>

        <div className="mt-5 text-center text-sm text-muted-foreground">
          {mode === 'login' ? t('auth.haveInvite') : t('auth.haveAccount')}{' '}
          <button
            type="button"
            className="font-medium text-primary underline-offset-2 hover:underline"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
          >
            {mode === 'login' ? t('auth.register') : t('auth.signIn')}
          </button>
        </div>
      </Card>
      </div>
    </div>
  );
}

class InconsistentAccountError extends DisplayError {
  constructor() {
    super(t('auth.inconsistent'));
  }
}

async function unlockAtLogin(master: { salt: string; key: Bytes }): Promise<void> {
  try {
    const info = await getVaultInfo();
    if (!info.encSalt || !info.wrappedKey) return;
    if (info.encSalt !== master.salt) throw new InconsistentAccountError();
    const vaultKey = await unwrapVaultKey(master.key, info.wrappedKey).catch(() => {
      throw new InconsistentAccountError();
    });
    if (!info.encCheck || !(await verifyEncCheck(info.encCheck, await metaKeyFromVaultKey(vaultKey)))) {
      vaultKey.fill(0);
      throw new InconsistentAccountError();
    }
    await saveSession(await sessionFromVaultKey(vaultKey, (await getKeypair()).wrappedPrivKey));
  } catch (e) {
    if (e instanceof InconsistentAccountError) await logoutSession();
    if (e instanceof InconsistentAccountError || e instanceof SessionExpired) throw e;
  }
}
