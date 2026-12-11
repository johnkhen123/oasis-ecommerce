-- ============================================================================
-- Oasis Clothing — PROPOSED FIX. NOT APPLIED.
--
-- Issue: a Cancelled order can be moved back to Pending, Processing or
-- Completed by public.set_order_status(). If its stock was already returned
-- (by cancel_order, or by a manager restocking by hand), the order then counts
-- as revenue again in Reports and on the dashboard while its units are back on
-- the shelf. One unit is counted twice.
--
-- Live check, 10 December 2026: no order is Cancelled, no return movement
-- exists, and cancel_order() answers 404. So today the guard blocks reopening
-- without blocking any restock that actually happened. Its message therefore
-- does NOT claim the stock was returned: with 20261207000100 unapplied, it may
-- not have been.
--
-- Smallest safe fix: make Cancelled a terminal status in the only function the
-- browser can use to change an order status.
--
-- This file does NOT add restocking. It does not replace cancel_order(). It
-- changes one function body and nothing else:
--   * no table, column, index, policy or grant is created, changed or dropped
--   * no row is read into the response and no row is updated here
--   * CREATE OR REPLACE keeps the existing EXECUTE grants untouched
--
-- Why it is safe on its own:
--   * before 20261207000100: cancelling still does not restock, so a manager
--     restocks by hand with adjust_stock(); the status can no longer move back
--   * after 20261207000100: that migration replaces this function with the same
--     rule plus the automatic restock path, so this guard stays compatible
--
-- Rollback: 20261210000200_rollback_cancelled_order_guard.sql
-- Verify:   supabase/verify/cancelled_order_guard_verify.sql
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- Step 0 — preconditions. Abort and change nothing if:
--   * the function or the orders table is missing,
--   * a newer cancellation function (cancel_order) is already installed, in
--     which case 20261207000100 owns this function and this guard is redundant.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.orders') is null then
    raise exception 'public.orders is missing. Stop.';
  end if;

  if to_regprocedure('public.set_order_status(bigint, text)') is null then
    raise exception 'public.set_order_status(bigint, text) is missing. Apply migration 20261127000200 first.';
  end if;

  -- Compare the live body with migration 0002 before replacing it. If someone
  -- edited the function outside the repo, this replacement would delete that
  -- work. Stop instead and read the live body.
  if pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
       not ilike '%Not authorized to update this order%'
     or pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
       not ilike '%Unsupported order status%'
     or pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
       not ilike '%unchanged%' then
    raise exception
      'The live set_order_status() body does not match migration 0002. Stop: this replacement would drop unknown logic. Run the verification script section 57 and read the live body first.';
  end if;

  if pg_get_functiondef(to_regprocedure('public.set_order_status(bigint, text)'))
       ilike '%cannot be reopened%' then
    raise notice 'the guard is already present; this run replaces the body with the same rule';
  end if;

  raise notice 'live set_order_status() ACL: %',
    coalesce((
      select string_agg(
               case when a.grantee = 0 then 'PUBLIC'
                    else coalesce(pg_get_userbyid(a.grantee), 'unknown') end
               || '=' || a.privilege_type, ', ' order by 1)
        from pg_proc p
        cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
       where p.oid = to_regprocedure('public.set_order_status(bigint, text)')
    ), 'no ACL row');

  -- A DO block cannot stop the rest of the file, so this must raise. A notice
  -- plus return would still let Step 1 overwrite the newer function body.
  if to_regprocedure('public.cancel_order(bigint, text)') is not null then
    raise exception
      'cancel_order() already exists, so migration 20261207000100 owns set_order_status() and already blocks reopening. This guard is not needed. Nothing was changed.';
  end if;

  if not exists (
    select 1 from pg_attribute a
     where a.attrelid = 'public.orders'::regclass
       and a.attname = 'status'
       and not a.attisdropped
  ) then
    raise exception 'public.orders.status is missing. Stop.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Step 1 — replace the function with the same logic plus one rule:
-- an order whose status is already Cancelled cannot move to any other status.
--
-- Everything else is byte-for-byte the live behaviour from 0002: sign-in
-- required, four allowed values, manager of the order's organization only,
-- idempotent when the status is unchanged.
-- ---------------------------------------------------------------------------
create or replace function public.set_order_status(p_order_id bigint, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order  public.orders%rowtype;
  v_status text := initcap(btrim(coalesce(p_status, '')));
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  if v_status not in ('Pending', 'Processing', 'Completed', 'Cancelled') then
    raise exception 'Unsupported order status: %', coalesce(p_status, '');
  end if;

  select * into v_order from public.orders o where o.id = p_order_id;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if not public.is_manager_of(v_order.org_id) then
    raise exception 'Not authorized to update this order';
  end if;

  -- Same status: report it, write nothing.
  if v_order.status = v_status then
    return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', true);
  end if;

  -- Cancelled is final. The stock may or may not have been returned: with
  -- 20261207000100 unapplied, cancellation does not restock automatically. The
  -- order must not earn revenue again either way, so the message stays neutral.
  if v_order.status = 'Cancelled' then
    raise exception
      'A cancelled order cannot be reopened. Cancellation is final; place a new order instead.';
  end if;

  update public.orders set status = v_status where id = v_order.id;

  return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', false);
end;
$$;

comment on function public.set_order_status(bigint, text) is
  'Manager-only order status change. Pending, Processing and Completed can change between each other. Cancelled is terminal and cannot be reopened; cancellation is final.';

-- ---------------------------------------------------------------------------
-- Step 2 — the function must still be callable exactly as before.
-- CREATE OR REPLACE keeps the ACL, but this restates it so the result does not
-- depend on the starting state. anon must never call it.
-- ---------------------------------------------------------------------------
revoke all on function public.set_order_status(bigint, text) from public, anon;
grant execute on function public.set_order_status(bigint, text) to authenticated;

-- Prove the ACL is what the app needs before the transaction commits. A wrong
-- ACL here would break Sales, so abort instead of leaving it for later.
do $$
begin
  if has_function_privilege('anon', 'public.set_order_status(bigint, text)', 'EXECUTE') then
    raise exception 'anon can still execute set_order_status(). Transaction rolled back.';
  end if;

  if not has_function_privilege('authenticated', 'public.set_order_status(bigint, text)', 'EXECUTE') then
    raise exception 'authenticated lost EXECUTE on set_order_status(). Transaction rolled back.';
  end if;

  if exists (
    select 1
      from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid = to_regprocedure('public.set_order_status(bigint, text)')
       and a.grantee = 0
       and a.privilege_type = 'EXECUTE'
  ) then
    raise exception 'PUBLIC can still execute set_order_status(). Transaction rolled back.';
  end if;
end
$$;

commit;

-- ============================================================================
-- Effects on the app
--
-- Checkout: none. place_order() is untouched.
-- Tracking: none. track_order() returns whatever status the row holds.
-- Account history: a cancelled order stays cancelled. No cancelled order can
--   reappear as a live purchase.
-- Sales: the status dropdown on a cancelled row now fails with the message
--   above instead of silently reopening the order. The screen shows the error.
-- Reports and Dashboard: revenue can no longer include an order whose stock was
--   returned. Pending, Processing and Completed keep changing as before.
-- Inventory: none. Stock and ledger are untouched by this function.
--
-- Known limit: without 20261207000100 there is still no automatic restock on
-- cancel. This guard does not add one. A manager must restock by hand.
-- ============================================================================
