import { QuotaExceeded, quotaCheck } from '../quota';
import { statement, transaction } from '../db/client';
import { env } from '../env';
import type { ChangeItem, Op } from '../shared/protocol';

export interface CommitInput {
  userId: string;
  deviceId: string;
  authorId: string;
  op: Op;
  pathId?: string;
  oldPathId?: string;
  newPathId?: string;
  baseRev: number;
  metaBlob: string | null;
  chunkIds: string[];
  size: number;
  mtimeHint?: number;
}

export interface ConflictState {
  rev: number;
  metaBlob: string | null;
  chunkIds: string[];
  size: number;
}

export type CommitResult =
  | { ok: true; pathId: string; rev: number; seq: number; broadcast?: ChangeItem }
  | { ok: false; conflict: true; pathId: string; current: ConflictState }
  | { ok: false; conflict?: false; error: string; missing?: string[] };

interface FileRow {
  user_id: string;
  path_id: string;
  rev: number;
  seq: number;
  deleted: boolean;
  deleted_at: number | null;
  meta_blob: Buffer | null;
  size: number | null;
  updated_by: string | null;
  author_id: string | null;
}

// Lock the scope counter to serialize rev CAS, seq bumps and wipes.
const lockScope = statement('SELECT seq FROM counters WHERE user_id = $1 FOR UPDATE');
const bumpSeq = statement('UPDATE counters SET seq = seq + 1 WHERE user_id = $1 RETURNING seq');
const getFile = statement('SELECT * FROM files WHERE user_id = $1 AND path_id = $2');
// Lock in a stable order before updating refcounts or racing GC.
const chunkExistsStmt = statement('SELECT chunk_id FROM chunks WHERE chunk_id = ANY($1::text[]) AND user_id = $2 ORDER BY chunk_id FOR UPDATE');
const getFileChunks = statement('SELECT chunk_id FROM file_chunks WHERE user_id = $1 AND path_id = $2 ORDER BY idx');
const delFileChunks = statement('DELETE FROM file_chunks WHERE user_id = $1 AND path_id = $2');
const insFileChunks = statement(`INSERT INTO file_chunks (user_id, path_id, idx, chunk_id)
  SELECT $1, $2, ord - 1, id FROM unnest($3::text[]) WITH ORDINALITY AS links(id, ord)`);
const incRef = statement('UPDATE chunks SET refcount = refcount + 1 WHERE chunk_id = $1 AND user_id = $2');
const decRef = statement('UPDATE chunks SET refcount = refcount - 1 WHERE chunk_id = $1 AND user_id = $2');
const insChangelog = statement('INSERT INTO changelog (user_id, seq, path_id, op, rev, device_id, author_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)');
const upsertFile = statement(`
  INSERT INTO files (user_id, path_id, rev, seq, deleted, deleted_at, meta_blob, size, mtime_hint, updated_by, author_id)
  VALUES ($1, $2, $3, $4, false, NULL, $5, $6, $7, $8, $9)
  ON CONFLICT(user_id, path_id) DO UPDATE SET
    rev = excluded.rev, seq = excluded.seq, deleted = false, deleted_at = NULL,
    meta_blob = excluded.meta_blob, size = excluded.size, mtime_hint = excluded.mtime_hint,
    updated_by = excluded.updated_by, author_id = excluded.author_id
`, ["user_id", "path_id", "rev", "seq", "meta_blob", "size", "mtime_hint", "updated_by", "author_id"]);
const tombstone = statement(`
  UPDATE files SET rev = $1, seq = $2, deleted = true, deleted_at = $3, updated_by = $4, author_id = $5
  WHERE user_id = $6 AND path_id = $7
`);
const unTombstone = statement(`
  UPDATE files SET deleted = false, deleted_at = NULL, rev = $1, seq = $2 WHERE user_id = $3 AND path_id = $4
`);
const clearMeta = statement('UPDATE files SET meta_blob = NULL, size = NULL WHERE user_id = $1 AND path_id = $2');

const insVersion = statement('INSERT INTO file_versions (user_id, path_id, rev, seq, meta_blob, size, chunk_ids, device_id, author_id, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT DO NOTHING');
const changelogTime = statement('SELECT created_at FROM changelog WHERE user_id = $1 AND seq = $2');
const versionRevsAsc = statement('SELECT rev, chunk_ids FROM file_versions WHERE user_id = $1 AND path_id = $2 ORDER BY rev ASC');
const delVersion = statement('DELETE FROM file_versions WHERE user_id = $1 AND path_id = $2 AND rev = $3');
const getVersion = statement('SELECT meta_blob, size, chunk_ids FROM file_versions WHERE user_id = $1 AND path_id = $2 AND rev = $3');
const countVersions = statement('SELECT COUNT(*) AS n FROM file_versions WHERE user_id = $1 AND path_id = $2');
const moveVersions = statement('UPDATE file_versions SET path_id = $1 WHERE user_id = $2 AND path_id = $3');

