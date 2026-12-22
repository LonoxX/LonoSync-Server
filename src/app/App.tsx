import { useState } from 'react';
import { getToken } from './api';
import { Auth } from './pages/Auth';
import { AppShell } from './components/AppShell';
import { SharedNote } from './pages/SharedNote';
import { ToastProvider } from './components/ui/toast';
import { ConfirmProvider } from './components/ui/confirm-dialog';
import { VaultProvider } from './context/VaultContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useLang } from './i18n';

const shareToken = (() => {
  const m = window.location.pathname.match(/^\/s\/([^/]+)\/?$/);
  return m ? decodeURIComponent(m[1]) : null;
})();

export function App() {
  useLang();
  const [authed, setAuthed] = useState<boolean>(() => !!getToken());
  return (
    <ToastProvider>
      <ConfirmProvider>
        <div className="relative min-h-screen">
          <div className="relative z-10">
            {shareToken ? (
              <SharedNote token={shareToken} />
            ) : authed ? (
              <ErrorBoundary>
                <VaultProvider>
                  <AppShell onLogout={() => setAuthed(false)} />
                </VaultProvider>
              </ErrorBoundary>
            ) : (
              <Auth onAuthed={() => setAuthed(true)} />
            )}
          </div>
        </div>
      </ConfirmProvider>
    </ToastProvider>
  );
}
