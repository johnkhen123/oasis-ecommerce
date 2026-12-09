-- ============================================================================
-- Oasis Clothing — 0001 core schema (corrected)
--
-- Additive and idempotent. No table is dropped, no column is dropped, and no
-- row is deleted. Existing products, orders, order_item and users rows are
-- preserved exactly as they are.
--
-- The legacy public.order_item rows are COPIED into public.order_items (never
-- moved): the source table keeps every row, and legacy_order_item_id on the
-- copy makes the relationship traceable and the copy re-runnable.
--
-- Corrections in this revision:
--   * asserts the live column types BEFORE converting size_stocks or adding a
--     foreign key, instead of blindly casting (review item 7)
--   * the supplier foreign key is added even when the column already exists
--   * orders gains idempotency_key for checkout replay protection (item 5)
--   * order_tracking_attempts backs the guest-tracking throttle (item 6)
--   * pgcrypto is no longer required (sha256/encode/gen_random_uuid are core)
--   * existing auth.users rows are backfilled with a profile (the signup trigger
--     only fires for new users, so an account created before this migration
--     would otherwise sign in with no role and could never be promoted)
-- ============================================================================
begin;

-- ---------------------------------------------------------------------------
-- 0. Preflight assertions.
--    These run before any change. If the live database does not match the
--    shape this migration was written against, the whole migration aborts with
--    a readable message and nothing is modified.
-- ---------------------------------------------------------------------------
do $$
declare
  v_type text;
begin
  -- products.size_stocks must be json/jsonb. It is NOT cast from text or any
  -- other type: an invalid cast would either fail mid-migration or silently
  -- reinterpret strings.
  select format_type(a.atttypid, a.atttypmod)
    into v_type
    from pg_attribute a
   where a.attrelid = 'public.products'::regclass
     and a.attname  = 'size_stocks'
     and not a.attisdropped;

  if v_type is null then
    raise exception
      'Preflight failed: public.products.size_stocks does not exist. Run supabase/preflight/preflight_readonly.sql first.';
  end if;

  if v_type not in ('json', 'jsonb') then
    raise exception
      'Preflight failed: public.products.size_stocks is %, not json/jsonb. This migration will not cast it. Run the preflight script and report the result.',
      v_type;
  end if;

  -- suppliers.supplier_id is the target of products.supplier_id, so it must be
  -- an integer type before the foreign key can be created.
  select format_type(a.atttypid, a.atttypmod)
    into v_type
    from pg_attribute a
   where a.attrelid = 'public.suppliers'::regclass
     and a.attname  = 'supplier_id'
     and not a.attisdropped;

  if v_type is null then
    raise exception 'Preflight failed: public.suppliers.supplier_id does not exist.';
  end if;

  if v_type not in ('smallint', 'integer', 'bigint') then
    raise exception
      'Preflight failed: public.suppliers.supplier_id is %, not an integer type.',
      v_type;
  end if;

  -- products.id / orders.id must be integer types: order_items.order_id and
  -- order_items.product_id are bigint.
  select format_type(a.atttypid, a.atttypmod) into v_type
    from pg_attribute a
   where a.attrelid = 'public.products'::regclass
     and a.attname = 'id' and not a.attisdropped;
  if v_type not in ('smallint', 'integer', 'bigint') then
    raise exception 'Preflight failed: public.products.id is %, not an integer type.', coalesce(v_type, 'missing');
  end if;

  select format_type(a.atttypid, a.atttypmod) into v_type
    from pg_attribute a
   where a.attrelid = 'public.orders'::regclass
     and a.attname = 'id' and not a.attisdropped;
  if v_type not in ('smallint', 'integer', 'bigint') then
    raise exception 'Preflight failed: public.orders.id is %, not an integer type.', coalesce(v_type, 'missing');
  end if;

  -- If an org_id column already exists on any scoped table it must be uuid.
  if exists (
    select 1
      from pg_attribute a
     where a.attrelid = 'public.suppliers'::regclass
       and a.attname = 'org_id' and not a.attisdropped
       and format_type(a.atttypid, a.atttypmod) <> 'uuid'
  ) then
    raise exception 'Preflight failed: public.suppliers.org_id exists with a non-uuid type.';
  end if;

  if exists (
    select 1
      from pg_attribute a
     where a.attrelid = 'public.products'::regclass
       and a.attname = 'org_id' and not a.attisdropped
       and format_type(a.atttypid, a.atttypmod) <> 'uuid'
  ) then
    raise exception 'Preflight failed: public.products.org_id exists with a non-uuid type.';
  end if;

  if exists (
    select 1
      from pg_attribute a
     where a.attrelid = 'public.orders'::regclass
       and a.attname = 'org_id' and not a.attisdropped
       and format_type(a.atttypid, a.atttypmod) <> 'uuid'
  ) then
    raise exception 'Preflight failed: public.orders.org_id exists with a non-uuid type.';
  end if;

  -- orders.items is the JSON snapshot the dashboard reads. It is normalised to
  -- jsonb below, so it must already be json/jsonb.
  select format_type(a.atttypid, a.atttypmod)
    into v_type
    from pg_attribute a
   where a.attrelid = 'public.orders'::regclass
     and a.attname  = 'items'
     and not a.attisdropped;

  if v_type is null then
    raise exception 'Preflight failed: public.orders.items does not exist.';
  end if;

  if v_type not in ('json', 'jsonb') then
    raise exception
      'Preflight failed: public.orders.items is %, not json/jsonb. This migration will not cast it.',
      v_type;
  end if;

  -- An already-present products.supplier_id must be integer-compatible.
  select format_type(a.atttypid, a.atttypmod) into v_type
    from pg_attribute a
   where a.attrelid = 'public.products'::regclass
     and a.attname = 'supplier_id' and not a.attisdropped;
  if v_type is not null and v_type not in ('smallint', 'integer', 'bigint') then
    raise exception 'Preflight failed: public.products.supplier_id exists as %, not an integer type.', v_type;
  end if;

  -- products.supplier_id references suppliers.supplier_id, so that column must
  -- carry a single-column PRIMARY KEY or UNIQUE constraint. A multi-column
  -- unique index does not satisfy a foreign key target.
  if not exists (
    select 1
      from pg_constraint c
     where c.conrelid = 'public.suppliers'::regclass
       and c.contype in ('p', 'u')
       and c.conkey = array[
         (select a.attnum
            from pg_attribute a
           where a.attrelid = 'public.suppliers'::regclass
             and a.attname  = 'supplier_id'
             and not a.attisdropped)
       ]::int2[]
  ) then
    raise exception
      'Preflight failed: public.suppliers.supplier_id has no single-column PRIMARY KEY or UNIQUE constraint, so products.supplier_id cannot reference it.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- organizations: multi-org ready; exactly one row today.
