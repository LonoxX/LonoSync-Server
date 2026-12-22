import { useEffect, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { logoutSession, getVaultInfo } from '../api';
import { useVault } from '../context/VaultContext';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { t } from '../i18n';

export function UnlockGate({ children, compact = false }: { children?: ReactNode; compact?: boolean }) {
  const { session, restoring } = useVault();
  const [hasVault, setHasVault] = useState<boolean | null>(null);

  useEffect(() => {
    if (session || restoring) return;
    getVaultInfo()
      .then((i) => setHasVault(!!(i.encSalt && i.wrappedKey)))
      .catch(() => setHasVault(true));
  }, [session, restoring]);

  if (session) return <>{children}</>;
  if (restoring || hasVault === null) {
    return compact ? null : <div className="mt-10 text-center text-sm text-muted-foreground">{t('common.loading')}</div>;
  }

  const relogin = async () => {
    await logoutSession();
    window.location.reload();
  };

  const text = hasVault
    ? t('unlock.locked')
    : t('unlock.noVault');

  if (compact) {
    return (
      <div className="mb-6 flex flex-wrap items-center gap-3 border bg-card px-4 py-3 text-sm">
        <Lock className="size-4 shrink-0 text-primary" />
        <span className="flex-1">{text}</span>
        {hasVault && (
          <Button size="sm" onClick={relogin}>
            {t('unlock.relogin')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <Card className="mx-auto mt-6 max-w-md p-6 text-center sm:p-8">
      <span className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-primary/10 text-primary">
        <Lock className="size-5" />
      </span>
      <p className="text-sm text-muted-foreground">{text}</p>
      {hasVault && (
        <Button className="mt-5" onClick={relogin}>
          {t('unlock.relogin')}
        </Button>
      )}
    </Card>
  );
}
