-- ============================================================================
-- Oasis Clothing — READ-ONLY preflight for 20261207000100 + 20261207000200
-- ============================================================================
-- Run in the Supabase SQL editor as the project owner BEFORE applying either
-- migration. This file contains only catalog reads and SELECT counts: no DDL,
-- no DML, no GRANT, no REVOKE, no storage change.
--
-- Expected pre-migration state:
--   * products_public has 9 columns and no size_stocks
--   * cancel_order does not exist
--   * orders has none of cancelled_at / cancelled_by / cancellation_reason
--   * products_org_sku_uidx does not exist
--   * the duplicate-SKU query returns 0 rows
--   * inventory integrity checks return 0
--
-- After applying 20261207000100 these values must flip; after 20261207000200
-- the index must exist. Then run supabase/verify/post_migration_verify.sql.
-- ============================================================================


-- ---------------------------------------------------------------------------
-- 1. Current migration state (one row per fact)
-- ---------------------------------------------------------------------------
select 'products_public.size_stocks' as fact,
       case when exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'products_public'
            and column_name = 'size_stocks'
       ) then 'PRESENT (00100 applied)' else 'MISSING (00100 pending)' end as state
union all
select 'public.cancel_order(bigint,text)',
       case when exists (
         select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'cancel_order'
            and pg_get_function_identity_arguments(p.oid) = 'bigint, text'
       ) then 'PRESENT (00100 applied)' else 'MISSING (00100 pending)' end
union all
select 'orders cancellation audit columns',
       (select count(*)::text || '/3 present'
          from information_schema.columns
         where table_schema = 'public' and table_name = 'orders'
           and column_name in ('cancelled_at', 'cancelled_by', 'cancellation_reason'))
union all
select 'products_org_sku_uidx',
       case when to_regclass('public.products_org_sku_uidx') is not null
            then 'PRESENT (00200 applied)' else 'MISSING (00200 pending)' end
union all
select 'products_public column count',
       (select count(*)::text
          from information_schema.columns
         where table_schema = 'public' and table_name = 'products_public');


-- ---------------------------------------------------------------------------
-- 2. Row-count baseline — compare these after applying, they must not change
--    except for new rows created by the owner's own tests.
-- ---------------------------------------------------------------------------
select 'products' as object, count(*) as rows from public.products
union all select 'orders', count(*) from public.orders
union all select 'order_items', count(*) from public.order_items
union all select 'product_reviews', count(*) from public.product_reviews
union all select 'inventory_movements', count(*) from public.inventory_movements
union all select 'profiles', count(*) from public.profiles
union all select 'suppliers', count(*) from public.suppliers
order by object;


-- ---------------------------------------------------------------------------
-- 3. Inventory / order integrity checks. Every row should report 0.
-- ---------------------------------------------------------------------------
select 10 as ord, 'products with negative stock' as check_name,
       count(*) as bad_rows
  from public.products where stock < 0
union all
select 11, 'products with non-object size_stocks',
       count(*) from public.products
 where size_stocks is not null and jsonb_typeof(size_stocks) <> 'object'
union all
select 12, 'per-size values that are not non-negative integers',
       count(*) from public.products p
 cross join lateral jsonb_each_text(p.size_stocks) kv
 where kv.value !~ '^[0-9]+$'
union all
select 13, 'order lines with quantity <= 0',
       count(*) from public.order_items where quantity <= 0
union all
select 14, 'order lines whose product no longer exists',
       count(*) from public.order_items oi
  left join public.products p on p.id = oi.product_id
 where oi.product_id is not null and p.id is null
union all
select 15, 'order lines whose size is absent from the current size_stocks map',
       count(*) from public.order_items oi
  join public.products p on p.id = oi.product_id
 where oi.size is not null
   and p.size_stocks is not null
   and jsonb_typeof(p.size_stocks) = 'object'
   and not (p.size_stocks ? oi.size)
union all
select 16, 'orders with negative total_amount',
       count(*) from public.orders where total_amount < 0
order by ord;

-- Note: check 15 is informational, not a blocker. cancel_order() restores the
-- total for every line and only touches a per-size key that currently exists;
-- it never invents a size. A non-zero value means those historical lines will
-- return total stock but not a per-size quantity.


-- ---------------------------------------------------------------------------
-- 4. Duplicate active SKUs. 00200 refuses to run while this returns rows.
-- ---------------------------------------------------------------------------
with duplicates as (
  select org_id,
         lower(btrim(sku)) as normalized_sku,
         count(*) as uses,
         string_agg(id::text, ', ' order by id) as product_ids
    from public.products
   where sku is not null
     and btrim(sku) <> ''
     and archived_at is null
   group by org_id, lower(btrim(sku))
  having count(*) > 1
)
select org_id, normalized_sku, uses, product_ids
  from duplicates
 order by uses desc, normalized_sku;

select count(*) as duplicate_active_sku_groups
  from (
    select org_id, lower(btrim(sku))
      from public.products
     where sku is not null and btrim(sku) <> '' and archived_at is null
     group by org_id, lower(btrim(sku))
    having count(*) > 1
  ) d;


-- ---------------------------------------------------------------------------
-- 5. Cancellation facts to read before applying.
-- ---------------------------------------------------------------------------
select 'orders already Cancelled' as fact, count(*) as rows
  from public.orders where status = 'Cancelled'
union all
select 'Cancelled orders with no restock movement',
       count(*) from public.orders o
 where o.status = 'Cancelled'
   and not exists (
     select 1 from public.inventory_movements m
      where m.note = 'Cancelled order ' || coalesce(o.order_number, '#' || o.id)
   )
union all
select 'inventory return movements',
       count(*) from public.inventory_movements where reason = 'return';

-- Pre-migration cancellations are history: 00100 does not backfill
-- cancelled_at/cancelled_by and does not restock them. Only a cancellation
-- performed after the migration restores stock, exactly once.


-- ---------------------------------------------------------------------------
-- 6. Review / catalogue dependency checks.
-- ---------------------------------------------------------------------------
select 'published review rows' as fact, count(*) as rows
  from public.product_reviews_public
union all
select 'rating rows', count(*) from public.product_ratings_public
union all
select 'catalogue rows', count(*) from public.products_public
union all
select 'active product rows with a size map', count(*)
  from public.products
 where archived_at is null and size_stocks is not null;

-- The view replacement in 00100 only appends size_stocks. It does not touch
-- public.product_reviews, public.product_reviews_public or
-- public.product_ratings_public, whose reviews remain readable after apply.


-- ---------------------------------------------------------------------------
-- 7. Sensitive columns must stay out of the storefront view.
-- ---------------------------------------------------------------------------
select column_name
  from information_schema.columns
 where table_schema = 'public' and table_name = 'products_public'
   and column_name in ('cost_price', 'supplier_id', 'sku', 'description',
                       'org_id', 'archived_at')
 order by column_name;
-- Expected: 0 rows, before and after.


-- ---------------------------------------------------------------------------
-- 8. Execution order (owner)
-- ---------------------------------------------------------------------------
-- 1) Save a Supabase restore point / confirm backups.
-- 2) Apply supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql
-- 3) Re-run sections 1 and 3 here: size_stocks present, cancel_order present,
--    audit columns 3/3, row counts unchanged, integrity checks still 0.
-- 4) Apply supabase/migrations/20261207000200_products_sku_unique.sql.
-- 5) Run supabase/verify/post_migration_verify.sql and require FAIL = 0.
-- 6) Perform one controlled cancellation and one sold-out size test.
