-- ============================================================================
-- Oasis Clothing — READ-ONLY anonymous exposure check (Phase 2A)
--
-- Answers: can the anon role reach customer data, cost data or supplier data,
-- and through which route (table grant, column grant, RLS policy, view or
-- function)?
--
-- READ-ONLY. No DDL, no DML, no GRANT, no REVOKE, no policy change, no
-- migration. It reads pg_catalog, information_schema and pg_policies only.
--
-- PRIVACY: this file never prints a customer name, email, phone, address, note,
-- cost or supplier. Section 60 prints TRUE/FALSE flags per column name. Part 2
-- prints row COUNTS only.
--
-- PART 1 is one query with sections 40, 41, 50 and 60. Run it as one statement.
-- PART 2 is optional and is listed at the bottom of this file.
-- ============================================================================

with sensitive(table_name, column_name) as (
  values
    ('orders',              'customer_name'),
    ('orders',              'customer_email'),
    ('orders',              'phone'),
    ('orders',              'address'),
    ('orders',              'notes'),
    ('orders',              'idempotency_key'),
    ('orders',              'user_id'),
    ('orders',              'customer_id'),
    ('products',            'cost_price'),
    ('products',            'sku'),
    ('products',            'supplier_id'),
    ('profiles',            'email'),
    ('profiles',            'phone'),
    ('profiles',            'address'),
    ('profiles',            'avatar_url'),
    ('suppliers',           'supplier_name'),
    ('suppliers',           'contact_person'),
    ('suppliers',           'email'),
    ('users',               'password_hash'),
    ('users',               'email'),
    ('inventory_movements', 'org_id'),
    ('order_items',         'unit_price'),
    ('product_reviews',     'customer_id'),
    ('product_reviews',     'order_id')
),
report as (
  -- ------------------------------------------------------------------- 40 views
  -- Which public views expose an internal or personal column?
  select 40 as ord,
         'VIEW'::text as section,
         c.relname::text as object,
         ('columns=' || (select string_agg(a.attname, ', ' order by a.attnum)
                           from pg_attribute a
                          where a.attrelid = c.oid
                            and a.attnum > 0
                            and not a.attisdropped)
          || ' | sensitive=' || coalesce(
               (select string_agg(a.attname, ', ' order by a.attname)
                  from pg_attribute a
                 where a.attrelid = c.oid
                   and a.attnum > 0
                   and not a.attisdropped
                   and a.attname in ('cost_price', 'sku', 'supplier_id', 'description',
                                     'org_id', 'archived_at', 'customer_email',
                                     'customer_name', 'customer_id', 'customer_phone',
                                     'phone', 'address', 'notes', 'idempotency_key',
                                     'user_id', 'password_hash', 'email', 'order_id',
                                     'order_item_id')),
               'none'))::text as detail
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind in ('v', 'm')

  -- -------------------------------------------------------------- 41 view bodies
  -- The definition itself. It contains SQL, never row data.
  union all
  select 41,
         'VIEW DEFINITION',
         c.relname::text,
         pg_get_viewdef(c.oid, true)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind in ('v', 'm')

  -- --------------------------------------------------------------- 50 functions
  -- Who can execute each function, and does a SECURITY DEFINER body read a
  -- sensitive table? An anon-executable definer function bypasses RLS.
  union all
  select 50,
         'FUNCTION',
         p.proname::text || '(' || pg_get_function_identity_arguments(p.oid) || ')',
         ('anon=' || case when has_function_privilege('anon', p.oid, 'EXECUTE')
                          then 'EXECUTE' else 'none' end
          -- PUBLIC is a pseudo-role, so it is read from the ACL: grantee 0 is
          -- PUBLIC, and a NULL proacl means the PostgreSQL default (EXECUTE to
          -- PUBLIC) still applies.
          || ' | public=' || case
               when p.proacl is null then 'EXECUTE (default)'
               when exists (select 1 from aclexplode(p.proacl) a
                             where a.grantee = 0 and a.privilege_type = 'EXECUTE')
                 then 'EXECUTE'
               else 'none' end
          || ' | authenticated=' || case when has_function_privilege('authenticated', p.oid, 'EXECUTE')
                                         then 'EXECUTE' else 'none' end
          || ' | security=' || case when p.prosecdef then 'definer' else 'invoker' end
          || ' | reads=' || coalesce(
               (select string_agg(x.t, ', ' order by x.t)
                  from (values ('orders'), ('profiles'), ('users'), ('suppliers'),
                               ('products'), ('inventory_movements'),
                               ('order_tracking_attempts'), ('product_reviews')) as x(t)
                 where p.prosrc ilike '%public.' || x.t || '%'),
               'no sensitive table named'))::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'

  -- --------------------------------------------------------- 60 sensitive columns
  -- The decisive flags. anon_column_select=false is the safe value.
  -- rls=OFF together with anon_table_select=true is a full table exposure.
  union all
  select 60,
         'COLUMN',
         s.table_name || '.' || s.column_name,
         ('anon_column_select=' || has_column_privilege('anon',
                                     'public.' || s.table_name, s.column_name, 'SELECT')::text
          || ' | anon_table_select=' || has_table_privilege('anon',
                                     'public.' || s.table_name, 'SELECT')::text
          || ' | rls=' || coalesce(
               (select case when c.relrowsecurity then 'on' else 'OFF' end
                  from pg_class c
                 where c.oid = to_regclass('public.' || s.table_name)),
               'table missing')
          || ' | permissive_anon_policies=' ||
             (select count(*)::text
                from pg_policies p
               where p.schemaname = 'public'
                 and p.tablename = s.table_name
                 and p.permissive = 'PERMISSIVE'
                 and p.roles && '{anon,public}'::name[]))::text
    from sensitive s
   where to_regclass('public.' || s.table_name) is not null
)
select ord, section, object, detail
  from report
 order by ord, section, object;


-- ============================================================================
-- PART 2 — OPTIONAL proof. Row counts as the anon role. COUNTS ONLY.
--
-- Run this whole block as one script. `set local role` applies only inside the
-- transaction and `rollback` removes it, so nothing is kept.
--
-- SAFE RESULT: an error "permission denied for table ..." on the first SELECT,
--               or five rows that all say rows_visible = 0.
-- EXPOSED:      any rows_visible value above 0.
--
-- Do not replace these count(*) calls with select * ; that would print the very
-- data this check is about.
-- ============================================================================
--
-- begin;
-- set local role anon;
-- select 'orders'              as object, count(*) as rows_visible from public.orders
-- union all
-- select 'products',                      count(*) from public.products
-- union all
-- select 'order_items',                   count(*) from public.order_items
-- union all
-- select 'inventory_movements',           count(*) from public.inventory_movements
-- union all
-- select 'product_reviews_public',        count(*) from public.product_reviews_public;
-- rollback;
