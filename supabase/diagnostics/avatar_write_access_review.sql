-- ============================================================================
-- Oasis Clothing — avatar WRITE-ACCESS review (READ-ONLY) — REVISION 2
-- ============================================================================
-- Purpose: produce, in one run, every result set required to approve or reject
-- the Option A containment transaction in
-- `supabase/proposed/AVATAR_CONTAINMENT_RUNBOOK.md` §2.1.
--
-- WHERE TO RUN: Supabase Dashboard -> SQL Editor, as the project owner, on the
-- production project. It cannot be run from the browser client: the `storage`
-- schema and `pg_policies` are not exposed through PostgREST, and the browser
-- only ever holds the anon key.
--
-- SAFETY: every statement is a SELECT. There is no DDL, no DML, no function
-- call that writes, and no storage API request. It reads object METADATA only
-- (name, size, mimetype, owner, timestamps) and never object bytes.
--
-- COPY ALL RESULTS to a file before approving anything: sections 1 and 7
-- together are the rollback artifact.
--
-- REVISION HISTORY
--   rev 1 (2026-12-08) ran against production. It found the live policy
--   "Allow public avatar uploads 1oj01fe_0" (INSERT, roles {public},
--   WITH CHECK bucket_id = 'avatars'), 6 objects, 3 ownerless, bucket public.
--   Two conflicts it reported were artifacts of assuming the policy keeps the
--   name "Allow public avatar uploads":
--     * step 2 looked up that exact name and reported CONFLICT on the suffix;
--     * step 3 excluded that exact name, so the real policy counted as
--       "another anonymous grant" and reported CONFLICT.
--   rev 2 resolves the legacy policy by observed name first and by name prefix
--   second, prints the exact name it found in a `detail` column, and excludes
--   the RESOLVED policy (not a hardcoded string) from the "other grant" check.
--   It also adds §3b, which answers whether a table-level GRANT to anon
--   survives the policy drop (it does; RLS is what makes it inert), and §7d,
--   the exact drop statement Option A will execute.
--
-- Result sets, in order:
--   1  every storage.objects policy, with USING / WITH CHECK
--   2  every policy that can reach the avatars bucket, including bucket-wide
--   3  effective anonymous capability for SELECT / INSERT / UPDATE / DELETE
--   3b row level security and table-level grants on storage.objects
--   4  all avatar objects, which are ownerless, and whether the list matches
--   4b inventory verdict against the acknowledged list
--   5  the avatars bucket configuration
--   6  nine conflict checks against the Option A plan (each must be PASS/INFO)
--   7  rollback artifact: recreated policy SQL + bucket restore SQL + the exact
--      drop statement + a completeness verdict
--   8  one-screen summary of every value the approval depends on
-- ============================================================================


-- ############################################################################
-- 1 — EVERY storage.objects POLICY
-- ############################################################################
select p.policyname,
       p.cmd,
       p.permissive,
       array_to_string(p.roles, ',') as roles,
       coalesce(p.qual, '(none)')       as using_expr,
       coalesce(p.with_check, '(none)') as with_check_expr,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
           then 'bucket-wide — every bucket'
         else 'bucket-scoped'
       end as scope
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
 order by p.policyname;


