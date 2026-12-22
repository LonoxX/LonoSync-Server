import { statement, withStorageLock } from '../db/client';
import { deleteObjects, keyOf, mediaKeyOf } from '../storage/s3';

const enqueue = statement(`INSERT INTO storage_deletes (key)
  SELECT DISTINCT unnest($1::text[]) ORDER BY 1
  ON CONFLICT (key) DO UPDATE SET generation = storage_deletes.generation + 1, retry_at = 0`);

export async function queueDeletes(kind: 'chunk' | 'media', scope: string, ids: string[]) {
  const key = kind === 'chunk' ? keyOf : mediaKeyOf;
  if (ids.length) await enqueue.write(ids.map(id => key(scope, id)));
}

const pending = statement('SELECT key, generation FROM storage_deletes WHERE retry_at <= $1 ORDER BY key LIMIT 100');
const referenced = statement(`SELECT 'chunks/' || user_id || '/' || chunk_id AS key FROM chunks
  WHERE (user_id, chunk_id) IN (SELECT split_part(k,'/',2), split_part(k,'/',3) FROM unnest($1::text[]) k WHERE k LIKE 'chunks/%')
  UNION ALL SELECT 'share-media/' || token || '/' || media_id FROM note_share_media
  WHERE (token, media_id) IN (SELECT split_part(k,'/',2), split_part(k,'/',3) FROM unnest($1::text[]) k WHERE k LIKE 'share-media/%')`);
const complete = statement(`DELETE FROM storage_deletes WHERE (key, generation) IN
  (SELECT * FROM unnest($1::text[], $2::bigint[]))`);
const postpone = statement('UPDATE storage_deletes SET retry_at = $1 WHERE key = ANY($2::text[])');

type Job = { key: string; generation: number };
async function processBatch(jobs: Job[], index = 0): Promise<void> {
  if (index < jobs.length) {
    const [prefix, scope, id] = jobs[index].key.split('/');
    const kind = prefix === 'chunks' ? 'chunk' : 'media';
    return withStorageLock(kind + ':' + scope + ':' + id, () => processBatch(jobs, index + 1));
  }
  const keys = jobs.map(job => job.key);
  const keep = new Set((await referenced.rows(keys)).map(row => row.key));
  const failed = await deleteObjects(keys.filter(key => !keep.has(key)));
  const done = jobs.filter(job => !failed.has(job.key));
  await complete.write(done.map(job => job.key), done.map(job => job.generation));
  if (failed.size) await postpone.write(Date.now() + 60_000, [...failed]);
}

let running: Promise<void> | undefined;
let dirty = false;

async function drain() {
  try {
    for (;;) {
      dirty = false;
      const jobs = await pending.rows(Date.now()) as Job[];
      if (!jobs.length) {
        if (dirty) continue;
        return;
      }
      try {
        await processBatch(jobs);
      } catch (error) {
        await postpone.write(Date.now() + 60_000, jobs.map(job => job.key));
        console.error('Storage delete batch failed', error);
      }
    }
  } finally {
    running = undefined;
  }
}

export function flushDeletes() {
  // A concurrent enqueue may be invisible to the last SELECT.
  dirty = true;
  return running ??= drain();
}

export function scheduleDeletes() {
  setImmediate(() => void flushDeletes().catch(error => console.error('Storage cleanup failed', error)));
}
