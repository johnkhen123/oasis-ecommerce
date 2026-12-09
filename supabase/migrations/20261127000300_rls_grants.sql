-- ============================================================================
-- Oasis Clothing — 0003 RLS, grants and default privileges (corrected)
--
-- Principle: the browser gets the narrowest access the UI needs, and every
-- manager policy is scoped to the organization of the row it protects.
--
-- Corrections in this revision:
--   * the storefront reads public.products_public, an owner-privileged view that
--     exposes only catalogue columns; anon has no access to public.products, so
--     cost_price, supplier_id and sku can no longer leak (review item 6)
--   * every manager policy goes through is_manager_of(<row org>) (item 1)
--   * orders lose their UPDATE grant and their manager UPDATE policy: status
--     changes go through set_order_status() only (item 2)
--   * default privileges for future tables/sequences/functions are revoked for
--     anon/authenticated, then only the required ones are granted back (item 3)
--   * sequence grants are explicit per sequence instead of "all sequences"
--   * EXECUTE is revoked from PUBLIC on every function we own (item 8)
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- 1. Revoke everything from the API roles on every existing object in public.
--    This runs over the catalog, so it removes the broad anon/authenticated
--    SIUD grants reported by preflight checks 261-265 on products, suppliers,
--    orders, order_item and users, and it also covers tables, sequences and
--    functions added to public outside this package.
--
--    Sequences matter: a table grant is useless without USAGE on its sequence,
--    and functions are executable by PUBLIC by default.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  -- Each revoke is individually fault-tolerant: one object owned by a role we
  -- cannot act for must not abort the lock-down of every other object. A failed
  -- object still appears in verification rows 120-127 / 250, so it is visible.
  for r in
    select c.oid::regclass as obj
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    begin
      execute format('revoke all on table %s from public, anon, authenticated', r.obj);
    exception
      when insufficient_privilege then
        raise warning 'Could not revoke table privileges on %; check verification rows 120-127', r.obj;
    end;
  end loop;

  for r in
    select c.oid::regclass as obj
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'S'
  loop
    begin
      execute format('revoke all on sequence %s from public, anon, authenticated', r.obj);
    exception
      when insufficient_privilege then
        raise warning 'Could not revoke sequence privileges on %; check verification row 270', r.obj;
    end;
  end loop;

  -- prokind = 'f' excludes aggregates and window functions, which need
  -- ALTER AGGREGATE and are not part of this application.
  for r in
    select p.oid::regprocedure as obj
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prokind = 'f'
  loop
    begin
      execute format('revoke all on function %s from public, anon, authenticated', r.obj);
    exception
      when insufficient_privilege then
        raise warning 'Could not revoke function privileges on %; check verification row 210', r.obj;
    end;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Harden default privileges for every object-creating role.
--
--    `alter default privileges in schema public ...` without FOR ROLE only
--    changes the CURRENT role's defaults. Preflight check 200 shows default
--    ACLs for both postgres and supabase_admin, so revoking only as postgres
--    leaves supabase_admin-created objects inheriting the Supabase grants.
--
--    This block therefore revokes for every role that already has a default
--    ACL in public, plus postgres, supabase_admin and the role running this
--    script. Changing another role's defaults requires membership in it; when
--    that membership is missing the block raises a WARNING instead of aborting
--    (the rest of the migration is still correct), and verification row 250
--    fails loudly so the remaining gap cannot be missed. On Supabase,
--    supabase_admin's rows are platform-managed: membership in that role is
--    reserved, so the statement is refused (42501) and SET ROLE / GRANT are
--    unavailable. That warning is the documented outcome; see S22/R5 in
--    MIGRATION_AUDIT.md and diagnostics/default_acl_diagnostic.sql.
--
--    service_role deliberately keeps its defaults: it is a server-side role that
--    bypasses RLS, and no browser ever holds it.
-- ---------------------------------------------------------------------------
do $$
declare
  r       record;
  v_roles text[] := array[]::text[];
  v_role  text;
