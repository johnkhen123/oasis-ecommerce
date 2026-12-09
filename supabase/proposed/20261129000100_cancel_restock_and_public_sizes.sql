-- ============================================================================
-- Oasis Clothing — PROPOSED change, NOT applied, NOT part of the migration run
-- ============================================================================
-- This file is a review artifact only. It lives outside supabase/migrations so
-- it is never picked up by a migration run. Nothing in this phase was executed
-- against the live project; migrations 0004, 0005 and 0006 were not run and
-- 0001–0003 were not re-run.
--
-- Review it, then apply it as a NEW dated migration if and only if you approve.
-- ============================================================================
--
-- WHY THIS IS NEEDED
--
-- 1) Cancelling an order does not return its items to stock.
--    public.set_order_status() only changes the status column. Current
--    behaviour in the UI is honest about this: the confirmation dialog says the
--    items are NOT restocked, and the manager restocks manually from Inventory.
--    That is safe, but it is not the "safe cancellation" you asked for.
--
--    The fix must live in the database, not in the browser: a browser-side
--    "restore stock then cancel" sequence can run twice (two tabs, a retry, a
--    flaky connection) and would silently double the stock. The function below
--    makes the restore part of the same transaction and guards it with the
--    order's own previous status, so the movement is written at most once no
--    matter how many times it is called.
--
-- 2) The storefront cannot show per-size availability.
--    public.products_public (created in 0003) exposes id, name, category, size,
--    color, price, stock, status and image_url. It does not expose size_stocks,
--    so the customer picks a size and the per-size limit is only discovered when
--    place_order() rejects the line. Adding size_stocks to the view lets the
--    dialog disable a sold-out size before checkout. Column list is the security
--    boundary: cost_price, supplier_id, sku and org_id stay excluded.
--
-- WHAT IT DOES NOT TOUCH
--   * no table, row or existing column is modified or deleted
--   * no RLS policy is dropped or weakened
--   * service_role permissions are unchanged
--   * order_items and orders history are untouched
--
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. cancel_order(order, reason)
--
--    SECURITY DEFINER, same hardening pattern as the other functions in 0002:
--    fixed search_path, explicit authorization, bounded input.
--
--    Return stock exactly once:
--      * the order row is locked FOR UPDATE, so two concurrent calls serialize
--      * if the order is already Cancelled, nothing is written (idempotent)
--      * the status flip and the stock restore happen in one transaction
--      * the restore quantity comes from order_items (the relational lines
--        written by place_order), not from the JSON snapshot
--      * a movement row with reason 'return' is written for each line, so the
--        ledger explains every unit that came back
-- ----------------------------------------------------------------------------
begin;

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
      'order_id',        v_order.id,
      'status',          'Cancelled',
      'already_cancelled', true,
      'units_restored',  0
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
               then size_stocks || jsonb_build_object(
                      v_line.size,
                      coalesce((size_stocks ->> v_line.size)::integer, 0) + v_line.quantity
                    )
             else size_stocks
           end,
           updated_at = now()
     where id = v_line.product_id;

    insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_by)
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
     set status = 'Cancelled',
         notes  = coalesce(nullif(btrim(notes), ''), '')
                  || case when v_reason is null then '' else E'\nCancelled: ' || v_reason end
   where id = v_order.id;

  return jsonb_build_object(
    'order_id',          v_order.id,
    'status',            'Cancelled',
    'already_cancelled', false,
    'units_restored',    v_restored
  );
end;
$$;

revoke all on function public.cancel_order(bigint, text) from public;
grant execute on function public.cancel_order(bigint, text) to authenticated;

-- Verify: the function must be manager-gated and must not be callable by anon.
-- (Run these as the project owner after applying, not part of the change itself.)
--   select proname, prosecdef, has_function_privilege('anon', oid, 'execute') as anon_can_execute
--     from pg_proc where proname = 'cancel_order';


-- ----------------------------------------------------------------------------
-- 2. Expose size_stocks to the storefront view
--
--    Same owner-privileged view and the same WHERE clause as 0003; only the
--    select list grows by one column. anon still has no grant on public.products
--    itself, so cost_price, sku, supplier_id and org_id remain unreadable.
-- ----------------------------------------------------------------------------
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

-- ============================================================================
-- After applying, these are the only frontend changes required:
--   * SalesTransactions / ClothingDashboard "cancel" action can call
--     rpc('cancel_order', { p_order_id, p_reason }) instead of set_order_status
--     and can then say "items returned to stock" truthfully.
--   * CustomerShop already reads size_stocks when the view provides it
--     (sizeStock / availableFor in src/lib/format.js), so sold-out sizes will
--     disable themselves with no further code change.
-- ============================================================================
