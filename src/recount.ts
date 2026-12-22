import { statement, transaction } from './db/client';

export const recount = transaction(async (repair: boolean) => {
  if (repair) await statement('LOCK TABLE counters IN EXCLUSIVE MODE').write();
  const rows = await statement(`SELECT user_id, c.meta_bytes, coalesce(r.bytes,0) AS expected
    FROM counters c FULL OUTER JOIN meta_recount r USING(user_id)
    WHERE c.meta_bytes IS DISTINCT FROM coalesce(r.bytes,0)`).rows();
  if (repair) for (const row of rows) {
    if (row.meta_bytes == null) {
      await statement(`INSERT INTO counters(user_id, meta_bytes, seq) VALUES ($1, $2, greatest(0,
        (SELECT max(seq) FROM files WHERE user_id=$1),
        (SELECT max(seq) FROM file_versions WHERE user_id=$1),
        (SELECT max(seq) FROM changelog WHERE user_id=$1),
        (SELECT max(last_seq) FROM devices WHERE user_id=$1),
        (SELECT max(last_seq) FROM scope_cursors WHERE scope_id=$1)))`).write(row.user_id, row.expected);
    } else {
      await statement('UPDATE counters SET meta_bytes=$2 WHERE user_id=$1').write(row.user_id, row.expected);
    }
  }
  return rows.length;
});
