-- ============================================================================
-- Oasis Clothing — GCash payment confirmation
-- ============================================================================
-- Apply after supabase/migrations/20261214000100_customer_cancel_order.sql
-- with `supabase db push` or by pasting this file into the Supabase SQL Editor.
--
-- WHAT IT CHANGES
--   * orders: adds payment_status, payment_reference, paid_at (nullable)
--   * adds public.confirm_gcash_payment(bigint, text): the signed-in buyer (or
--     a manager) marks a GCash order as Settled with a 13-digit reference.
--     Idempotent on a retry: an already settled order returns its reference.
--   * track_order() now also returns payment_status and payment_reference.
--
-- WHAT IT DOES NOT TOUCH
--   * place_order(), cancel_order(), set_order_status() and every policy keep
--     their current behaviour; orders_guard() ignores the three new columns.
--   * COD orders are never changed by confirm_gcash_payment().
-- ============================================================================

begin;

alter table public.orders
  add column if not exists payment_status    text,
  add column if not exists payment_reference text,
  add column if not exists paid_at           timestamptz;

comment on column public.orders.payment_status is
  'NULL for legacy orders. "Awaiting confirmation" or "Settled" for GCash orders.';
comment on column public.orders.payment_reference is
  '13-digit GCash reference number written by confirm_gcash_payment().';
comment on column public.orders.paid_at is
  'Time the GCash payment was confirmed.';

grant select (payment_status, payment_reference, paid_at)
  on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- confirm_gcash_payment(order, reference)
-- ---------------------------------------------------------------------------
create or replace function public.confirm_gcash_payment(
  p_order_id  bigint,
  p_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
  v_ref   text := btrim(coalesce(p_reference, ''));
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_order_id is null then
    raise exception 'An order is required';
  end if;

  if v_ref !~ '^[0-9]{13}$' then
    raise exception 'The GCash reference number must be 13 digits';
  end if;

  select * into v_order
    from public.orders o
   where o.id = p_order_id
   for update;

  if not found then
    raise exception 'Order % not found', p_order_id;
  end if;

  if v_order.customer_id is null or v_order.customer_id <> auth.uid() then
    if not public.is_manager_of(v_order.org_id) then
      raise exception 'Not authorized to confirm payment for this order';
    end if;
  end if;

  if lower(coalesce(v_order.payment_method, '')) <> 'gcash' then
    raise exception 'This order is not a GCash order';
  end if;

  if v_order.status = 'Cancelled' then
    raise exception 'A cancelled order cannot be paid';
  end if;

  if v_order.payment_status = 'Settled' then
    return jsonb_build_object(
      'order_id',          v_order.id,
      'payment_status',    'Settled',
      'payment_reference', v_order.payment_reference,
      'paid_at',           v_order.paid_at,
      'unchanged',         true
    );
  end if;

  update public.orders
     set payment_status    = 'Settled',
         payment_reference = v_ref,
         paid_at           = now()
   where id = v_order.id
  returning * into v_order;

  return jsonb_build_object(
    'order_id',          v_order.id,
    'payment_status',    'Settled',
    'payment_reference', v_order.payment_reference,
    'paid_at',           v_order.paid_at,
    'unchanged',         false
  );
end;
$$;

revoke all on function public.confirm_gcash_payment(bigint, text) from public, anon;
grant execute on function public.confirm_gcash_payment(bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- track_order: same projection plus the two payment fields.
-- ---------------------------------------------------------------------------
create or replace function public.track_order(p_order_id bigint, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row    public.orders%rowtype;
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_hash   text;
  v_fails  integer;
  v_found  boolean;
begin
  if p_order_id is null or p_order_id <= 0 then
    return null;
  end if;

  if length(v_email) < 3 or length(v_email) > 320 then
    return null;
  end if;

  v_hash := encode(sha256(convert_to(v_email, 'UTF8')), 'hex');

  select count(*) into v_fails
    from public.order_tracking_attempts a
   where a.email_hash = v_hash
     and not a.succeeded
     and a.created_at > now() - interval '15 minutes';

  if v_fails >= 5 then
    raise exception 'Too many tracking attempts for this email. Please try again later.';
  end if;

  select * into v_row
    from public.orders o
   where o.id = p_order_id
     and lower(coalesce(o.customer_email, '')) = v_email;

  v_found := found;

  insert into public.order_tracking_attempts (email_hash, order_id, succeeded)
  values (v_hash, p_order_id, v_found);

  if not v_found then
    return null;
  end if;

  delete from public.order_tracking_attempts
   where created_at < now() - interval '1 day';

  return jsonb_build_object(
    'id',                v_row.id,
    'order_number',      v_row.order_number,
    'customer_name',     v_row.customer_name,
    'status',            v_row.status,
    'total_amount',      v_row.total_amount,
    'payment_method',    v_row.payment_method,
    'payment_status',    v_row.payment_status,
    'payment_reference', v_row.payment_reference,
    'paid_at',           v_row.paid_at,
    'phone',             v_row.phone,
    'address',           v_row.address,
    'items',             v_row.items,
    'cancelled_at',      v_row.cancelled_at,
    'cancellation_reason', v_row.cancellation_reason,
    'created_at',        v_row.created_at
  );
end;
$$;

revoke all on function public.track_order(bigint, text) from public, anon;
grant execute on function public.track_order(bigint, text) to anon, authenticated;

commit;