begin
  for r in
    select distinct rl.rolname as role_name
      from pg_default_acl d
      join pg_namespace n on n.oid = d.defaclnamespace
      join pg_roles rl on rl.oid = d.defaclrole
     where n.nspname = 'public'
       and d.defaclrole <> 0
  loop
    -- array_append instead of `v_roles || name`: in PL/pgSQL the `||` chain is
    -- planned through SPI with the value passed as an untyped parameter, which
    -- resolves to text || text and fails with 'malformed array literal'.
    v_roles := array_append(v_roles, r.role_name::text);
  end loop;

  v_roles := array_append(v_roles, current_user::text);
  v_roles := array_append(v_roles, 'postgres');
  if exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    v_roles := array_append(v_roles, 'supabase_admin');
  end if;

  for r in select distinct unnest(v_roles) as role_name loop
    v_role := r.role_name;
    begin
      execute format(
        'alter default privileges for role %I in schema public revoke all on tables from public, anon, authenticated', v_role);
      execute format(
        'alter default privileges for role %I in schema public revoke all on sequences from public, anon, authenticated', v_role);
      execute format(
        'alter default privileges for role %I in schema public revoke all on functions from public, anon, authenticated', v_role);
      raise notice 'default privileges hardened for role %', v_role;
    exception
      when insufficient_privilege then
        raise warning
          'Default privileges for role % were NOT changed (no membership). Objects it creates in public may still inherit anon/authenticated grants; verification row 251 reports this as platform-managed.',
          v_role;
      when undefined_object then
        raise warning 'Role % no longer exists; skipping its default privileges', v_role;
    end;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. organizations
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;

drop policy if exists organizations_read on public.organizations;
create policy organizations_read on public.organizations
  for select to authenticated
  using (id = public.current_org());

grant select on public.organizations to authenticated;

-- ---------------------------------------------------------------------------
-- 4. profiles
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_manager_of(org_id));

drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists profiles_manager_write on public.profiles;
create policy profiles_manager_write on public.profiles
  for update to authenticated
  using (public.is_manager_of(org_id))
  with check (public.is_manager_of(org_id));

-- No insert policy: profiles are created by the handle_new_user() trigger.
grant select, update on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- 5. suppliers: manager of the supplier's own organization, no delete.
-- ---------------------------------------------------------------------------
alter table public.suppliers enable row level security;

drop policy if exists suppliers_select on public.suppliers;
create policy suppliers_select on public.suppliers
  for select to authenticated
  using (public.is_manager_of(org_id));

drop policy if exists suppliers_insert on public.suppliers;
create policy suppliers_insert on public.suppliers
  for insert to authenticated
  with check (public.is_manager_of(org_id) and org_id = public.current_org());

drop policy if exists suppliers_update on public.suppliers;
create policy suppliers_update on public.suppliers
  for update to authenticated
  using (public.is_manager_of(org_id))
  with check (public.is_manager_of(org_id) and org_id = public.current_org());

grant select, insert, update on public.suppliers to authenticated;

-- ---------------------------------------------------------------------------
-- 6. products: the catalogue has two faces.
--
--    Managers read the table itself (they need cost_price, supplier_id, sku and
--    archived rows). Everyone else — anon and signed-in customers alike — reads
--    public.products_public below, which is limited to storefront columns and to
--    active products of the default organization.
--
--    Why a view: RLS filters rows, not columns, and a table-level SELECT grant
--    exposes every column. There is no way to grant "all columns except
--    cost_price" through RLS, so anon keeps no grant on public.products at all.
-- ---------------------------------------------------------------------------
alter table public.products enable row level security;

-- Dropped if an earlier draft created it: the storefront no longer reads this
-- table, and only managers may see cost_price.
drop policy if exists products_read_active on public.products;

drop policy if exists products_manager_select on public.products;
create policy products_manager_select on public.products
  for select to authenticated
  using (public.is_manager_of(org_id));

drop policy if exists products_manager_insert on public.products;
create policy products_manager_insert on public.products
  for insert to authenticated
  with check (public.is_manager_of(org_id) and org_id = public.current_org());

