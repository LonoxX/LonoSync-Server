import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { VaultSession } from '../crypto';
import { loadSession } from '../lib/vault/keyStore';

interface VaultContextValue {
  session: VaultSession | null;
  restoring: boolean;
}

const VaultContext = createContext<VaultContextValue | null>(null);

// Mount inside the authenticated shell so logout clears the keys.
export function VaultProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<VaultSession | null>(null);
  const [restoring, setRestoring] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void loadSession()
      .then((s) => {
        if (!cancelled && s) setSession(s);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo(() => ({ session, restoring }), [session, restoring]);
  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

export function useVault(): VaultContextValue {
  const ctx = useContext(VaultContext);
  if (!ctx) throw new Error('useVault must be used inside <VaultProvider>');
  return ctx;
}
