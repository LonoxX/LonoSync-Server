import { statement, transaction } from '../db/client';
import { lockScopeRow, purgeDeleted } from '../ws/commit';

// Web and HTTP never ack and would stall marker GC.
const SYNCING = "COALESCE(d.platform, '') NOT IN ('Web', 'HTTP')";

const expiredContentStmt = statement(`
  SELECT user_id, path_id FROM files
  WHERE deleted = true AND deleted_at < $1
    AND (meta_blob IS NOT NULL
      OR EXISTS (SELECT 1 FROM file_chunks c WHERE c.user_id = files.user_id AND c.path_id = files.path_id)
      OR EXISTS (SELECT 1 FROM file_versions v WHERE v.user_id = files.user_id AND v.path_id = files.path_id))
  LIMIT $2
`, ["cutoff", "batch"]);

const ackedPersonalMarkersStmt = statement(`
  SELECT f.user_id, f.path_id, f.seq FROM files f
  WHERE f.deleted = true AND f.meta_blob IS NULL
    AND f.deleted_at < $1
    AND f.user_id NOT IN (SELECT share_id FROM folder_shares)
    AND NOT EXISTS (SELECT 1 FROM file_chunks c WHERE c.user_id = f.user_id AND c.path_id = f.path_id)
    AND (
      NOT EXISTS (SELECT 1 FROM devices d WHERE d.user_id = f.user_id AND ${SYNCING})
      OR f.seq <= (SELECT MIN(d.last_seq) FROM devices d WHERE d.user_id = f.user_id AND ${SYNCING})
    )
  LIMIT $2
`, ["cutoff", "batch"]);
const ackedShareMarkersStmt = statement(`
  SELECT f.user_id, f.path_id, f.seq FROM files f
  WHERE f.deleted = true AND f.meta_blob IS NULL
    AND f.deleted_at < $1
    AND f.user_id IN (SELECT share_id FROM folder_shares)
    AND NOT EXISTS (SELECT 1 FROM file_chunks c WHERE c.user_id = f.user_id AND c.path_id = f.path_id)
    AND (
      NOT EXISTS (SELECT 1 FROM scope_cursors c WHERE c.scope_id = f.user_id)
      OR f.seq <= (SELECT MIN(c.last_seq) FROM scope_cursors c WHERE c.scope_id = f.user_id)
    )
  LIMIT $2
`, ["cutoff", "batch"]);
// Recheck unlocked candidates under the scope lock to spare revived rows.
const delMarker = statement(`
  DELETE FROM files f WHERE f.user_id = $1 AND f.path_id = $2 AND f.seq = $3
    AND f.deleted = true AND f.meta_blob IS NULL
    AND NOT EXISTS (SELECT 1 FROM file_chunks c WHERE c.user_id = f.user_id AND c.path_id = f.path_id)
`);

const orphanVersionPaths = statement(`
  SELECT DISTINCT v.user_id, v.path_id FROM file_versions v
  WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.user_id = v.user_id AND f.path_id = v.path_id)
  LIMIT $1
`, ["batch"]);
const delOrphanVersions = statement(`
  DELETE FROM file_versions v WHERE v.user_id = $1 AND v.path_id = ANY($2)
    AND NOT EXISTS (SELECT 1 FROM files f WHERE f.user_id = v.user_id AND f.path_id = v.path_id)
  RETURNING v.chunk_ids
`);
const decRef = statement('UPDATE chunks SET refcount = refcount - 1 WHERE chunk_id = $1 AND user_id = $2');

type Row = { user_id: string; path_id: string; seq?: number };

async function groupByScope(rows: Row[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  for (const r of rows) {
    const list = map.get(r.user_id) ?? [];
    list.push(r.path_id);
    map.set(r.user_id, list);
  }
  return map;
}

export async function runTombstoneGc(retentionDays: number, batch = 1000): Promise<number> {
  const cutoff = Date.now() - retentionDays * 86_400_000;
  let touched = 0;
  const expired = await expiredContentStmt.rows({ cutoff, batch }) as Row[];
  for (const [scope, pathIds] of await groupByScope(expired)) {
    touched += await purgeDeleted(scope, pathIds, { includeBare: true, deletedBefore: cutoff });
  }

  const markers = [
    ...(await ackedPersonalMarkersStmt.rows({ cutoff, batch }) as Row[]),
    ...(await ackedShareMarkersStmt.rows({ cutoff, batch }) as Row[]),
  ];
  const groups = new Map<string, Row[]>();
  for (const m of markers) {
    if (!groups.has(m.user_id)) groups.set(m.user_id, []);
    groups.get(m.user_id)!.push(m);
  }
  for (const [scope, group] of groups) {
    touched += await transaction(async () => {
      if (!await lockScopeRow(scope)) return 0;
      let removed = 0;
      for (const m of group) removed += (await delMarker.write(scope, m.path_id, m.seq)).changes;
      return removed;
    })();
  }

  for (const [scope, paths] of await groupByScope(await orphanVersionPaths.rows({ batch }) as Row[])) {
    await releaseOrphanVersions(scope, paths);
  }
  return touched;
}

const releaseOrphanVersions = transaction(async (userId: string, paths: string[]): Promise<void> => {
  if (!await lockScopeRow(userId)) return;
  for (const v of await delOrphanVersions.rows(userId, paths) as { chunk_ids: string }[]) {
    for (const c of JSON.parse(v.chunk_ids) as string[]) await decRef.write(c, userId);
  }
});

export async function runChangelogGc(days: number, batch = 5000): Promise<number> {
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError('Invalid changelog retention');
  const cutoff = Date.now() - days * 86_400_000;
  const rows = await statement(`SELECT user_id, seq FROM changelog c WHERE created_at < $1
    AND NOT EXISTS (SELECT 1 FROM files f WHERE f.user_id=c.user_id AND f.seq=c.seq)
    ORDER BY created_at LIMIT $2`).rows(cutoff, batch);
  const scopes = new Map<string, number[]>();
  for (const row of rows) {
    if (!scopes.has(row.user_id)) scopes.set(row.user_id, []);
    scopes.get(row.user_id)!.push(row.seq);
  }
  let removed = 0;
  for (const [scope, seqs] of scopes) {
    removed += await transaction(async () => {
      if (!await lockScopeRow(scope)) return 0;
      return (await statement(`DELETE FROM changelog c WHERE user_id=$1 AND seq=ANY($2) AND created_at<$3
        AND NOT EXISTS (SELECT 1 FROM files f WHERE f.user_id=c.user_id AND f.seq=c.seq)`).write(scope, seqs, cutoff)).changes;
    })();
  }
  return removed;
}