drop policy if exists products_manager_update on public.products;
create policy products_manager_update on public.products
  for update to authenticated
  using (public.is_manager_of(org_id))
  with check (public.is_manager_of(org_id) and org_id = public.current_org());

revoke all on public.products from anon, public;
grant select on public.products to authenticated;
grant insert, update on public.products to authenticated;

-- Public catalogue.
--
-- Created WITHOUT the security_invoker option on purpose: it runs with the
-- migration role's privileges so it can read the base table that anon can no
-- longer read. The WHERE clause below IS the security boundary — it does not
-- rely on products RLS, because a view owned by the table owner does not apply
-- the base table's policies.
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
       p.size_stocks
  from public.products p
 where p.archived_at is null
   and p.org_id = public.default_org();

comment on view public.products_public is
  'Storefront catalogue: active products of the default organization without cost_price, supplier_id, sku, description, organization or archive columns. Read by anon and by signed-in customers; every manager write goes to public.products.';

revoke all on public.products_public from public;
grant select on public.products_public to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. orders: SELECT only for the API roles, and only on the columns the UI
--    needs. Customers read their own rows, managers read their organization's
--    rows. There is no INSERT, UPDATE or DELETE grant: place_order() and
--    set_order_status() are the only write paths, which is what stops a
--    manager from rewriting totals or customer details.
--
--    Why a column list instead of `grant select on public.orders`: RLS filters
--    rows, not columns, and both customers and managers are the single
--    `authenticated` role, so a table grant would expose every column to both.
--    The three internal columns stay out of the browser entirely:
--      * idempotency_key — checkout replay token, never rendered
--      * notes           — internal order notes, never rendered
--      * user_id         — legacy integer key into public.users, replaced by
--                          customer_id and never written by place_order()
--    Every other column is selected by at least one screen (storefront order
--    history, sales transactions, dashboard, reports, customers); the frontend
--    therefore lists its columns explicitly instead of using select('*').
-- ---------------------------------------------------------------------------
alter table public.orders enable row level security;

drop policy if exists orders_select_own on public.orders;
create policy orders_select_own on public.orders
  for select to authenticated
  using (customer_id = auth.uid());

drop policy if exists orders_select_manager on public.orders;
create policy orders_select_manager on public.orders
  for select to authenticated
  using (public.is_manager_of(org_id));

drop policy if exists orders_update_manager on public.orders;

-- Remove any table-level SELECT left by an earlier draft or a manual grant:
-- a table grant would re-expose the excluded columns.
revoke select on public.orders from authenticated;

grant select (
  id,
  org_id,
  customer_id,
  customer_name,
  customer_email,
  phone,
  address,
  payment_method,
  items,
  total_amount,
  status,
  order_number,
  created_at,
  updated_at
) on public.orders to authenticated;

-- ---------------------------------------------------------------------------
-- 8. order_items: readable with the parent order, written only by place_order.
-- ---------------------------------------------------------------------------
alter table public.order_items enable row level security;

drop policy if exists order_items_select on public.order_items;
create policy order_items_select on public.order_items
  for select to authenticated
  using (
    exists (
      select 1
        from public.orders o
       where o.id = order_items.order_id
         and (o.customer_id = auth.uid() or public.is_manager_of(o.org_id))
    )
  );

grant select on public.order_items to authenticated;

-- ---------------------------------------------------------------------------
-- 9. inventory_movements: manager read only; writes come from SECURITY
--    DEFINER functions.
-- ---------------------------------------------------------------------------
alter table public.inventory_movements enable row level security;

drop policy if exists inventory_movements_select on public.inventory_movements;
create policy inventory_movements_select on public.inventory_movements
  for select to authenticated
  using (public.is_manager_of(org_id));

grant select on public.inventory_movements to authenticated;

-- ---------------------------------------------------------------------------
-- 10. order_tracking_attempts: internal ledger. RLS on, no policy, no grant,
--     so neither anon nor authenticated can read or write it directly.
-- ---------------------------------------------------------------------------
alter table public.order_tracking_attempts enable row level security;

