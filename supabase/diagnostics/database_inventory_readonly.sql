-- ============================================================================
-- Oasis Clothing — READ-ONLY database inventory (Phase 1 audit support)
--
-- Run this in the Supabase SQL Editor as the project owner. It returns ONE
-- result set: section, object, detail.
--
-- READ-ONLY. This file contains no DDL, no DML, no GRANT, no REVOKE and no
-- session or configuration change. It only reads pg_catalog, information_schema,
-- pg_policies, pg_sequences, storage.buckets and storage.objects, plus
-- count(*) over the public relations so the row numbers in the audit report can
-- be confirmed. The count is exact but scans each relation; the project is
-- small, so this is acceptable.
--
-- Why it is needed: the anon key cannot read pg_class / pg_policies /
-- information_schema, so the API can prove an object EXISTS and whether the
-- anon role can read it, but it cannot list grants, RLS state, indexes,
-- triggers, sequences or the migration history. This script supplies those.
--
-- Sections:
--   10 OBJECT      every relation in public with type, owner, RLS state, rows
--   20 COLUMN      every column with type, nullability, default, identity
--   30 FK          every foreign key and its delete rule
--   40 INDEX       every index definition
--   50 POLICY      every RLS policy in public and storage
--   60 GRANT       table privileges per API role
--   70 COLUMN GRANT column-level SELECT grants (proves column withholding)
--   80 SEQUENCE    sequence names and current values
--   90 FUNCTION    every function with security mode and search_path
--  100 TRIGGER     every non-internal trigger
--  110 MIGRATION   applied migration versions, if the table is readable
--  120 BUCKET      storage buckets and object counts
-- ============================================================================

