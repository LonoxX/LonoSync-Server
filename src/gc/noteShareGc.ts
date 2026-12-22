import { statement, transaction, withStorageLock } from '../db/client';
import { queueDeletes, scheduleDeletes } from './storageDeletes';

const RETENTION = 30 * 24 * 60 * 60 * 1000;
const expiredStmt = statement(`SELECT token FROM note_shares
  WHERE (expires_at IS NOT NULL AND expires_at < $1) OR (exhausted_at IS NOT NULL AND exhausted_at < $1) LIMIT 500`);
const mediaStmt = statement('SELECT media_id FROM note_share_media WHERE token = $1');
// The owner may have raised the limits since the last check.
const deleteStmt = statement(`DELETE FROM note_shares WHERE token = $1
  AND ((expires_at IS NOT NULL AND expires_at < $2) OR (exhausted_at IS NOT NULL AND exhausted_at < $2))`);

export async function runNoteShareGc(now = Date.now()): Promise<number> {
  const cutoff = now - RETENTION;
  let removed = 0;
  try {
    for (const { token } of await expiredStmt.rows(cutoff) as { token: string }[]) {
      const gone = await withStorageLock('note:' + token, transaction(async () => {
        const media = (await mediaStmt.rows(token)).map(r => r.media_id as string);
        if (!(await deleteStmt.write(token, cutoff)).changes) return false;
        await queueDeletes('media', token, media);
        return true;
      }));
      if (gone) removed++;
    }
  } finally {
    if (removed) scheduleDeletes();
  }
  return removed;
}
