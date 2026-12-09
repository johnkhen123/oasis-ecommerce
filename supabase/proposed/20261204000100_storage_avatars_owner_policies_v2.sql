-- ============================================================================
-- Oasis Clothing — avatars Storage policies: REVISION 2 (static, unexecuted)
-- ============================================================================
-- STATUS: PROPOSED. Nothing in this file has been executed against the live
-- project. It lives in supabase/proposed/ so no migration run picks it up.
--
-- Supersedes 20261203000200_storage_avatars_owner_policies.sql. Do not run v1:
-- it assumed the bucket was already private and would have hidden the three
-- legacy files without saying so.
--
-- WHAT THE LIVE PREFLIGHT CHANGED
--
--   * the avatars bucket is public = true, with NO file_size_limit and NO
--     allowed_mime_types. Every avatar object is therefore readable by anyone
--     holding a URL today, and the three legacy files are readable ONLY for
--     that reason;
--   * storage.objects has both owner (uuid) and owner_id (text);
--   * exactly one storage.objects policy exists in total, bucket-scoped to
--     avatars, so no other bucket can be affected by removing it;
--   * 6 objects: 3 under <uid>/ with owner metadata, and 3 with neither owner
--     metadata nor a uid first path segment:
--         0.04229469341977965.jpg
--         0.1886278892180553.jpg
--         1794752475596_w65gdoxyx9.jpg
--
-- Making the bucket private and adding the four owner policies would leave
-- those three readable by nobody, silently. This revision refuses to do that
-- by accident: SECTION 1B aborts unless every avatar object is either
-- attributable to a user or explicitly acknowledged as junk.
--
-- SECTIONS (and what each is allowed to touch)
--
--   0    read-only preflight                    SAFE TO RUN NOW — no writes
--   1A   legacy ownership backfill              NEEDS EXPLICIT APPROVAL
--                                               UPDATE storage.objects.owner/owner_id
--                                               only; never name, content or a row
--   1B   bucket private + four policies         NEEDS EXPLICIT APPROVAL
--                                               storage.buckets row + policies
--   1C   profiles.avatar_url public -> path     NEEDS EXPLICIT APPROVAL
--                                               UPDATE public.profiles.avatar_url
--   2    read-only verification                 SAFE AFTER 1A/1B/1C — no writes
--
-- RUN NEXT: SECTION 0 only. Stop there and read 0.6/0.7/0.9 before touching
-- 1A or 1B. Nothing else in this file is safe to run until you have decided
-- what happens to 1794752475596_w65gdoxyx9.jpg.
--
-- WHY THE THREE FILES ARE THE HARD PART
--
-- They are not merely "old". Their names carry no uid, and neither column has
-- an owner, so after the bucket turns private no policy can match them:
--   * the SELECT/UPDATE/DELETE owners check matches owner OR <uid>/path;
--   * an INSERT-time path check cannot retroactively help;
--   * a public bucket URL stops working the moment public = false.
--
-- The app makes it worse in a specific way: resolveAvatarUrl() passes any
-- http(s) value straight through (AccountPanel.jsx), so a profile that stores
-- a full public URL will keep requesting that dead URL and fall back to the
-- default avatar — the photo would look deleted even though the object is
-- intact and now correctly owned. SECTION 1C rewrites those stored values to
-- the object path so the app signs them instead.
--
-- OWNERSHIP EVIDENCE — exact, never circumstantial
--
-- An object is attributable only when a stored reference names it exactly:
--   * public.profiles.avatar_url equals the object name, or ends with it
--     (covers a stored full public URL), or
--   * auth.users.raw_user_meta_data->>'avatar_url' does.
-- Exactly one distinct user must match. Zero candidates = unattributed;
-- two or more = ambiguous. Both are left untouched and reported. Timestamp
-- proximity to a signup is NOT evidence and is not used. A name you verified
-- by other means can be pinned in v_manual_owner; nothing is ever inferred.
--
-- ============================================================================


-- ############################################################################
-- SECTION 0 — READ-ONLY PREFLIGHT (safe to run now)
-- ############################################################################

-- 0.1 Ownership columns that actually exist.
select a.attname                              as column_name,
       format_type(a.atttypid, a.atttypmod)   as column_type
  from pg_attribute a
 where a.attrelid = to_regclass('storage.objects')
   and a.attname in ('owner_id', 'owner', 'bucket_id', 'name')
   and not a.attisdropped
 order by a.attname;

-- 0.2 Every bucket: visibility, limits, object counts. Compare this with 2.6.
select b.id,
       b.public,
       b.file_size_limit,
       b.allowed_mime_types,
       (select count(*) from storage.objects o where o.bucket_id = b.id) as objects
  from storage.buckets b
 order by b.id;

-- 0.3 Every storage.objects policy, classified by the buckets it can reach.
select p.policyname,
       p.cmd,
       p.permissive,
       array_to_string(p.roles, ',') as roles,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
           then 'NO — applies to EVERY bucket'
         else 'yes'
       end as bucket_filter,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%' then 'YES'
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%' then 'YES (bucket-wide)'
         else 'no'
       end as reaches_avatars,
       coalesce((
         select string_agg(b.id, ', ' order by b.id)
           from storage.buckets b
          where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%' || b.id || '%'
       ), '-') as buckets_named,
       coalesce(p.qual, '(none)')       as using_expression,
       coalesce(p.with_check, '(none)') as with_check_expression
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
 order by p.policyname;

