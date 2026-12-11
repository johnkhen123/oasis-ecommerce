-- ============================================================================
-- Oasis Clothing — READ-ONLY capture of the state BEFORE the anon-read fix.
--
-- Run this and SAVE THE OUTPUT before applying
-- supabase/proposed/20261210000100_revoke_anon_direct_reads.sql.
--
-- The rollback file cannot look up the old state after the fix: the old
-- policies and grants are gone. This output is the only record of them.
--
-- READ-ONLY. No DDL, no DML, no GRANT, no REVOKE.
-- It prints policy names and conditions, and privilege rows. It prints no data.
-- ============================================================================

-- 10. Policies for anon or PUBLIC on every table in public.
select 10 as section,
       tablename,
       policyname,
       permissive,
       cmd,
       roles::text as roles,
       qual,
       with_check
  from pg_policies
 where schemaname = 'public'
   and roles && '{anon,public}'::name[]
 order by tablename, policyname;

-- 20. Table-level grants for anon or PUBLIC.
--     Read from pg_class.relacl, not from information_schema.role_table_grants:
--     both work here, but relacl keeps the table level separate from the column
--     level, which section 30 needs.
select 20 as section,
       c.relname as table_name,
       case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
       a.privilege_type
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) a
 where n.nspname = 'public'
   and c.relkind in ('r', 'p', 'v', 'm')
   and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated'))
 order by c.relname, grantee, a.privilege_type;

-- 30. Column-level grants for anon or PUBLIC.
--     Read from pg_attribute.attacl, which holds ONLY column grants.
--     information_schema.role_column_grants also lists every column reached by
--     a table-level grant, so it cannot show whether a grant was column-only.
--     This list decides whether the rollback must restore columns instead of a
--     table-wide grant.
select 30 as section,
       c.relname as table_name,
       att.attname as column_name,
       case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
       a.privilege_type
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute att
    on att.attrelid = c.oid and att.attnum > 0 and not att.attisdropped
  cross join lateral aclexplode(att.attacl) a
 where n.nspname = 'public'
   and c.relkind in ('r', 'p', 'v', 'm')
   and (a.grantee = 0 or pg_get_userbyid(a.grantee) in ('anon', 'authenticated'))
 order by c.relname, att.attname, grantee, a.privilege_type;

-- 40. EXECUTE grants for anon or PUBLIC on functions.
select 40 as section,
       p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       case when has_function_privilege('anon', p.oid, 'EXECUTE')
            then 'anon' else '' end
       || case when exists (
            select 1 from aclexplode(p.proacl) a
             where a.grantee = 0 and a.privilege_type = 'EXECUTE')
            then ' PUBLIC' else '' end as granted_to
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.prokind = 'f'
 order by p.proname;

-- 50. Same check for the three public views, so the storefront grants are
--     recorded too.
select 50 as section,
       c.relname,
       c.reloptions::text as reloptions,
       has_table_privilege('anon', 'public.'||c.relname, 'SELECT') as anon_select,
       exists (
         select 1 from aclexplode(c.relacl) a
          where a.grantee = 0 and a.privilege_type = 'SELECT') as public_select
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relkind = 'v'
 order by c.relname;

-- ============================================================================
-- Keep the output with the migration record. The rollback file asks for:
--   * whether a PUBLIC policy existed          (section 10, roles {public})
--   * whether a PUBLIC table grant existed     (section 20, grantee PUBLIC)
--   * whether anon's grant was column-only     (section 30 vs section 20)
-- ============================================================================
