-- ============================================================================
-- Oasis Clothing — 0004 storage: customer avatars (private bucket)
--
-- Ownership is read from `owner_id`, not `owner`, and it is compared as text.
--
-- Supabase's Storage schema has two ownership columns:
--   * `owner`    — uuid, historical, marked deprecated and slated for removal
--   * `owner_id` — text, the column the Storage API actually fills from the
--                  JWT `sub` claim today; the documented column to use
-- `auth.uid()` returns uuid and PostgreSQL has no implicit text <-> uuid cast,
-- so `owner_id = auth.uid()` raises
--   ERROR: operator does not exist: text = uuid
-- the moment the policy is evaluated, and `owner = auth.uid()` stops working as
-- soon as `owner` is dropped. Both sides are therefore cast to text here.
--
-- The column is detected at run time instead of assumed:
--   * both columns   -> coalesce(owner_id::text, owner::text)   (legacy objects)
--   * owner_id only  -> owner_id::text
--   * owner only     -> owner::text
-- so the same file works on an older project and on one where `owner` is gone.
-- If neither column exists the migration aborts with a readable message rather
-- than creating a policy that silently matches nothing.
--
-- The bucket is PRIVATE: nothing is readable by a bare URL. The app asks the
-- storage API for a short-lived signed URL, which requires the caller to pass
-- the SELECT policy below.
--
-- Inside the `avatars` bucket the object name is <user uuid>/<timestamp>.<ext>
-- (src/pages/CustomerShop.jsx uploads `${session.user.id}/${Date.now()}.${ext}`),
-- so the first path segment is the uploader's auth uid — what the CHECK tests.
--
-- ----------------------------------------------------------------------------
-- Legacy policies: which buckets they reach, and why they are not just dropped
-- ----------------------------------------------------------------------------
-- The live project already carried a policy named "Allow public avatar
-- uploads". Storage policies are OR-ed together, so one permissive policy for
-- anon/PUBLIC re-opens the bucket no matter how strict the owner policies are;
-- dropping only the `avatars_*` names this package introduces would have left
-- that upload path open.
--
-- That policy, however, has no `bucket_id` filter at all: `using (true) with
-- check (true)` applies to EVERY row of storage.objects, so it serves every
-- bucket that exists or ever will exist — `product-images` included. Deleting
-- it outright would silently revoke whatever access it granted on the other
-- buckets. This file therefore classifies each policy by the buckets it can
-- actually reach, using the catalog and storage.buckets (read-only):
--
--   1. no `bucket_id` anywhere in USING / WITH CHECK  -> bucket-wide. It can
--      reach avatars. For every OTHER bucket in storage.buckets the policy is
--      re-created FIRST, under a new name, as a bucket-scoped copy that keeps
--      its command, roles and condition verbatim:
--          using     ((<original>) and bucket_id = any (array[<bucket>]::text[]))
--          with check((<original>) and bucket_id = any (array[<bucket>]::text[]))
--      Only then is the bucket-wide original dropped, so the bucket that
--      depended on it never loses access, even mid-migration. The copy cannot
--      mention the avatars bucket, so no second, hidden avatars path is left.
--      If no other bucket exists there is nothing to preserve and the policy is
--      dropped.
--   2. `bucket_id` present and the condition names the avatars bucket -> the
--      policy is scoped to avatars (or to avatars plus another bucket). Scoped
--      to avatars alone: dropped. Scoped to avatars AND another bucket: the
--      condition would have to be rewritten to keep the other bucket, which
--      cannot be done safely from text, so the migration ABORTS with the policy
--      name and instructions (see "fail-safe" below).
--   3. `bucket_id` present and nothing names avatars -> it cannot reach avatars
--      and is left exactly as it is.
--
-- Known legacy names ("Allow public avatar uploads", the earlier
-- avatars_public_* drafts, ...) are listed below only so the log says which
-- known offender was handled; the decision is made from the policy's reach, not
-- from its name. A policy named for avatars but scoped to another bucket is
-- left alone (and noted), because deleting it would remove that bucket's access.
--
-- Trade-off of the bucket-scoped copies: they enumerate the buckets that exist
-- when this file runs. A bucket created LATER is not covered by them. That is
-- deliberate — the alternative is a wildcard policy, which is exactly the
-- avatars hole being closed. Create per-bucket policies for new buckets.
--
-- ----------------------------------------------------------------------------
-- Fail-safe behaviour
-- ----------------------------------------------------------------------------
-- The file never leaves a state where the avatars bucket is open and the
-- migration reported success:
--   * a policy that spans avatars and another bucket aborts the file before any
--     DDL is applied, naming the policy to split;
--   * a bucket-wide policy with no readable storage.buckets aborts, because it
--     is impossible to know which other buckets have to be preserved;
--   * a CREATE of a bucket-scoped copy, or a DROP, that raises
--     insufficient_privilege aborts the whole file. Every check runs inside the
--     single transaction opened below, so an abort rolls everything back;
--   * replacements are created BEFORE the bucket-wide original is dropped, so a
--     failed create leaves the original (and its other-bucket access) in place;
--   * after the DDL the file re-reads pg_policies and raises if any permissive
--     policy outside the four owner policies can still reach avatars, or has no
--     bucket filter at all. "It ran" and "the hole is closed" are the same
--     statement.
--
-- Transaction semantics: a PL/pgSQL BEGIN ... EXCEPTION block is a
-- subtransaction, so a caught exception rolls back everything inside that
-- block. Each DROP therefore runs in its own tiny exception block (a later
-- failure cannot discard an earlier successful removal), while the four CREATEs
-- share one block: if they fail, the legacy policies are already gone and stay
-- gone, the bucket is left private and fail-closed (no client access at all), a
-- WARNING says exactly that, and verification row 320 fails.
--
-- Existing objects are never touched: the bucket is upserted by id (definition
-- only) and no row of storage.objects is inserted, updated or deleted here.
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- Bucket: private, size and type limited.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  5242880, -- 5 MiB
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
  set public             = false,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- Policies: the uploader owns the object and nobody else reads it.
