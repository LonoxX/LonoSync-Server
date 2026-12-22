import { Icon } from '../components/Icon';
import { AdminPanel } from '../components/AdminPanel';
import { PageHeader } from '../components/PageHeader';
import { t, tx } from '../i18n';

export function Admin({ onLogout }: { onLogout?: () => void }) {
  return (
    <div>
      <PageHeader
        icon="admin"
        title={t('admin.title')}
        subtitle={t('admin.subtitle')}
      />

      <div className="mb-6 flex items-center gap-3 border border-border px-4 py-3 text-sm">
        <Icon name="warning" className="size-4 text-admin" />
        <span>{tx('admin.warning', { all: <strong className="font-semibold">{t('admin.allAccounts')}</strong> })}</span>
      </div>

      <AdminPanel onSessionExpired={onLogout} />
    </div>
  );
}