-- ---------------------------------------------------------------------------
create table if not exists public.organizations (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null,
  created_at  timestamptz not null default now()
);

insert into public.organizations (slug, name)
values ('oasis-clothing', 'Oasis House — Clothing Organization')
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user. role drives every RLS decision.
-- org_id is what makes every manager permission organization-scoped.
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  org_id      uuid references public.organizations (id) on delete set null,
  email       text,
  full_name   text,
  phone       text,
  address     text,
  avatar_url  text,
  role        text not null default 'customer'
              check (role in ('manager', 'staff', 'customer')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists profiles_org_idx   on public.profiles (org_id);
create index if not exists profiles_role_idx  on public.profiles (role);
create index if not exists profiles_email_idx on public.profiles (lower(email));

-- Backfill profiles for accounts that already exist in Supabase Auth.
-- The on_auth_user_created trigger (0002) only runs for new signups, so without
-- this block an existing account such as the owner's would authenticate and then
-- resolve to "no role": every RLS decision would deny it and the owner could not
-- be promoted to manager. The insert is additive and idempotent: it only adds a
-- missing row and never changes the role or organization of an existing profile,
-- so re-running it is safe. Role starts at 'customer' like every new signup; the
-- owner promotion is a separate, explicit statement (see the README/report).
insert into public.profiles (id, org_id, email, full_name, role)
select u.id,
       (select o.id from public.organizations o where o.slug = 'oasis-clothing'),
       u.email,
       coalesce(
         nullif(u.raw_user_meta_data ->> 'full_name', ''),
         split_part(coalesce(u.email, ''), '@', 1)
       ),
       'customer'
  from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id);

-- ---------------------------------------------------------------------------
-- suppliers: existing columns kept; organization scoping, archive, audit.
-- ---------------------------------------------------------------------------
alter table public.suppliers
  add column if not exists org_id      uuid references public.organizations (id),
  add column if not exists notes       text,
  add column if not exists archived_at timestamptz,
  add column if not exists created_by  uuid references auth.users (id) on delete set null,
  add column if not exists updated_at  timestamptz not null default now();

