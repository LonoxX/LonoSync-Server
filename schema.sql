SET check_function_bodies = false;

CREATE FUNCTION public.account_metadata() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  parts text[] := '{}';
  delta record;
BEGIN
  IF TG_OP <> 'DELETE' THEN
    parts := array_append(parts, format('SELECT user_id, %s AS cost FROM added', TG_ARGV[0]));
  END IF;
  IF TG_OP <> 'INSERT' THEN
    parts := array_append(parts, format('SELECT user_id, -(%s) AS cost FROM removed', TG_ARGV[0]));
  END IF;
  FOR delta IN EXECUTE 'SELECT user_id, sum(cost)::bigint AS bytes FROM (' ||
    array_to_string(parts, ' UNION ALL ') || ') changes GROUP BY user_id HAVING sum(cost) <> 0 ORDER BY user_id'
  LOOP
    UPDATE counters SET meta_bytes = meta_bytes + delta.bytes
      WHERE user_id = delta.user_id AND meta_bytes + delta.bytes >= 0;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing or inconsistent metadata counter'; END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE FUNCTION public.change_cost() RETURNS bigint
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT 224::bigint $$;
CREATE FUNCTION public.chunk_link_cost() RETURNS bigint
    LANGUAGE sql IMMUTABLE
    AS $$ SELECT 192::bigint $$;
CREATE FUNCTION public.file_cost(blob bytea) RETURNS bigint
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT 256::bigint + coalesce(octet_length(blob),0)
$$;
CREATE FUNCTION public.version_cost(blob bytea, ids text) RETURNS bigint
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT file_cost(blob) + coalesce(octet_length(ids),0)
$$;
CREATE TABLE public.chunks (
    chunk_id text NOT NULL,
    user_id text NOT NULL,
    size bigint NOT NULL,
    refcount integer DEFAULT 0 NOT NULL,
    created_at bigint NOT NULL
);
CREATE TABLE public.counters (
    user_id text NOT NULL,
    seq bigint DEFAULT 0 NOT NULL,
    meta_bytes bigint DEFAULT 0 NOT NULL
);
CREATE TABLE public.folder_share_members (
    share_id text NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    wrapped_folder_key text NOT NULL,
    granter_pub_key text NOT NULL,
    status text NOT NULL,
    added_at bigint NOT NULL
);
CREATE TABLE public.folder_shares (
    share_id text NOT NULL,
    owner_id text NOT NULL,
    title_blob text,
    name_blob text,
    owner_path_blob text,
    key_epoch integer DEFAULT 0 NOT NULL,
    rotation_pending boolean DEFAULT false NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL
);
CREATE TABLE public.note_share_media (
    token text NOT NULL,
    media_id text NOT NULL,
    user_id text NOT NULL,
    size bigint NOT NULL,
    created_at bigint NOT NULL
);
CREATE TABLE public.note_shares (
    token text NOT NULL,
    user_id text NOT NULL,
    cipher text NOT NULL,
    title_blob text,
    view_count integer DEFAULT 0 NOT NULL,
    created_at bigint NOT NULL,
    updated_at bigint NOT NULL,
    max_views integer,
    expires_at bigint,
    exhausted_at bigint
);
CREATE TABLE public.user_settings (
    user_id text NOT NULL,
    global_exclusions_blob text,
    rev integer DEFAULT 0 NOT NULL,
    updated_at bigint,
    trust_blob text,
    trust_rev integer DEFAULT 0 NOT NULL
);
CREATE TABLE public.users (
    id text NOT NULL,
    username text NOT NULL,
    auth_hash text NOT NULL,
    enc_salt bytea,
    enc_check bytea,
    wrapped_key bytea,
    pub_key text,
    wrapped_priv_key text,
    role text DEFAULT 'user'::text NOT NULL,
    quota_bytes bigint,
    tokens_valid_after bigint,
    created_at bigint NOT NULL,
    auth_version integer DEFAULT 2 NOT NULL,
    quota_grace_bytes bigint DEFAULT 0 NOT NULL,
    quota_grace_until bigint
);
CREATE VIEW public.account_usage AS
 SELECT id,
    ((( SELECT (COALESCE(sum(chunks.size), (0)::numeric))::bigint AS "coalesce"
           FROM public.chunks
          WHERE ((chunks.user_id = u.id) OR (chunks.user_id IN ( SELECT folder_shares.share_id
                   FROM public.folder_shares
                  WHERE (folder_shares.owner_id = u.id))))) + ( SELECT COALESCE(sum((octet_length(note_shares.cipher) + COALESCE(octet_length(note_shares.title_blob), 0))), (0)::bigint) AS "coalesce"
           FROM public.note_shares
          WHERE (note_shares.user_id = u.id))) + ( SELECT (COALESCE(sum(note_share_media.size), (0)::numeric))::bigint AS "coalesce"
           FROM public.note_share_media
          WHERE (note_share_media.user_id = u.id))) AS content_bytes,
    (((( SELECT (COALESCE(sum(counters.meta_bytes), (0)::numeric))::bigint AS "coalesce"
           FROM public.counters
          WHERE ((counters.user_id = u.id) OR (counters.user_id IN ( SELECT folder_shares.share_id
                   FROM public.folder_shares
                  WHERE (folder_shares.owner_id = u.id))))) + ( SELECT COALESCE(sum((((192 + COALESCE(octet_length(folder_shares.title_blob), 0)) + COALESCE(octet_length(folder_shares.name_blob), 0)) + COALESCE(octet_length(folder_shares.owner_path_blob), 0))), (0)::bigint) AS "coalesce"
           FROM public.folder_shares
          WHERE (folder_shares.owner_id = u.id))) + ( SELECT COALESCE(sum(((160 + COALESCE(octet_length(folder_share_members.wrapped_folder_key), 0)) + COALESCE(octet_length(folder_share_members.granter_pub_key), 0))), (0)::bigint) AS "coalesce"
           FROM (public.folder_share_members
             JOIN public.folder_shares USING (share_id))
          WHERE (folder_shares.owner_id = u.id))) + ( SELECT COALESCE(sum((COALESCE(octet_length(user_settings.global_exclusions_blob), 0) + COALESCE(octet_length(user_settings.trust_blob), 0))), (0)::bigint) AS "coalesce"
           FROM public.user_settings
          WHERE (user_settings.user_id = u.id))) AS meta_bytes
   FROM public.users u;
