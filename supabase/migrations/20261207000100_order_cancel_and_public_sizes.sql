-- ============================================================================
-- Oasis Clothing — order cancellation with exact-once stock restoration
-- ============================================================================
-- This file was reviewed as a proposal in
-- supabase/proposed/20261129000100_cancel_restock_and_public_sizes.sql and is
-- promoted here as a dated migration. Apply it with `supabase db push` or by
-- pasting it into the Supabase SQL Editor. It has NOT been applied live by the
-- assistant; nothing in this repository executes it automatically.
--
-- WHY THIS IS NEEDED
--
-- 1) Cancelling an order did not return its items to stock.
--    public.set_order_status() only changed the status column, and the manager
--    had to restock by hand from Inventory. The fix has to live in the database:
--    a browser-side "restore stock then cancel" sequence can run twice (two
--    tabs, a retry, a flaky connection) and would silently double the stock.
--
-- 2) Cancellation had no audit trail.
--    orders.notes is not readable by the browser (0003 withholds it) and was
--    used for internal notes. Cancellation now records its own timestamp, actor
--    and reason in dedicated nullable columns.
--
-- 3) The storefront could not show per-size availability.
--    public.products_public did not expose size_stocks, so a customer could add
--    a sold-out size and only discover the limit when place_order() rejected
--    the line. Adding the column lets the product dialog disable a sold-out
--    size before checkout. The column list remains the security boundary:
--    cost_price, supplier_id, sku, description, org_id and archived_at stay
--    excluded.
--
-- WHAT IT CHANGES
--   * orders: adds cancelled_at, cancelled_by, cancellation_reason (nullable;
--     no existing row or column is modified, no status is changed)
--   * adds public.cancel_order(bigint, text): manager-only, locks the order,
--     returns each line to its size and total exactly once, writes one
--     'return' inventory_movements row per line, and is idempotent on a retry
--   * replaces public.set_order_status(): a Cancelled target is routed through
--     cancel_order() (so an older client cannot cancel without restocking), and
--     a Cancelled order can no longer be reopened, because its stock has
--     already been returned
--   * recreates public.products_public with size_stocks appended
--
-- WHAT IT DOES NOT TOUCH
--   * no order, order line, product, profile or inventory row is deleted
--   * place_order(), adjust_stock(), track_order(), the review functions and
--     every RLS policy are unchanged
--   * no grant is widened: cancel_order is manager-gated inside the function,
--     and the storefront gains one non-sensitive catalogue column
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Cancellation audit columns.
--    Nullable on purpose: every existing order keeps its current meaning
--    ("cancellation unknown") until it is actually cancelled.
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists cancelled_at        timestamptz,
  add column if not exists cancelled_by        uuid references auth.users (id) on delete set null,
  add column if not exists cancellation_reason text;

comment on column public.orders.cancelled_at is
  'Set by cancel_order() when the order is cancelled. NULL for orders that were never cancelled and for rows cancelled before this column existed.';
comment on column public.orders.cancelled_by is
  'The manager who cancelled the order, from auth.uid() inside cancel_order(). NULL for pre-migration cancellations.';
comment on column public.orders.cancellation_reason is
  'Optional reason supplied by the manager when cancelling. NULL when none was given.';

-- 0003 grants SELECT column by column, so each new readable column needs its
-- own grant. These three are additive and expose no customer or payment data.
grant select (cancelled_at, cancelled_by, cancellation_reason)
  on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 2. cancel_order(order, reason)
--
--    SECURITY DEFINER with the same hardening as the functions in 0002: fixed
--    search_path, explicit authorization, bounded input.
--
--    Return stock exactly once:
--      * the order row is locked FOR UPDATE, so two concurrent calls serialize
--      * if the order is already Cancelled, nothing is written (idempotent)
--      * the status flip and the stock restore happen in one transaction
--      * the restore quantity comes from order_items (the relational lines
--        written by place_order), not from the JSON snapshot
--      * a movement row with reason 'return' is written for each line, so the
--        ledger explains every unit that came back
--      * a per-size quantity is only touched when that size key already exists
--        in size_stocks, exactly mirroring what place_order() decremented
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
  v_order       public.orders%rowtype;
  v_line        record;
  v_reason      text := nullif(btrim(coalesce(p_reason, '')), '');
  v_restored    integer := 0;
  v_new_stock   integer;
  v_new_status  text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  if v_reason is not null and length(v_reason) > 500 then
    raise exception 'The cancellation reason is too long';
  end if;

  -- Lock the order: a second concurrent cancellation waits here and then sees
  -- status = 'Cancelled' below, so the stock is returned once.
  select * into v_order
    from public.orders o
   where o.id = p_order_id
   for update;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if not public.is_manager_of(v_order.org_id) then
    raise exception 'Not authorized to cancel this order';
  end if;

  if v_order.status = 'Cancelled' then
    -- Already cancelled: report it, write nothing. This is the guard that makes
    -- "never restore stock more than once" true even on a retry.
    return jsonb_build_object(
      'order_id',          v_order.id,
      'status',            'Cancelled',
      'already_cancelled', true,
      'units_restored',    0
    );
  end if;

  -- Return every line to its size (when the product still exists).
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
      -- The order is still cancelled and the skipped line is not invented.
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

revoke all on function public.cancel_order(bigint, text) from public, anon;
grant execute on function public.cancel_order(bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. set_order_status: cancellation goes through cancel_order().
--
--    Keeping the old signature means an older browser tab (or any other client)
--    that still calls set_order_status(..., 'Cancelled') gets the restock rather
--    than a silent stock leak. A Cancelled order is terminal: its stock has
--    already been returned, so reopening it would need a second deduction that
--    this function does not perform.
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

  -- One write path for cancellation, so stock is always restored exactly once.
  if v_status = 'Cancelled' then
    return public.cancel_order(p_order_id, null);
  end if;

  select * into v_order from public.orders o where o.id = p_order_id;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if not public.is_manager_of(v_order.org_id) then
    raise exception 'Not authorized to update this order';
  end if;

  if v_order.status = 'Cancelled' then
    raise exception 'A cancelled order cannot be reopened. Its stock was already returned; place a new order instead.';
  end if;

  if v_order.status = v_status then
    return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', true);
  end if;

  update public.orders set status = v_status where id = v_order.id;

  return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Storefront view gains per-size availability.
--
--    Same owner-privileged view and the same WHERE clause as 0003; only the
--    select list grows by one non-sensitive column. anon still has no grant on
--    public.products itself, so cost_price, sku, supplier_id, description,
--    org_id and archived_at remain unreadable.
-- ---------------------------------------------------------------------------
create or replace view public.products_public as
select p.id,
       p.name,
       p.category,
       p.size,
       p.color,
       p.price,
       p.stock,
       p.status,
       p.image_url,
       p.size_stocks          -- per-size availability, nothing cost-related
  from public.products p
 where p.archived_at is null
   and p.org_id = public.default_org();

comment on view public.products_public is
  'Storefront catalogue: active products of the default organization with per-size availability. Never exposes cost_price, supplier_id, sku, description, organization or archive columns.';

revoke all on public.products_public from public;
grant select on public.products_public to anon, authenticated;

commit;