-- 0.4 Decision list: what 1B will do with each permissive policy reaching
--     avatars. Expect one "avatars-scoped" row (the public upload policy).
select p.policyname,
       p.cmd,
       array_to_string(p.roles, ',') as roles,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
           then 'wildcard: a bucket-scoped copy is created for every other bucket, then this one is dropped'
         when exists (
                select 1 from storage.buckets b
                 where b.id <> 'avatars'
                   and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%' || b.id || '%'
              )
           then 'ABORT: names avatars AND another bucket; split it per bucket first'
         else 'avatars-scoped: dropped and replaced by the four owner policies'
       end as planned_handling
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
   and p.policyname not in ('avatars_select_own', 'avatars_insert_own',
                            'avatars_update_own', 'avatars_delete_own')
   and p.permissive = 'PERMISSIVE'
   and (
        coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
     or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
       )
 order by p.policyname;

-- 0.5 Avatar objects grouped by first path segment.
select split_part(o.name, '/', 1) as first_path_segment,
       (split_part(o.name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
         as first_segment_is_uuid,
       count(*) as objects,
       count(*) filter (
         where coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
       ) as objects_without_owner,
       min(o.created_at) as oldest,
       max(o.created_at) as newest
  from storage.objects o
 where o.bucket_id = 'avatars'
 group by split_part(o.name, '/', 1)
 order by first_path_segment;

-- 0.6 The six objects one by one, with the visibility each will have once the
--     bucket is private. Anything labelled ORPHAN is what 1B will refuse to
--     hide until you decide.
select o.name,
       o.id,
       pg_size_pretty(nullif(o.metadata ->> 'size', '')::bigint) as size,
       o.metadata ->> 'mimetype'                                  as mimetype,
       o.created_at,
       to_jsonb(o) ->> 'owner'    as owner_uuid,
       to_jsonb(o) ->> 'owner_id' as owner_id_text,
       split_part(o.name, '/', 1) as first_segment,
       (split_part(o.name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
         as path_has_uid,
       (coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner')
          ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
         as owner_is_uid,
       case
         when (split_part(o.name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'readable: uid in path'
         when (coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner')
                 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'readable: owner metadata'
         else 'ORPHAN — hidden from every user once the bucket is private'
       end as visibility_after
  from storage.objects o
 where o.bucket_id = 'avatars'
 order by o.name;

-- 0.7a Evidence in public.profiles. `match` = exact object name, `url_suffix` =
--      a stored URL whose last path segment is the object name. Two rows for
--      one file means two different users claim it: ambiguous, do not guess.
select o.name                              as object_name,
       p.id                                as candidate_uid,
       p.email,
       p.avatar_url                        as stored_value,
       case when p.avatar_url = o.name then 'exact' else 'url_suffix' end as match,
       'profiles.avatar_url'               as source
  from storage.objects o
  join public.profiles p
    on p.avatar_url is not null
   and btrim(p.avatar_url) <> ''
   and ( p.avatar_url = o.name
         or regexp_replace(split_part(p.avatar_url, '?', 1), '^.*/', '') = o.name )
 where o.bucket_id = 'avatars'
 order by o.name, p.id;

-- 0.7b The same from auth.users metadata. If this errors with
--      "permission denied", run 0.7a only; the backfill degrades the same way.
select o.name                                        as object_name,
       u.id                                          as candidate_uid,
       u.email,
       u.raw_user_meta_data ->> 'avatar_url'         as stored_value,
       case when u.raw_user_meta_data ->> 'avatar_url' = o.name
            then 'exact' else 'url_suffix' end        as match,
       'auth.users.raw_user_meta_data'               as source
  from storage.objects o
  join auth.users u
    on coalesce(u.raw_user_meta_data ->> 'avatar_url', '') <> ''
   and ( u.raw_user_meta_data ->> 'avatar_url' = o.name
         or regexp_replace(split_part(u.raw_user_meta_data ->> 'avatar_url', '?', 1), '^.*/', '') = o.name )
 where o.bucket_id = 'avatars'
 order by o.name, u.id;

-- 0.7c Verdict per avatar object: how many distinct users claim it.
with evidence as (
  select o.name, p.id as uid
    from storage.objects o
    join public.profiles p
      on p.avatar_url is not null
     and btrim(p.avatar_url) <> ''
     and ( p.avatar_url = o.name
           or regexp_replace(split_part(p.avatar_url, '?', 1), '^.*/', '') = o.name )
   where o.bucket_id = 'avatars'
  union
  select o.name, u.id
    from storage.objects o
    join auth.users u
      on coalesce(u.raw_user_meta_data ->> 'avatar_url', '') <> ''
     and ( u.raw_user_meta_data ->> 'avatar_url' = o.name
           or regexp_replace(split_part(u.raw_user_meta_data ->> 'avatar_url', '?', 1), '^.*/', '') = o.name )
   where o.bucket_id = 'avatars'
)
select o.name,
       coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') as owner_text,
       count(distinct e.uid) as candidate_users,
       coalesce(string_agg(distinct e.uid::text, ', '), '-') as candidates,
       case
         when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
           then 'already owned — 1A skips it'
         when (split_part(o.name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'uid path — 1A skips it'
         when count(distinct e.uid) = 1 then 'verifiable: 1A will set ownership'
         when count(distinct e.uid) = 0 then 'UNATTRIBUTED: no stored reference; 1A leaves it'
         else 'AMBIGUOUS: several users claim it; 1A leaves it'
       end as verdict
  from storage.objects o
  left join evidence e on e.name = o.name
 where o.bucket_id = 'avatars'
 group by o.id, o.name
 order by o.name;

-- 0.8 Content fingerprint, EXCLUDING owner columns. 1A and 1B must leave this
--     identical; 2.5 recomputes it. created_at and metadata are in the hash so
--     a replaced file would show up here even with the same name.
select bucket_id,
       count(*) as objects,
       md5(string_agg(id::text || '|' || name || '|' || created_at::text
                      || '|' || coalesce(metadata::text, ''), E'\n' order by id))
         as content_fingerprint
  from storage.objects
 group by bucket_id
 order by bucket_id;

-- 0.9 What the change does to each file, and what has to happen first.
select o.name,
       case
         when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
           then 'stays readable by its owner'
         when (split_part(o.name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'stays readable through the uid path fallback'
         else 'hides unless 1A attributes it or you acknowledge it in 1B'
       end as outcome,
       case
         when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
           then 'none'
         when (split_part(o.name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'none'
         else 'decide: 1A / manual pin / acknowledge as junk'
       end as action_needed
  from storage.objects o
 where o.bucket_id = 'avatars'
 order by o.name;


-- ############################################################################
-- SECTION 1A — LEGACY OWNERSHIP BACKFILL (NEEDS EXPLICIT APPROVAL)
-- ############################################################################
-- Touches: storage.objects.owner / owner_id on provable legacy rows only.
-- Never: bucket_id, name, metadata, created_at, content, or any row count.
--
-- An object is updated only when exactly ONE distinct user is found through an
-- exact stored reference (0.7a/0.7b). Zero candidates, or two or more, leaves
-- it untouched and prints it. Re-running is a no-op: attributed objects no
-- longer have a null owner, so they are not candidates.
--
-- v_manual_owner pins a file you verified by other means, e.g.
--   v_manual_owner jsonb := '{"1794752475596_w65gdoxyx9.jpg": "00000000-0000-0000-0000-000000000000"}'::jsonb;
-- Leave it empty and nothing is ever guessed.
begin;

do $legacy$
declare
  v_uuid_re       constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v_has_owner     boolean;
  v_has_owner_id  boolean;
  v_set           text;
  v_rec           record;
  v_uid           uuid;
  v_updated       integer := 0;
  v_ambiguous     text;
  v_unattributed  text;
  v_objects_before bigint;
  v_objects_after  bigint;
  v_fp_before     text;
  v_fp_after      text;

  -- Pin a user only when you have verified it independently. Keys are exact
  -- object names. Empty means "decide nothing automatically".
  v_manual_owner  jsonb := '{}'::jsonb;
begin
  if to_regclass('storage.objects') is null then
    raise exception 'storage.objects is not visible to this role. Nothing was changed.';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles is not visible, so no stored avatar reference can be checked. Nothing was changed.';
  end if;

  select exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner' and not a.attisdropped),
         exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner_id' and not a.attisdropped)
    into v_has_owner, v_has_owner_id;

  if not v_has_owner and not v_has_owner_id then
    raise exception 'storage.objects has neither owner nor owner_id, so ownership cannot be written. Nothing was changed.';
  end if;

  v_set := case
             when v_has_owner_id and v_has_owner then 'owner_id = $1::text, owner = $1::uuid'
             when v_has_owner_id                then 'owner_id = $1::text'
             else                                    'owner = $1::uuid'
           end;

  select count(*),
         md5(string_agg(id::text || '|' || name || '|' || created_at::text
                        || '|' || coalesce(metadata::text, ''), E'\n' order by id))
    into v_objects_before, v_fp_before
    from storage.objects;

  create temp table _avatar_evidence (object_id uuid, name text, uid uuid, source text) on commit drop;
  create temp table _avatar_plan     (name text, object_id uuid, uid uuid, reason text)     on commit drop;

  -- Evidence 1: a profile row that stores this exact object, as a path or as a
  -- public URL ending in it.
  insert into _avatar_evidence
  select distinct o.id, o.name, p.id, 'profiles.avatar_url'
    from storage.objects o
    join public.profiles p
      on p.avatar_url is not null
     and btrim(p.avatar_url) <> ''
     and ( p.avatar_url = o.name
           or regexp_replace(split_part(p.avatar_url, '?', 1), '^.*/', '') = o.name )
   where o.bucket_id = 'avatars'
     and coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
     and split_part(o.name, '/', 1) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

  -- Evidence 2: the same reference in auth.users metadata. Some projects do
  -- not expose auth.users to the SQL role; that narrows the evidence, it does
  -- not fail the section.
  begin
    insert into _avatar_evidence
    select distinct o.id, o.name, u.id, 'auth.users.raw_user_meta_data'
      from storage.objects o
      join auth.users u
        on coalesce(u.raw_user_meta_data ->> 'avatar_url', '') <> ''
       and ( u.raw_user_meta_data ->> 'avatar_url' = o.name
             or regexp_replace(split_part(u.raw_user_meta_data ->> 'avatar_url', '?', 1), '^.*/', '') = o.name )
     where o.bucket_id = 'avatars'
       and coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
       and split_part(o.name, '/', 1) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  exception
    when insufficient_privilege or undefined_column or undefined_table then
      raise notice 'auth.users metadata not readable (%), evidence limited to public.profiles', sqlerrm;
  end;

  -- Plan: objects with exactly one distinct candidate user.
  insert into _avatar_plan (name, object_id, uid, reason)
  select e.name,
         e.object_id,
         min(e.uid::text)::uuid,
         'one reference in ' || string_agg(distinct e.source, ', ')
    from _avatar_evidence e
   group by e.name, e.object_id
  having count(distinct e.uid) = 1;

  -- Manual pins replace the evidence-derived plan and are validated, never
  -- trusted blindly.
  for v_rec in select key as name, value #>> '{}' as uid_text from jsonb_each(v_manual_owner) loop
    begin
      v_uid := v_rec.uid_text::uuid;
    exception
      when invalid_text_representation then
        raise exception 'v_manual_owner["%"] is not a UUID (%). Nothing was changed.', v_rec.name, v_rec.uid_text;
    end;

    delete from _avatar_plan where name = v_rec.name;

    insert into _avatar_plan (name, object_id, uid, reason)
    select o.name, o.id, v_uid, 'manual pin'
      from storage.objects o
     where o.bucket_id = 'avatars'
       and o.name = v_rec.name
       and coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
       and split_part(o.name, '/', 1) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    if not found then
      raise exception 'v_manual_owner names "%", which is not an ownerless avatar object outside a uid folder. Nothing was changed.', v_rec.name;
    end if;
  end loop;

  for v_rec in select * from _avatar_plan order by name loop
    execute format('update storage.objects set %s where id = $2 and bucket_id = ''avatars''', v_set)
      using v_rec.uid, v_rec.object_id;
    v_updated := v_updated + 1;
    raise notice 'owner set: "%" -> % (%)', v_rec.name, v_rec.uid, v_rec.reason;
  end loop;

  -- Fail closed: only owner columns may have moved.
  select count(*),
         md5(string_agg(id::text || '|' || name || '|' || created_at::text
                        || '|' || coalesce(metadata::text, ''), E'\n' order by id))
    into v_objects_after, v_fp_after
    from storage.objects;

  if v_objects_after <> v_objects_before then
    raise exception 'storage.objects row count changed % -> %. Nothing was committed.', v_objects_before, v_objects_after;
  end if;
  if v_fp_after is distinct from v_fp_before then
    raise exception 'A name, timestamp or metadata value changed, not just ownership. Nothing was committed.';
  end if;

  select string_agg(x.name, ', ' order by x.name) into v_ambiguous
    from (select e.name
            from _avatar_evidence e
           group by e.name, e.object_id
          having count(distinct e.uid) > 1) x;

  select string_agg(o.name, ', ' order by o.name) into v_unattributed
    from storage.objects o
   where o.bucket_id = 'avatars'
     and coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
     and split_part(o.name, '/', 1) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

  raise notice '1A rows updated: %', v_updated;
  if v_ambiguous is not null then
    raise notice 'AMBIGUOUS, left untouched (resolve by hand, or pin in v_manual_owner): %', v_ambiguous;
  end if;
  if v_unattributed is not null then
    raise notice 'STILL UNATTRIBUTED, left untouched (1B will refuse to hide these until acknowledged): %', v_unattributed;
  end if;
  raise notice 'storage.objects: % row(s) before and after; content fingerprint unchanged (%)', v_objects_after, v_fp_after;
end;
$legacy$;

commit;

-- 1A result, read-only: owner state of every avatar object.
select name,
       to_jsonb(o) ->> 'owner'    as owner_uuid,
       to_jsonb(o) ->> 'owner_id' as owner_id_text,
       case
         when coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
           then 'owned'
         when (split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'readable through uid path'
         else 'STILL ORPHAN'
       end as state
  from storage.objects o
 where bucket_id = 'avatars'
 order by name;


-- ############################################################################
-- SECTION 1B — BUCKET PRIVATE + FOUR OWNER POLICIES (NEEDS EXPLICIT APPROVAL)
-- ############################################################################
-- One transaction. It either commits and prints "verified", or raises and
-- changes nothing at all.
--
-- Read this before running: 1B makes the bucket private. Every avatar object
-- that is neither owned nor inside a uid folder becomes unreadable, so the
-- block below ABORTS on those unless you list their exact names in
-- v_acknowledged_orphans. That list is the only way to proceed without a
-- verified owner, and it must match the orphans exactly — a stale or mistyped
-- entry also aborts.
begin;

do $avatars$
declare
  v_intended text[] := array[
    'avatars_select_own', 'avatars_insert_own',
    'avatars_update_own', 'avatars_delete_own'
  ];

  -- Files you accept becoming inaccessible. Exact object names, nothing else.
  -- Empty = refuse to hide anything.
  v_acknowledged_orphans text[] := '{}'::text[];

  v_has_owner      boolean;
  v_has_owner_id   boolean;
  v_owner_type     text;
  v_owner_id_type  text;

  v_owner_col      text;
  v_own            text;
  v_owner_is_null  text;
  v_path_own       text := 'split_part(name, ''/'', 1) = (select auth.uid()::text)';
  v_read_own       text;

  v_other          text[];
  v_rec            record;
  v_expr           text;
  v_roles          text;
  v_sql            text;
  v_bucket         text;
  v_name           text;
  v_drop           text[] := array[]::text[];
  v_preserved      text[] := array[]::text[];
  v_restrictive    text[] := array[]::text[];

  v_orphans        text[];
  v_objects_before bigint;
  v_objects_after  bigint;
  v_created        integer;
  v_leaks          integer;
  v_leak_names     text;
  v_lost           integer;
  v_lost_names     text;
  v_unexpected     integer;
  v_unexpected_names text;
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception
      'storage.objects / storage.buckets are not visible to this role. Run 1B as the project owner in the SQL editor. Nothing was changed.';
  end if;

  select count(*) into v_objects_before from storage.objects;

  -- -------------------------------------------------------------------------
  -- 0. Fail closed on files this change would hide. Nothing has been written
  --    yet, so an abort here leaves the public bucket exactly as it is.
  -- -------------------------------------------------------------------------
  select array_agg(o.name order by o.name) into v_orphans
    from storage.objects o
   where o.bucket_id = 'avatars'
     -- coalesce(..., false) matters: with a null owner the regex yields NULL,
     -- and NOT (NULL OR false) is NULL, which would silently drop the row.
     and not (
       coalesce(
         coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner')
           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
         false)
       or coalesce(
         split_part(o.name, '/', 1)
           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
         false)
     );

  if v_orphans is not null then
    if v_acknowledged_orphans is null or array_length(v_acknowledged_orphans, 1) is null then
      raise exception E'The avatars bucket would become unreadable for % file(s) with no owner and no uid folder:\n  %\n\nRun SECTION 1A to attribute them, pin them in 1A''s v_manual_owner, or list these exact names in v_acknowledged_orphans if you accept that they become inaccessible. Nothing was changed.',
        array_length(v_orphans, 1), array_to_string(v_orphans, E'\n  ');
    end if;

    if exists (select 1 from unnest(v_orphans) n where n <> all (v_acknowledged_orphans))
       or exists (select 1 from unnest(v_acknowledged_orphans) n where n <> all (v_orphans)) then
      raise exception E'v_acknowledged_orphans does not match the files that would be hidden.\nWould be hidden: %\nAcknowledged:    %\nNothing was changed.',
        array_to_string(v_orphans, ', '), array_to_string(v_acknowledged_orphans, ', ');
    end if;
  elsif v_acknowledged_orphans is not null and array_length(v_acknowledged_orphans, 1) is not null then
    -- Only reachable on a re-run, after those files were attributed or already
    -- acknowledged. Nothing can be hidden: the guard above compares the live
    -- orphan set with this list every run, so a stale entry only matters while
    -- something is still an orphan.
    raise notice 'v_acknowledged_orphans is inert on this run: no avatar object is an orphan. Still checked against every future orphan (%).',
      array_to_string(v_acknowledged_orphans, ', ');
  end if;

  -- -------------------------------------------------------------------------
  -- 1. Bucket: private, size and image-type limits. Never widen an existing
  --    limit: coalesce keeps whatever is already stricter.
  -- -------------------------------------------------------------------------
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', false, 5242880,
          array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
  on conflict (id) do update
    set public             = false,
        file_size_limit    = coalesce(storage.buckets.file_size_limit, excluded.file_size_limit),
        allowed_mime_types = coalesce(storage.buckets.allowed_mime_types, excluded.allowed_mime_types);

  -- -------------------------------------------------------------------------
  -- 2. Ownership predicates from the catalog.
  -- -------------------------------------------------------------------------
  select exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner' and not a.attisdropped),
         exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner_id' and not a.attisdropped)
    into v_has_owner, v_has_owner_id;

  if not v_has_owner and not v_has_owner_id then
    raise exception 'storage.objects has neither owner_id nor owner, so ownership cannot be proven. Nothing was changed.';
  end if;

  select max(format_type(a.atttypid, a.atttypmod)) into v_owner_type
    from pg_attribute a
   where a.attrelid = 'storage.objects'::regclass and a.attname = 'owner' and not a.attisdropped;
  select max(format_type(a.atttypid, a.atttypmod)) into v_owner_id_type
    from pg_attribute a
   where a.attrelid = 'storage.objects'::regclass and a.attname = 'owner_id' and not a.attisdropped;

  if v_has_owner_id and v_has_owner then
    v_owner_col := 'coalesce(owner_id::text, owner::text)';
  elsif v_has_owner_id then
    v_owner_col := 'owner_id::text';
  else
    v_owner_col := 'owner::text';
  end if;

  v_own           := format('%s = (select auth.uid()::text)', v_owner_col);
  v_owner_is_null := format('%s is null', v_owner_col);
  v_read_own      := format('(%s or %s)', v_own, v_path_own);

  raise notice 'ownership columns: owner=% owner_id=%', coalesce(v_owner_type, 'absent'), coalesce(v_owner_id_type, 'absent');
  raise notice 'owner predicate: %', v_own;

  select array_agg(b.id order by b.id) into v_other
    from storage.buckets b where b.id <> 'avatars';

  -- Snapshot every policy, so 2.3 and the post-check can prove that policies
  -- for other buckets are byte-identical afterwards.
  create temp table _policies_before on commit drop as
  select p.policyname, p.cmd, p.permissive,
         array_to_string(p.roles, ',') as roles,
         coalesce(p.qual, '')          as qual,
         coalesce(p.with_check, '')    as with_check
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects';

  -- Policies that cannot reach avatars: they must survive untouched.
  create temp table _policies_keep on commit drop as
  select b.* from _policies_before b
   where b.policyname <> all (v_intended)
     and coalesce(b.qual, '') || ' ' || b.with_check ilike '%bucket_id%'
     and coalesce(b.qual, '') || ' ' || b.with_check not ilike '%avatars%';

  -- -------------------------------------------------------------------------
  -- 3. Classify every policy by reach. Nothing is dropped in this phase.
  -- -------------------------------------------------------------------------
  for v_rec in
    select p.policyname, p.cmd, p.permissive, p.roles, p.qual, p.with_check
      from pg_policies p
     where p.schemaname = 'storage'
       and p.tablename  = 'objects'
       and p.policyname <> all (v_intended)
     order by p.policyname
  loop
    v_expr := coalesce(v_rec.qual, '') || ' ' || coalesce(v_rec.with_check, '');

    if v_rec.permissive <> 'PERMISSIVE' then
      if v_expr ilike '%avatars%' then
        v_restrictive := array_append(v_restrictive,
          v_rec.policyname || ' (' || lower(v_rec.cmd) || ': restrictive, avatars-scoped — cannot grant access, left in place; review it if uploads are unexpectedly blocked)');
      end if;
      continue;
    end if;

    if v_expr ilike '%avatars%' and exists (
         select 1 from unnest(coalesce(v_other, array[]::text[])) as b(id)
          where v_expr ilike '%' || b.id || '%'
       ) then
      raise exception
        'Storage policy "%" (%) names the avatars bucket AND another bucket, so it cannot be removed without changing that other bucket. Nothing was changed. Split it per bucket in Dashboard -> Storage -> Policies, then re-run.',
        v_rec.policyname, v_rec.cmd;
    end if;

    if v_expr ilike '%bucket_id%' then
      if v_expr ilike '%avatars%' then
        v_drop := array_append(v_drop, v_rec.policyname);   -- avatars only
      end if;                                               -- else: other bucket, untouched
    elsif v_expr ilike '%avatars%' then
      v_drop := array_append(v_drop, v_rec.policyname);     -- no bucket filter, avatars by path
    elsif v_other is null then
      v_drop := array_append(v_drop, v_rec.policyname);     -- bucket-wide, no other bucket exists
    else
      -- Wildcard: other buckets rely on it. Re-create a scoped copy per other
      -- bucket FIRST, then drop the wildcard.
      select string_agg(
               case when r::text = 'public' then 'public' else quote_ident(r::text) end,
               ', ' order by r::text)
        into v_roles
        from unnest(v_rec.roles) as r;

      foreach v_bucket in array v_other loop
        v_name := left(format('avatars_fix_%s_%s_%s',
                              lower(v_rec.cmd), v_bucket,
                              substr(md5(v_rec.policyname), 1, 8)), 63);

        v_sql := format('create policy %I on storage.objects for %s to %s',
                        v_name, lower(v_rec.cmd), v_roles);
        if v_rec.cmd in ('ALL', 'SELECT', 'UPDATE', 'DELETE') then
          v_sql := v_sql || format(' using ((%s) and bucket_id = %L)',
                                   coalesce(v_rec.qual, 'true'), v_bucket);
        end if;
        if v_rec.cmd in ('ALL', 'INSERT', 'UPDATE') then
          v_sql := v_sql || format(' with check ((%s) and bucket_id = %L)',
                                   coalesce(v_rec.with_check, v_rec.qual, 'true'), v_bucket);
        end if;

        execute format('drop policy if exists %I on storage.objects', v_name);
        execute v_sql;
        v_preserved := array_append(v_preserved, v_name);
        raise notice 'wildcard policy "%" preserved as "%" for bucket "%"',
          v_rec.policyname, v_name, v_bucket;
      end loop;

      v_drop := array_append(v_drop, v_rec.policyname);
    end if;
  end loop;

  raise notice 'policies to drop: %', coalesce(array_to_string(v_drop, ', '), '(none)');

  -- -------------------------------------------------------------------------
  -- 4. Drop what reaches avatars. A failure aborts and rolls back everything.
  -- -------------------------------------------------------------------------
  foreach v_name in array v_drop loop
    begin
      execute format('drop policy if exists %I on storage.objects', v_name);
      raise notice 'dropped storage policy "%"', v_name;
    exception
      when insufficient_privilege then
        raise exception
          'Cannot drop storage policy "%": this role does not own storage.objects. Nothing was changed.', v_name;
    end;
  end loop;

  -- -------------------------------------------------------------------------
  -- 5. The four owner-only policies. Old definitions go first so a failed
  --    CREATE can never leave a stale one in force.
  -- -------------------------------------------------------------------------
  foreach v_name in array v_intended loop
    begin
      execute format('drop policy if exists %I on storage.objects', v_name);
    exception
      when insufficient_privilege then
        raise exception
          'Cannot replace storage policy "%": this role does not own storage.objects. Nothing was changed.', v_name;
    end;
  end loop;

  begin
    execute format(
      'create policy avatars_select_own on storage.objects
         for select to authenticated
         using (bucket_id = ''avatars'' and %s)', v_read_own);

    execute format(
      'create policy avatars_insert_own on storage.objects
         for insert to authenticated
         with check (bucket_id = ''avatars'' and %s and (%s or %s))',
      v_path_own, v_owner_is_null, v_own);

    execute format(
      'create policy avatars_update_own on storage.objects
         for update to authenticated
         using (bucket_id = ''avatars'' and %s)
         with check (bucket_id = ''avatars'' and %s and (%s or %s))',
      v_read_own, v_path_own, v_owner_is_null, v_own);

    execute format(
      'create policy avatars_delete_own on storage.objects
         for delete to authenticated
         using (bucket_id = ''avatars'' and %s)', v_read_own);
  exception
    when insufficient_privilege then
      raise exception
        'Cannot create the four avatars policies: this role does not own storage.objects. Nothing was changed (the transaction rolls back, so the current public policy is still in place). Run 1B as the project owner.';
  end;

  -- -------------------------------------------------------------------------
  -- 6. Assert the outcome, then commit or roll back.
  -- -------------------------------------------------------------------------
  select count(*) into v_created
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname = any (v_intended);

  select count(*), string_agg(p.policyname, ', ' order by p.policyname)
    into v_leaks, v_leak_names
    from pg_policies p
   where p.schemaname = 'storage'
     and p.tablename  = 'objects'
     and p.policyname <> all (v_intended)
     and p.permissive = 'PERMISSIVE'
     and (
          coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
       or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
         );

  -- Policies for other buckets: present, identical, untouched.
  select count(*), string_agg(b.policyname, ', ' order by b.policyname)
    into v_lost, v_lost_names
    from _policies_keep b
   where not exists (
     select 1 from pg_policies p
      where p.schemaname = 'storage' and p.tablename = 'objects'
        and p.policyname = b.policyname
        and p.cmd = b.cmd
        and p.permissive = b.permissive
        and array_to_string(p.roles, ',') = b.roles
        and coalesce(p.qual, '') = b.qual
        and coalesce(p.with_check, '') = b.with_check
   );

  -- Nothing new except the four policies and the wildcard copies.
  select count(*), string_agg(p.policyname, ', ' order by p.policyname)
    into v_unexpected, v_unexpected_names
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.policyname <> all (v_intended)
     and p.policyname not like 'avatars\_fix\_%'
     and not exists (select 1 from _policies_before b where b.policyname = p.policyname);

  if v_created <> 4 then
    raise exception 'Post-check failed: % of the 4 owner policies exist. Nothing was committed.', v_created;
  end if;
  if v_leaks > 0 then
    raise exception
      'Post-check failed: % permissive policy(ies) can still reach avatars: %. Nothing was committed.',
      v_leaks, coalesce(v_leak_names, 'unknown');
  end if;
  if v_lost > 0 then
    raise exception
      'Post-check failed: % policy(ies) for other buckets changed or vanished: %. Nothing was committed.',
      v_lost, coalesce(v_lost_names, 'unknown');
  end if;
  if v_unexpected > 0 then
    raise exception
      'Post-check failed: unexpected new policy(ies): %. Nothing was committed.',
      coalesce(v_unexpected_names, 'unknown');
  end if;
  if (select b.public from storage.buckets b where b.id = 'avatars') then
    raise exception 'Post-check failed: the avatars bucket is still public. Nothing was committed.';
  end if;
  if (select b.file_size_limit from storage.buckets b where b.id = 'avatars') is null then
    raise exception 'Post-check failed: the avatars bucket has no file size limit. Nothing was committed.';
  end if;
  if (select b.allowed_mime_types from storage.buckets b where b.id = 'avatars') is null then
    raise exception 'Post-check failed: the avatars bucket has no MIME allowlist. Nothing was committed.';
  end if;

  select count(*) into v_objects_after from storage.objects;
  if v_objects_after <> v_objects_before then
    raise exception
      'Post-check failed: storage.objects row count changed from % to %. Nothing was committed.',
      v_objects_before, v_objects_after;
  end if;

  raise notice 'verified: avatars private, 4 owner-only policies for authenticated, no other permissive policy reaches it, limits set, % object row(s) untouched, other-bucket policies identical',
    v_objects_after;
  raise notice 'restrictive policies left in place: %', coalesce(array_to_string(v_restrictive, '; '), '(none)');
  raise notice 'wildcard policies preserved per bucket: %', coalesce(array_to_string(v_preserved, ', '), '(none)');
  raise notice 'acknowledged orphans (still stored, now unreachable): %', coalesce(array_to_string(v_acknowledged_orphans, ', '), '(none)');
end;
$avatars$;

commit;


-- ############################################################################
-- SECTION 1C — PROFILES HOLDING A PUBLIC URL (NEEDS EXPLICIT APPROVAL)
-- ############################################################################
-- Run AFTER 1B. Touches: public.profiles.avatar_url only.
--
-- The app passes any http(s) value through unchanged (AccountPanel.jsx,
-- resolveAvatarUrl), so a profile that stores
--   https://<project>.supabase.co/storage/v1/object/public/avatars/<object>
-- keeps requesting a URL that stops working when the bucket turns private and
-- shows the default avatar — indistinguishable from "my photo disappeared".
--
-- This rewrites exactly those values to the object path, and only where the
-- object is now owned by that same profile. A value that already is a path is
-- left alone, so re-running updates 0 rows. Before 1B this section would make
-- things worse (there is no SELECT policy to sign with yet), which is why it
-- comes after.
begin;

do $profiles$
declare
  v_rows integer := 0;
begin
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles is not visible. Nothing was changed.';
  end if;

  update public.profiles p
     set avatar_url = o.name
    from storage.objects o
   where o.bucket_id = 'avatars'
     and p.avatar_url ~* '^https?://'
     and regexp_replace(split_part(p.avatar_url, '?', 1), '^.*/', '') = o.name
     and coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') = p.id::text;

  get diagnostics v_rows = row_count;
  raise notice '1C profiles.avatar_url rewritten from public URL to object path: %', v_rows;
end;
$profiles$;

commit;

-- 1C result, read-only: any avatar value still pointing at a public URL.
select p.id,
       p.email,
       p.avatar_url,
       case when p.avatar_url ~* '^https?://'
            then 'still a public URL — will not load once the bucket is private'
            else 'object path — signed on read' end as state
  from public.profiles p
 where p.avatar_url is not null
   and p.avatar_url <> ''
 order by p.avatar_url ~* '^https?://' desc, p.id;


-- ############################################################################
-- SECTION 2 — READ-ONLY VERIFICATION (safe after 1A / 1B / 1C)
-- ############################################################################

-- 2.1 PASS/FAIL summary.
select check_name, result
  from (
    select 1 as n, 'avatars bucket is private' as check_name,
           case when (select b.public from storage.buckets b where b.id = 'avatars')
                then 'FAIL' else 'PASS' end as result
    union all
    select 2, 'file size limit is set and no larger than 5 MiB',
           case when (select b.file_size_limit from storage.buckets b where b.id = 'avatars')
                     between 1 and 5242880
                then 'PASS' else 'FAIL' end
    union all
    select 3, 'MIME allowlist is set and image-only',
           case when (select b.allowed_mime_types from storage.buckets b where b.id = 'avatars') is not null
                 and (select bool_and(m like 'image/%')
                        from storage.buckets b, unnest(b.allowed_mime_types) m
                       where b.id = 'avatars')
                then 'PASS' else 'FAIL' end
    union all
    select 4, 'four avatars policies exist',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and policyname in ('avatars_select_own', 'avatars_insert_own',
                                            'avatars_update_own', 'avatars_delete_own')) = 4
                then 'PASS' else 'FAIL' end
    union all
    select 5, 'all four are authenticated-only with the right command',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and array_to_string(roles, ',') = 'authenticated'
                         and (policyname, cmd) in (
                               ('avatars_select_own', 'SELECT'),
                               ('avatars_insert_own', 'INSERT'),
                               ('avatars_update_own', 'UPDATE'),
                               ('avatars_delete_own', 'DELETE'))) = 4
                then 'PASS' else 'FAIL' end
    union all
    select 6, 'each policy compares ownership with auth.uid()',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and policyname in ('avatars_select_own', 'avatars_insert_own',
                                            'avatars_update_own', 'avatars_delete_own')
                         and coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%owner%'
                         and coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%auth.uid()%') = 4
                then 'PASS' else 'FAIL' end
    union all
    select 7, 'public avatar upload policy is gone',
           case when exists (select 1 from pg_policies
                              where schemaname = 'storage' and tablename = 'objects'
                                and policyname like 'Allow public avatar upload%')
                then 'FAIL' else 'PASS' end
    union all
    select 8, 'no other permissive policy reaches avatars',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and policyname not in ('avatars_select_own', 'avatars_insert_own',
                                                'avatars_update_own', 'avatars_delete_own')
                         and permissive = 'PERMISSIVE'
                         and (coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%avatars%'
                           or coalesce(qual, '') || ' ' || coalesce(with_check, '') not ilike '%bucket_id%')) = 0
                then 'PASS' else 'FAIL' end
    union all
    select 9, 'no avatar object is left without owner and without a uid path',
           case when (select count(*) from storage.objects o
                       where o.bucket_id = 'avatars'
                         and not (
                           coalesce(
                             coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner')
                               ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
                             false)
                           or coalesce(
                             split_part(o.name, '/', 1)
                               ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
                             false)
                         )) = 0
                then 'PASS'
                else 'INFO — acknowledged orphan(s) remain, see 2.4' end
  ) checks
 order by n;

-- 2.2 The four policies, in full.
select policyname, cmd, array_to_string(roles, ',') as roles,
       coalesce(qual, '(none)')       as using_expression,
       coalesce(with_check, '(none)') as with_check_expression
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname in ('avatars_select_own', 'avatars_insert_own',
                      'avatars_update_own', 'avatars_delete_own')
 order by policyname;

-- 2.3 Every other policy, to compare against 0.3.
select policyname, cmd, permissive, array_to_string(roles, ',') as roles,
       coalesce(qual, '(none)')       as using_expression,
       coalesce(with_check, '(none)') as with_check_expression
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname not in ('avatars_select_own', 'avatars_insert_own',
                          'avatars_update_own', 'avatars_delete_own')
 order by policyname;

-- 2.4 Per-object visibility. `ACKNOWLEDGED ORPHAN` is expected only for names
--     you listed in 1B; anything else here needs attention.
select o.name,
       to_jsonb(o) ->> 'owner'    as owner_uuid,
       to_jsonb(o) ->> 'owner_id' as owner_id_text,
       case
         when (coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner')
                 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'readable by owner'
         when (split_part(o.name, '/', 1)
                 ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
           then 'readable through uid path'
         else 'ACKNOWLEDGED ORPHAN — stored, unreachable'
       end as visibility
  from storage.objects o
 where o.bucket_id = 'avatars'
 order by o.name;

-- 2.5 Content fingerprint. Must equal 0.8: no name, timestamp, metadata or row
--     count changed. Ownership is excluded on purpose — that is what 1A wrote.
select bucket_id,
       count(*) as objects,
       md5(string_agg(id::text || '|' || name || '|' || created_at::text
                      || '|' || coalesce(metadata::text, ''), E'\n' order by id))
         as content_fingerprint
  from storage.objects
 group by bucket_id
 order by bucket_id;

-- 2.6 Every bucket. Rows other than avatars must equal 0.2.
select b.id,
       b.public,
       b.file_size_limit,
       b.allowed_mime_types,
       (select count(*) from storage.objects o where o.bucket_id = b.id) as objects
  from storage.buckets b
 order by b.id;