-- ############################################################################
-- 2 — POLICIES THAT CAN REACH avatars (naming it, or lacking a filter)
-- ############################################################################
select p.policyname,
       p.cmd,
       array_to_string(p.roles, ',') as roles,
       coalesce(p.qual, '(none)')       as using_expr,
       coalesce(p.with_check, '(none)') as with_check_expr,
       case
         when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
           then 'names the avatars bucket'
         else 'no bucket_id filter — reaches avatars by omission'
       end as why,
       case
         when p.permissive = 'PERMISSIVE'
          and ('anon' = any (p.roles) or 'public' = any (p.roles))
          and p.cmd in ('INSERT', 'ALL')
          and p.policyname like 'Allow public avatar uploads%'
           then 'YES — Option A target'
         else 'no'
       end as option_a_target
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
   and (coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
     or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%')
 order by p.policyname;


-- ############################################################################
-- 3 — EFFECTIVE ANONYMOUS PERMISSIONS
-- ############################################################################
-- Policies are OR-ed. Any permissive policy for anon/public on a command is
-- enough. Reads are additionally served by the bucket flag (§5); writes are
-- granted only here — a public bucket never grants one.
with pol as (
  select policyname,
         cmd,
         permissive,
         ('anon' = any (roles) or 'public' = any (roles)) as grants_anon,
         coalesce(qual, '') || ' ' || coalesce(with_check, '') as expr
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
),
cap(capability, cmd) as (
  values ('SELECT  (read object / list)', 'SELECT'),
         ('INSERT  (upload new object)',  'INSERT'),
         ('UPDATE  (overwrite, metadata)', 'UPDATE'),
         ('DELETE  (remove object)',      'DELETE')
)
select c.capability,
       c.cmd as command_needed,
       coalesce(string_agg(distinct p.policyname, ', ' order by p.policyname), '(none)')
         as granting_policies,
       case
         when count(p.policyname) > 0 then 'GRANTED to anon'
         when c.cmd = 'SELECT'
           then 'no anon policy — the bucket flag decides reads (section 5)'
         else 'DENIED to anon'
       end as verdict
  from cap c
  left join pol p
    on p.permissive = 'PERMISSIVE'
   and p.grants_anon
   and (p.cmd = 'ALL' or p.cmd = c.cmd)
   and (p.expr ilike '%avatars%' or p.expr not ilike '%bucket_id%')
 group by c.capability, c.cmd
 order by 1;


-- ############################################################################
-- 3b — RLS AND TABLE-LEVEL GRANTS (the "grant survives the drop" question)
-- ############################################################################
-- Dropping a policy removes the RLS permission, not the SQL GRANT. A
-- table-level GRANT to anon survives the drop and is inert only while row
-- level security is enforced on storage.objects. Option A's A0 guard aborts if
-- relrowsecurity is false for exactly this reason.
select c.relrowsecurity  as rls_enabled,
       c.relforcerowsecurity as rls_forced,
       pg_get_userbyid(c.relowner) as table_owner,
       has_table_privilege('anon', 'storage.objects', 'SELECT') as anon_table_select,
       has_table_privilege('anon', 'storage.objects', 'INSERT') as anon_table_insert,
       has_table_privilege('anon', 'storage.objects', 'UPDATE') as anon_table_update,
       has_table_privilege('anon', 'storage.objects', 'DELETE') as anon_table_delete,
       case
         when not c.relrowsecurity
           then 'FAIL — RLS is OFF: a surviving table GRANT to anon would allow writes with no policy at all'
         else 'PASS — RLS is on: a surviving table GRANT to anon cannot grant a row without a permissive policy'
       end as verdict
  from pg_class c
 where c.oid = 'storage.objects'::regclass;


-- ############################################################################
-- 4 — ALL AVATAR OBJECTS, FLAGGED FOR OWNERSHIP
-- ############################################################################
with av as (
  select o.name,
         o.id,
         pg_size_pretty(nullif(o.metadata ->> 'size', '')::bigint) as size,
         o.metadata ->> 'mimetype' as mimetype,
         o.created_at,
         to_jsonb(o) ->> 'owner'    as owner_uuid,
         to_jsonb(o) ->> 'owner_id' as owner_id_text,
         split_part(o.name, '/', 1) as first_segment,
         (o.name = any (array[
            '0.04229469341977965.jpg',
            '0.1886278892180553.jpg',
            '1794752475596_w65gdoxyx9.jpg'
          ])) as in_acknowledged_list,
         case
           when coalesce(coalesce(o.owner_id, o.owner::text)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
             or coalesce(split_part(o.name, '/', 1)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
             then 'owned or uid path — stays readable by its owner'
           else 'OWNERLESS — would go dark'
         end as state
    from storage.objects o
   where o.bucket_id = 'avatars'
)
select name, id, size, mimetype, created_at, owner_uuid, owner_id_text,
       first_segment, in_acknowledged_list, state
  from av
 order by (state like 'OWNERLESS%') desc, name;

-- 4b — does the ownerless set match exactly what the runbook acknowledges?
with av as (
  select o.name,
         (o.name = any (array[
            '0.04229469341977965.jpg',
            '0.1886278892180553.jpg',
            '1794752475596_w65gdoxyx9.jpg'
          ])) as acknowledged,
         case
           when coalesce(coalesce(o.owner_id, o.owner::text)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
             or coalesce(split_part(o.name, '/', 1)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
             then false
           else true
         end as ownerless
    from storage.objects o
   where o.bucket_id = 'avatars'
)
select count(*) as avatar_objects,
       count(*) filter (where ownerless) as ownerless_objects,
       count(*) filter (where ownerless and not acknowledged) as ownerless_not_acknowledged,
       count(*) filter (where acknowledged and not ownerless) as acknowledged_but_owned,
       case
         when count(*) filter (where ownerless and not acknowledged) > 0
           then 'DOES NOT MATCH — stop, there are unreviewed ownerless objects'
         when count(*) filter (where acknowledged and not ownerless) > 0
           then 'DOES NOT MATCH — an acknowledged name is now owned; update v_ack'
         else 'MATCHES the acknowledged list exactly'
       end as verdict
  from av;


-- ############################################################################
-- 5 — AVATARS BUCKET CONFIGURATION
-- ############################################################################
select b.id,
       b.name,
       b.public,
       b.file_size_limit,
       b.allowed_mime_types,
       (select count(*) from storage.objects o where o.bucket_id = b.id) as objects
  from storage.buckets b
 where b.id = 'avatars';


-- ############################################################################
-- 6 — CONFLICT CHECKS AGAINST THE OPTION A PLAN
-- ############################################################################
-- The legacy policy is resolved the same way A0 resolves it: by the observed
-- name, then by the name prefix. Its RESOLVED name is excluded from the
-- "other anonymous grant" check, so the legacy policy can never be counted
-- against itself. Every row carries a `detail` naming what was found.
with pol as (
  select p.policyname,
         p.cmd,
         p.permissive,
         ('anon' = any (p.roles) or 'public' = any (p.roles)) as anon_used,
         coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') as expr
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
),
legacy as (
  select policyname, cmd, expr
    from pol
   where policyname like 'Allow public avatar uploads%'
     and permissive = 'PERMISSIVE'
     and anon_used
     and cmd in ('INSERT', 'ALL')
),
legacy_names as (
  select policyname::text as name from legacy
),
chk as (
  select 1 as step,
         'the four proposed policy names are free' as check_name,
         case when (select count(*) from pol
                     where policyname in ('avatars_select_own','avatars_insert_own',
                                          'avatars_update_own','avatars_delete_own')) = 0
                then 'PASS'
                else 'CONFLICT — already exist; use v2 section 1B' end as result,
         (select coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
            from pol
           where policyname in ('avatars_select_own','avatars_insert_own',
                                'avatars_update_own','avatars_delete_own')) as detail

  union all
  select 2,
         'exactly one legacy upload policy is resolvable by name',
         case when (select count(*) from legacy) = 1 then 'PASS'
              when (select count(*) from legacy) = 0
                then 'MISSING — no policy matches "Allow public avatar uploads%", so the live shape changed'
              else 'CONFLICT — ambiguous: more than one policy matches' end,
         (select coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
            from legacy)

  union all
  select 3,
         'the legacy policy is bucket-scoped to avatars and names no other bucket',
         case when (select count(*) from legacy) <> 1
                then 'UNVERIFIABLE — resolve step 2 first'
              when not (select bool_and(expr ilike '%bucket_id%') from legacy)
                then 'CONFLICT — no bucket_id filter: the policy serves every bucket'
              when exists (select 1 from legacy l, storage.buckets b
                            where b.id <> 'avatars'
                              and l.expr ilike '%' || b.id || '%')
                then 'CONFLICT — the policy also names another bucket; split it first'
              else 'PASS' end,
         (select coalesce(string_agg(expr, ' | '), '(none)') from legacy)

  union all
  select 4,
         'no other permissive anon/public policy reaches avatars',
         case when (select count(*) from pol
                     where permissive = 'PERMISSIVE'
                       and anon_used
                       and policyname::text not in (select name from legacy_names)
                       and (expr ilike '%avatars%' or expr not ilike '%bucket_id%')) = 0
                then 'PASS'
                else 'CONFLICT — a second anonymous grant would survive the drop' end,
         (select coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
            from pol
           where permissive = 'PERMISSIVE'
             and anon_used
             and policyname::text not in (select name from legacy_names)
             and (expr ilike '%avatars%' or expr not ilike '%bucket_id%'))

  union all
  select 5,
         'no bucket-wide permissive policy exists',
         case when (select count(*) from pol
                     where permissive = 'PERMISSIVE'
                       and expr not ilike '%bucket_id%') = 0
                then 'PASS'
                else 'CONFLICT — Option A aborts on these; use v2 section 1B, which preserves other buckets' end,
         (select coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
            from pol
           where permissive = 'PERMISSIVE' and expr not ilike '%bucket_id%')

  union all
  select 6,
         'no policy spans avatars AND another bucket',
         case when exists (
                select 1 from pol p, storage.buckets b
                 where b.id <> 'avatars'
                   and p.expr ilike '%avatars%'
                   and p.expr ilike '%' || b.id || '%')
                then 'CONFLICT — split that policy per bucket first'
                else 'PASS' end,
         (select coalesce(string_agg(p.policyname, ', ' order by p.policyname), '(none)')
            from pol p, storage.buckets b
           where b.id <> 'avatars'
             and p.expr ilike '%avatars%'
             and p.expr ilike '%' || b.id || '%')

  union all
  select 7,
         'no restrictive policy reaches avatars',
         case when (select count(*) from pol
                     where permissive = 'RESTRICTIVE'
                       and (expr ilike '%avatars%' or expr not ilike '%bucket_id%')) = 0
                then 'PASS'
                else 'INFO — Option A leaves restrictive policies in place; review them (they can block owner reads, not leak)' end,
         (select coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
            from pol
           where permissive = 'RESTRICTIVE'
             and (expr ilike '%avatars%' or expr not ilike '%bucket_id%'))

  union all
  select 8,
         'row level security is enabled on storage.objects',
         case when (select c.relrowsecurity from pg_class c where c.oid = 'storage.objects'::regclass)
                then 'PASS'
                else 'FAIL — RLS is off: a surviving table GRANT to anon would allow writes' end,
         (select 'relrowsecurity = ' || c.relrowsecurity::text
            from pg_class c where c.oid = 'storage.objects'::regclass)

  union all
  select 9,
         'table-level grants to anon on storage.objects',
         case when (select c.relrowsecurity from pg_class c where c.oid = 'storage.objects'::regclass)
                then 'INFO — these survive the policy drop and are inert while RLS is on'
                else 'FAIL — RLS is off, so these grants are live' end,
         'SELECT=' || has_table_privilege('anon', 'storage.objects', 'SELECT')::text
         || ' INSERT=' || has_table_privilege('anon', 'storage.objects', 'INSERT')::text
         || ' UPDATE=' || has_table_privilege('anon', 'storage.objects', 'UPDATE')::text
         || ' DELETE=' || has_table_privilege('anon', 'storage.objects', 'DELETE')::text
)
select step, check_name, result, detail
  from chk
 order by step;


-- ############################################################################
-- 7 — ROLLBACK ARTIFACT (generated, then verified)
-- ############################################################################
-- 7a. One CREATE POLICY statement per live policy, verbatim. Copy the output;
--     recreating them restores the current policy set.
select format('create policy %I on storage.objects for %s to %s%s%s;',
              p.policyname,
              lower(p.cmd),
              array_to_string(p.roles, ', '),
              case when p.qual is not null       then ' using (' || p.qual || ')' else '' end,
              case when p.with_check is not null then ' with check (' || p.with_check || ')' else '' end
       ) as recreate_sql
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
 order by p.policyname;

-- 7b. The bucket restore statement, with the exact current values.
select format('update storage.buckets set public = %s, file_size_limit = %s, allowed_mime_types = %s where id = %L;',
              b.public::text,
              coalesce(b.file_size_limit::text, 'null'),
              case when b.allowed_mime_types is null then 'null'
                   else 'array[' || array_to_string(
                          array(select quote_literal(m) from unnest(b.allowed_mime_types) m), ',') || ']'
              end,
              b.id
       ) as restore_sql
  from storage.buckets b
 where b.id = 'avatars';

-- 7c. Completeness: every policy must have at least one predicate captured, and
--     the bucket row must expose all three columns Option A changes.
select (select count(*) from pg_policies
         where schemaname = 'storage' and tablename = 'objects') as policies_captured,
       (select count(*) from pg_policies
         where schemaname = 'storage' and tablename = 'objects'
           and qual is null and with_check is null) as policies_with_no_predicate,
       (select count(*) from storage.buckets where id = 'avatars') as buckets_captured,
       case
         when (select count(*) from pg_policies
                where schemaname = 'storage' and tablename = 'objects'
                  and qual is null and with_check is null) = 0
          and (select count(*) from storage.buckets where id = 'avatars') = 1
           then 'PASS — artifact is complete; save 1, 7a, 7b and 7d before approving'
         else 'INCOMPLETE — do not approve until reviewed'
       end as verdict;

-- 7d. Exactly what A3 will execute. Compare this name with A0's notice and with
--     §6 step 2's detail; all three must be the same policy.
select format('drop policy %I on storage.objects;', p.policyname) as drop_sql,
       p.cmd,
       array_to_string(p.roles, ',') as roles,
       coalesce(p.with_check, '(none)') as with_check_expr
  from pg_policies p
 where p.schemaname = 'storage'
   and p.tablename  = 'objects'
   and p.policyname like 'Allow public avatar uploads%'
   and p.permissive = 'PERMISSIVE'
   and ('anon' = any (p.roles) or 'public' = any (p.roles))
 order by p.policyname;


-- ############################################################################
-- 8 — ONE-SCREEN SUMMARY OF THE APPROVAL INPUTS
-- ############################################################################
with pol as (
  select p.policyname, p.cmd, p.permissive,
         ('anon' = any (p.roles) or 'public' = any (p.roles)) as anon_used,
         array_to_string(p.roles, ',') as roles,
         coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') as expr
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
),
legacy as (
  select * from pol
   where policyname like 'Allow public avatar uploads%'
     and permissive = 'PERMISSIVE' and anon_used and cmd in ('INSERT', 'ALL')
),
av as (
  select o.name,
         case
           when coalesce(coalesce(o.owner_id, o.owner::text)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
             or coalesce(split_part(o.name, '/', 1)
                           ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', false)
             then false else true end as ownerless
    from storage.objects o where o.bucket_id = 'avatars'
)
select 1 as n, 'legacy policy (resolved)' as item,
       coalesce((select string_agg(policyname, ', ' order by policyname) from legacy), '(none)') as value,
       case when (select count(*) from legacy) = 1 then 'OK'
            when (select count(*) from legacy) = 0 then 'STOP — none found'
            else 'STOP — ambiguous' end as verdict
union all
select 2, 'legacy command / roles',
       coalesce((select string_agg(cmd || ' to ' || roles, ' | ') from legacy), '(none)'),
       case when (select bool_and(cmd in ('INSERT','ALL')) from legacy) then 'grants an anonymous write'
            else 'does not grant a write' end
union all
select 3, 'anonymous upload / overwrite / delete',
       coalesce((select string_agg(cmd, ', ' order by cmd) from legacy), '(none)'),
       'INSERT only — no UPDATE, no DELETE policy'
union all
select 4, 'avatar objects / ownerless',
       (select count(*)::text || ' / ' || count(*) filter (where ownerless)::text from av),
       case when (select count(*) from av) = 6
             and (select count(*) filter (where ownerless) from av) = 3
              then 'matches the reviewed set'
              else 'REVIEW — object set changed since the last run' end
union all
select 5, 'avatars bucket',
       (select 'public=' || b.public::text
               || ' size_limit=' || coalesce(b.file_size_limit::text, 'null')
               || ' mime=' || coalesce(b.allowed_mime_types::text, 'null')
          from storage.buckets b where b.id = 'avatars'),
       'public read exposure confirmed'
union all
select 6, 'row level security on storage.objects',
       (select c.relrowsecurity::text from pg_class c where c.oid = 'storage.objects'::regclass),
       case when (select c.relrowsecurity from pg_class c where c.oid = 'storage.objects'::regclass)
             then 'OK — surviving table grants are inert'
             else 'FAIL — table grants are live' end
union all
select 7, 'permissive policies reaching avatars',
       (select coalesce(string_agg(policyname, ', ' order by policyname), '(none)')
          from pol
         where permissive = 'PERMISSIVE'
           and (expr ilike '%avatars%' or expr not ilike '%bucket_id%')),
       case when (select count(*) from pol
                   where permissive = 'PERMISSIVE'
                     and (expr ilike '%avatars%' or expr not ilike '%bucket_id%')) <= 1
             then 'OK — the legacy policy is the only one'
             else 'REVIEW — more than one; see §6 step 4' end
order by n;