async function snapshotVersion(userId: string, pathId: string, cur: FileRow): Promise<void> {
  const chunkIds = await currentChunkIds(userId, pathId);
  const t = (await changelogTime.first(userId, cur.seq) as { created_at: number } | undefined)?.created_at ?? Date.now();
  const inserted = await insVersion.write(userId, pathId, cur.rev, cur.seq, cur.meta_blob, cur.size, JSON.stringify(chunkIds), cur.updated_by, cur.author_id, t);
  if (!inserted.changes) return;
  for (const c of chunkIds) await incRef.write(c, userId);
  const all = await versionRevsAsc.rows(userId, pathId) as { rev: number; chunk_ids: string }[];
  for (let i = 0; i < all.length - env.VERSION_HISTORY_MAX; i++) {
    for (const c of JSON.parse(all[i].chunk_ids) as string[]) await decRef.write(c, userId);
    await delVersion.write(userId, pathId, all[i].rev);
  }
}

async function currentChunkIds(userId: string, pathId: string): Promise<string[]> {
  return (await getFileChunks.rows(userId, pathId) as { chunk_id: string }[]).map((r) => r.chunk_id);
}
async function conflictState(userId: string, row: FileRow | undefined): Promise<ConflictState> {
  if (!row) return { rev: 0, metaBlob: null, chunkIds: [], size: 0 };
  return {
    rev: row.rev,
    metaBlob: row.meta_blob ? Buffer.from(row.meta_blob).toString('base64') : null,
    chunkIds: row.deleted ? [] : await currentChunkIds(userId, row.path_id),
    size: row.size ?? 0,
  };
}
async function writeChunks(userId: string, pathId: string, chunkIds: string[]): Promise<void> {
  for (const c of await currentChunkIds(userId, pathId)) await decRef.write(c, userId);
  await delFileChunks.write(userId, pathId);
  if (chunkIds.length) await insFileChunks.write(userId, pathId, chunkIds);
  for (const c of chunkIds) await incRef.write(c, userId);
}

export async function lockScopeRow(scopeId: string): Promise<boolean> {
  return (await scopeSeq(scopeId)) !== undefined;
}

async function scopeSeq(scopeId: string): Promise<number | undefined> {
  return (await lockScope.first(scopeId) as { seq: number } | undefined)?.seq;
}

export const MAX_PATHS_PER_SCOPE = 1_000_000;
const countPaths = statement('SELECT COUNT(*)::bigint AS n FROM files WHERE user_id = $1');
async function scopeFull(scopeId: string, seq: number): Promise<boolean> {
  if (seq <= MAX_PATHS_PER_SCOPE) return false;
  return Number((await countPaths.first(scopeId) as { n: number }).n) >= MAX_PATHS_PER_SCOPE;
}

async function missingChunks(userId: string, ids: string[]): Promise<string[]> {
  const found = new Set((await chunkExistsStmt.rows(ids, userId)).map(row => row.chunk_id));
  return ids.filter(id => !found.has(id));
}

async function mayWrite(scope: string, actor: string, ownerOnly = false): Promise<boolean> {
  if (scope === actor) return true;
  const member = await statement(`SELECT role FROM folder_share_members
    WHERE share_id=$1 AND user_id=$2 AND status='accepted' FOR SHARE`).first(scope, actor);
  return !!member && (!ownerOnly || member.role === 'owner');
}

async function lockOwner(scope: string, actor?: string): Promise<string | null> {
  const share = await statement('SELECT owner_id FROM folder_shares WHERE share_id=$1 FOR SHARE').first(scope);
  return share?.owner_id ?? (actor === scope ? scope : null);
}

