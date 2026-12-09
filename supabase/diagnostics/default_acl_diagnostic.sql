-- ============================================================================
-- Oasis Clothing — READ-ONLY default-privilege diagnostic
--
-- Read-only: no DDL, no DML, no GRANT, no REVOKE, no SET ROLE. Only catalog
-- reads. Safe to run before 0004, after it, or at any later time.
--
-- It answers the questions 0003's log raised:
--   10  what this session is (role, superuser, membership of supabase_admin)
--   20  every default ACL in public, with the grantee, the privileges, and
--       whether ALTER DEFAULT PRIVILEGES FOR ROLE would be permitted at all
--   30  objects in public owned by a role this session cannot alter — the only
--       objects the unalterable default ACLs can ever affect
--   40  public tables owned outside this session's control that anon or
--       authenticated can actually reach today
--   50  a one-line summary of those three counts
--
-- Interpretation:
--   * Row 20 "platform-managed" is expected on Supabase: `postgres` is not and
--     cannot become a member of `supabase_admin`, so those rows cannot be
--     revoked from the SQL editor (ERROR 42501). They are not a live exposure
--     by themselves; they apply to future objects created by supabase_admin.
--   * Row 30 empty (or only extension objects) is the normal, healthy shape.
--   * Row 40 empty means the remaining default ACLs currently grant nobody
--     access to any existing table, whatever they say about future ones.
-- ============================================================================

with acl as (
  select d.defaclrole,
         d.defaclobjtype,
         pg_has_role(d.defaclrole, 'MEMBER') as alterable,
         a.grantee,
         a.privilege_type
    from pg_default_acl d
    join pg_namespace n on n.oid = d.defaclnamespace
    cross join lateral aclexplode(d.defaclacl) a
   where n.nspname = 'public'
),

owned as (
  select c.oid     as objid,
         'pg_class'::regclass as classid,
         c.relowner as owner,
         case c.relkind
           when 'S' then 'sequence'
           when 'v' then 'view'
           when 'm' then 'materialized view'
           else 'table'
         end as kind
    from pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
     and not pg_has_role(c.relowner, 'MEMBER')
  union all
  select p.oid, 'pg_proc'::regclass, p.proowner, 'function'
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and not pg_has_role(p.proowner, 'MEMBER')
),

reachable as (
  select c.oid as relid, c.relname, c.relowner, c.relrowsecurity
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind in ('r', 'p')
     and not pg_has_role(c.relowner, 'MEMBER')
     and (has_table_privilege('anon', c.oid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_table_privilege('authenticated', c.oid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))
)

select 10 as ord, 'session' as area, 'role and membership facts' as item,
       format('current_user=%s superuser=%s member_of_supabase_admin=%s usage_of_supabase_admin=%s',
              current_user,
              (select rolsuper::text from pg_roles where rolname = current_user),
              coalesce((select pg_has_role(oid, 'MEMBER')::text from pg_roles where rolname = 'supabase_admin'), 'role absent'),
              coalesce((select pg_has_role(oid, 'USAGE')::text  from pg_roles where rolname = 'supabase_admin'), 'role absent'))
              as detail

union all
select 20, 'defaults',
       coalesce((select rl.rolname from pg_roles rl where rl.oid = t.defaclrole), '-')
         || ' ' || case t.defaclobjtype
                     when 'r' then 'tables'
                     when 'S' then 'sequences'
                     when 'f' then 'functions'
                     else t.defaclobjtype::text
                   end
         || ' -> ' || coalesce(t.grantee_name, 'PUBLIC'),
       case when t.alterable
            then 'alterable by this role'
            else 'platform-managed: ALTER DEFAULT PRIVILEGES FOR ROLE is refused (42501)'
       end || ' | ' || t.privileges
  from (
    select a.defaclrole, a.defaclobjtype, a.alterable, a.grantee,
           (select rl.rolname from pg_roles rl where rl.oid = a.grantee) as grantee_name,
           string_agg(a.privilege_type, ', ' order by a.privilege_type) as privileges
      from acl a
     group by a.defaclrole, a.defaclobjtype, a.alterable, a.grantee
  ) t

union all
select 30, 'objects',
       coalesce(ext.extname, '(none)') || ' ' || o.kind,
       count(*)::text || ' object(s), owner=' || coalesce(rl.rolname, '?')
  from owned o
  left join pg_depend d
    on d.classid = o.classid and d.objid = o.objid and d.deptype = 'e'
  left join pg_extension ext on ext.oid = d.refobjid
  left join pg_roles rl on rl.oid = o.owner
 group by coalesce(ext.extname, '(none)'), o.kind, rl.rolname

union all
select 40, 'exposure', 'public table ' || r.relname,
       'owner=' || pg_get_userbyid(r.relowner)
       || ' rls=' || r.relrowsecurity::text
       || ' anon_any=' || has_table_privilege('anon', r.relid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
       || ' authenticated_any=' || has_table_privilege('authenticated', r.relid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
  from reachable r

union all
select 50, 'summary', 'counts',
       (select count(*) from acl where alterable)::text || ' alterable default-ACL grant(s); '
    || (select count(*) from acl where not alterable)::text || ' platform-managed grant(s); '
    || (select count(*) from owned)::text || ' object(s) owned outside this role''s control; '
    || (select count(*) from reachable where not relrowsecurity)::text || ' reachable RLS-disabled table(s)'

order by ord;
