-- ============================================================================
-- Oasis Clothing — READ-ONLY verification after
-- supabase/proposed/20261210000200_cancelled_order_guard.sql
--
-- No DDL, no DML, no GRANT. Reports the function, its ACL and the data.
--
-- Revision 2:
--   * a missing function or table produces a FAIL row, not a runtime error
--   * checks that the body contains NO restocking code
--   * reports the function ACL (proacl) so the live state is visible
--   * reports the live body hash, for comparison with migration 0002
--
-- The behavioural test is commented at the end. It writes inside a transaction
-- and rolls back, so run it only on a staging copy, never on production.
-- ============================================================================

with checks as (

  select 10 as ord, 'set_order_status() exists' as check_name,
    case when to_regprocedure('public.set_order_status(bigint, text)') is not null
         then 'PASS' else 'FAIL' end as result,
    coalesce(to_regprocedure('public.set_order_status(bigint, text)')::text,
             'missing: every other function check cannot pass') as detail

  union all
  select 20, 'function contains the reopening guard',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%cannot be reopened%'
         then 'PASS' else 'FAIL' end,
    'the error text is the marker; a real test is in the commented block'

  union all
  -- Only the raised error text matters. The body comment may discuss stock, but
  -- no exception message may say that stock was returned.
  select 25, 'guard message does not claim stock was returned',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ~* 'raise\s+exception[^;]*stock'
           or pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%already returned%'
         then 'FAIL'
         when pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                not ilike '%Cancellation is final%'
         then 'FAIL'
         else 'PASS' end,
    'the raised error must stay neutral: with 20261207000100 unapplied, no restock may have happened'

  union all
  select 30, 'function is SECURITY DEFINER with a fixed search_path',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when exists (
           select 1 from pg_proc p
            where p.oid = to_regprocedure('public.set_order_status(bigint, text)')
              and p.prosecdef
              and coalesce(array_to_string(p.proconfig, ','), '') ilike '%search_path=%'
         ) then 'PASS' else 'FAIL' end,
    coalesce((
      select array_to_string(p.proconfig, ',')
        from pg_proc p
       where p.oid = to_regprocedure('public.set_order_status(bigint, text)')
    ), 'no proconfig')

  union all
  select 35, 'function body has no restocking code',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%inventory_movements%'
           or pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%update public.products%'
           or pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%size_stocks%'
         then 'FAIL' else 'PASS' end,
    'this guard changes status only; stock stays a manual step until 20261207000100'

  union all
  select 40, 'authenticated can still call it',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when has_function_privilege('authenticated', 'public.set_order_status(bigint, text)', 'EXECUTE')
         then 'PASS' else 'FAIL' end,
    'Sales and the dashboard call this RPC'

  union all
  select 50, 'anon cannot call it',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when has_function_privilege('anon', 'public.set_order_status(bigint, text)', 'EXECUTE')
         then 'FAIL' else 'PASS' end,
    'manager-only'

  union all
  select 55, 'PUBLIC cannot call it',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'FAIL'
         when exists (
           select 1
             from pg_proc p
             cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where p.oid = to_regprocedure('public.set_order_status(bigint, text)')
              and a.grantee = 0
              and a.privilege_type = 'EXECUTE'
         ) then 'FAIL' else 'PASS' end,
    'PUBLIC reaches every role; the migration revokes it'

  union all
  select 56, 'function ACL (INFO)',
    'INFO',
    coalesce((
      select string_agg(
               case when a.grantee = 0 then 'PUBLIC'
                    else coalesce(pg_get_userbyid(a.grantee), 'unknown') end
               || '=' || a.privilege_type, ', ' order by 1)
        from pg_proc p
        cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
       where p.oid = to_regprocedure('public.set_order_status(bigint, text)')
    ), 'function missing')

  union all
  select 57, 'live body matches migration 0002 base (INFO)',
    'INFO',
    case when to_regprocedure('public.set_order_status(bigint, text)') is null then 'function missing'
         when pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%Not authorized to update this order%'
              and pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
                ilike '%Unsupported order status%'
         then 'both 0002 markers present; md5 ' ||
              md5(pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)')))
         else 'markers missing: the live body differs from 0002. Do not apply the guard; read it first.'
    end

  union all
  select 60, 'no order holds an unexpected status',
    case when to_regclass('public.orders') is null then 'FAIL'
         when coalesce((xpath('/row/n/text()', query_to_xml(
                $q$select count(*) as n from public.orders
                    where status is null
                       or status not in ('Pending','Processing','Completed','Cancelled')$q$,
                false, true, '')))[1]::text, '0') = '0'
         then 'PASS' else 'FAIL' end,
    'read through query_to_xml so a missing column or table cannot abort the script'

  union all
  select 70, 'orders by status (INFO)',
    'INFO',
    case when to_regclass('public.orders') is null then 'public.orders is missing'
         else coalesce((
           select string_agg(status || ' ' || n, ', ' order by status)
             from (
               select status, count(*) as n from public.orders group by status
             ) s
         ), 'no orders') end

  union all
  select 80, 'cancelled orders and their return movements (INFO)',
    'INFO',
    case when to_regclass('public.orders') is null
           or to_regclass('public.inventory_movements') is null
         then 'a table is missing'
         else (select count(*)::text from public.orders where status = 'Cancelled')
           || ' cancelled order(s); '
           || (select count(*)::text from public.inventory_movements where reason = 'return')
           || ' return movement(s) in the ledger. Before 20261207000100, cancellation did not restock, so these numbers can differ.' end

  union all
  select 90, 'cancel_order() installed?',
    'INFO',
    case when to_regprocedure('public.cancel_order(bigint, text)') is not null
         then 'yes — 20261207000100 is live; this guard is redundant but harmless'
         else 'no — restock on cancel is still manual; this guard is the active fix' end
)
select ord, check_name, result, detail
  from checks
 order by ord;

-- ---------------------------------------------------------------------------
-- BEHAVIOURAL TEST — STAGING COPY ONLY. It writes and rolls back.
--
-- Expect: the first call raises "A cancelled order cannot be reopened".
-- The second call reports unchanged = true. Nothing persists.
--
-- begin;
-- do $$
-- declare
--   v_order bigint;
--   v_msg   text;
-- begin
--   select id into v_order from public.orders where status = 'Cancelled' order by id limit 1;
--   if v_order is null then
--     raise notice 'no cancelled order to test';
--     return;
--   end if;
--
--   begin
--     perform public.set_order_status(v_order, 'Completed');
--     raise exception 'TEST FAILED: a cancelled order was reopened';
--   exception
--     when others then
--       v_msg := sqlerrm;
--       if v_msg ilike '%cannot be reopened%' then
--         raise notice 'PASS: %', v_msg;
--       else
--         raise exception 'TEST FAILED with the wrong error: %', v_msg;
--       end if;
--   end;
--
--   raise notice 'second call returns %',
--     public.set_order_status(v_order, 'Cancelled');
-- end
-- $$;
-- rollback;
-- ---------------------------------------------------------------------------