with rel as (
  select c.oid,
         c.relname::text                     as relname,
         c.relkind,
         c.relrowsecurity,
         pg_get_userbyid(c.relowner)::text   as owner
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
),
counts as (
  select r.oid,
         case
           when r.relkind = 'S' then null
           else (xpath('/row/c/text()',
                       query_to_xml(
                         format('select count(*) as c from public.%I', r.relname),
                         false, true, '')))[1]::text::bigint
         end as n
    from rel r
),
report as (
  -- ------------------------------------------------------------------ objects
  select 10 as ord,
         'OBJECT'::text as section,
         r.relname as object,
         (case r.relkind
            when 'r' then 'table'
            when 'p' then 'partitioned table'
            when 'v' then 'view'
            when 'm' then 'materialized view'
            when 'f' then 'foreign table'
            when 'S' then 'sequence'
          end)::text
         || ' | owner=' || r.owner
         || ' | rls=' || case
                           when r.relkind in ('r', 'p')
                             then case when r.relrowsecurity then 'on' else 'OFF' end
                           else 'n/a (view/sequence)'
                         end
         || ' | rows=' || coalesce(c.n::text, '-')
         || ' | columns=' || (select count(*)::text
                                from pg_attribute a
                               where a.attrelid = r.oid
                                 and a.attnum > 0
                                 and not a.attisdropped)
         as detail
    from rel r
    join counts c on c.oid = r.oid

  -- ------------------------------------------------------------------ columns
  union all
  select 20,
         'COLUMN',
         r.relname || '.' || a.attname,
         format_type(a.atttypid, a.atttypmod)
         || ' | null=' || case when a.attnotnull then 'no' else 'yes' end
         || ' | default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
         || ' | identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
    from rel r
    join pg_attribute a on a.attrelid = r.oid
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attnum > 0
     and not a.attisdropped
     and r.relkind in ('r', 'p', 'v', 'm', 'f')

  -- --------------------------------------------------------------- foreign keys
  union all
  select 30,
         'FK',
         c.conrelid::regclass::text,
         c.conname::text || ' -> ' || pg_get_constraintdef(c.oid)
    from pg_constraint c
   where c.contype = 'f'
     and c.connamespace = 'public'::regnamespace

  -- ------------------------------------------------------------------- indexes
  union all
  select 40,
         'INDEX',
         i.indexrelid::regclass::text,
         pg_get_indexdef(i.indexrelid)
    from pg_index i
    join pg_class t on t.oid = i.indrelid
    join pg_namespace n on n.oid = t.relnamespace
   where n.nspname = 'public'

  -- ------------------------------------------------------------------- policies
  union all
  select 50,
         'POLICY',
         p.schemaname || '.' || p.tablename || '.' || p.policyname,
         p.cmd || ' to ' || array_to_string(p.roles, ',')
         || ' | ' || p.permissive
         || ' | using=' || coalesce(p.qual, '-')
         || ' | check=' || coalesce(p.with_check, '-')
    from pg_policies p
   where p.schemaname in ('public', 'storage')

  -- -------------------------------------------------------- table privileges
  union all
  select 60,
         'GRANT',
         r.relname || ' [' || g.role_name || ']',
         'select=' || has_table_privilege(g.role_name::name, r.oid, 'SELECT')::text
         || ' insert=' || has_table_privilege(g.role_name::name, r.oid, 'INSERT')::text
         || ' update=' || has_table_privilege(g.role_name::name, r.oid, 'UPDATE')::text
         || ' delete=' || has_table_privilege(g.role_name::name, r.oid, 'DELETE')::text
    from rel r
    cross join (values ('anon'), ('authenticated'), ('service_role')) as g(role_name)
   where r.relkind in ('r', 'p', 'v', 'm', 'f')
     and exists (select 1 from pg_roles where rolname = g.role_name)

  -- ------------------------------------------------------- column-level grants
  -- Only rows for a column-level grant appear here. A table-level grant does
  -- not: compare with section 60 to tell the two apart.
  union all
  select 70,
         'COLUMN GRANT',
         cp.table_name || ' [' || cp.grantee || ']',
         string_agg(cp.column_name, ', ' order by cp.column_name)
    from information_schema.column_privileges cp
   where cp.table_schema = 'public'
     and cp.privilege_type = 'SELECT'
     and cp.grantee in ('anon', 'authenticated')
   group by cp.table_name, cp.grantee

  -- ---------------------------------------------------------------- sequences
  union all
  select 80,
         'SEQUENCE',
         s.sequencename::text,
         'last_value=' || coalesce(s.last_value::text, '-')
         || ' | increment=' || s.increment_by::text
         || ' | cycle=' || s.cycle::text
    from pg_sequences s
   where s.schemaname = 'public'

  -- ---------------------------------------------------------------- functions
  union all
  select 90,
         'FUNCTION',
         p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         'security=' || case when p.prosecdef then 'definer' else 'invoker' end
         || ' | config=' || coalesce(array_to_string(p.proconfig, ','), '-')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'

  -- ----------------------------------------------------------------- triggers
  union all
  select 100,
         'TRIGGER',
         c.relname::text || '.' || t.tgname::text,
         pg_get_triggerdef(t.oid)
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and not t.tgisinternal

  -- -------------------------------------------------------- migration history
  -- OPTIONAL. The tracking table may not exist. A direct reference to it would
  -- fail at parse time and take sections 10, 50, 60 and 70 down with it, even
  -- inside a CASE. So the table is checked with to_regclass() first, and the
  -- query text is passed to query_to_xml(), which parses it at run time and only
  -- when the branch is actually taken. Result is a status, never an error.
  union all
  select 110,
         'MIGRATION',
         'supabase_migrations.schema_migrations',
         case
           when to_regclass('supabase_migrations.schema_migrations') is null then
             'MIGRATION_HISTORY_UNAVAILABLE (no supabase_migrations.schema_migrations table)'
           when not has_table_privilege('supabase_migrations.schema_migrations', 'SELECT') then
             'MIGRATION_HISTORY_UNAVAILABLE (no SELECT right on the table)'
           else coalesce(
             (select string_agg(x.v::text, ', ' order by x.v::text)
                from unnest(xpath('/table/row/version/text()',
                       query_to_xml(
                         'select version::text as version
                            from supabase_migrations.schema_migrations
                           order by version',
                         false, false, ''))) as x(v)),
             'MIGRATION_HISTORY_EMPTY')
         end

  -- ------------------------------------------------------------------- storage
  -- OPTIONAL, guarded the same way as section 110: no storage schema and no
  -- storage.buckets table must not stop the rest of the report.
  union all
  select 120,
         'BUCKET',
         'storage',
         case
           when to_regclass('storage.buckets') is null then
             'STORAGE_NOT_VISIBLE (no storage.buckets table)'
           when not has_table_privilege('storage.buckets', 'SELECT') then
             'STORAGE_NOT_VISIBLE (no SELECT right on storage.buckets)'
           else coalesce(
             (select string_agg(x.b::text, ', ' order by x.b::text)
                from unnest(xpath('/table/row/bucket/text()',
                       query_to_xml(
                         'select b.id || '' (public='' || b.public::text
                                 || '', objects='' ||
                                 (select count(*)::text from storage.objects o
                                   where o.bucket_id = b.id)
                                 || '')'' as bucket
                            from storage.buckets b
                           order by b.id',
                         false, false, ''))) as x(b)),
             'NO_BUCKETS')
         end
)
select ord, section, object, detail
  from report
 order by ord, section, object;
