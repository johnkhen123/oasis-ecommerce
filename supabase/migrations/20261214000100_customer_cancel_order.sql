-- ============================================================================
-- Oasis Clothing — customer-side cancellation of a pending order
-- ============================================================================
-- Apply after supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql
-- with `supabase db push` or by pasting this file into the Supabase SQL Editor.
--
-- WHY THIS IS NEEDED
--
-- 1) public.cancel_order(bigint, text) is manager-only (is_manager_of). A
--    shopper cannot call it, so the account drawer had no way to cancel an
--    order. Writing the restock in the browser is not an option: a retry or a
--    second tab would return the stock twice.
--
-- 2) The manager flow and the customer flow must share exactly one restock
--    rule. This file moves that rule into public.cancel_order_core(), which is
--    not executable by any browser role. cancel_order() (manager) and the new
--    cancel_my_order() (customer, own pending order only) both call it.
--
-- WHAT IT CHANGES
--   * adds public.cancel_order_core(bigint, text): lock, exact-once restock,
--     one 'return' inventory_movements row per line, audit columns; no auth
--     check of its own and no execute grant to anon/authenticated
--   * replaces public.cancel_order(bigint, text): same signature, same
--     behaviour, now a manager guard around the core
--   * adds public.cancel_my_order(bigint, text): signed-in owner, order must be
--     Pending (case-insensitive); records cancelled_at, cancelled_by,
--     cancellation_reason and restores stock through the same core
--
-- WHAT IT DOES NOT TOUCH
--   * set_order_status(), place_order(), adjust_stock(), the review functions
--     and every RLS policy keep their current behaviour
--   * no row is deleted; a Cancelled order stays Cancelled (the core is
--     idempotent, so a retry returns 0 units instead of adding stock again)
-- ============================================================================

begin;

-- The audit columns and their read grants come from 20261207000100. Repeating
-- them keeps this file safe to apply on a database where that one was skipped.
alter table public.orders
  add column if not exists cancelled_at        timestamptz,
  add column if not exists cancelled_by        uuid references auth.users (id) on delete set null,
  add column if not exists cancellation_reason text;

grant select (cancelled_at, cancelled_by, cancellation_reason)
  on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 1. The one restock rule. No authorization here on purpose: every caller
--    checks first, and the browser cannot execute this function.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_order_core(
  p_order_id     bigint,
  p_reason       text,
  p_only_pending boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order      public.orders%rowtype;
  v_line       record;
  v_reason     text := nullif(btrim(coalesce(p_reason, '')), '');
  v_restored   integer := 0;
  v_new_stock  integer;
  v_new_status text;
begin
  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'The cancellation reason is too long';
  end if;

  -- Lock the order: a second concurrent cancellation waits here and then sees
  -- status = 'Cancelled', so the stock is returned once.
  select * into v_order
    from public.orders o
   where o.id = p_order_id
   for update;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if v_order.status = 'Cancelled' then
    return jsonb_build_object(
      'order_id',          v_order.id,
      'status',            'Cancelled',
      'already_cancelled', true,
      'units_restored',    0
    );
  end if;

  -- The status is checked again under the lock, so a move to Processing that
  -- lands between a caller's first read and this lock still blocks the change.
  if p_only_pending and lower(btrim(coalesce(v_order.status, ''))) <> 'pending' then
    raise exception 'Only a pending order can be cancelled. Please contact the house for this order.';
  end if;

  for v_line in
    select oi.product_id, oi.size, oi.quantity
      from public.order_items oi
     where oi.order_id = v_order.id
       and oi.product_id is not null
     order by oi.id
  loop
    select p.stock into v_new_stock
      from public.products p
     where p.id = v_line.product_id
     for update;

    if not found then
      -- The product was deleted after the sale; its stock cannot be restored.
      continue;
    end if;

    v_new_stock := coalesce(v_new_stock, 0) + v_line.quantity;

    v_new_status := case
      when v_new_stock = 0 then 'Out of Stock'
      when v_new_stock <= 5 then 'Low Stock'
      else 'In Stock'
    end;

    update public.products
       set stock = v_new_stock,
           status = v_new_status,
           size_stocks = case
             when v_line.size is not null
                  and size_stocks is not null
                  and jsonb_typeof(size_stocks) = 'object'
                  and size_stocks ? v_line.size
               then size_stocks || jsonb_build_object(
                      v_line.size,
                      coalesce((size_stocks ->> v_line.size)::integer, 0) + v_line.quantity
                    )
             else size_stocks
           end,
           updated_at = now()
     where id = v_line.product_id;

    insert into public.inventory_movements
      (org_id, product_id, size, delta, reason, note, created_by)
    values (
      v_order.org_id,
      v_line.product_id,
      v_line.size,
      v_line.quantity,
      'return',
      'Cancelled order ' || coalesce(v_order.order_number, '#' || v_order.id),
      auth.uid()
    );

    v_restored := v_restored + v_line.quantity;
  end loop;

  update public.orders
     set status              = 'Cancelled',
         cancelled_at        = coalesce(cancelled_at, now()),
         cancelled_by        = coalesce(cancelled_by, auth.uid()),
         cancellation_reason = coalesce(v_reason, cancellation_reason)
   where id = v_order.id;

  return jsonb_build_object(
    'order_id',          v_order.id,
    'status',            'Cancelled',
    'already_cancelled', false,
    'units_restored',    v_restored
  );
end;
$$;

-- Internal only: the browser roles must go through a guard below.
revoke all on function public.cancel_order_core(bigint, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Manager cancellation: unchanged contract, now a thin guard.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_order(
  p_order_id bigint,
  p_reason   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  select o.org_id into v_org_id from public.orders o where o.id = p_order_id;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if not public.is_manager_of(v_org_id) then
    raise exception 'Not authorized to cancel this order';
  end if;

  return public.cancel_order_core(p_order_id, p_reason, false);
end;
$$;

revoke all on function public.cancel_order(bigint, text) from public, anon;
grant execute on function public.cancel_order(bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Customer cancellation of their own pending order.
--
--    Pending only: once the house starts processing, stock may already be
--    committed to a delivery and the customer must contact the house instead.
--    The core re-checks Pending under its row lock (p_only_pending = true), so a
--    status change that lands between this read and the lock still wins.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_my_order(
  p_order_id bigint,
  p_reason   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order  public.orders%rowtype;
  v_status text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  select * into v_order from public.orders o where o.id = p_order_id;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if v_order.customer_id is null or v_order.customer_id <> auth.uid() then
    raise exception 'Not authorized to cancel this order';
  end if;

  v_status := lower(btrim(coalesce(v_order.status, '')));

  if v_status = 'cancelled' then
    return jsonb_build_object(
      'order_id',          v_order.id,
      'status',            'Cancelled',
      'already_cancelled', true,
      'units_restored',    0
    );
  end if;

  if v_status <> 'pending' then
    raise exception 'Only a pending order can be cancelled. Please contact the house for this order.';
  end if;

  return public.cancel_order_core(p_order_id, p_reason, true);
end;
$$;

revoke all on function public.cancel_my_order(bigint, text) from public, anon;
grant execute on function public.cancel_my_order(bigint, text) to authenticated;

commit;
