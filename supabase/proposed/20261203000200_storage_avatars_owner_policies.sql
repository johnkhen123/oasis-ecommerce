-- ============================================================================
-- Oasis Clothing — avatars Storage policies: corrected fix
-- ============================================================================
-- SUPERSEDED — DO NOT RUN. The live preflight showed the avatars bucket is
-- still public = true and three objects have neither owner metadata nor a uid
-- path; this file assumes the bucket is already private and would hide them.
-- Use 20261204000100_storage_avatars_owner_policies_v2.sql instead, which
-- gates on those files and refuses to proceed silently.
--
-- STATUS: PROPOSED. Nothing in this file has been executed against the live
-- project. It sits in supabase/proposed/ on purpose, so no `supabase db push`
-- or migration run can pick it up.
--
-- APPLY AS: the project owner, in Dashboard -> SQL Editor.
--
-- WHY
--
-- Live `storage.objects` has exactly one policy that can reach the avatars
-- bucket:
--
--     "Allow public avatar uploads 1oj01fe_0"   INSERT   to public
--     with check (bucket_id = 'avatars')
--
-- and none of avatars_select_own / insert_own / update_own / delete_own that
-- migration 20261127000400_storage_avatars.sql is supposed to leave behind
-- (its sweep would have dropped that public policy, so 0004 never committed).
--
-- Two consequences:
--   * INSERT to public + a bucket-only WITH CHECK means anyone, signed in or
--     not, can write ANY object name into the bucket, including into another
--     customer's `<uid>/` folder;
--   * there is no SELECT policy for `authenticated`, so
--     storage.createSignedUrl() is denied. The upload can succeed and the
--     photo still never renders: AccountPanel.jsx uploads, then asks for a
--     signed URL for a private bucket, and that second call is what fails.
--
-- WHAT PART 1 DOES (single transaction — all or nothing)
--
--   1. keeps the `avatars` bucket private; sets the 5 MiB / image-only limits
--      only where the bucket has none, so an existing limit is never loosened;
--   2. removes the public avatar INSERT policy and any other PERMISSIVE policy
--      that can reach avatars. It matches on *reach* (does the expression name
--      `avatars` and no other bucket), not on the policy name, because the
--      Dashboard appends a suffix that changes every time it is re-created;
--   3. preserves wildcard policies (no `bucket_id` filter at all): before
--      dropping one it re-creates a bucket-scoped copy, verbatim, for every
--      other existing bucket. Other buckets therefore keep exactly the access
--      they have now;
--   4. creates the four owner-only policies `to authenticated` (customers and
--      managers are both `authenticated`), each limited to the caller's own
--      rows;
--   5. asserts the result from `pg_policies` inside the transaction: exactly
--      four policies with the right commands and role, no other permissive
--      policy reaching avatars, bucket private, and the same number of
--      `storage.objects` rows as before. Any failure raises and rolls back the
--      whole file.
--
-- WHAT IT DOES NOT TOUCH
--
--   * no row of storage.objects is inserted, updated or deleted — the old
--     avatar files without owner metadata stay byte-for-byte as they are;
--   * no policy of another bucket is dropped or rewritten: a policy whose
--     expression names only product-images (or any other bucket) is left
--     alone, and a wildcard one is replaced by bucket-scoped copies first;
--   * no public-schema table, function, grant or auth setting.
--
-- A policy whose expression names `avatars` AND another bucket cannot be split
-- from text without changing that other bucket, so the file ABORTS before any
-- DDL and names it. Split it per bucket in Dashboard -> Storage -> Policies,
-- then re-run. Restrictive policies (they can only narrow, never grant) are
-- left in place and reported; live has none.
--
-- OWNERSHIP — read from the catalog, never assumed
--
-- `owner_id text` is the column the Storage API fills from the JWT `sub`
-- today; `owner uuid` is the deprecated one; some projects have both. The
-- predicate is built at run time:
--     coalesce(owner_id::text, owner::text) = (select auth.uid()::text)
-- Both sides are text because auth.uid() returns uuid and PostgreSQL has no
-- implicit uuid <-> text comparison. If neither column exists the file aborts.
--
-- OBJECT NAME — the app writes `${session.user.id}/${Date.now()}.${ext}`
-- (src/components/storefront/AccountPanel.jsx), so the first path segment is
-- the uploader's uid.
--
-- OLD FILES WITHOUT owner_id: SELECT / UPDATE / DELETE accept a row when
-- either the owner column is the caller OR the first path segment is the
-- caller's uid. That second half is what keeps pre-existing avatar files
-- readable for their uploader without backfilling or touching them. INSERT
-- requires the uid folder and, when Storage supplies an owner, that owner must
-- be the caller (null owner is allowed so an upload cannot fail merely because
-- this project's Storage version does not populate the column).
--
-- EXECUTION ORDER
--   1. Run PART 0 alone (read-only). Record its output.
--   2. Confirm decision list 0.4 shows only "avatars-scoped" rows, and check
--      0.5: files whose first segment is not a uid will not be visible to
--      anyone after this fix (they already are not — there is no SELECT policy
--      today). Decide separately whether to backfill them; this file never does.
--   3. Run PART 1. It either commits and prints "verified", or raises and
--      changes nothing.
--   4. Run PART 2. Every check must be PASS.
--   5. Test one customer upload and one manager upload in the app.
--
-- ROLLBACK (not recommended — re-opens the bucket to anonymous writes):
--   drop policy if exists avatars_select_own on storage.objects;
--   drop policy if exists avatars_insert_own on storage.objects;
--   drop policy if exists avatars_update_own on storage.objects;
--   drop policy if exists avatars_delete_own on storage.objects;
--   create policy "Allow public avatar uploads" on storage.objects
--     for insert to public with check (bucket_id = 'avatars');
-- ============================================================================


-- ############################################################################
-- PART 0 — READ-ONLY PREFLIGHT (run this alone first)
-- ############################################################################

-- 0.1 Which ownership columns does storage.objects really have?
select a.attname                              as column_name,
       format_type(a.atttypid, a.atttypmod)   as column_type
  from pg_attribute a
 where a.attrelid = to_regclass('storage.objects')
   and a.attname in ('owner_id', 'owner', 'bucket_id', 'name')
   and not a.attisdropped
 order by a.attname;

-- 0.2 Bucket state and how many objects each bucket holds.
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

-- 0.4 Decision list: what PART 1 will do with each permissive policy that
--     reaches avatars. Expect exactly the public avatar upload policy as
--     "avatars-scoped"; any other row means PART 1 will preserve (wildcard) or
--     abort (spans two buckets).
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

-- 0.5 Existing avatar objects: how many can be attributed to a uid folder, and
--     how many carry no owner metadata at all. Nothing is modified by PART 1;
--     this only shows what stays visible through the path fallback.
select o.bucket_id,
       split_part(o.name, '/', 1) as first_path_segment,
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
 group by o.bucket_id, split_part(o.name, '/', 1)
 order by first_path_segment;


-- ############################################################################
-- PART 1 — MIGRATION (idempotent; all or nothing)
-- ############################################################################
begin;

do $avatars$
declare
  v_intended text[] := array[
    'avatars_select_own', 'avatars_insert_own',
    'avatars_update_own', 'avatars_delete_own'
  ];

  v_has_owner      boolean;
  v_has_owner_id   boolean;
  v_owner_type     text;
  v_owner_id_type  text;

  v_owner_col      text;   -- ownership expression, cast to text
  v_own            text;   -- "row owned by the caller"
  v_owner_is_null  text;
  v_path_own       text := 'split_part(name, ''/'', 1) = (select auth.uid()::text)';
  v_read_own       text;   -- owned by the caller OR in the caller's folder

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

  v_objects_before bigint;
  v_objects_after  bigint;
  v_created        integer;
  v_bad            integer;
  v_bad_names      text;
  v_leaks          integer;
  v_leak_names     text;
begin
  if to_regclass('storage.objects') is null or to_regclass('storage.buckets') is null then
    raise exception
      'storage.objects / storage.buckets are not visible to this role. Run PART 1 as the project owner in the SQL editor. Nothing was changed.';
  end if;

  select count(*) into v_objects_before from storage.objects;

  -- -------------------------------------------------------------------------
  -- 1. Keep the avatars bucket private. Never widen an existing limit.
  -- -------------------------------------------------------------------------
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', false, 5242880,
          array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
  on conflict (id) do update
    set public             = false,
        file_size_limit    = coalesce(storage.buckets.file_size_limit, excluded.file_size_limit),
        allowed_mime_types = coalesce(storage.buckets.allowed_mime_types, excluded.allowed_mime_types);

  -- -------------------------------------------------------------------------
  -- 2. Detect the ownership column and build the predicates.
  -- -------------------------------------------------------------------------
  select exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner' and not a.attisdropped),
         exists (select 1 from pg_attribute a
                  where a.attrelid = 'storage.objects'::regclass
                    and a.attname = 'owner_id' and not a.attisdropped)
    into v_has_owner, v_has_owner_id;

  if not v_has_owner and not v_has_owner_id then
    raise exception
      'storage.objects has neither owner_id nor owner, so ownership cannot be proven. Nothing was changed.';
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

  -- -------------------------------------------------------------------------
  -- 3. Classify every policy by reach. Nothing is dropped in this phase, so an
  --    abort here leaves the database untouched.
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
      -- Wildcard: it reaches avatars, but other buckets rely on it. Re-create a
      -- scoped copy per other bucket FIRST, then drop the wildcard. Identical
      -- access for those buckets; the avatars hole closes.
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
          'Cannot drop storage policy "%": this role does not own storage.objects. Nothing was changed. Drop it in Dashboard -> Storage -> Policies and re-run.',
          v_name;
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
        'Cannot create the four avatars policies: this role does not own storage.objects. Nothing was changed (the whole transaction rolls back, so the current public policy is still in place). Run PART 1 as the project owner.';
  end;

  -- -------------------------------------------------------------------------
  -- 6. Assert the outcome from the catalog, then commit or roll back.
  -- -------------------------------------------------------------------------
  select count(*) into v_created
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname = any (v_intended);

  select count(*),
         string_agg(p.policyname, ', ' order by p.policyname)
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

  if v_created <> 4 then
    raise exception 'Post-check failed: % of the 4 owner policies exist. Nothing was committed.', v_created;
  end if;

  if v_leaks > 0 then
    raise exception
      'Post-check failed: % permissive policy(ies) can still reach avatars: %. Nothing was committed.',
      v_leaks, coalesce(v_leak_names, 'unknown');
  end if;

  if (select b.public from storage.buckets b where b.id = 'avatars') then
    raise exception 'Post-check failed: the avatars bucket is still public. Nothing was committed.';
  end if;

  select count(*) into v_objects_after from storage.objects;
  if v_objects_after <> v_objects_before then
    raise exception
      'Post-check failed: storage.objects row count changed from % to %. Nothing was committed.',
      v_objects_before, v_objects_after;
  end if;

  raise notice 'verified: avatars private, 4 owner-only policies for authenticated, no other permissive policy reaches it, % object row(s) untouched',
    v_objects_after;
  raise notice 'restrictive policies left in place: %', coalesce(array_to_string(v_restrictive, '; '), '(none)');
  raise notice 'wildcard policies preserved per bucket: %', coalesce(array_to_string(v_preserved, ', '), '(none)');
end;
$avatars$;

commit;


-- ############################################################################
-- PART 2 — POST-MIGRATION VERIFICATION (read-only)
-- ############################################################################

-- 2.1 PASS/FAIL summary.
select check_name, result
  from (
    select 1 as n, 'avatars bucket is private' as check_name,
           case when (select b.public from storage.buckets b where b.id = 'avatars')
                then 'FAIL' else 'PASS' end as result
    union all
    select 2, 'four avatars policies exist',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and policyname in ('avatars_select_own', 'avatars_insert_own',
                                            'avatars_update_own', 'avatars_delete_own')) = 4
                then 'PASS' else 'FAIL' end
    union all
    select 3, 'all four are authenticated-only with the right command',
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
    select 4, 'each policy compares ownership with auth.uid()',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and policyname in ('avatars_select_own', 'avatars_insert_own',
                                            'avatars_update_own', 'avatars_delete_own')
                         and coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%owner%'
                         and coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%auth.uid()%') = 4
                then 'PASS' else 'FAIL' end
    union all
    select 5, 'no other permissive policy reaches avatars',
           case when (select count(*) from pg_policies
                       where schemaname = 'storage' and tablename = 'objects'
                         and policyname not in ('avatars_select_own', 'avatars_insert_own',
                                                'avatars_update_own', 'avatars_delete_own')
                         and permissive = 'PERMISSIVE'
                         and (coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%avatars%'
                           or coalesce(qual, '') || ' ' || coalesce(with_check, '') not ilike '%bucket_id%')) = 0
                then 'PASS' else 'FAIL' end
    union all
    select 6, 'public avatar upload policy is gone',
           case when exists (select 1 from pg_policies
                              where schemaname = 'storage' and tablename = 'objects'
                                and policyname like 'Allow public avatar upload%')
                then 'FAIL' else 'PASS' end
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

-- 2.3 Every other policy, to compare against PART 0 output. product-images
--     rows must match the preflight name/roles/expressions exactly.
select policyname, cmd, permissive, array_to_string(roles, ',') as roles,
       coalesce(qual, '(none)')       as using_expression,
       coalesce(with_check, '(none)') as with_check_expression
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname not in ('avatars_select_own', 'avatars_insert_own',
                          'avatars_update_own', 'avatars_delete_own')
 order by policyname;

-- 2.4 Object counts, unchanged by the migration. `no_owner` files remain on
--     disk exactly as they were; they are readable by the uid in their path.
select bucket_id,
       count(*) as objects,
       count(*) filter (
         where coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is null
       ) as no_owner
  from storage.objects o
 group by bucket_id
 order by bucket_id;
