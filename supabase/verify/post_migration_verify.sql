-- ============================================================================
-- Oasis Clothing — READ-ONLY POST-MIGRATION VERIFICATION
--
-- Run after applying 0001..0006, in the Supabase SQL editor, as the owner.
-- It contains no DDL, no DML, no GRANT and no REVOKE: only catalog reads and
-- SELECT counts. Running it cannot change data, schema or privileges.
--
-- Every row is a check with severity PASS | FAIL | INFO. Any FAIL means the
-- matching requirement is not actually satisfied, whatever the migration said.
-- INFO rows are facts to read, not failures.
--
-- Sections:
--   10-70    schema and backfills
--   50-57    approved data preserved, legacy order_item copied verbatim
--   100-116  RLS enabled and policy coverage
--   120-127  effective privileges per role, per table
--   130      order immutability trigger
--   200-240  function security
--   250-270  default privileges and sequences
--   300-340  storage (private avatars)
--   900-910  inventory facts
-- ============================================================================

with checks as (
  select 10 as ord, 'schema' as area, 'core tables exist' as check_name,
    case when count(*) = 9 then 'PASS' else 'FAIL' end as severity,
    count(*)::text || '/9 present' as detail
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and c.relname in ('organizations', 'profiles', 'suppliers', 'products',
                       'orders', 'order_items', 'inventory_movements',
                       'order_tracking_attempts', 'order_item')

  union all select 15, 'schema', 'profiles.role constraint limited to known roles',
    case when exists (
      select 1 from pg_constraint c
       where c.conrelid = 'public.profiles'::regclass
         and c.contype = 'c'
         and pg_get_constraintdef(c.oid) like '%manager%'
         and pg_get_constraintdef(c.oid) like '%staff%'
         and pg_get_constraintdef(c.oid) like '%customer%'
    ) then 'PASS' else 'FAIL' end,
    'manager | staff | customer'

  union all select 25, 'schema', 'public.products_public view exists',
    case when to_regclass('public.products_public') is null then 'FAIL' else 'PASS' end,
    coalesce((select string_agg(a.attname, ', ' order by a.attnum)
                from pg_attribute a
               where a.attrelid = to_regclass('public.products_public')
                 and a.attnum > 0 and not a.attisdropped),
             'view missing')

  union all select 26, 'schema', 'products_public exposes no sensitive columns',
    case when to_regclass('public.products_public') is null then 'FAIL'
         when exists (select 1 from pg_attribute a
                       where a.attrelid = to_regclass('public.products_public')
                         and not a.attisdropped and a.attnum > 0
                         and a.attname in ('cost_price', 'supplier_id', 'sku',
                                           'description', 'org_id', 'archived_at'))
         then 'FAIL' else 'PASS' end,
    'no cost_price, supplier_id, sku, description, org_id or archived_at'

  union all select 35, 'schema', 'suppliers.supplier_id is a single-column key',
    case when exists (
      select 1 from pg_constraint c
       where c.conrelid = 'public.suppliers'::regclass
         and c.contype in ('p', 'u')
         and c.conkey = array[(select a.attnum from pg_attribute a
                                where a.attrelid = 'public.suppliers'::regclass
                                  and a.attname = 'supplier_id' and not a.attisdropped)]::int2[]
    ) then 'PASS' else 'FAIL' end,
    'products_supplier_id_fkey requires it'

  union all select 20, 'schema', 'size_stocks is jsonb',
    case when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
                where a.attrelid = 'public.products'::regclass and a.attname = 'size_stocks' and not a.attisdropped)
              = 'jsonb' then 'PASS' else 'FAIL' end,
    coalesce((select format_type(a.atttypid, a.atttypmod) from pg_attribute a
               where a.attrelid = 'public.products'::regclass and a.attname = 'size_stocks' and not a.attisdropped),
             'missing')

  union all select 30, 'schema', 'products -> suppliers foreign key',
    case when exists (select 1 from pg_constraint
                       where conname = 'products_supplier_id_fkey'
                         and conrelid = 'public.products'::regclass) then 'PASS' else 'FAIL' end,
    'products_supplier_id_fkey on delete set null'

  union all select 40, 'schema', 'orders.idempotency_key unique index',
    case when exists (select 1 from pg_indexes
                       where schemaname = 'public' and indexname = 'orders_idempotency_uidx') then 'PASS' else 'FAIL' end,
    'partial unique index on (org_id, idempotency_key)'

  union all select 45, 'schema', 'products.id and orders.id have a sequence',
    case when pg_get_serial_sequence('public.products', 'id') is not null
              and pg_get_serial_sequence('public.orders', 'id') is not null
         then 'PASS' else 'FAIL' end,
    coalesce(pg_get_serial_sequence('public.products', 'id'), 'none') || ' / '
    || coalesce(pg_get_serial_sequence('public.orders', 'id'), 'none')

  union all select 46, 'schema', 'orders.user_id cannot block guest checkout',
    case when not exists (
      select 1 from pg_attribute a
       where a.attrelid = 'public.orders'::regclass
         and a.attname = 'user_id' and not a.attisdropped and a.attnotnull
    ) then 'PASS' else 'FAIL' end,
    'place_order() writes customer_id, never the legacy integer user_id'

  -- Column-level proof for orders: the browser may read the order fields the
  -- UI renders and nothing else. A table-level grant (or a re-added one) would
  -- fail this row because it implies every column, idempotency_key included.
  union all select 47, 'schema', 'orders exposes only UI columns to the API',
    case when not has_table_privilege('authenticated', 'public.orders', 'SELECT')
              and not has_column_privilege('authenticated', 'public.orders', 'idempotency_key', 'SELECT')
              and not has_column_privilege('authenticated', 'public.orders', 'notes',          'SELECT')
              and not has_column_privilege('authenticated', 'public.orders', 'user_id',        'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'id',             'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'customer_id',    'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'customer_name',  'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'customer_email', 'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'items',          'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'total_amount',   'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'status',         'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'created_at',     'SELECT')
         then 'PASS' else 'FAIL' end,
    'column grants only; idempotency_key, notes and legacy user_id are not readable by anon or authenticated'

  union all select 48, 'rls', 'orders RLS policies still cover own + manager rows',
    case when count(*) = 2 then 'PASS' else 'FAIL' end,
    count(*)::text || '/2 (orders_select_own, orders_select_manager)'
    from pg_policies
   where schemaname = 'public' and tablename = 'orders'
     and policyname in ('orders_select_own', 'orders_select_manager')

  -- ------------------------------------------------------------- data intact
  union all select 50, 'data', 'approved data preserved',
    case when (select count(*) from public.products) >= 24
              and (select count(*) from public.orders) >= 1
              and (select count(*) from public.order_item) >= 1
              and (select count(*) from public.users) >= 1
         then 'PASS' else 'FAIL' end,
    'products=' || (select count(*) from public.products)
    || ' orders=' || (select count(*) from public.orders)
    || ' order_item=' || (select count(*) from public.order_item)
    || ' users=' || (select count(*) from public.users)
    || ' suppliers=' || (select count(*) from public.suppliers)
    || ' (expected >= 24/1/1/1)'

  union all select 55, 'data', 'every legacy order_item row has a copy',
    case when (select count(*) from public.order_item oi
                where exists (select 1 from public.orders o where o.id = oi.order_id)
                  and not exists (select 1 from public.order_items n
                                   where n.legacy_order_item_id = oi.order_item_id)) = 0
         then 'PASS' else 'FAIL' end,
    (select count(*)::text from public.order_items where legacy_order_item_id is not null)
    || ' copied of ' || (select count(*)::text from public.order_item) || ' legacy rows'

  -- Value-level proof that nothing was clamped, rounded or defaulted. product_id
  -- is allowed to be NULL only when the product itself no longer exists.
  union all select 56, 'data', 'legacy copy preserves source values verbatim',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    count(*)::text || ' copied row(s) differ from public.order_item'
    from public.order_items n
    join public.order_item oi on oi.order_item_id = n.legacy_order_item_id
   where n.order_id    is distinct from oi.order_id
      or n.quantity    is distinct from oi.quantity
      or n.unit_price  is distinct from oi.unit_price
      or n.created_at  is distinct from oi.created_at
      or (oi.product_id is not null
          and exists (select 1 from public.products p where p.id = oi.product_id)
          and n.product_id is distinct from oi.product_id)

  union all select 57, 'data', 'legacy order_item archive still holds its rows',
    case when (select count(*) from public.order_item) >= 1 then 'PASS' else 'FAIL' end,
    'source table is never emptied: '
    || (select count(*)::text from public.order_item) || ' row(s)'

  union all select 60, 'data', 'every product has an organization',
    case when (select count(*) from public.products where org_id is null) = 0 then 'PASS' else 'FAIL' end,
    (select count(*)::text from public.products where org_id is null) || ' products with null org_id'

  union all select 58, 'data', 'legacy password hashes are unreachable through the API',
    case when not has_table_privilege('anon', 'public.users', 'SELECT')
              and not has_table_privilege('authenticated', 'public.users', 'SELECT')
         then 'PASS' else 'FAIL' end,
    (select count(*)::text from public.users where password_hash is not null)
    || ' legacy password_hash value(s) still stored in public.users; API access is revoked (purge separately with owner approval)'

  union all select 65, 'data', 'every order has an organization',
    case when (select count(*) from public.orders where org_id is null) = 0 then 'PASS' else 'FAIL' end,
    (select count(*)::text from public.orders where org_id is null) || ' orders with null org_id'

  union all select 66, 'data', 'existing orders are linked to a profile where possible',
    'INFO',
    (select count(*)::text from public.orders where customer_id is not null)
    || ' of ' || (select count(*)::text from public.orders) || ' orders have customer_id'

  union all select 70, 'data', 'every order has an order_number',
    case when (select count(*) from public.orders where order_number is null) = 0 then 'PASS' else 'FAIL' end,
    (select count(*)::text from public.orders where order_number is null) || ' orders without a number'

  -- -------------------------------------------------------------- rls / orgs
  union all select 100, 'rls', 'RLS enabled on every scoped table',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(c.relname, ', '), 'all scoped tables have RLS')
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and not c.relrowsecurity
     and c.relname in ('organizations', 'profiles', 'suppliers', 'products',
                       'orders', 'order_items', 'inventory_movements',
                       'order_tracking_attempts', 'users', 'order_item')

  union all select 105, 'rls', 'other public tables without RLS (informational)',
    'INFO',
    coalesce((select string_agg(c.relname, ', ' order by c.relname)
                from pg_class c
                join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public'
                 and c.relkind = 'r'
                 and not c.relrowsecurity
                 and c.relname not in ('organizations', 'profiles', 'suppliers', 'products',
                                       'orders', 'order_items', 'inventory_movements',
                                       'order_tracking_attempts', 'users', 'order_item')),
             'none: every other public table has RLS')

  union all select 110, 'rls', 'manager policies are org-scoped',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(pol.tablename || '.' || pol.policyname, ', '), 'no unscoped is_manager() policy found')
    from (
      select tablename, policyname, qual
        from pg_policies
       where schemaname = 'public'
         and coalesce(qual, '') || coalesce(with_check, '') ~ 'is_manager\(\)'
         and coalesce(qual, '') || coalesce(with_check, '') !~ 'is_manager_of'
    ) pol

  -- Every scoped table must have at least one policy, except the three that are
  -- intentionally policy-free (deny-all): the two legacy tables and the
  -- tracking ledger.
  union all select 115, 'rls', 'policy coverage per scoped table',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(t.tbl || '=' || t.n::text, ', ' order by t.tbl),
             'all scoped tables have the expected policy coverage')
    from (
      select c.relname as tbl,
             (select count(*) from pg_policies p
               where p.schemaname = 'public' and p.tablename = c.relname) as n
        from pg_class c
        join pg_namespace ns on ns.oid = c.relnamespace
       where ns.nspname = 'public'
         and c.relkind = 'r'
         and c.relname in ('organizations', 'profiles', 'suppliers', 'products',
                           'orders', 'order_items', 'inventory_movements',
                           'order_tracking_attempts', 'users', 'order_item')
    ) t
   where (t.tbl in ('users', 'order_item', 'order_tracking_attempts') and t.n <> 0)
      or (t.tbl not in ('users', 'order_item', 'order_tracking_attempts') and t.n = 0)

  -- anon has no policy on any base table: the storefront reads public.products_public,
  -- a view, and a view is not subject to policies.
  union all select 116, 'rls', 'no anon policy on any base table',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(tablename || '.' || policyname, ', '),
             'anon reads only public.products_public')
    from pg_policies
   where schemaname = 'public'
     and exists (select 1 from unnest(roles) r where r::text = 'anon')

  union all select 112, 'rls', 'is_manager_of() is manager-only (staff excluded)',
    case when exists (
      select 1 from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'is_manager_of'
         and pg_get_functiondef(p.oid) like '%''manager''%'
         and pg_get_functiondef(p.oid) not like '%''staff''%'
    ) then 'PASS' else 'FAIL' end,
    'staff is a valid role without management privileges'

  union all select 113, 'rls', 'profiles_guard blocks role changes from a session',
    case when exists (select 1 from pg_trigger
                       where tgrelid = 'public.profiles'::regclass
                         and tgname = 'profiles_guard' and not tgisinternal)
         then 'PASS' else 'FAIL' end,
    'role assignment is owner-only (SQL editor), never from the browser'

  union all select 114, 'privileges', 'anon reads the public catalogue view only',
    case when has_table_privilege('anon', 'public.products_public', 'SELECT')
              and not has_table_privilege('anon', 'public.products_public', 'INSERT')
              and not has_table_privilege('anon', 'public.products_public', 'UPDATE')
              and not has_table_privilege('anon', 'public.products_public', 'DELETE')
         then 'PASS' else 'FAIL' end,
    'select-only on products_public; anon has no grant on public.products'

  -- ------------------------------------------------- effective privileges
  -- has_table_privilege() reports the privilege the role ACTUALLY has, including
  -- anything inherited through PUBLIC or granted to a role it is a member of.
  -- This is what preflight 261-265 reported as SIUD before the migration.
  -- orders carries COLUMN grants (not a table grant), so this row checks that
  -- the UI columns are readable, the internal ones are not, and no write path
  -- was opened. Row 47 below repeats the column part in more detail.
  union all select 120, 'privileges', 'orders: authenticated column SELECT only, anon none',
    case when not has_table_privilege('authenticated', 'public.orders', 'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'id',          'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'items',       'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'status',      'SELECT')
              and has_column_privilege('authenticated', 'public.orders', 'created_at',  'SELECT')
              and not has_column_privilege('authenticated', 'public.orders', 'idempotency_key', 'SELECT')
              and not has_table_privilege('authenticated', 'public.orders', 'INSERT')
              and not has_table_privilege('authenticated', 'public.orders', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.orders', 'DELETE')
              and not has_table_privilege('anon', 'public.orders', 'SELECT')
              and not has_table_privilege('anon', 'public.orders', 'INSERT')
              and not has_table_privilege('anon', 'public.orders', 'UPDATE')
              and not has_table_privilege('anon', 'public.orders', 'DELETE')
         then 'PASS' else 'FAIL' end,
    'authenticated=column SELECT only (idempotency_key/notes/user_id withheld); writes go through place_order/set_order_status; anon=none (guest reads go through track_order)'

  union all select 121, 'privileges', 'products: no anon access, authenticated SIU only',
    case when not has_table_privilege('anon', 'public.products', 'SELECT')
              and not has_table_privilege('anon', 'public.products', 'INSERT')
              and not has_table_privilege('anon', 'public.products', 'UPDATE')
              and not has_table_privilege('anon', 'public.products', 'DELETE')
              and has_table_privilege('authenticated', 'public.products', 'SELECT')
              and has_table_privilege('authenticated', 'public.products', 'INSERT')
              and has_table_privilege('authenticated', 'public.products', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.products', 'DELETE')
         then 'PASS' else 'FAIL' end,
    'anon=none (storefront reads products_public); authenticated=SIU, no DELETE'

  union all select 122, 'privileges', 'suppliers: authenticated SIU, anon none, no DELETE',
    case when not has_table_privilege('anon', 'public.suppliers', 'SELECT')
              and not has_table_privilege('anon', 'public.suppliers', 'INSERT')
              and not has_table_privilege('anon', 'public.suppliers', 'UPDATE')
              and not has_table_privilege('anon', 'public.suppliers', 'DELETE')
              and has_table_privilege('authenticated', 'public.suppliers', 'SELECT')
              and has_table_privilege('authenticated', 'public.suppliers', 'INSERT')
              and has_table_privilege('authenticated', 'public.suppliers', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.suppliers', 'DELETE')
         then 'PASS' else 'FAIL' end,
    'archive/restore only; no delete path at any layer'

  union all select 123, 'privileges', 'order_items: authenticated SELECT only',
    case when has_table_privilege('authenticated', 'public.order_items', 'SELECT')
              and not has_table_privilege('authenticated', 'public.order_items', 'INSERT')
              and not has_table_privilege('authenticated', 'public.order_items', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.order_items', 'DELETE')
              and not has_table_privilege('anon', 'public.order_items', 'SELECT')
              and not has_table_privilege('anon', 'public.order_items', 'INSERT')
              and not has_table_privilege('anon', 'public.order_items', 'UPDATE')
              and not has_table_privilege('anon', 'public.order_items', 'DELETE')
         then 'PASS' else 'FAIL' end,
    'written only by place_order(); guests have no direct access'

  union all select 124, 'privileges', 'profiles: authenticated SELECT/UPDATE only',
    case when has_table_privilege('authenticated', 'public.profiles', 'SELECT')
              and has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.profiles', 'INSERT')
              and not has_table_privilege('authenticated', 'public.profiles', 'DELETE')
              and not has_table_privilege('anon', 'public.profiles', 'SELECT')
         then 'PASS' else 'FAIL' end,
    'row created by the handle_new_user() trigger; role/org changes blocked by profiles_guard'

  union all select 125, 'privileges', 'inventory_movements: authenticated SELECT only',
    case when has_table_privilege('authenticated', 'public.inventory_movements', 'SELECT')
              and not has_table_privilege('authenticated', 'public.inventory_movements', 'INSERT')
              and not has_table_privilege('authenticated', 'public.inventory_movements', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.inventory_movements', 'DELETE')
              and not has_table_privilege('anon', 'public.inventory_movements', 'SELECT')
         then 'PASS' else 'FAIL' end,
    'written only by adjust_stock() and place_order()'

  union all select 126, 'privileges', 'legacy users / order_item: no API access at all',
    case when not has_table_privilege('authenticated', 'public.users', 'SELECT')
              and not has_table_privilege('authenticated', 'public.users', 'INSERT')
              and not has_table_privilege('authenticated', 'public.users', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.users', 'DELETE')
              and not has_table_privilege('anon', 'public.users', 'SELECT')
              and not has_table_privilege('authenticated', 'public.order_item', 'SELECT')
              and not has_table_privilege('authenticated', 'public.order_item', 'INSERT')
              and not has_table_privilege('authenticated', 'public.order_item', 'UPDATE')
              and not has_table_privilege('authenticated', 'public.order_item', 'DELETE')
              and not has_table_privilege('anon', 'public.order_item', 'SELECT')
         then 'PASS' else 'FAIL' end,
    'RLS on + zero policies + zero grants: the archive is not exposed'

  union all select 127, 'privileges', 'order_tracking_attempts locked down',
    case when (select relrowsecurity from pg_class where oid = 'public.order_tracking_attempts'::regclass)
              and not has_table_privilege('authenticated', 'public.order_tracking_attempts', 'SELECT')
              and not has_table_privilege('anon', 'public.order_tracking_attempts', 'SELECT')
              and not has_table_privilege('authenticated', 'public.order_tracking_attempts', 'INSERT')
         then 'PASS' else 'FAIL' end,
    'RLS on, zero policies, no API grants'

  union all select 130, 'rls', 'orders guard trigger installed',
    case when exists (select 1 from pg_trigger
                       where tgrelid = 'public.orders'::regclass
                         and tgname = 'orders_guard' and not tgisinternal) then 'PASS' else 'FAIL' end,
    'blocks customer detail / total / item edits outside place_order()'

  -- --------------------------------------------------------------- functions
  union all select 200, 'functions', 'security definer functions set search_path',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(p.proname, ', '), 'all definer functions pin search_path')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prosecdef
     and coalesce(array_to_string(p.proconfig, ','), '') not like '%search_path=%'

  union all select 210, 'functions', 'EXECUTE revoked from PUBLIC',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(distinct p.proname, ', '), 'no application function is executable by PUBLIC')
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   where n.nspname = 'public'
     and p.prosecdef
     and p.proname in ('current_org', 'is_manager', 'is_manager_of', 'default_org',
                       'handle_new_user', 'profiles_guard', 'orders_guard',
                       'products_supplier_guard', 'touch_updated_at',
                       'place_order', 'track_order', 'adjust_stock',
                       'set_order_status', 'set_supplier_archived')
     and a.grantee = 0
     and a.privilege_type = 'EXECUTE'

  union all select 220, 'functions', 'anon may order and track only',
    case when has_function_privilege('anon', 'public.place_order(jsonb,jsonb,text)', 'EXECUTE')
              and has_function_privilege('anon', 'public.track_order(bigint,text)', 'EXECUTE')
              and has_function_privilege('anon', 'public.adjust_stock(bigint,integer,text,text,text)', 'EXECUTE') = false
              and has_function_privilege('anon', 'public.set_order_status(bigint,text)', 'EXECUTE') = false
              and has_function_privilege('anon', 'public.set_supplier_archived(integer,boolean)', 'EXECUTE') = false
         then 'PASS' else 'FAIL' end,
    'place_order=true track_order=true; every manager RPC=false for anon'

  union all select 230, 'functions', 'old 2-arg place_order removed',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'place_order'
                         and pg_get_function_identity_arguments(p.oid) = 'jsonb, jsonb')
         then 'FAIL' else 'PASS' end,
    'only place_order(jsonb, jsonb, text) should exist'

  union all select 240, 'functions', 'orders_guard() is SECURITY DEFINER',
    case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                       where n.nspname = 'public' and p.proname = 'orders_guard' and p.prosecdef)
         then 'PASS' else 'FAIL' end,
    'second layer behind the grant revocation'

  -- ------------------------------------------------- defaults and sequences
  -- A default ACL belongs to the role that creates the object, and
  -- `alter default privileges for role X` is permitted only for X itself or a
  -- role this session is a member of. Supabase sets the supabase_admin defaults
  -- when it creates the database and reserves membership in that role, so
  -- postgres can never revoke them (documents ERROR 42501) and no statement
  -- this package can run will remove those rows. Row 250 therefore judges the
  -- ACLs this session can actually change — the part the migration is
  -- responsible for — and FAILs with the role named if any of them still grants
  -- anon, authenticated or PUBLIC. The platform-managed rows are listed by row
  -- 251, and row 252 proves they expose no existing table.
  union all select 250, 'privileges', 'default privileges this role can alter grant no API access',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(
      format('%s %s: %s %s',
             coalesce((select rl.rolname from pg_roles rl where rl.oid = d.defaclrole), '-'),
             d.defaclobjtype,
             case when a.grantee = 0
                  then 'PUBLIC'
                  else coalesce((select rl.rolname from pg_roles rl where rl.oid = a.grantee), 'role#' || a.grantee::text)
             end,
             a.privilege_type),
      ' | '),
      'every default ACL this role can alter denies anon, authenticated and PUBLIC; supabase_admin rows are platform-managed (row 251) and reach no existing table (row 252)')
    from pg_default_acl d
    join pg_namespace n on n.oid = d.defaclnamespace
    cross join lateral aclexplode(d.defaclacl) a
   where n.nspname = 'public'
     and (a.grantee = 0
          or a.grantee = (select oid from pg_roles where rolname = 'anon')
          or a.grantee = (select oid from pg_roles where rolname = 'authenticated'))
     and pg_has_role(d.defaclrole, 'MEMBER')

  union all select 251, 'privileges', 'default privilege inventory (informational)',
    'INFO',
    coalesce((select string_agg(
                       format('%s %s -> %s [%s]',
                              coalesce((select rl.rolname from pg_roles rl where rl.oid = d.defaclrole), '-'),
                              d.defaclobjtype,
                              d.defaclacl::text,
                              case when pg_has_role(d.defaclrole, 'MEMBER')
                                   then 'alterable' else 'platform-managed, refused by design' end),
                       ' | ' order by coalesce((select rl.rolname from pg_roles rl where rl.oid = d.defaclrole), '-'),
                                    d.defaclobjtype)
                from pg_default_acl d
                join pg_namespace n on n.oid = d.defaclnamespace
               where n.nspname = 'public'),
             'no custom default ACLs in public')

  -- The rows above describe future objects. This row checks the exposure that
  -- would exist if a role this session cannot alter (supabase_admin, whose
  -- defaults are platform-managed) ever created a table in public: an
  -- RLS-disabled table carrying an anon/authenticated grant. A PASS here means
  -- the remaining default ACLs currently reach nothing, whatever they promise
  -- for objects created later. The documented remedy for a FAIL is to move the
  -- extension that owns the table out of public (or ask Supabase Support).
  union all select 252, 'privileges', 'no RLS-disabled table outside this role''s control is reachable',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(
      c.relname || ' [owner ' || pg_get_userbyid(c.relowner)
      || ', anon_any=' || has_table_privilege('anon', c.oid,
             'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
      || ', authenticated_any=' || has_table_privilege('authenticated', c.oid,
             'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')::text
      || ']', ', ' order by c.relname),
      'no public table owned by a role this session cannot alter is both RLS-disabled and reachable by anon/authenticated')
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind in ('r', 'p')
     and not pg_has_role(c.relowner, 'MEMBER')
     and not c.relrowsecurity
     and (has_table_privilege('anon', c.oid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_table_privilege('authenticated', c.oid,
              'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'))

  union all select 260, 'privileges', 'supplier sequence usable by managers',
    case when pg_get_serial_sequence('public.suppliers', 'supplier_id') is null then 'FAIL'
         when has_sequence_privilege('authenticated',
                pg_get_serial_sequence('public.suppliers', 'supplier_id'), 'USAGE') then 'PASS'
         else 'FAIL' end,
    coalesce(pg_get_serial_sequence('public.suppliers', 'supplier_id'), 'no sequence')

  union all select 270, 'privileges', 'sequence grants inventory (informational)',
    'INFO',
    coalesce((select string_agg(c.relname || ' [anon=' ||
                       has_sequence_privilege('anon', c.oid, 'USAGE')::text ||
                       ' authenticated=' ||
                       has_sequence_privilege('authenticated', c.oid, 'USAGE')::text || ']',
                       ', ' order by c.relname)
                from pg_class c
                join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'public' and c.relkind = 'S'),
             'no sequences in public')

  -- ----------------------------------------------------------------- storage
  union all select 300, 'storage', 'avatars bucket is private',
    case when (select b.public from storage.buckets b where b.id = 'avatars') = false then 'PASS' else 'FAIL' end,
    coalesce((select 'public=' || b.public::text
                     || ' limit=' || coalesce(b.file_size_limit::text, 'none')
                     || ' types=' || coalesce(array_to_string(b.allowed_mime_types, ','), 'any')
                from storage.buckets b where b.id = 'avatars'), 'bucket missing')

  -- A storage policy is permissive by default and policies are OR-ed together,
  -- so one leftover "Allow public avatar uploads" re-opens the bucket however
  -- strict the four owner policies are. These three rows are deliberately
  -- independent of each other: 310 proves the known legacy names are gone,
  -- 311 proves no anon/PUBLIC policy can reach avatars by any route, and 312
  -- proves nothing beyond the four intended policies touches the bucket. The
  -- set cannot pass merely because the expected policy names exist.
  union all select 310, 'storage', 'known legacy avatar policies are gone',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(policyname || ' [' || cmd || ' to '
                        || array_to_string(roles, ',') || ']', ', ' order by policyname),
             'no known legacy avatar policy present')
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('Allow public avatar uploads',
                        'Allow public avatar upload',
                        'Allow public avatar reads',
                        'Allow public avatar read',
                        'Public avatar uploads',
                        'Public avatar reads',
                        'avatars_public_read',
                        'avatars_public_select')

  union all select 311, 'storage', 'no anon/PUBLIC policy can reach the avatars bucket',
    case when count(*) = 0 then 'PASS' else 'FAIL' end,
    coalesce(string_agg(policyname || ' [' || cmd || ' to '
                        || array_to_string(roles, ',') || ']', ', ' order by policyname),
             'avatars is reachable only through the four authenticated owner policies')
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.policyname not in ('avatars_select_own', 'avatars_insert_own',
                              'avatars_update_own', 'avatars_delete_own')
     and p.permissive = 'PERMISSIVE'
     and exists (select 1 from unnest(p.roles) r
                  where r::text in ('anon', 'public'))
     and (
          -- named for avatars
          p.policyname ilike '%avatar%'
          -- or its expression targets the avatars bucket
          or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
          -- or it has no bucket filter at all, so it applies to every bucket
          or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
         )

  union all select 312, 'storage', 'only the four owner policies can affect avatars',
    case when count(*) = 4
              and bool_and(policyname in ('avatars_select_own', 'avatars_insert_own',
                                          'avatars_update_own', 'avatars_delete_own'))
         then 'PASS' else 'FAIL' end,
    count(*)::text || '/4 policies affect the avatars bucket: '
    || coalesce(string_agg(policyname, ', ' order by policyname), 'none')
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and (
          p.policyname ilike '%avatar%'
          or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
          or (
               p.permissive = 'PERMISSIVE'
               and exists (select 1 from unnest(p.roles) r
                            where r::text in ('anon', 'public'))
               and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
             )
         )

  union all select 320, 'storage', 'the four avatars policies are authenticated owner-only',
    case when count(*) = 4
              and bool_and(array_to_string(roles, ',') = 'authenticated')
              and bool_and(cmd = any (array['SELECT', 'INSERT', 'UPDATE', 'DELETE']))
              and count(*) filter (where qual like '%bucket_id%''avatars''%'
                                      or with_check like '%bucket_id%''avatars''%') = 4
         then 'PASS' else 'FAIL' end,
    count(*)::text || '/4 present; ' || coalesce(string_agg(
      policyname || ' ' || cmd || ' [to ' || array_to_string(roles, ',') || ']',
      ', ' order by policyname), 'none')
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('avatars_select_own', 'avatars_insert_own',
                        'avatars_update_own', 'avatars_delete_own')

  union all select 305, 'storage', 'avatars policies use the storage ownership column',
    case when count(*) = 4
              and bool_and((coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '(owner_id|owner\)?::text)')
              and not bool_or((coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ 'owner[[:space:]]*=[[:space:]]*auth\.uid\(\)')
         then 'PASS' else 'FAIL' end,
    count(*)::text || '/4 policies compare a text-cast ownership column with auth.uid()::text '
    || '(no bare owner = auth.uid(), which is uuid-typed and deprecated)'
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('avatars_select_own', 'avatars_insert_own',
                        'avatars_update_own', 'avatars_delete_own')

  union all select 306, 'storage', 'storage.objects ownership columns (informational)',
    'INFO',
    coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attname)
                from pg_attribute a
               where a.attrelid = to_regclass('storage.objects')
                 and a.attname in ('owner', 'owner_id')
                 and not a.attisdropped),
             'storage.objects not visible to this role')

  union all select 330, 'storage', 'avatars policy roles (informational)',
    'INFO',
    coalesce((select string_agg(policyname || ' [' || cmd || ' to '
                                || array_to_string(roles, ',') || ']', '; '
                                order by policyname)
                from pg_policies
               where schemaname = 'storage' and tablename = 'objects'
                 and policyname like 'avatars%'),
             'no avatars policies found')

  union all select 340, 'storage', 'storage.objects has RLS enabled',
    'INFO',
    coalesce((select 'relrowsecurity=' || c.relrowsecurity::text
                from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'storage' and c.relname = 'objects'),
             'storage.objects not visible')

  union all select 61, 'schema', 'cancel_order exists and is manager-gated',
    case when exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'cancel_order' and p.prosecdef
         and has_function_privilege('authenticated', p.oid, 'execute')
         and not has_function_privilege('anon', p.oid, 'execute')
    ) then 'PASS' else 'FAIL' end,
    'security definer; executable by authenticated, never anon'

  union all select 62, 'schema', 'orders carries cancellation audit columns',
    case when (select count(*) from pg_attribute a
                where a.attrelid = 'public.orders'::regclass and not a.attisdropped
                  and a.attname in ('cancelled_at', 'cancelled_by', 'cancellation_reason')) = 3
         then 'PASS' else 'FAIL' end,
    'cancelled_at, cancelled_by, cancellation_reason'

  union all select 63, 'schema', 'cancellation routes through cancel_order',
    case when exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'set_order_status'
         and pg_get_functiondef(p.oid) like '%cancel_order%'
    ) then 'PASS' else 'FAIL' end,
    'set_order_status(Cancelled) restores stock exactly once'

  union all select 64, 'schema', 'active product SKUs are unique per organization',
    case when exists (
      select 1 from pg_indexes
       where schemaname = 'public' and tablename = 'products'
         and indexname = 'products_org_sku_uidx'
    ) then 'PASS' else 'FAIL' end,
    'products_org_sku_uidx'

  union all select 65, 'schema', 'products_public exposes per-size stock',
    case when exists (
      select 1 from pg_attribute a
       where a.attrelid = to_regclass('public.products_public')
         and a.attname = 'size_stocks' and not a.attisdropped
    ) then 'PASS' else 'FAIL' end,
    'size_stocks lets the storefront disable a sold-out size'

  -- ------------------------------------------------------------------- info
  union all select 900, 'info', 'row counts',
    'INFO',
    'products=' || (select count(*) from public.products)
    || ' orders=' || (select count(*) from public.orders)
    || ' order_items=' || (select count(*) from public.order_items)
    || ' suppliers=' || (select count(*) from public.suppliers)
    || ' profiles=' || (select count(*) from public.profiles)
    || ' movements=' || (select count(*) from public.inventory_movements)

  union all select 910, 'info', 'manager accounts',
    'INFO',
    coalesce((select string_agg(coalesce(email, id::text) || ' (' || role || ')', ', ')
                from public.profiles where role in ('manager', 'staff')),
             'none yet: promote the owner with update public.profiles set role=''manager'' where email=''…'';')

  union all select 920, 'info', 'a manager account exists',
    case when exists (select 1 from public.profiles where role = 'manager') then 'PASS' else 'FAIL' end,
    coalesce((select string_agg(coalesce(email, id::text) || ' @ ' || coalesce(org_id::text, 'no org'), ', ')
                from public.profiles where role = 'manager'),
             'none: run the promotion SQL in supabase/MIGRATION_AUDIT.md (section 6)')
)
select ord, area, check_name, severity, detail
  from checks
 order by ord;