--
-- Everything is built with EXECUTE format() so the ownership expression is
-- chosen from the catalog rather than guessed. The first path segment must be
-- the uploader's own uid; split_part(name, '/', 1) is used instead of
-- storage.foldername() so the policy does not depend on a storage helper
-- function's signature. <uid>/<timestamp>.<ext> yields <uid> either way.
-- ---------------------------------------------------------------------------
do $$
declare
  v_has_owner     boolean;
  v_has_owner_id  boolean;
  v_owner_type    text;
  v_owner_id_type text;
  v_own           text;
  v_uid           text := '(select auth.uid()::text)';
  v_own_folder    text := 'split_part(name, ''/'', 1) = (select auth.uid()::text)';

  -- Policies this file owns. They are excluded from the sweep and are dropped
  -- and recreated further down, so a re-run replaces them.
  v_intended text[] := array[
    'avatars_select_own', 'avatars_insert_own',
    'avatars_update_own', 'avatars_delete_own'
  ];

  -- Known legacy names, reported by name in the log. The sweep decides by
  -- reach, not by this list.
  v_legacy text[] := array[
    'Allow public avatar uploads',
    'Allow public avatar upload',
    'Allow public avatar reads',
    'Allow public avatar read',
    'Public avatar uploads',
    'Public avatar reads',
    'avatars_public_read',
    'avatars_public_select'
  ];

  v_other_buckets text[];
  v_rec           record;
  v_expr          text;
  v_roles         text;
  v_bucket        text;
  v_base          text;
  v_try           text;
  v_n             integer;
  v_sql           text;
  v_name          text;
  v_drop          text[] := array[]::text[];
  v_new_names     text[] := array[]::text[];
  v_notes         text[] := array[]::text[];
  v_created       integer;
  v_leaks         integer;
  v_leak_nm       text;