update public.suppliers
   set org_id = (select id from public.organizations where slug = 'oasis-clothing')
 where org_id is null;

alter table public.suppliers alter column org_id set not null;

create index if not exists suppliers_org_idx      on public.suppliers (org_id);
create index if not exists suppliers_archived_idx on public.suppliers (archived_at);

-- ---------------------------------------------------------------------------
-- products: organization scoping, supplier link, archive, cost/SKU metadata.
-- size_stocks is only converted when it is still json (see preflight above).
-- ---------------------------------------------------------------------------
alter table public.products
  add column if not exists org_id      uuid references public.organizations (id),
  add column if not exists supplier_id integer,
  add column if not exists sku         text,
  add column if not exists description text,
  add column if not exists cost_price  numeric(12, 2),
  add column if not exists archived_at timestamptz,
  add column if not exists updated_at  timestamptz not null default now();

-- Convert only json -> jsonb, and only after the type was asserted.
do $$
declare
  v_type text;
begin
  select format_type(a.atttypid, a.atttypmod)
    into v_type
    from pg_attribute a
   where a.attrelid = 'public.products'::regclass
     and a.attname  = 'size_stocks'
     and not a.attisdropped;

  if v_type = 'json' then
    alter table public.products
      alter column size_stocks type jsonb using size_stocks::jsonb;
    raise notice 'products.size_stocks converted from json to jsonb';
  elsif v_type = 'jsonb' then
    raise notice 'products.size_stocks is already jsonb';
  else
    raise exception 'Refusing to convert products.size_stocks from %', v_type;
  end if;
end;
$$;

update public.products
   set org_id = (select id from public.organizations where slug = 'oasis-clothing')
 where org_id is null;

alter table public.products alter column org_id set not null;

-- The foreign key is created even when the column already existed, because
-- `add column if not exists` silently skips an existing column.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'products_supplier_id_fkey'
       and conrelid = 'public.products'::regclass
  ) then
    alter table public.products
      add constraint products_supplier_id_fkey
      foreign key (supplier_id)
      references public.suppliers (supplier_id)
      on delete set null;
  end if;
end;
$$;

create index if not exists products_org_idx      on public.products (org_id);
create index if not exists products_supplier_idx on public.products (supplier_id);
create index if not exists products_archived_idx on public.products (archived_at);

-- ---------------------------------------------------------------------------
-- products.id and orders.id must be generated by the database.
--
-- Neither the manager "Add Product" form nor place_order() sends an id, so a
-- table whose id has no default would reject every insert with a NOT NULL
-- violation. Both tables are legacy, so a default is only created when the
-- column has neither an identity nor a default; an existing sequence is never
-- rewound, only advanced when it is behind the data.
--
-- The next value a sequence will hand out is
--   case when is_called then last_value + 1 else last_value end
-- so the check is `next <= max(id)`, not `last_value < max(id)`. Reading
-- last_value alone missed the is_called = false case (`setval(max, false)`, or a
-- fresh identity sequence) where the next insert reuses the existing maximum,
-- and it lifted a sequence that was already in step on every re-run. Both
-- branches now end with a verification that raises if next <= max(id).
-- ---------------------------------------------------------------------------
do $$
declare
  v_table    text;
  v_identity "char";
  v_default  text;
  v_seq      text;
  v_max      bigint;
  v_next     bigint;