CREATE TABLE public.changelog (
    user_id text NOT NULL,
    seq bigint NOT NULL,
    path_id text NOT NULL,
    op text NOT NULL,
    rev integer NOT NULL,
    device_id text,
    author_id text,
    created_at bigint NOT NULL
);
CREATE TABLE public.device_sessions (
    session_id text NOT NULL,
    user_id text NOT NULL,
    device_id text NOT NULL,
    revoked boolean DEFAULT false NOT NULL,
    expires bigint
);
CREATE TABLE public.devices (
    id text NOT NULL,
    user_id text NOT NULL,
    label text,
    hostname text,
    platform text,
    last_ip text,
    pending_action text,
    revoked_before bigint,
    last_seq bigint DEFAULT 0 NOT NULL,
    last_seen_at bigint,
    created_at bigint NOT NULL
);
CREATE TABLE public.file_chunks (
    user_id text NOT NULL,
    path_id text NOT NULL,
    idx integer NOT NULL,
    chunk_id text NOT NULL
);
CREATE TABLE public.file_versions (
    user_id text NOT NULL,
    path_id text NOT NULL,
    rev integer NOT NULL,
    seq bigint NOT NULL,
    meta_blob bytea,
    size bigint,
    chunk_ids text NOT NULL,
    device_id text,
    author_id text,
    created_at bigint NOT NULL
);
CREATE TABLE public.files (
    user_id text NOT NULL,
    path_id text NOT NULL,
    rev integer NOT NULL,
    seq bigint NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    deleted_at bigint,
    meta_blob bytea,
    size bigint,
    mtime_hint bigint,
    updated_by text,
    author_id text
);
CREATE TABLE public.invites (
    code text NOT NULL,
    max_uses integer DEFAULT 0 NOT NULL,
    uses integer DEFAULT 0 NOT NULL,
    note text,
    created_at bigint NOT NULL
);
CREATE VIEW public.meta_recount AS
 SELECT user_id,
    (sum(cost))::bigint AS bytes
   FROM ( SELECT files.user_id,
            public.file_cost(files.meta_blob) AS cost
           FROM public.files
        UNION ALL
         SELECT file_versions.user_id,
            public.version_cost(file_versions.meta_blob, file_versions.chunk_ids) AS version_cost
           FROM public.file_versions
        UNION ALL
         SELECT file_chunks.user_id,
            public.chunk_link_cost() AS chunk_link_cost
           FROM public.file_chunks
        UNION ALL
         SELECT changelog.user_id,
            public.change_cost() AS change_cost
           FROM public.changelog) entries
  GROUP BY user_id;
CREATE TABLE public.scope_cursors (
    scope_id text NOT NULL,
    device_id text NOT NULL,
    user_id text NOT NULL,
    last_seq bigint DEFAULT 0 NOT NULL,
    updated_at bigint NOT NULL
);
CREATE TABLE public.server_settings (
    key text NOT NULL,
    value text NOT NULL
);
CREATE TABLE public.storage_deletes (
    key text NOT NULL,
    generation bigint DEFAULT 1 NOT NULL,
    retry_at bigint DEFAULT 0 NOT NULL
);
ALTER TABLE ONLY public.changelog
    ADD CONSTRAINT changelog_user_id_seq_pk PRIMARY KEY (user_id, seq);
ALTER TABLE ONLY public.chunks
    ADD CONSTRAINT chunks_user_id_chunk_id_pk PRIMARY KEY (user_id, chunk_id);
ALTER TABLE ONLY public.counters
    ADD CONSTRAINT counters_pkey PRIMARY KEY (user_id);