-- ---------------------------------------------------------------------------
-- 11. Legacy tables stay locked. `users` held a client-written password_hash
--     and `order_item` was written straight from the browser; both are
--     replaced by profiles and order_items.
--
--     RLS is enabled and NO policy is created: with RLS on, the absence of a
--     policy is deny-all for every non-owner role, and step 1 already removed
--     every grant from anon/authenticated/PUBLIC. The archive therefore cannot
--     be read through the API at all. `service_role` (server-side only) is the
--     single exception, as it is for every table.
--
--     Neither table is dropped or emptied: 0001 copied every order_item row
--     into order_items (legacy_order_item_id) and this table remains the
--     untouched archive of the original lines.
-- ---------------------------------------------------------------------------
alter table public.users enable row level security;
alter table public.order_item enable row level security;

-- Explicit belt-and-braces revocation for the two legacy tables, so the intent
-- does not depend on the catalog loop above having seen them.
revoke all on table public.users      from public, anon, authenticated;
revoke all on table public.order_item from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 12. Function permissions.
--     Revoke from PUBLIC first (PUBLIC covers every role), then grant the
--     narrowest set that the policies and the UI actually call.
-- ---------------------------------------------------------------------------
revoke all on function public.current_org()                        from public, anon;
revoke all on function public.is_manager()                         from public, anon;
revoke all on function public.is_manager_of(uuid)                  from public, anon;
revoke all on function public.default_org()                        from public, anon;
revoke all on function public.handle_new_user()                    from public, anon, authenticated;
revoke all on function public.profiles_guard()                     from public, anon, authenticated;
revoke all on function public.orders_guard()                       from public, anon, authenticated;
revoke all on function public.products_supplier_guard()            from public, anon, authenticated;
revoke all on function public.touch_updated_at()                   from public, anon, authenticated;

-- RLS policies are evaluated as the calling role, so authenticated needs the
-- two authorization helpers.
grant execute on function public.current_org()       to authenticated;
grant execute on function public.is_manager()        to authenticated;
grant execute on function public.is_manager_of(uuid) to authenticated;
grant execute on function public.default_org()       to authenticated;

-- Storefront + checkout: anonymous customers must be able to order and track.
-- default_org() is also granted to anon: the products storefront policy calls
-- it, and policies are evaluated as the calling role.
grant execute on function public.default_org() to anon;

revoke all on function public.place_order(jsonb, jsonb, text) from public, anon;
grant execute on function public.place_order(jsonb, jsonb, text) to anon, authenticated;

revoke all on function public.track_order(bigint, text) from public, anon;
grant execute on function public.track_order(bigint, text) to anon, authenticated;

-- Manager-only operations: no anon grant at all.
revoke all on function public.adjust_stock(bigint, integer, text, text, text) from public, anon;
grant execute on function public.adjust_stock(bigint, integer, text, text, text) to authenticated;

revoke all on function public.set_supplier_archived(integer, boolean) from public, anon;
grant execute on function public.set_supplier_archived(integer, boolean) to authenticated;

revoke all on function public.set_order_status(bigint, text) from public, anon;
grant execute on function public.set_order_status(bigint, text) to authenticated;

-- The 2-argument place_order from the first draft is replaced by the
-- 3-argument version; drop it so the weaker signature cannot be called.
drop function if exists public.place_order(jsonb, jsonb);

-- ---------------------------------------------------------------------------
-- 13. Sequence access: only the sequences the browser actually inserts into.
--     (products are added from the manager UI; suppliers in 0006; every other
--     table is written by SECURITY DEFINER functions.)
-- ---------------------------------------------------------------------------
do $$
declare
  v_seq text;
begin
  v_seq := pg_get_serial_sequence('public.products', 'id');
  if v_seq is not null then
    execute format('grant usage, select on sequence %s to authenticated', v_seq);
  else
    raise warning 'public.products.id has no sequence; direct product inserts will need an explicit id';
  end if;
end;
$$;

commit;