const writeCommit = transaction(async (input: CommitInput): Promise<CommitResult> => {
  const owner = await lockOwner(input.userId, input.authorId);
  if (!owner) return { ok: false, error: 'unknown-scope' };
  const check = input.op === 'delete' ? undefined : await quotaCheck(owner);
  const lockedSeq = await scopeSeq(input.userId);
  if (lockedSeq === undefined || !await mayWrite(input.userId, input.authorId)) return { ok: false, error: 'unknown-scope' };
  const now = Date.now();

  if (input.op !== 'delete') {
    const missing = await missingChunks(input.userId, input.chunkIds);
    if (missing.length) return { ok: false, error: 'missing-chunks', missing };
  }

  if (input.op === 'rename') {
    const oldId = input.oldPathId!;
    const newId = input.newPathId!;
    const curNew = await getFile.first(input.userId, newId) as FileRow | undefined;
    if (!curNew && await scopeFull(input.userId, lockedSeq + 1)) return { ok: false, error: 'too-many-files' };
    if (input.baseRev !== (curNew?.rev ?? 0)) {
      return { ok: false, conflict: true, pathId: newId, current: await conflictState(input.userId, curNew) };
    }
    const seq = (await bumpSeq.first(input.userId) as { seq: number }).seq;
    const curOld = await getFile.first(input.userId, oldId) as FileRow | undefined;

    if (curNew && !curNew.deleted) await snapshotVersion(input.userId, newId, curNew);
    const carryHistory =
      !!curOld && oldId !== newId && (await countVersions.first(input.userId, newId) as { n: number }).n === 0;
    if (carryHistory) await moveVersions.write(newId, input.userId, oldId);
    const newRev = Math.max(curNew?.rev ?? 0, carryHistory ? curOld!.rev : 0) + 1;

    await writeChunks(input.userId, newId, input.chunkIds);
    await upsertFile.write({
      user_id: input.userId,
      path_id: newId,
      rev: newRev,
      seq,
      meta_blob: input.metaBlob ? Buffer.from(input.metaBlob, 'base64') : null,
      size: input.size,
      mtime_hint: input.mtimeHint ?? null,
      updated_by: input.deviceId,
      author_id: input.authorId,
    });

    if (curOld && !curOld.deleted) {
      for (const c of await currentChunkIds(input.userId, oldId)) await decRef.write(c, input.userId);
      await delFileChunks.write(input.userId, oldId);
      await tombstone.write(curOld.rev + 1, seq, now, input.deviceId, input.authorId, input.userId, oldId);
      await clearMeta.write(input.userId, oldId);
    }
    await insChangelog.write(input.userId, seq, newId, 'rename', newRev, input.deviceId, input.authorId, now);

    await check?.();
    const broadcast: ChangeItem = {
      seq,
      op: 'rename',
      oldPathId: oldId,
      newPathId: newId,
      rev: newRev,
      metaBlob: input.metaBlob,
      chunkIds: input.chunkIds,
      size: input.size,
      deviceId: input.deviceId,
      authorId: input.authorId,
    };
    return { ok: true, pathId: newId, rev: newRev, seq, broadcast };
  }

  const pathId = input.pathId!;
  const cur = await getFile.first(input.userId, pathId) as FileRow | undefined;
  if (input.op === 'delete' && (!cur || cur.deleted)) {
    return { ok: true, pathId, rev: cur?.rev ?? 0, seq: cur?.seq ?? 0 };
  }
  if (!cur && await scopeFull(input.userId, lockedSeq + 1)) return { ok: false, error: 'too-many-files' };
  // A recreated path has baseRev 0 because deletion cleared the local index.
  const revivingTombstone = !!cur && cur.deleted && input.op !== 'delete';
  if (input.baseRev !== (cur?.rev ?? 0) && !revivingTombstone) {
    return { ok: false, conflict: true, pathId, current: await conflictState(input.userId, cur) };
  }
  const seq = (await bumpSeq.first(input.userId) as { seq: number }).seq;
  const rev = (cur?.rev ?? 0) + 1;

  if (input.op === 'delete') {
    await tombstone.write(rev, seq, now, input.deviceId, input.authorId, input.userId, pathId);
  } else {
    if (cur && (!cur.deleted || cur.meta_blob)) await snapshotVersion(input.userId, pathId, cur);
    await writeChunks(input.userId, pathId, input.chunkIds);
    await upsertFile.write({
      user_id: input.userId,
      path_id: pathId,
      rev,
      seq,
      meta_blob: input.metaBlob ? Buffer.from(input.metaBlob, 'base64') : null,
      size: input.size,
      mtime_hint: input.mtimeHint ?? null,
      updated_by: input.deviceId,
      author_id: input.authorId,
    });
  }
  await insChangelog.write(input.userId, seq, pathId, input.op, rev, input.deviceId, input.authorId, now);

  await check?.();
  const broadcast: ChangeItem = {
    seq,
    op: input.op,
    pathId,
    rev,
    metaBlob: input.op === 'delete' ? null : input.metaBlob,
    chunkIds: input.op === 'delete' ? [] : input.chunkIds,
    size: input.size,
    deviceId: input.deviceId,
    authorId: input.authorId,
  };
  return { ok: true, pathId, rev, seq, broadcast };
});

export async function commit(input: CommitInput): Promise<CommitResult> {
  try {
    return await writeCommit(input);
  } catch (error) {
    if (error instanceof QuotaExceeded) return { ok: false, error: 'quota-exceeded' };
    throw error;
  }
}

export async function restoreFile(userId: string, pathId: string, actor: string) {
  return (await restoreFiles(userId, [pathId], actor))[0] ?? null;
}