begin
  foreach v_table in array array['products', 'orders']
  loop
    select a.attidentity, pg_get_expr(d.adbin, d.adrelid)
      into v_identity, v_default
      from pg_attribute a
      left join pg_attrdef d
        on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = format('public.%I', v_table)::regclass
       and a.attname  = 'id'
       and not a.attisdropped;

    if coalesce(v_identity, '') <> '' then
      -- An identity column still needs its sequence to be ahead of the data:
      -- rows seeded with explicit ids do not advance it, and the next insert
      -- would then collide with an existing key.
      v_seq := pg_get_serial_sequence('public.' || v_table, 'id');
      if v_seq is not null then
        execute format('select coalesce(max(id), 0) from public.%I', v_table) into v_max;
        -- last_value is NOT the next value handed out. After a nextval() the
        -- sequence has is_called = true and the next value is last_value + 1;
        -- while is_called is false, last_value itself is still available. The
        -- case expression is the real next value (same rule as 0006).
        execute format(
          'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
          into v_next;

        -- <=, not <: with is_called = false and last_value = max, the next
        -- value IS the existing maximum and the insert would collide.
        if v_next <= v_max then
          perform setval(v_seq::regclass, v_max, true);
          raise notice 'public.%.id identity sequence was behind the data (next value %, max id %); advanced', v_table, v_next, v_max;
        end if;

        -- Recompute without drawing a value: the next generated id must be
        -- strictly greater than every existing id, or the migration is unsafe.
        execute format(
          'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
          into v_next;
        if v_next <= v_max then
          raise exception
            'public.%.id identity sequence verification failed: next value % <= max id %',
            v_table, v_next, v_max;
        end if;
      end if;

      raise notice 'public.%.id is an identity column; no default change needed', v_table;
      continue;
    end if;

    v_seq := pg_get_serial_sequence('public.' || v_table, 'id');

    if v_default is null then
      if v_seq is null then
        v_seq := 'public.' || v_table || '_id_seq';
        execute format('create sequence if not exists %s', v_seq);
        raise notice 'created sequence %', v_seq;
      end if;

      execute format('alter table public.%I alter column id set default nextval(%L::regclass)', v_table, v_seq);
      execute format('alter sequence %s owned by public.%I.id', v_seq, v_table);

      execute format('select coalesce(max(id), 0) from public.%I', v_table) into v_max;
      perform setval(v_seq::regclass, greatest(v_max + 1, 1), false);

      execute format(
        'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
        into v_next;
      if v_next <= v_max then
        raise exception
          'public.%.id sequence verification failed after creating the default: next value % <= max id %',
          v_table, v_next, v_max;
      end if;

      raise notice 'public.%.id default created; next id is above %', v_table, v_max;
    else
      if v_seq is null then
        raise notice
          'public.%.id has a default (%) that is not an owned sequence; leaving it untouched',
          v_table, v_default;
        continue;
      end if;

      execute format('select coalesce(max(id), 0) from public.%I', v_table) into v_max;
      -- Same rule as the identity branch and as 0006: never rewind, only lift a
      -- sequence that is behind (or exactly at) the data.
      execute format(
        'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
        into v_next;

      if v_next <= v_max then
        perform setval(v_seq::regclass, v_max, true);
        raise notice 'public.%.id sequence was behind the data (next value %, max id %); advanced', v_table, v_next, v_max;
      end if;

      execute format(
        'select case when is_called then last_value + 1 else last_value end from %s', v_seq)
        into v_next;
      if v_next <= v_max then
        raise exception
          'public.%.id sequence verification failed: next value % <= max id %',
          v_table, v_next, v_max;
      end if;
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- inventory_movements: append-only audit trail for every stock change.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_movements (
  id          bigint generated by default as identity primary key,
  org_id      uuid not null references public.organizations (id),
  product_id  bigint not null references public.products (id) on delete cascade,
  size        text,
  delta       integer not null,
  reason      text not null default 'restock'
              check (reason in ('restock', 'sale', 'adjustment', 'return', 'initial')),
  note        text,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);

create index if not exists inventory_movements_product_idx on public.inventory_movements (product_id, created_at desc);
create index if not exists inventory_movements_org_idx     on public.inventory_movements (org_id, created_at desc);

-- ---------------------------------------------------------------------------
-- orders: existing columns kept (legacy rows and reports keep working).
-- idempotency_key makes a retried checkout return the original order instead of
-- taking payment/stock a second time.
-- ---------------------------------------------------------------------------
alter table public.orders
  add column if not exists org_id          uuid references public.organizations (id),
  add column if not exists customer_id     uuid references public.profiles (id) on delete set null,
  add column if not exists order_number    text,
  add column if not exists notes           text,
  add column if not exists idempotency_key text,
  add column if not exists updated_at      timestamptz not null default now();

-- Normalise the legacy item snapshot to jsonb so the order functions can use
-- jsonb literals without an assignment cast failing at runtime.
do $$
declare
  v_type text;
begin
  select format_type(a.atttypid, a.atttypmod)
    into v_type
    from pg_attribute a
   where a.attrelid = 'public.orders'::regclass
     and a.attname  = 'items'
     and not a.attisdropped;

  if v_type = 'json' then
    alter table public.orders
      alter column items type jsonb using items::jsonb;
    raise notice 'orders.items converted from json to jsonb';
  elsif v_type = 'jsonb' then
    raise notice 'orders.items is already jsonb';
  else
    raise exception 'Refusing to convert orders.items from %', coalesce(v_type, 'missing');
  end if;
end;
$$;

update public.orders
   set org_id = (select id from public.organizations where slug = 'oasis-clothing')
 where org_id is null;

-- The legacy table stored the buyer in "user_id", an integer that points at the
-- legacy public.users table (not at auth.users). place_order() records the buyer
-- in customer_id and never writes user_id, so a NOT NULL user_id would reject
-- every guest checkout. The constraint is relaxed only when it still exists.
do $$
begin
  if exists (
    select 1
      from pg_attribute a
     where a.attrelid = 'public.orders'::regclass
       and a.attname  = 'user_id'
       and not a.attisdropped
       and a.attnotnull
  ) then
    execute 'alter table public.orders alter column user_id drop not null';
    raise notice 'orders.user_id was NOT NULL; relaxed so guest checkout can insert an order without a legacy user id';
  end if;
end;
$$;

-- Link the orders that already exist to the profile with the same email, so the
-- buyer keeps seeing their history under "My Orders". The email is the only key
-- that exists: orders.user_id is a legacy integer and profiles.id is an auth
-- uuid, so they cannot be joined. Only rows with a NULL customer_id are touched,
-- and an order whose email matches no profile simply stays unlinked (managers
-- still see it through orders_select_manager).
update public.orders o
   set customer_id = (
     select p.id
       from public.profiles p
      where p.email is not null
        and lower(p.email) = lower(btrim(o.customer_email))
      order by p.created_at
      limit 1
   )
 where o.customer_id is null
   and coalesce(btrim(o.customer_email), '') <> ''
   and exists (
     select 1
       from public.profiles p
      where p.email is not null
        and lower(p.email) = lower(btrim(o.customer_email))
   );

update public.orders
   set order_number = 'ORD-' || lpad(id::text, 5, '0')
 where order_number is null;

create index if not exists orders_org_idx      on public.orders (org_id, created_at desc);
create index if not exists orders_customer_idx on public.orders (customer_id);
create unique index if not exists orders_number_uidx on public.orders (order_number);

-- Null keys are distinct in PostgreSQL, so legacy rows keep working.
create unique index if not exists orders_idempotency_uidx
  on public.orders (org_id, idempotency_key)
  where idempotency_key is not null;

-- ---------------------------------------------------------------------------
-- order_items: relational order lines. orders.items stays as the JSON snapshot
-- consumed by the existing dashboard/report views, and the legacy
-- public.order_item rows are copied here (see the backfill below).
-- legacy_order_item_id points back at public.order_item.order_item_id so the
-- copy is traceable and can never be duplicated.
-- ---------------------------------------------------------------------------
create table if not exists public.order_items (
  id                   bigint generated by default as identity primary key,
  order_id             bigint not null references public.orders (id) on delete cascade,
  product_id           bigint references public.products (id) on delete set null,
  name                 text not null,
  size                 text,
  color                text,
  quantity             integer not null check (quantity > 0),
  unit_price           numeric(12, 2) not null check (unit_price >= 0),
  created_at           timestamptz not null default now(),
  legacy_order_item_id bigint
);

-- Safe when order_items already existed from an earlier partial run.
alter table public.order_items
  add column if not exists legacy_order_item_id bigint;

create index if not exists order_items_order_idx   on public.order_items (order_id);
create index if not exists order_items_product_idx on public.order_items (product_id);

-- One copy per legacy row, and only for legacy rows (new lines stay null).
create unique index if not exists order_items_legacy_uidx
  on public.order_items (legacy_order_item_id)
  where legacy_order_item_id is not null;

-- ---------------------------------------------------------------------------
-- Copy (do not move) the legacy order lines.
--
-- public.order_item is left exactly as it is: no row is updated or deleted and
-- the table is not dropped, so the original record survives whatever happens to
-- the copy. Every row whose parent order still exists is inserted into
-- order_items once; a re-run copies nothing twice. Rows without a parent order
-- cannot satisfy the order_items FK: they are counted and reported here and
-- remain untouched in order_item.
--
-- VALUES ARE COPIED VERBATIM. quantity, unit_price, created_at and order_id are
-- inserted exactly as they are in the source row; nothing is clamped, rounded or
-- defaulted. Instead of silently repairing bad source data, this block CHECKS
-- the source values against the order_items constraints (quantity > 0,
-- unit_price >= 0, created_at NOT NULL) and aborts the whole migration with the
-- offending row counts if any row violates them. Preflight checks 248-249 report
-- the same conditions before the migration is applied.
--
-- Two documented exceptions, both forced by the target schema:
--   * name: public.order_item has no name column, so the product's current name
--     is used. When the product no longer exists the literal
--     'Legacy order item #<order_item_id>' is stored (order_items.name is NOT
--     NULL); the original product_id remains intact in order_item.
--   * product_id: when the referenced product no longer exists, order_items
--     .product_id is stored as NULL (its FK is ON DELETE SET NULL) rather than
--     failing the foreign key. The original id stays in order_item.
--
-- The legacy table has no size/color columns. orders.items keeps the original
-- snapshot, so this copy stores NULL there rather than guessing a size from the
-- product's size list.
-- ---------------------------------------------------------------------------
do $$
declare
  v_legacy       integer := 0;
  v_copied       integer := 0;
  v_orphaned     integer := 0;
  v_bad_quantity integer := 0;
  v_bad_price    integer := 0;
  v_bad_created  integer := 0;
  v_missing_prod integer := 0;
begin
  if to_regclass('public.order_item') is null then
    raise notice 'public.order_item does not exist; nothing to copy into order_items';
    return;
  end if;

  select count(*) into v_legacy from public.order_item;

  select count(*) into v_orphaned
    from public.order_item oi
   where oi.order_id is null
      or not exists (select 1 from public.orders o where o.id = oi.order_id);

  select count(*) into v_bad_quantity from public.order_item where quantity is null or quantity <= 0;
  select count(*) into v_bad_price    from public.order_item where unit_price is null or unit_price < 0;
  select count(*) into v_bad_created  from public.order_item where created_at is null;

  select count(*) into v_missing_prod
    from public.order_item oi
   where oi.product_id is not null
     and not exists (select 1 from public.products p where p.id = oi.product_id);

  if v_bad_quantity + v_bad_price + v_bad_created > 0 then
    raise exception
      'Refusing to copy public.order_item into public.order_items: % row(s) violate the target constraints (quantity NULL or <= 0: %, unit_price NULL or < 0: %, created_at NULL: %). Source values are never clamped; resolve or report these rows before migrating.',
      v_bad_quantity + v_bad_price + v_bad_created,
      v_bad_quantity, v_bad_price, v_bad_created;
  end if;

  insert into public.order_items (
    order_id, product_id, name, size, color, quantity, unit_price,
    created_at, legacy_order_item_id
  )
  select oi.order_id,
         case when p.id is null then null else oi.product_id end,
         coalesce(p.name, 'Legacy order item #' || oi.order_item_id),
         null,
         null,
         oi.quantity,
         oi.unit_price,
         oi.created_at,
         oi.order_item_id
    from public.order_item oi
    join public.orders o on o.id = oi.order_id
    left join public.products p on p.id = oi.product_id
   where not exists (
     select 1 from public.order_items n
      where n.legacy_order_item_id = oi.order_item_id
   );

  get diagnostics v_copied = row_count;

  raise notice 'order_item copy: % legacy rows, % copied verbatim into order_items, % without a parent order (left untouched in order_item), % with a product that no longer exists (product_id stored NULL, fallback name used)',
    v_legacy, v_copied, v_orphaned, v_missing_prod;
end;
$$;

-- ---------------------------------------------------------------------------
-- order_tracking_attempts: rate-limit ledger for guest order tracking.
-- Emails are stored only as a salted-free SHA-256 digest, never in clear text.
-- No API role gets any grant on this table (see 0003).
-- ---------------------------------------------------------------------------
create table if not exists public.order_tracking_attempts (
  id         bigint generated by default as identity primary key,
  email_hash text not null,
  order_id   bigint,
  succeeded  boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists order_tracking_attempts_hash_idx
  on public.order_tracking_attempts (email_hash, created_at desc);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists suppliers_touch_updated_at on public.suppliers;
create trigger suppliers_touch_updated_at
  before update on public.suppliers
  for each row execute function public.touch_updated_at();

drop trigger if exists products_touch_updated_at on public.products;
create trigger products_touch_updated_at
  before update on public.products
  for each row execute function public.touch_updated_at();

drop trigger if exists orders_touch_updated_at on public.orders;
create trigger orders_touch_updated_at
  before update on public.orders
  for each row execute function public.touch_updated_at();

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

commit;
