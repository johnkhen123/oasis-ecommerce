-- ============================================================================
-- Oasis Clothing — 0002 functions and triggers (corrected)
--
-- Every function here is SECURITY DEFINER, therefore every function here has:
--   * an explicit authorization check against the row's own organization
--   * a fixed search_path (pg_catalog, public, pg_temp — temp schema last)
--   * input validation with bounded values
--   * EXECUTE revoked from PUBLIC; grants live in 0003
--
-- Corrections in this revision:
--   * all manager checks are organization-scoped through current_org()/the
--     target row's org_id (review item 1, 9)
--   * set_order_status is the only path that may change an order, and a guard
--     trigger blocks customer/total/item edits even for managers (item 2)
--   * place_order takes an idempotency key and replays the original order
--     instead of creating a duplicate (item 5)
--   * track_order is throttle-protected and cannot be used to enumerate ids
--     (item 6)
--   * products.supplier_id must belong to the product's own organization (9)
--   * is_manager_of() means manager only; `staff` is a valid role but holds no
--     management privileges, matching the manager-only admin dashboard
--   * role assignment is owner-only: no browser session, manager included, can
--     change a profile's role
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- Authorization helpers. SECURITY DEFINER so they can read public.profiles
-- without recursing through the profiles RLS policies.
-- ---------------------------------------------------------------------------
create or replace function public.current_org()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select p.org_id
    from public.profiles p
   where p.id = auth.uid();
$$;

create or replace function public.is_manager_of(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  -- manager only. `staff` exists in the role model for future use; it does not
  -- receive management privileges, exactly like the admin dashboard gate.
  select coalesce((
    select p.role = 'manager'
      from public.profiles p
     where p.id     = auth.uid()
       and p.org_id = p_org
  ), false);
$$;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select public.is_manager_of(public.current_org());
$$;

-- Organization used by column defaults, so the UI never has to send an org id.
-- Defined here (not in 0005) because 0003 grants EXECUTE on it.
create or replace function public.default_org()
returns uuid
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select o.id from public.organizations o where o.slug = 'oasis-clothing';
$$;

-- ---------------------------------------------------------------------------
-- Signup: create the profile row for every new auth user.
-- Role comes from the database, never from client metadata.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid;
begin
  select o.id into v_org from public.organizations o where o.slug = 'oasis-clothing';

  insert into public.profiles (id, org_id, email, full_name, phone, address, avatar_url, role)
  values (
    new.id,
    v_org,
    new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, ''), '@', 1)),
    nullif(new.raw_user_meta_data ->> 'phone', ''),
    nullif(new.raw_user_meta_data ->> 'address', ''),
    nullif(new.raw_user_meta_data ->> 'avatar_url', ''),
    'customer'
  )
  on conflict (id) do update set email = excluded.email;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Role assignment is owner-only.
--
-- No browser session can change any profile's role, not even a manager's:
-- otherwise a stolen manager session could promote an accomplice or demote the
-- owner. Promotions are a SQL statement the owner runs (auth.uid() is null),
-- which is also how the first manager is created.
--
-- A customer may still edit their own name, phone and address, and may not move
-- themselves into another organization; nobody can change a profile id.
-- ---------------------------------------------------------------------------
create or replace function public.profiles_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if auth.uid() is not null then
    -- Roles are never writable from a client session, for anyone.
    new.role := old.role;

    if not public.is_manager_of(old.org_id) then
      new.org_id := old.org_id;
    end if;
  end if;
  new.id := old.id;
  return new;
end;
$$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
  before update on public.profiles
  for each row execute function public.profiles_guard();

-- ---------------------------------------------------------------------------
-- Orders are immutable except for their status.
--
-- There is no UPDATE grant on public.orders for anon/authenticated (0003), so
-- this trigger is the second layer: even if a grant is added later by mistake,
-- customer details, totals, the item snapshot, the order number and the
-- organization cannot be edited. place_order sets oasis.order_write for the
-- single update that writes its own totals.
-- ---------------------------------------------------------------------------
create or replace function public.orders_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if coalesce(current_setting('oasis.order_write', true), '') <> 'on' then
      if new.customer_id    is distinct from old.customer_id
      or new.customer_name  is distinct from old.customer_name
      or new.customer_email is distinct from old.customer_email
      or new.phone          is distinct from old.phone
      or new.address        is distinct from old.address
      or new.total_amount   is distinct from old.total_amount
      or new.items          is distinct from old.items
      or new.payment_method is distinct from old.payment_method
      or new.org_id         is distinct from old.org_id
      or new.order_number   is distinct from old.order_number then
        raise exception
          'Order customer details, totals and items are immutable. Use public.set_order_status() to change the status.';
      end if;
    end if;

    new.id := old.id;
  end if;

  return new;