export const restoreFiles = transaction(async (userId: string, pathIds: string[], actor: string) => {
  const owner = await lockOwner(userId, actor);
  if (!owner) return [];
  const check = await quotaCheck(owner);
  if (!await lockScopeRow(userId) || !await mayWrite(userId, actor)) return [];
  const restored: Extract<CommitResult, { ok: true }>[] = [];
  for (const pathId of pathIds) {
    const result = await restoreLocked(userId, pathId);
    if (result) restored.push(result);
  }
  if (restored.length) await check();
  return restored;
});

async function restoreLocked(userId: string, pathId: string) {
  const cur = await getFile.first(userId, pathId) as FileRow | undefined;
  if (!cur || !cur.deleted || !cur.meta_blob) return null;
  const chunkIds = await currentChunkIds(userId, pathId);
  if ((await missingChunks(userId, chunkIds)).length) return null;
  const seq = (await bumpSeq.first(userId) as { seq: number }).seq;
  const rev = cur.rev + 1;
  await unTombstone.write(rev, seq, userId, pathId);
  await insChangelog.write(userId, seq, pathId, 'create', rev, null, null, Date.now());
  const broadcast: ChangeItem = {
    seq,
    op: 'modify',
    pathId,
    rev,
    metaBlob: cur.meta_blob ? Buffer.from(cur.meta_blob).toString('base64') : null,
    chunkIds,
    size: cur.size ?? 0,
    deviceId: '',
  };
  return { ok: true as const, pathId, rev, seq, broadcast };
}

export const restoreVersion = transaction(
  async (userId: string, pathId: string, versionRev: number, actor: string): Promise<CommitResult | null> => {
    const owner = await lockOwner(userId, actor);
    if (!owner) return null;
    const check = await quotaCheck(owner);
    if (!await lockScopeRow(userId) || !await mayWrite(userId, actor)) return null;
    const v = await getVersion.first(userId, pathId, versionRev) as
      | { meta_blob: Buffer | null; size: number | null; chunk_ids: string }
      | undefined;
    if (!v) return null;
    const chunkIds = JSON.parse(v.chunk_ids) as string[];
    if ((await missingChunks(userId, chunkIds)).length) return null;
    const cur = await getFile.first(userId, pathId) as FileRow | undefined;
    if (cur && !cur.deleted) await snapshotVersion(userId, pathId, cur);
    const seq = (await bumpSeq.first(userId) as { seq: number }).seq;
    const newRev = (cur?.rev ?? 0) + 1;
    await writeChunks(userId, pathId, chunkIds);
    await upsertFile.write({
      user_id: userId,
      path_id: pathId,
      rev: newRev,
      seq,
      meta_blob: v.meta_blob,
      size: v.size,
      mtime_hint: null,
      updated_by: null,
      author_id: null,
    });
    await insChangelog.write(userId, seq, pathId, 'modify', newRev, null, null, Date.now());
    await check();
    const broadcast: ChangeItem = {
      seq,
      op: 'modify',
      pathId,
      rev: newRev,
      metaBlob: v.meta_blob ? Buffer.from(v.meta_blob).toString('base64') : null,
      chunkIds,
      size: v.size ?? 0,
      deviceId: '',
    };
    return { ok: true, pathId, rev: newRev, seq, broadcast };
  },
);

const versionChunks = statement('SELECT chunk_ids FROM file_versions WHERE user_id = $1 AND path_id = $2');
const delVersions = statement('DELETE FROM file_versions WHERE user_id = $1 AND path_id = $2');

export const purgeDeleted = transaction(
  async (userId: string, pathIds: string[], opts: { actor?: string; includeBare?: boolean; deletedBefore?: number } = {}): Promise<number> => {
  await lockOwner(userId);
  if (!await lockScopeRow(userId) || (opts.actor && !await mayWrite(userId, opts.actor, true))) return 0;
  let purged = 0;
  for (const pathId of pathIds) {
    const cur = await getFile.first(userId, pathId) as FileRow | undefined;
    if (!cur || !cur.deleted || (!cur.meta_blob && !opts.includeBare)) continue;
    // Recheck under lock: the file may have been revived and deleted again.
    if (opts.deletedBefore != null && (cur.deleted_at == null || cur.deleted_at >= opts.deletedBefore)) continue;
    for (const c of await currentChunkIds(userId, pathId)) await decRef.write(c, userId);
    await delFileChunks.write(userId, pathId);
    for (const v of await versionChunks.rows(userId, pathId) as { chunk_ids: string }[]) {
      for (const c of JSON.parse(v.chunk_ids) as string[]) await decRef.write(c, userId);
    }
    await delVersions.write(userId, pathId);
    await clearMeta.write(userId, pathId);
    purged++;
  }
  return purged;
  },
);
