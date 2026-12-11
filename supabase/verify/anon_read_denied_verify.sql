-- ============================================================================
-- Oasis Clothing — READ-ONLY verification after
-- supabase/proposed/20261210000100_revoke_anon_direct_reads.sql
--
-- No DDL, no DML, no GRANT. It only reports the catalog.
-- Every row is section + check + result (PASS | FAIL | INFO) + detail.
--
-- Revision 2: a missing table, view or function produces a FAIL row, not a
-- runtime error. Relation and function names are resolved through to_regclass /
-- to_regprocedure first, and the privilege functions are only called when the
-- object exists.
--
-- Run it twice: once after the fix, once after the rollback, to see the change.
-- ============================================================================

with targets(name) as (
  values ('orders'), ('order_items'), ('inventory_movements'), ('products')
),
checks as (

  -- --------------------------------------------------- 10 object existence
  select 10 as ord, 'table exists: ' || t.name as check_name,
    case when to_regclass('public.' || t.name) is null then 'FAIL' else 'PASS' end as result,
    coalesce(to_regclass('public.' || t.name)::text, 'missing: the rest of the checks for this table cannot pass') as detail
    from targets t

  -- -------------------------------------------------------- 20 anon is denied
  union all
  select 20, 'anon table SELECT: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when has_table_privilege('anon', 'public.' || t.name, 'SELECT') then 'FAIL'
         else 'PASS' end,
    'must be denied'
    from targets t

  union all
  select 21, 'anon column grants: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when (
           select count(*)
             from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
             join pg_attribute a
               on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
             cross join lateral aclexplode(a.attacl) x
            where n.nspname = 'public'
              and c.relname = t.name
              and x.grantee = 'anon'::regrole::oid
         ) = 0 then 'PASS' else 'FAIL' end,
    'column grants are not removed by a table REVOKE; this proves step 2 ran'
    from targets t

  union all
  select 22, 'permissive anon/PUBLIC SELECT policy: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when exists (
           select 1 from pg_policies p
            where p.schemaname = 'public'
              and p.tablename = t.name
              and p.cmd in ('SELECT', 'ALL')
              and p.permissive = 'PERMISSIVE'
              and p.roles && '{anon,public}'::name[]
         ) then 'FAIL' else 'PASS' end,
    'no policy may grant read to anon or PUBLIC on this table'
    from targets t

  -- -------------------------------------------------- 30 PUBLIC is denied too
  union all
  select 30, 'PUBLIC table SELECT: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when exists (
           select 1
             from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
             cross join lateral aclexplode(c.relacl) a
            where n.nspname = 'public'
              and c.relname = t.name
              and a.grantee = 0
              and a.privilege_type = 'SELECT'
         ) then 'FAIL' else 'PASS' end,
    'PUBLIC reaches every role; a PUBLIC grant must not survive'
    from targets t

  union all
  select 31, 'PUBLIC column grants: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when exists (
           select 1
             from pg_class c
             join pg_namespace n on n.oid = c.relnamespace
             join pg_attribute a
               on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
             cross join lateral aclexplode(a.attacl) x
            where n.nspname = 'public'
              and c.relname = t.name
              and x.grantee = 0
              and x.privilege_type = 'SELECT'
         ) then 'FAIL' else 'PASS' end,
    'no PUBLIC column grant may survive'
    from targets t

  -- ------------------------------------ 40 authenticated keeps its own access
  -- orders is granted to authenticated COLUMN BY COLUMN in migration 0003, so
  -- a table-level check alone would fail on a correct state. This row accepts
  -- either shape, then checks the required columns separately.
  --
  -- has_table_privilege() is not used: it counts PUBLIC inheritance, so it
  -- would say PASS for a role whose only access comes from PUBLIC.
  union all
  select 40, 'authenticated direct read grant: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when exists (
             select 1
               from pg_class c
               join pg_namespace n on n.oid = c.relnamespace
               cross join lateral aclexplode(c.relacl) a
              where n.nspname = 'public'
                and c.relname = t.name
                and a.grantee = 'authenticated'::regrole::oid
                and a.privilege_type = 'SELECT'
           )
           or exists (
             select 1
               from pg_class c
               join pg_namespace n on n.oid = c.relnamespace
               join pg_attribute a
                 on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
               cross join lateral aclexplode(a.attacl) x
              where n.nspname = 'public'
                and c.relname = t.name
                and x.grantee = 'authenticated'::regrole::oid
                and x.privilege_type = 'SELECT'
           )
           then 'PASS' else 'FAIL' end,
    'own table-level or column-level grant must still exist, not inherited PUBLIC access'
    from targets t

  union all
  select 41, 'authenticated SELECT policy: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'FAIL'
         when exists (
           select 1 from pg_policies p
            where p.schemaname = 'public'
              and p.tablename = t.name
              and p.cmd in ('SELECT', 'ALL')
              and 'authenticated' = any(p.roles)
         ) then 'PASS' else 'FAIL' end,
    'the row gate must still exist'
    from targets t

  union all
  select 45, 'authenticated can read orders.' || c.col,
    case when to_regclass('public.orders') is null then 'FAIL'
         when not exists (
           select 1 from pg_attribute a
            where a.attrelid = 'public.orders'::regclass
              and a.attname = c.col and not a.attisdropped
         ) then 'FAIL'
         when coalesce(has_column_privilege('authenticated', 'public.orders', c.col, 'SELECT'), false)
           then 'PASS' else 'FAIL' end,
    'key screen columns must survive the anon/PUBLIC revoke'
    from (values ('id'), ('order_number'), ('status'), ('total_amount'),
                 ('items'), ('customer_email'), ('received_at')) c(col)

  union all
  select 46, 'authenticated orders column list (INFO)',
    'INFO',
    coalesce((
      select string_agg(a.attname, ', ' order by a.attnum)
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        join pg_attribute a
          on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        join lateral aclexplode(a.attacl) x on true
       where n.nspname = 'public'
         and c.relname = 'orders'
         and x.grantee = 'authenticated'::regrole::oid
         and x.privilege_type = 'SELECT'
    ), 'component grants only, or none')
    || ' (idempotency_key, notes and user_id must not appear)'

  -- ------------------------------------------------------- 50 public surface
  union all
  select 50, 'anon SELECT: ' || v.name,
    case when to_regclass('public.' || v.name) is null then 'FAIL'
         when has_table_privilege('anon', 'public.' || v.name, 'SELECT') then 'PASS'
         else 'FAIL' end,
    'the storefront keeps its view'
    from (values ('products_public'), ('product_reviews_public'), ('product_ratings_public')) v(name)

  union all
  select 60, 'anon EXECUTE: ' || f.sig,
    case when to_regprocedure('public.' || f.sig) is null then 'FAIL'
         when has_function_privilege('anon', 'public.' || f.sig, 'EXECUTE') then 'PASS'
         else 'FAIL' end,
    'checkout, guest tracking and the view helper must stay callable'
    from (values ('default_org()'),
                 ('place_order(jsonb, jsonb, text)'),
                 ('track_order(bigint, text)')) f(sig)

  union all
  select 70, 'anon EXECUTE on manager RPCs',
    -- Remember: a new function also carries PUBLIC EXECUTE until it is revoked.
    -- A FAIL here can mean that revoke never ran, not only a missing function.
    case when to_regprocedure('public.adjust_stock(bigint, integer, text, text, text)') is null
           or to_regprocedure('public.set_order_status(bigint, text)') is null
           or to_regprocedure('public.set_supplier_archived(integer, boolean)') is null
         then 'FAIL'
         when has_function_privilege('anon', 'public.adjust_stock(bigint, integer, text, text, text)', 'EXECUTE')
           or has_function_privilege('anon', 'public.set_order_status(bigint, text)', 'EXECUTE')
           or has_function_privilege('anon', 'public.set_supplier_archived(integer, boolean)', 'EXECUTE')
         then 'FAIL' else 'PASS' end,
    'must be denied; FAIL also means one of the three functions is missing'

  -- ------------------------------------------------ 80 function ACL overview
  union all
  select 80, 'PUBLIC EXECUTE on public functions (INFO)',
    'INFO',
    coalesce((
      select string_agg(p.proname, ', ' order by p.proname)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.prokind = 'f'
         and exists (
           select 1
             from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where a.grantee = 0 and a.privilege_type = 'EXECUTE'
         )
    ), 'none: no function is executable by PUBLIC')
)
select ord, check_name, result, detail
  from checks
 order by ord;

-- ---------------------------------------------------------------------------
-- API check, run from the project folder after the fix. Expect 401 / 42501 for
-- the four tables and 200 for the views.
--
--   set -a; . ./.env.local; set +a
--   for t in orders order_items inventory_movements products; do
--     printf '%s: ' "$t"
--     curl -s -o /dev/null -w '%{http_code}\n' \
--       -H "apikey: $VITE_SUPABASE_ANON_KEY" \
--       -H "Authorization: Bearer $VITE_SUPABASE_ANON_KEY" \
--       "$VITE_SUPABASE_URL/rest/v1/$t?select=*&limit=1"
--   done
--   # expect 401 for all four
--   # then products_public must answer 200
-- ---------------------------------------------------------------------------