begin
  if to_regclass('storage.objects') is null then
    raise exception
      'storage.objects is not visible to this role, so the avatars policies cannot be created. Create the bucket and the four policies from Dashboard -> Storage.';
  end if;

  select exists (
           select 1 from pg_attribute a
            where a.attrelid = 'storage.objects'::regclass
              and a.attname  = 'owner'
              and not a.attisdropped
         ),
         exists (
           select 1 from pg_attribute a
            where a.attrelid = 'storage.objects'::regclass
              and a.attname  = 'owner_id'
              and not a.attisdropped
         )
    into v_has_owner, v_has_owner_id;

  select max(format_type(a.atttypid, a.atttypmod))
    into v_owner_type
    from pg_attribute a
   where a.attrelid = 'storage.objects'::regclass
     and a.attname  = 'owner'
     and not a.attisdropped;

  select max(format_type(a.atttypid, a.atttypmod))
    into v_owner_id_type
    from pg_attribute a
   where a.attrelid = 'storage.objects'::regclass
     and a.attname  = 'owner_id'
     and not a.attisdropped;

  if not v_has_owner and not v_has_owner_id then
    raise exception
      'storage.objects has neither owner_id nor owner. This storage version is not supported by the avatars policies; report the columns of storage.objects before migrating.';
  end if;

  -- Prefer owner_id (current). Fall back to owner and to both for legacy rows.
  if v_has_owner_id and v_has_owner then
    v_own := format('coalesce(owner_id::text, owner::text) = %s', v_uid);
  elsif v_has_owner_id then
    v_own := format('owner_id::text = %s', v_uid);
  else
    v_own := format('owner::text = %s', v_uid);
  end if;

  raise notice
    'storage.objects ownership: owner=% owner_id=% -> predicate (%)',
    coalesce(v_owner_type, 'absent'), coalesce(v_owner_id_type, 'absent'), v_own;

  -- -------------------------------------------------------------------------
  -- The buckets that exist now, minus avatars. These are the buckets a
  -- bucket-wide policy is preserved for. Reading storage.buckets is required:
  -- without it there is no way to know what else such a policy serves, so the
  -- file stops instead of deleting access it cannot account for.
  -- -------------------------------------------------------------------------
  if to_regclass('storage.buckets') is null then
    raise exception
      'storage.buckets is not visible to this role. A bucket-wide storage policy would have to be replaced per bucket, which is impossible without reading storage.buckets, so nothing was changed. Run this file as the project owner (SQL editor) or from Dashboard -> Storage.';
  end if;

  select array_agg(b.id order by b.id)
    into v_other_buckets
    from storage.buckets b
   where b.id <> 'avatars';

  -- -------------------------------------------------------------------------
  -- Phase 1: classify every policy by the buckets it can reach.
  --
  -- Replacements for bucket-wide policies are created here, BEFORE Phase 2
  -- drops anything, so a bucket that relied on such a policy never loses access
  -- — not even if a later statement fails and the transaction aborts.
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

    -- A condition that names the avatars bucket AND another bucket cannot be
    -- split from text: dropping it removes the other bucket's access, keeping
    -- it keeps the avatars hole. Either way is a guess, so stop here — before
    -- any DDL — instead.
    if v_expr ilike '%avatars%' and exists (
         select 1
           from unnest(coalesce(v_other_buckets, array[]::text[])) as b(id)
          where v_expr ilike '%' || b.id || '%'
       ) then
      raise exception
        'Storage policy "%" (for % to %) spans the avatars bucket AND at least one other bucket, so it cannot be replaced without rewriting its condition. Nothing was changed. Split it in Dashboard -> Storage -> Policies: one policy per bucket, with the avatars part owner-only. Then re-run this file.',
        v_rec.policyname, v_rec.cmd, array_to_string(v_rec.roles, ',');
    end if;

    if v_expr ilike '%bucket_id%' then
      -- ---------------------------------------------------------- scoped
      if v_expr ilike '%avatars%' then
        -- Scoped to avatars only. Dropped, whether permissive or restrictive:
        -- for avatars rows it can only open or narrow this bucket, and the four
        -- owner policies below replace it.
        v_drop := array_append(v_drop, v_rec.policyname);
        if v_rec.policyname = any (v_legacy) then
          raise notice
            'legacy storage policy "%" is scoped to the avatars bucket; it will be dropped',
            v_rec.policyname;
        end if;
      else
        -- Scoped to a bucket that is not avatars: cannot reach avatars, so it
        -- is untouched. Note the ones that are only *named* for avatars so the
        -- log explains why verification row 310 still reports the name.
        if v_rec.policyname ilike '%avatar%' or v_rec.policyname = any (v_legacy) then
          v_notes := array_append(v_notes,
            v_rec.policyname || ' (scoped away from avatars; left in place)');
        end if;
      end if;
    else
      -- ------------------------------------------------------- bucket-wide
      if v_rec.permissive <> 'PERMISSIVE' then
        -- A restrictive policy can only narrow what permissive policies allow,
        -- so it cannot open the avatars bucket. Removing it would LOOSEN every
        -- other bucket, so it is left alone.
        v_notes := array_append(v_notes,
          v_rec.policyname || ' (restrictive, no bucket filter; cannot grant access, left in place)');
      elsif v_expr ilike '%avatars%' then
        -- No bucket filter, and the condition mentions avatars by path. It does
        -- not mention another bucket (that case aborted above), so it is
        -- avatars-only in effect and is dropped.
        v_drop := array_append(v_drop, v_rec.policyname);
        raise notice
          'storage policy "%" has no bucket filter but targets avatars by condition; it will be dropped',
          v_rec.policyname;
      elsif v_other_buckets is null then
        v_drop := array_append(v_drop, v_rec.policyname);
        raise notice
          'storage policy "%" applies to every bucket but no other bucket exists; it will be dropped',
          v_rec.policyname;
      else
        -- Re-create the policy for every other bucket, verbatim, plus a
        -- bucket_id filter, then drop the bucket-wide original in Phase 2.
        select string_agg(
                 case when r::text = 'public' then 'public'
                      else quote_ident(r::text) end,
                 ', ' order by r::text)
          into v_roles
          from unnest(v_rec.roles) as r;

        foreach v_bucket in array v_other_buckets
        loop
          v_base := left(format('preserved %s on %s', lower(v_rec.cmd), v_bucket), 60);
          v_try  := v_base;
          v_n    := 1;
          while v_try = any (v_new_names) loop
            v_n   := v_n + 1;
            v_try := left(v_base, 56) || ' #' || v_n;
          end loop;
          v_new_names := array_append(v_new_names, v_try);

          v_sql := format('create policy %I on storage.objects for %s to %s',
                          v_try, lower(v_rec.cmd), v_roles);

          if v_rec.cmd in ('ALL', 'SELECT', 'UPDATE', 'DELETE') then
            v_sql := v_sql || format(
              ' using ((%s) and bucket_id = any (array[%L]::text[]))',
              coalesce(v_rec.qual, 'true'), v_bucket);
          end if;

          if v_rec.cmd in ('ALL', 'INSERT', 'UPDATE') then
            v_sql := v_sql || format(
              ' with check ((%s) and bucket_id = any (array[%L]::text[]))',
              coalesce(v_rec.with_check, v_rec.qual, 'true'), v_bucket);
          end if;

          begin
            -- Names in this namespace belong to this file; replacing one makes
            -- a re-run deterministic instead of accumulating copies.
            execute format('drop policy if exists %I on storage.objects', v_try);
            execute v_sql;
            raise notice
              'storage policy "%" had no bucket filter; re-created as "%" scoped to bucket "%"',
              v_rec.policyname, v_try, v_bucket;
          exception
            when insufficient_privilege then
              raise exception
                'Cannot create the bucket-scoped replacement policy "%" on storage.objects: the migration role does not own that table. Nothing was committed and the bucket-wide policy "%" is still in place. Run this file as the project owner (SQL editor) or create the policies from Dashboard -> Storage -> Policies.',
                v_try, v_rec.policyname;
          end;
        end loop;

        v_drop := array_append(v_drop, v_rec.policyname);
      end if;
    end if;
  end loop;

  -- -------------------------------------------------------------------------
  -- Phase 2: remove the policies that could reach avatars.
  --
  -- Their bucket-scoped replacements already exist (Phase 1), so this is the
  -- "remove" half of "replace, then remove". Each DROP is its own
  -- subtransaction; a DROP that fails aborts the whole file, which rolls back
  -- the replacements too — never a half-migrated bucket.
  -- -------------------------------------------------------------------------
  foreach v_name in array v_drop
  loop
    begin
      execute format('drop policy if exists %I on storage.objects', v_name);
      raise notice 'dropped storage policy "%" on storage.objects', v_name;
    exception
      when insufficient_privilege then
        raise exception
          'Cannot drop the storage policy "%" on storage.objects: the migration role does not own that table, so the avatars bucket cannot be secured from SQL. Nothing was committed. Drop it in Dashboard -> Storage -> Policies and re-run this file.',
          v_name;
    end;
  end loop;

  if array_length(v_drop, 1) is null then
    raise notice 'no legacy or unauthorised policy could reach the avatars bucket; nothing to drop';
  else
    raise notice 'removed % legacy/unauthorised storage policy(ies): %',
      array_length(v_drop, 1), array_to_string(v_drop, ', ');
  end if;

  if array_length(v_new_names, 1) is not null then
    raise warning
      'These storage policies had NO bucket filter, so they applied to every bucket including avatars. They were re-created bucket-scoped instead of deleted, to keep access to the other buckets: %. Review whether the access they grant there is still intended; a bucket created later is NOT covered by them.',
      array_to_string(v_new_names, ', ');
  end if;

  if array_length(v_notes, 1) is not null then
    raise notice 'left in place: %', array_to_string(v_notes, '; ');
  end if;

  -- -------------------------------------------------------------------------
  -- Phase 3: replace the four policies this file owns.
  --
  -- Their old definitions are dropped first, outside the CREATE block, so a
  -- failed CREATE cannot restore an old (possibly wrong) definition.
  -- -------------------------------------------------------------------------
  foreach v_name in array v_intended
  loop
    begin
      execute format('drop policy if exists %I on storage.objects', v_name);
    exception
      when insufficient_privilege then
        raise exception
          'Cannot replace the storage policy "%" on storage.objects: the migration role does not own that table. Nothing was committed. Create the policies from Dashboard -> Storage -> Policies and re-run this file.',
          v_name;
    end;
  end loop;

  begin
    execute format(
      'create policy avatars_select_own on storage.objects
         for select to authenticated
         using (bucket_id = ''avatars'' and %s)', v_own);

    execute format(
      'create policy avatars_insert_own on storage.objects
         for insert to authenticated
         with check (bucket_id = ''avatars'' and %s and %s)', v_own, v_own_folder);

    execute format(
      'create policy avatars_update_own on storage.objects
         for update to authenticated
         using (bucket_id = ''avatars'' and %s)
         with check (bucket_id = ''avatars'' and %s and %s)', v_own, v_own, v_own_folder);

    execute format(
      'create policy avatars_delete_own on storage.objects
         for delete to authenticated
         using (bucket_id = ''avatars'' and %s)', v_own);

    raise notice 'avatars policies created with owner_id-based, text-cast ownership checks';
  exception
    when insufficient_privilege then
      -- Only the CREATEs are rolled back (this block); Phase 2 stands: the
      -- bucket keeps no legacy policy and therefore grants no client access.
      raise warning
        'Legacy avatars policies were removed, but the four owner policies could NOT be created: the migration role does not own storage.objects. The bucket is private and fail-closed (no client access) until you create them in Dashboard -> Storage -> Policies with: bucket_id = ''avatars'' and owner_id = (select auth.uid()::text), plus split_part(name, ''/'', 1) = (select auth.uid()::text) on INSERT/UPDATE. Verification rows 310-330 report this.';
  end;

  -- -------------------------------------------------------------------------
  -- Phase 4: assert the outcome instead of assuming it.
  --
  -- No permissive policy outside the four may reach avatars: none may name the
  -- bucket, and none may be bucket-wide (a bucket-wide policy reaches every
  -- bucket). This re-reads the catalog after the DDL, so it also catches a
  -- policy that reappeared between phases or that the sweep could not see. If
  -- it fires, the whole transaction — replacements included — is rolled back.
  -- -------------------------------------------------------------------------
  select count(*), string_agg(p.policyname, ', ' order by p.policyname)
    into v_leaks, v_leak_nm
    from pg_policies p
   where p.schemaname = 'storage'
     and p.tablename  = 'objects'
     and p.policyname <> all (v_intended)
     and p.permissive = 'PERMISSIVE'
     and (
           coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
        or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
         );

  if v_leaks > 0 then
    raise exception
      'The avatars bucket is still reachable by % permissive storage policy(ies): %. Drop them in Dashboard -> Storage -> Policies and re-run this file.',
      v_leaks, v_leak_nm;
  end if;

  select count(*)
    into v_created
    from pg_policies
   where schemaname = 'storage'
     and tablename  = 'objects'
     and policyname = any (v_intended);

  if v_created = 4 then
    raise notice 'verified: 0 permissive policies can reach avatars; 4 owner-only policies present';
  else
    raise warning
      'Only % of the four avatars policies exist. The bucket is private and fail-closed; create the missing policies from Dashboard -> Storage -> Policies (verification row 320 will fail until then).',
      v_created;
  end if;
end;
$$;

commit;
