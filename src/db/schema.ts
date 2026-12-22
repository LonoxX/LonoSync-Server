import { sql } from 'drizzle-orm';
import { pgTable, text, integer, bigint, boolean, customType, primaryKey, index, uniqueIndex } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const wide = (name: string) => bigint(name, { mode: 'number' });

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  authHash: text('auth_hash').notNull(),
  authVersion: integer('auth_version').notNull().default(2),
  encSalt: bytea('enc_salt'),
  encCheck: bytea('enc_check'),
  wrappedKey: bytea('wrapped_key'),
  pubKey: text('pub_key'),
  wrappedPrivKey: text('wrapped_priv_key'),
  role: text('role').notNull().default('user'),
  quotaBytes: wide('quota_bytes'),
  quotaGraceBytes: wide('quota_grace_bytes').notNull().default(0),
  quotaGraceUntil: wide('quota_grace_until'),
  tokensValidAfter: wide('tokens_valid_after'),
  createdAt: wide('created_at').notNull(),
}, (t) => [
  uniqueIndex('users_username_lower_idx').on(sql`lower(${t.username})`),
]);

export const deviceSessions = pgTable('device_sessions', {
  sessionId: text('session_id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  deviceId: text('device_id').notNull(),
  revoked: boolean('revoked').notNull().default(false),
  expires: wide('expires'),
}, t => [index('device_sessions_owner').on(t.userId, t.deviceId)]);

export const serverSettings = pgTable('server_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const invites = pgTable('invites', {
  code: text('code').primaryKey(),
  maxUses: integer('max_uses').notNull().default(0),
  uses: integer('uses').notNull().default(0),
  note: text('note'),
  createdAt: wide('created_at').notNull(),
});

export const counters = pgTable('counters', {
  metaBytes: wide('meta_bytes').notNull().default(0),
  userId: text('user_id').primaryKey(),
  seq: wide('seq').notNull().default(0),
});

export const devices = pgTable(
  'devices',
  {
    id: text('id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    label: text('label'),
    hostname: text('hostname'),
    platform: text('platform'),
    lastIp: text('last_ip'),
    pendingAction: text('pending_action'),
    revokedBefore: wide('revoked_before'),
    lastSeq: wide('last_seq').notNull().default(0),
    lastSeenAt: wide('last_seen_at'),
    createdAt: wide('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.id] }), index('devices_user_idx').on(t.userId)],
);

export const files = pgTable(
  'files',
  {
    userId: text('user_id').notNull(),
    pathId: text('path_id').notNull(),
    rev: integer('rev').notNull(),
    seq: wide('seq').notNull(),
    deleted: boolean('deleted').notNull().default(false),
    deletedAt: wide('deleted_at'),
    metaBlob: bytea('meta_blob'),
    size: wide('size'),
    mtimeHint: wide('mtime_hint'),
    updatedBy: text('updated_by'),
    authorId: text('author_id'),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pathId] }), index('files_user_seq_idx').on(t.userId, t.seq)],
);

export const fileChunks = pgTable(
  'file_chunks',
  {
    userId: text('user_id').notNull(),
    pathId: text('path_id').notNull(),
    idx: integer('idx').notNull(),
    chunkId: text('chunk_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.pathId, t.idx] }),
    index('file_chunks_chunk_idx').on(t.userId, t.chunkId),
  ],
);

export const chunks = pgTable(
  'chunks',
  {
    chunkId: text('chunk_id').notNull(),
    userId: text('user_id').notNull(),
    size: wide('size').notNull(),
    refcount: integer('refcount').notNull().default(0),
    createdAt: wide('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.chunkId] }), index('chunks_user_ref_idx').on(t.userId, t.refcount)],
);

export const fileVersions = pgTable(
  'file_versions',
  {
    userId: text('user_id').notNull(),
    pathId: text('path_id').notNull(),
    rev: integer('rev').notNull(),
    seq: wide('seq').notNull(),
    metaBlob: bytea('meta_blob'),
    size: wide('size'),
    chunkIds: text('chunk_ids').notNull(),
    deviceId: text('device_id'),
    authorId: text('author_id'),
    createdAt: wide('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.pathId, t.rev] })],
);

export const changelog = pgTable(
  'changelog',
  {
    userId: text('user_id').notNull(),
    seq: wide('seq').notNull(),
    pathId: text('path_id').notNull(),
    op: text('op').notNull(),
    rev: integer('rev').notNull(),
    deviceId: text('device_id'),
    authorId: text('author_id'),
    createdAt: wide('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.seq] }), index('changelog_created_at_idx').on(t.createdAt)],
);

export const noteShares = pgTable(
  'note_shares',
  {
    token: text('token').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    cipher: text('cipher').notNull(),
    titleBlob: text('title_blob'),
    viewCount: integer('view_count').notNull().default(0),
    maxViews: integer('max_views'),
    expiresAt: wide('expires_at'),
    exhaustedAt: wide('exhausted_at'),
    createdAt: wide('created_at').notNull(),
    updatedAt: wide('updated_at').notNull(),
  },
  (t) => [index('note_shares_user_idx').on(t.userId)],
);

export const noteShareMedia = pgTable(
  'note_share_media',
  {
    token: text('token')
      .notNull()
      .references(() => noteShares.token, { onDelete: 'cascade' }),
    mediaId: text('media_id').notNull(),
    userId: text('user_id').notNull(),
    size: wide('size').notNull(),
    createdAt: wide('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.token, t.mediaId] }), index('note_share_media_user_idx').on(t.userId)],
);

export const folderShares = pgTable(
  'folder_shares',
  {
    shareId: text('share_id').primaryKey(),
    ownerId: text('owner_id').notNull(),
    titleBlob: text('title_blob'),
    nameBlob: text('name_blob'),
    ownerPathBlob: text('owner_path_blob'),
    keyEpoch: integer('key_epoch').notNull().default(0),
    rotationPending: boolean('rotation_pending').notNull().default(false),
    createdAt: wide('created_at').notNull(),
    updatedAt: wide('updated_at').notNull(),
  },
  (t) => [index('folder_shares_owner_idx').on(t.ownerId)],
);

export const folderShareMembers = pgTable(
  'folder_share_members',
  {
    shareId: text('share_id').notNull(),
    userId: text('user_id').notNull(),
    role: text('role').notNull(),
    wrappedFolderKey: text('wrapped_folder_key').notNull(),
    granterPubKey: text('granter_pub_key').notNull(),
    status: text('status').notNull(),
    addedAt: wide('added_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.shareId, t.userId] }), index('folder_share_members_user_idx').on(t.userId)],
);

export const scopeCursors = pgTable(
  'scope_cursors',
  {
    scopeId: text('scope_id').notNull(),
    deviceId: text('device_id').notNull(),
    userId: text('user_id').notNull(),
    lastSeq: wide('last_seq').notNull().default(0),
    updatedAt: wide('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.scopeId, t.deviceId, t.userId] }), index('scope_cursors_scope_idx').on(t.scopeId)],
);

export const userSettings = pgTable('user_settings', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  globalExclusionsBlob: text('global_exclusions_blob'),
  rev: integer('rev').notNull().default(0),
  updatedAt: wide('updated_at'),
  trustBlob: text('trust_blob'),
  trustRev: integer('trust_rev').notNull().default(0),
});

export const storageDeletes = pgTable('storage_deletes', {
  key: text('key').primaryKey(),
  generation: wide('generation').notNull().default(1),
  retryAt: wide('retry_at').notNull().default(0),
});
