import { statement } from '../db/client';
import type { ChangeItem } from '../shared/protocol';

const sinceStmt = statement(`
  SELECT f.*, ARRAY(SELECT c.chunk_id FROM file_chunks c
      WHERE c.user_id = f.user_id AND c.path_id = f.path_id ORDER BY c.idx) AS chunk_ids
    FROM files f WHERE user_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`);

interface FileRow {
  path_id: string;
  chunk_ids: string[];
  rev: number;
  seq: number;
  deleted: boolean;
  meta_blob: Buffer | null;
  size: number | null;
  updated_by: string | null;
  author_id: string | null;
}

export async function changesSince(userId: string, lastSeq: number, limit = 1_000_000): Promise<ChangeItem[]> {
  const rows = await sinceStmt.rows(userId, lastSeq, limit) as FileRow[];
  return rows.map((r) => ({
    seq: r.seq,
    op: r.deleted ? 'delete' : 'modify',
    pathId: r.path_id,
    rev: r.rev,
    metaBlob: r.meta_blob ? Buffer.from(r.meta_blob).toString('base64') : null,
    chunkIds: r.deleted ? [] : r.chunk_ids,
    size: r.size ?? 0,
    deviceId: r.updated_by ?? '',
    authorId: r.author_id,
  }));
}