ALTER TABLE ONLY public.device_sessions
    ADD CONSTRAINT device_sessions_pkey PRIMARY KEY (session_id);
ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_user_id_id_pk PRIMARY KEY (user_id, id);
ALTER TABLE ONLY public.file_chunks
    ADD CONSTRAINT file_chunks_user_id_path_id_idx_pk PRIMARY KEY (user_id, path_id, idx);
ALTER TABLE ONLY public.file_versions
    ADD CONSTRAINT file_versions_user_id_path_id_rev_pk PRIMARY KEY (user_id, path_id, rev);
ALTER TABLE ONLY public.files
    ADD CONSTRAINT files_user_id_path_id_pk PRIMARY KEY (user_id, path_id);
ALTER TABLE ONLY public.folder_share_members
    ADD CONSTRAINT folder_share_members_share_id_user_id_pk PRIMARY KEY (share_id, user_id);
ALTER TABLE ONLY public.folder_shares
    ADD CONSTRAINT folder_shares_pkey PRIMARY KEY (share_id);
ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_pkey PRIMARY KEY (code);
ALTER TABLE ONLY public.note_share_media
    ADD CONSTRAINT note_share_media_token_media_id_pk PRIMARY KEY (token, media_id);
ALTER TABLE ONLY public.note_shares
    ADD CONSTRAINT note_shares_pkey PRIMARY KEY (token);
ALTER TABLE ONLY public.scope_cursors
    ADD CONSTRAINT scope_cursors_scope_id_device_id_user_id_pk PRIMARY KEY (scope_id, device_id, user_id);
ALTER TABLE ONLY public.server_settings
    ADD CONSTRAINT server_settings_pkey PRIMARY KEY (key);
ALTER TABLE ONLY public.storage_deletes
    ADD CONSTRAINT storage_deletes_pkey PRIMARY KEY (key);
ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_unique UNIQUE (username);
CREATE INDEX changelog_created_at_idx ON public.changelog USING btree (created_at);
CREATE INDEX chunks_user_ref_idx ON public.chunks USING btree (user_id, refcount);
CREATE INDEX device_sessions_owner ON public.device_sessions USING btree (user_id, device_id);
CREATE INDEX devices_user_idx ON public.devices USING btree (user_id);
CREATE INDEX file_chunks_chunk_idx ON public.file_chunks USING btree (user_id, chunk_id);
CREATE INDEX files_user_seq_idx ON public.files USING btree (user_id, seq);
CREATE INDEX folder_share_members_user_idx ON public.folder_share_members USING btree (user_id);
CREATE INDEX folder_shares_owner_idx ON public.folder_shares USING btree (owner_id);
CREATE INDEX note_share_media_user_idx ON public.note_share_media USING btree (user_id);
CREATE INDEX note_shares_user_idx ON public.note_shares USING btree (user_id);
CREATE INDEX scope_cursors_scope_idx ON public.scope_cursors USING btree (scope_id);
CREATE UNIQUE INDEX users_username_lower_idx ON public.users USING btree (lower(username));
CREATE TRIGGER meta_delete AFTER DELETE ON public.changelog REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('change_cost()');
CREATE TRIGGER meta_delete AFTER DELETE ON public.file_chunks REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('chunk_link_cost()');
CREATE TRIGGER meta_delete AFTER DELETE ON public.file_versions REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('version_cost(meta_blob, chunk_ids)');
CREATE TRIGGER meta_delete AFTER DELETE ON public.files REFERENCING OLD TABLE AS removed FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('file_cost(meta_blob)');
CREATE TRIGGER meta_insert AFTER INSERT ON public.changelog REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('change_cost()');
CREATE TRIGGER meta_insert AFTER INSERT ON public.file_chunks REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('chunk_link_cost()');
CREATE TRIGGER meta_insert AFTER INSERT ON public.file_versions REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('version_cost(meta_blob, chunk_ids)');
CREATE TRIGGER meta_insert AFTER INSERT ON public.files REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('file_cost(meta_blob)');
CREATE TRIGGER meta_update AFTER UPDATE ON public.changelog REFERENCING OLD TABLE AS removed NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('change_cost()');
CREATE TRIGGER meta_update AFTER UPDATE ON public.file_chunks REFERENCING OLD TABLE AS removed NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('chunk_link_cost()');
CREATE TRIGGER meta_update AFTER UPDATE ON public.file_versions REFERENCING OLD TABLE AS removed NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('version_cost(meta_blob, chunk_ids)');
CREATE TRIGGER meta_update AFTER UPDATE ON public.files REFERENCING OLD TABLE AS removed NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION public.account_metadata('file_cost(meta_blob)');
ALTER TABLE ONLY public.device_sessions
    ADD CONSTRAINT device_sessions_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);
ALTER TABLE ONLY public.note_share_media
    ADD CONSTRAINT note_share_media_token_note_shares_token_fk FOREIGN KEY (token) REFERENCES public.note_shares(token) ON DELETE CASCADE;
ALTER TABLE ONLY public.note_shares
    ADD CONSTRAINT note_shares_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);
ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id);
RESET check_function_bodies;
