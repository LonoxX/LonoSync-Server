import { statement, transaction, withStorageLock } from '../db/client';
import { flushDeletes, queueDeletes } from './storageDeletes';

const GRACE_MS = 30 * 60_000;
const orphanIds = statement('SELECT chunk_id, user_id FROM chunks WHERE refcount <= 0 AND created_at < $2 LIMIT $1');
// FOR UPDATE waits for commits that may still raise the refcount.
const getRefcount = statement('SELECT refcount FROM chunks WHERE chunk_id = $1 AND created_at < $2 AND user_id = $3 FOR UPDATE');
const delRow = statement('DELETE FROM chunks WHERE chunk_id = $1 AND user_id = $2');

const tryDeleteRow = transaction(async (chunkId: string, cutoff: number, userId: string): Promise<boolean> => {
  const row = await getRefcount.first(chunkId, cutoff, userId) as { refcount: number } | undefined;
  if (!row || row.refcount > 0) return false;
  await delRow.write(chunkId, userId);
  await queueDeletes('chunk', userId, [chunkId]);
  return true;
});

let running: Promise<number> | undefined;
export function runChunkGc(batch = 1000): Promise<number> {
  return running ??= collect(batch).finally(() => { running = undefined; });
}

async function collect(batch: number): Promise<number> {
  const cutoff = Date.now() - GRACE_MS;
  const rows = await orphanIds.rows(batch, cutoff) as { chunk_id: string; user_id: string }[];
  let removed = 0;
  for (const { chunk_id, user_id } of rows) {
    await withStorageLock('chunk:' + user_id + ':' + chunk_id, async () => {
      if (!await tryDeleteRow(chunk_id, cutoff, user_id)) return;
      removed++;
    });
  }
  await flushDeletes();
  return removed;
}