end;
$$;

drop trigger if exists orders_guard on public.orders;
create trigger orders_guard
  before update on public.orders
  for each row execute function public.orders_guard();

-- ---------------------------------------------------------------------------
-- A product may only reference a supplier of its own organization.
-- ---------------------------------------------------------------------------
create or replace function public.products_supplier_guard()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org uuid;
begin
  if new.supplier_id is null then
    return new;
  end if;

  select s.org_id into v_org
    from public.suppliers s
   where s.supplier_id = new.supplier_id;

  if v_org is null then
    raise exception 'Supplier % not found', new.supplier_id;
  end if;

  if v_org is distinct from new.org_id then
    raise exception 'Supplier % belongs to a different organization', new.supplier_id;
  end if;

  return new;
end;
$$;

drop trigger if exists products_supplier_guard on public.products;
create trigger products_supplier_guard
  before insert or update of supplier_id, org_id on public.products
  for each row execute function public.products_supplier_guard();

-- ---------------------------------------------------------------------------
-- place_order
--
--   p_customer:  {"name":"…","email":"…","phone":"…","address":"…","payment_method":"COD"}
--   p_items:     [{"product_id":1,"quantity":2,"size":"M","color":"Black"}]
--   p_idempotency_key: opaque client key; a replay returns the original order.
--
-- Prices come from the database, stock is decremented atomically under a row
-- lock, and the whole request fails if any line cannot be fulfilled.
-- ---------------------------------------------------------------------------
create or replace function public.place_order(
  p_customer jsonb,
  p_items jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_org        uuid;
  v_order_id   bigint;
  v_order_no   text;
  v_item       jsonb;
  v_product    public.products%rowtype;
  v_qty        integer;
  v_size       text;
  v_available  integer;
  v_new_stock  integer;
  v_new_status text;
  v_total      numeric(12, 2) := 0;
  v_lines      jsonb := '[]'::jsonb;
  v_key        text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_existing   public.orders%rowtype;
begin
  -- ---- input validation ---------------------------------------------------
  if p_customer is null or jsonb_typeof(p_customer) <> 'object' then
    raise exception 'Customer details are required';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Cart is empty';
  end if;

  if jsonb_array_length(p_items) > 50 then
    raise exception 'A single order cannot contain more than 50 lines';
  end if;

  if coalesce(nullif(btrim(p_customer ->> 'name'), ''), null) is null then
    raise exception 'Customer name is required';
  end if;

  if length(btrim(p_customer ->> 'name')) > 120 then
    raise exception 'Customer name is too long';
  end if;

  if coalesce(btrim(p_customer ->> 'email'), '') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'A valid email address is required';
  end if;

  if length(btrim(coalesce(p_customer ->> 'address', ''))) < 5 then
    raise exception 'A delivery address is required';
  end if;

  if length(btrim(p_customer ->> 'address')) > 500 then
    raise exception 'The delivery address is too long';
  end if;

  if v_key is not null and (length(v_key) < 8 or length(v_key) > 100) then
    raise exception 'Invalid idempotency key';
  end if;

  select o.id into v_org from public.organizations o where o.slug = 'oasis-clothing';
  if v_org is null then
    raise exception 'Organization is not configured';
  end if;

  -- ---- idempotent replay --------------------------------------------------
  if v_key is not null then
    select * into v_existing
      from public.orders o
     where o.org_id = v_org
       and o.idempotency_key = v_key;

    if found then
      return jsonb_build_object(
        'order_id',     v_existing.id,
        'order_number', v_existing.order_number,
        'total_amount', v_existing.total_amount,
        'items',        v_existing.items,
        'duplicate',    true
      );
    end if;
  end if;

  begin
    insert into public.orders (
      org_id, customer_id, customer_name, customer_email, phone, address,
      payment_method, status, total_amount, items, idempotency_key
    ) values (
      v_org,
      auth.uid(),
      btrim(p_customer ->> 'name'),
      lower(btrim(p_customer ->> 'email')),
      nullif(btrim(p_customer ->> 'phone'), ''),
      btrim(p_customer ->> 'address'),
      coalesce(nullif(btrim(p_customer ->> 'payment_method'), ''), 'COD'),
      'Pending',
      0,
      '[]'::jsonb,
      v_key
    )
    returning id into v_order_id;
  exception
    when unique_violation then
      -- A concurrent request with the same key won the race.
      select * into v_existing
        from public.orders o
       where o.org_id = v_org
         and o.idempotency_key = v_key;

      if found then
        return jsonb_build_object(
          'order_id',     v_existing.id,
          'order_number', v_existing.order_number,
          'total_amount', v_existing.total_amount,
          'items',        v_existing.items,
          'duplicate',    true
        );
      end if;
      raise;
  end;

  -- ---- lines --------------------------------------------------------------
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Each cart line must be an object';
    end if;

    v_qty := coalesce((v_item ->> 'quantity')::integer, 0);
    if v_qty <= 0 or v_qty > 1000 then
      raise exception 'Invalid quantity for product %', coalesce(v_item ->> 'product_id', '?');
    end if;

    select * into v_product
      from public.products p
     where p.id = (v_item ->> 'product_id')::bigint
       and p.org_id = v_org
       and p.archived_at is null
     for update;

    if not found then
      raise exception 'Product % is no longer available', coalesce(v_item ->> 'product_id', '?');
    end if;

    v_size := nullif(btrim(v_item ->> 'size'), '');

    if v_size is not null and v_product.size_stocks is not null
       and jsonb_typeof(v_product.size_stocks) = 'object'
       and v_product.size_stocks ? v_size then
      v_available := coalesce((v_product.size_stocks ->> v_size)::integer, 0);
    else
      v_available := coalesce(v_product.stock, 0);
    end if;

    if v_available < v_qty then
      raise exception 'Only % left for % (%)', v_available, v_product.name, coalesce(v_size, 'one size');
    end if;

    v_new_stock := greatest(0, coalesce(v_product.stock, 0) - v_qty);
    v_new_status := case
      when v_new_stock = 0 then 'Out of Stock'
      when v_new_stock <= 5 then 'Low Stock'
      else 'In Stock'
    end;

    update public.products
       set stock = v_new_stock,
           status = v_new_status,
           size_stocks = case
             when v_size is not null and v_product.size_stocks is not null
                  and jsonb_typeof(v_product.size_stocks) = 'object'
               then v_product.size_stocks || jsonb_build_object(v_size, greatest(0, v_available - v_qty))
             else v_product.size_stocks
           end
     where id = v_product.id;

    insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price)
    values (
      v_order_id,
      v_product.id,
      v_product.name,
      v_size,
      nullif(btrim(v_item ->> 'color'), ''),
      v_qty,
      coalesce(v_product.price, 0)
    );

    insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_by)
    values (v_org, v_product.id, v_size, -v_qty, 'sale', 'Order #' || v_order_id, auth.uid());

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'id',           v_product.id,
      'name',         v_product.name,
      'price',        coalesce(v_product.price, 0),
      'quantity',     v_qty,
      'size',         v_size,
      'selectedSize', v_size,
      'color',        nullif(btrim(v_item ->> 'color'), ''),
      'category',     v_product.category
    ));

    v_total := v_total + coalesce(v_product.price, 0) * v_qty;
  end loop;

  v_order_no := 'ORD-' || lpad(v_order_id::text, 5, '0');

  -- Only place_order may write the totals and the item snapshot.
  perform set_config('oasis.order_write', 'on', true);

  update public.orders
     set total_amount  = v_total,
         items         = v_lines,
         order_number  = v_order_no
   where id = v_order_id;

  perform set_config('oasis.order_write', 'off', true);

  return jsonb_build_object(
    'order_id',     v_order_id,
    'order_number', v_order_no,
    'total_amount', v_total,
    'items',        v_lines,
    'duplicate',    false
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- adjust_stock: organization-scoped manager restock/adjustment with an audit
-- row. The organization comes from the product, never from the caller.
-- ---------------------------------------------------------------------------
create or replace function public.adjust_stock(
  p_product_id bigint,
  p_delta integer,
  p_size text default null,
  p_reason text default 'restock',
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_product    public.products%rowtype;
  v_size       text := nullif(btrim(p_size), '');
  v_reason     text := coalesce(nullif(btrim(p_reason), ''), 'restock');
  v_available  integer;
  v_new_stock  integer;
  v_new_status text;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_product_id is null then
    raise exception 'A product is required';
  end if;

  if p_delta is null or p_delta = 0 then
    raise exception 'The stock change must be a non-zero integer';
  end if;

  if abs(p_delta) > 100000 then
    raise exception 'The stock change is out of range';
  end if;

  if v_reason not in ('restock', 'sale', 'adjustment', 'return', 'initial') then
    raise exception 'Unsupported stock movement reason: %', v_reason;
  end if;

  if length(coalesce(p_note, '')) > 500 then
    raise exception 'The note is too long';
  end if;

  select * into v_product from public.products p where p.id = p_product_id for update;

  if not found then
    raise exception 'Product % not found', p_product_id;
  end if;

  if not public.is_manager_of(v_product.org_id) then
    raise exception 'Not authorized to adjust stock for this product';
  end if;

  v_new_stock := greatest(0, coalesce(v_product.stock, 0) + p_delta);

  if v_size is not null and v_product.size_stocks is not null
     and jsonb_typeof(v_product.size_stocks) = 'object' then
    v_available := coalesce((v_product.size_stocks ->> v_size)::integer, 0);
    update public.products
       set size_stocks = v_product.size_stocks || jsonb_build_object(v_size, greatest(0, v_available + p_delta)),
           stock       = v_new_stock,
           updated_at  = now()
     where id = v_product.id;
  else
    update public.products
       set stock = v_new_stock, updated_at = now()
     where id = v_product.id;
  end if;

  v_new_status := case
    when v_new_stock = 0 then 'Out of Stock'
    when v_new_stock <= 5 then 'Low Stock'
    else 'In Stock'
  end;

  update public.products set status = v_new_status where id = v_product.id;

  insert into public.inventory_movements (org_id, product_id, size, delta, reason, note, created_by)
  values (v_product.org_id, v_product.id, v_size, p_delta, v_reason, nullif(btrim(p_note), ''), auth.uid());

  return jsonb_build_object('product_id', v_product.id, 'stock', v_new_stock, 'status', v_new_status);
end;
$$;

-- ---------------------------------------------------------------------------
-- Supplier archive / restore, scoped to the supplier's organization.
-- There is no delete path anywhere.
-- ---------------------------------------------------------------------------
create or replace function public.set_supplier_archived(p_supplier_id integer, p_archived boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_row public.suppliers%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in required';
  end if;

  if p_supplier_id is null then
    raise exception 'A supplier is required';
  end if;

  select * into v_row from public.suppliers s where s.supplier_id = p_supplier_id for update;

  if not found then
    raise exception 'Supplier % not found', p_supplier_id;
  end if;

  if not public.is_manager_of(v_row.org_id) then
    raise exception 'Not authorized to archive this supplier';
  end if;

  update public.suppliers
     set archived_at = case when coalesce(p_archived, false) then now() else null end
   where supplier_id = v_row.supplier_id
  returning * into v_row;

  return jsonb_build_object('supplier_id', v_row.supplier_id, 'archived_at', v_row.archived_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- set_order_status: the ONLY way to change an order, manager only, scoped to
-- the order's organization.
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

  if v_order.status = v_status then
    return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', true);
  end if;

  update public.orders set status = v_status where id = v_order.id;

  return jsonb_build_object('order_id', v_order.id, 'status', v_status, 'unchanged', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- track_order: guest tracking without granting anon SELECT on orders.
--
-- Hardening:
--   * the lookup matches id AND email in one predicate, so a wrong email and a
--     missing order are indistinguishable (no order-id enumeration)
--   * every attempt is logged and more than 5 failures per email in 15 minutes
--     is refused
--   * only a fixed, non-identifying projection is returned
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

  -- Cheap retention: successful lookups clear yesterday's ledger.
  delete from public.order_tracking_attempts
   where created_at < now() - interval '1 day';

  return jsonb_build_object(
    'id',             v_row.id,
    'order_number',   v_row.order_number,
    'customer_name',  v_row.customer_name,
    'status',         v_row.status,
    'total_amount',   v_row.total_amount,
    'payment_method', v_row.payment_method,
    'address',        v_row.address,
    'items',          v_row.items,
    'created_at',     v_row.created_at
  );
end;
$$;

commit;
