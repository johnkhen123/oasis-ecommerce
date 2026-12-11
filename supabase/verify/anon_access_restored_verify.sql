-- ============================================================================
-- Oasis Clothing — READ-ONLY verification of the anon-access state.
--
-- Run after the rollback, and after the fix. No DDL, no DML.
--
-- Part 1 prints the current access of anon and PUBLIC, table by table.
-- Part 2 compares that state with the saved snapshot (paste it in).
-- Part 3 prints the policy list. Policy NAMES are not compared: the rollback
-- creates new names by design.
--
-- Part 1 and Part 2 read pg_class.relacl and pg_attribute.attacl directly.
-- That keeps a table grant and a column grant apart. The information_schema
-- views do not: role_column_grants lists every column a table grant reaches.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- PART 1 — current state of the four tables.
-- After a default rollback expect, for every row:
--   anon_policy = true, anon_table_select = true, anon_column_grants = 0,
--   public_policy = false, public_table_select = false
-- unless you enabled the PUBLIC switches.
-- ---------------------------------------------------------------------------
with t(tbl) as (
  values ('orders'), ('order_items'), ('inventory_movements'), ('products')
)
select t.tbl,
       exists (
         select 1 from pg_policies p
          where p.schemaname = 'public'
            and p.tablename = t.tbl
            and p.cmd in ('SELECT', 'ALL')
            and p.permissive = 'PERMISSIVE'
            and 'anon' = any(p.roles)
       ) as anon_policy,
       has_table_privilege('anon', 'public.' || t.tbl, 'SELECT') as anon_table_select,
       (select count(*)
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          join pg_attribute a
            on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
          cross join lateral aclexplode(a.attacl) x
         where n.nspname = 'public'
           and c.relname = t.tbl
           and x.grantee = 'anon'::regrole::oid
       ) as anon_column_grants,
       exists (
         select 1 from pg_policies p
          where p.schemaname = 'public'
            and p.tablename = t.tbl
            and p.cmd in ('SELECT', 'ALL')
            and p.permissive = 'PERMISSIVE'
            and 'public' = any(p.roles)
       ) as public_policy,
       exists (
         select 1
           from pg_class c
           cross join lateral aclexplode(c.relacl) a
          where c.oid = to_regclass('public.' || t.tbl)
            and a.grantee = 0
            and a.privilege_type = 'SELECT'
       ) as public_table_select
  from t
 order by t.tbl;

-- ---------------------------------------------------------------------------
-- PART 2 — compare with the snapshot. Paste the rows from
-- capture_anon_grants_before_fix.sql sections 20 and 30 into the VALUES list,
-- one row per privilege:
--
--   ('TABLE',  'orders', null, 'anon', 'SELECT'),
--   ('COLUMN', 'orders', 'customer_email', 'anon', 'SELECT'),
--
-- Leave the placeholder row in place to run the query without a snapshot; it
-- then reports every real grant as EXTRA_AFTER_ROLLBACK.
--
-- status:
--   MISSING_AFTER_ROLLBACK    the snapshot had it; the database does not now
--   EXTRA_AFTER_ROLLBACK      the database has it; the snapshot did not
--   COVERED_BY_TABLE_GRANT    the column grant row is gone, but a table grant
--                             to the same role covers that column, so anon can
--                             still read MORE than before
--   MATCH                     same in both
-- ---------------------------------------------------------------------------
with captured(level, obj, col, grantee, priv) as (
  values
    ('TABLE', '__paste_snapshot_here__', null::text, 'anon', 'SELECT')
),
snapshot as (
  select level, obj, coalesce(col, '') as col, grantee, priv from captured
),
live_raw as (
  select 'TABLE'::text as level,
         c.relname     as obj,
         null::text    as col,
         case when a.grantee = 0 then 'PUBLIC'
              else pg_get_userbyid(a.grantee) end as grantee,
         a.privilege_type as priv
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(c.relacl) a
   where n.nspname = 'public'
     and c.relname in ('orders', 'order_items', 'inventory_movements', 'products')
     and (a.grantee = 0 or pg_get_userbyid(a.grantee) = 'anon')
  union all
  select 'COLUMN',
         c.relname,
         att.attname,
         case when a.grantee = 0 then 'PUBLIC'
              else pg_get_userbyid(a.grantee) end,
         a.privilege_type
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute att
      on att.attrelid = c.oid and att.attnum > 0 and not att.attisdropped
    cross join lateral aclexplode(att.attacl) a
   where n.nspname = 'public'
     and c.relname in ('orders', 'order_items', 'inventory_movements', 'products')
     and (a.grantee = 0 or pg_get_userbyid(a.grantee) = 'anon')
),
live as (
  select level, obj, coalesce(col, '') as col, grantee, priv from live_raw
)
select coalesce(s.level,   l.level)      as level,
       coalesce(s.obj,     l.obj)        as object_name,
       nullif(coalesce(s.col, l.col), '') as column_name,
       coalesce(s.grantee, l.grantee)    as grantee,
       coalesce(s.priv,    l.priv)       as privilege,
       case
         when s.obj is null then 'EXTRA_AFTER_ROLLBACK'
         when l.obj is null then
           case
             when s.level = 'COLUMN' and exists (
               select 1
                 from live lt
                where lt.level = 'TABLE'
                  and lt.obj = s.obj
                  and lt.grantee = s.grantee
                  and lt.priv = s.priv
             ) then 'COVERED_BY_TABLE_GRANT'
             else 'MISSING_AFTER_ROLLBACK'
           end
         else 'MATCH'
       end as status
  from snapshot s
  full join live l
    on l.level   = s.level
   and l.obj     = s.obj
   and l.col     = s.col
   and l.grantee = s.grantee
   and l.priv    = s.priv
 order by status, level, object_name, column_name;

-- ---------------------------------------------------------------------------
-- PART 3 — policies on the four tables. Names will differ from the snapshot
-- when the rollback created them. Compare the role list, not the name.
-- ---------------------------------------------------------------------------
select tablename,
       policyname,
       cmd,
       permissive,
       roles::text as roles,
       qual
  from pg_policies
 where schemaname = 'public'
   and tablename in ('orders', 'order_items', 'inventory_movements', 'products')
 order by tablename, policyname;
