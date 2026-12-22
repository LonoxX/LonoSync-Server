import { SharedNotes } from '../components/SharedNotes';
import { SharedFolders } from '../components/SharedFolders';
import { IncomingFolders } from '../components/IncomingFolders';
import { PageHeader } from '../components/PageHeader';
import { UnlockGate } from '../components/UnlockGate';
import { t } from '../i18n';

export function Collab({ onLogout }: { onLogout: () => void }) {
  return (
    <div>
      <PageHeader icon="shares" title={t('nav.collab')} />
      <UnlockGate compact />
      <div className="flex flex-col gap-10">
        <SharedNotes onSessionExpired={onLogout} />
        <SharedFolders onSessionExpired={onLogout} />
        <IncomingFolders onSessionExpired={onLogout} />
      </div>
    </div>
  );
}
