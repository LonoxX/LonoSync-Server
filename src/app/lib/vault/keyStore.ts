import type { VaultSession } from '../../crypto';

const DB = 'lonosync-keys';
const STORE = 'session';

export interface KeyBackend {
  get(): Promise<VaultSession | undefined>;
  put(s: VaultSession): Promise<void>;
  del(): Promise<void>;
}

function idb<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = op(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => {
        resolve(req.result);
        db.close();
      };
      req.onerror = () => {
        reject(req.error);
        db.close();
      };
    };
  });
}

const indexedDbBackend: KeyBackend = {
  get: () => idb<VaultSession | undefined>('readonly', (s) => s.get('current')),
  put: async (v) => void (await idb('readwrite', (s) => s.put(v, 'current'))),
  del: async () => void (await idb('readwrite', (s) => s.delete('current'))),
};

let backend: KeyBackend = indexedDbBackend;
export function setKeyBackend(b: KeyBackend): void {
  backend = b;
}

export async function saveSession(s: VaultSession): Promise<void> {
  try {
    await backend.put(s);
  } catch {
  }
}

export async function loadSession(): Promise<VaultSession | null> {
  try {
    return (await backend.get()) ?? null;
  } catch {
    return null;
  }
}

export function clearVaultKey(): void {
  void backend.del().catch(() => {});
}
