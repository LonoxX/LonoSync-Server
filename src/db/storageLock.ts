type Waiter = { shared: boolean; grant: () => void };
type Lock = { readers: number; writing: boolean; queue: Waiter[] };
const locks = new Map<string, Lock>();

export class StorageBusy extends Error {
  readonly statusCode = 409;
}

function drain(key: string, lock: Lock) {
  while (!lock.writing && lock.queue.length) {
    const next = lock.queue[0];
    if (!next.shared && lock.readers) return;
    lock.queue.shift();
    if (next.shared) lock.readers++;
    else lock.writing = true;
    next.grant();
  }
  if (!lock.readers && !lock.writing) locks.delete(key);
}

export async function withStorageLock<T>(key: string, work: () => Promise<T>, shared = false): Promise<T> {
  const lock: Lock = locks.get(key) ?? { readers: 0, writing: false, queue: [] };
  locks.set(key, lock);
  await new Promise<void>((resolve, reject) => {
    const waiter = { shared, grant() { clearTimeout(timer); resolve(); } };
    const timer = setTimeout(() => {
      lock.queue.splice(lock.queue.indexOf(waiter), 1);
      reject(new StorageBusy('storage busy'));
      drain(key, lock);
    }, 10_000);
    lock.queue.push(waiter);
    drain(key, lock);
  });
  try {
    return await work();
  } finally {
    if (shared) lock.readers--;
    else lock.writing = false;
    drain(key, lock);
  }
}
