-- ============================================================================
-- Oasis Clothing — READ-ONLY PREFLIGHT
--
-- Run this in the Supabase SQL editor BEFORE applying the migrations.
--
-- READ-ONLY: this script performs catalog SELECTs (pg_catalog,
-- information_schema, pg_policies) and data SELECTs (count(*) over public
-- tables, plus catalog inspection of their columns, policies and effective
-- table privileges). It contains no DDL, no DML, no GRANT, no REVOKE and no
-- configuration or session changes, so running it cannot modify data, schema,
-- privileges or settings.
--
-- The legacy public.order_item table is inspected because 0001 copies every
-- one of its rows into public.order_items (see checks 245-247); nothing is
-- moved, dropped or deleted.
--
-- Every row is a check with severity ok | warn | fail.
--
-- What "fail" means: do not run the migrations; send the failing rows back for
-- adjustment. "warn" means the migration will cope, but it is worth knowing.
--
-- Baseline captured 2026-11-27 (backups/2026-11-27T00-41-33-819Z, read-only
-- REST export):
--   products 24, orders 1, order_item 1, users 1, suppliers 0
-- Any current count below its baseline is reported as FAIL. The script never
-- inserts, updates or deletes a row to reconcile a difference.
-- ============================================================================

with checks as (
  select 10 as ord, 'server / role' as check_name, 'info' as severity,
         current_setting('server_version') || ' as ' || current_user as detail

  -- ---------------------------------------------------------------- products
  union all select 20, 'products.size_stocks type',
    case
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.products'::regclass and a.attname = 'size_stocks' and not a.attisdropped)
           in ('json', 'jsonb') then 'ok'
      else 'fail'
    end,
    coalesce(
      (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
        where a.attrelid = 'public.products'::regclass and a.attname = 'size_stocks' and not a.attisdropped),
      'column missing')

  union all select 30, 'products.id type / identity',
    case
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.products'::regclass and a.attname = 'id' and not a.attisdropped)
           in ('smallint', 'integer', 'bigint') then 'ok'
      else 'fail'
    end,
    coalesce(
      (select format_type(a.atttypid, a.atttypmod) || ' notnull=' || a.attnotnull::text
         from pg_attribute a
        where a.attrelid = 'public.products'::regclass and a.attname = 'id' and not a.attisdropped),
      'column missing')

  union all select 40, 'products.id sequence',
    case when pg_get_serial_sequence('public.products', 'id') is null then 'warn' else 'ok' end,
    coalesce(pg_get_serial_sequence('public.products', 'id'), 'no sequence: manager product inserts need an explicit id')

  union all select 45, 'products.id default / identity',
    case
      when not exists (select 1 from pg_attribute a
                        where a.attrelid = 'public.products'::regclass
                          and a.attname = 'id' and not a.attisdropped) then 'fail'
      when exists (select 1 from pg_attribute a
                    where a.attrelid = 'public.products'::regclass
                      and a.attname = 'id' and not a.attisdropped
                      and (a.attidentity in ('a', 'd')
                           or exists (select 1 from pg_attrdef d
                                       where d.adrelid = a.attrelid and d.adnum = a.attnum)))
      then 'ok' else 'warn' end,
    coalesce(
      (select 'identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
              || ' default='  || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
         from pg_attribute a
         left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'public.products'::regclass
          and a.attname = 'id' and not a.attisdropped),
      'column missing')

  union all select 50, 'products.supplier_id',
    case
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.products'::regclass and a.attname = 'supplier_id' and not a.attisdropped) is null then 'info'
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.products'::regclass and a.attname = 'supplier_id' and not a.attisdropped)
           in ('smallint', 'integer', 'bigint') then 'ok'
      else 'fail'
    end,
    coalesce(
      (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
        where a.attrelid = 'public.products'::regclass and a.attname = 'supplier_id' and not a.attisdropped),
      'absent (the migration adds it)')

  -- --------------------------------------------------------------- suppliers
  union all select 60, 'suppliers.supplier_id type / identity',
    case
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.suppliers'::regclass and a.attname = 'supplier_id' and not a.attisdropped)
           in ('smallint', 'integer', 'bigint') then 'ok'
      else 'fail'
    end,
    coalesce(
      (select format_type(a.atttypid, a.atttypmod) || ' identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
         from pg_attribute a
        where a.attrelid = 'public.suppliers'::regclass and a.attname = 'supplier_id' and not a.attisdropped),
      'column missing')

  -- An identity column (GENERATED ... AS IDENTITY) has no column_default: its
  -- value comes from the owned sequence reported by pg_get_serial_sequence()
  -- below. Only a column that is neither identity nor defaulted is a warning.
  union all select 70, 'suppliers.supplier_id default / identity',
    case
      when not exists (
        select 1 from pg_attribute a
         where a.attrelid = 'public.suppliers'::regclass
           and a.attname = 'supplier_id' and not a.attisdropped
      ) then 'fail'
      when exists (
        select 1 from pg_attribute a
         where a.attrelid = 'public.suppliers'::regclass
           and a.attname = 'supplier_id' and not a.attisdropped
           and (
             a.attidentity in ('a', 'd')
             or exists (
               select 1 from pg_attrdef d
                where d.adrelid = a.attrelid
                  and d.adnum   = a.attnum
             )
           )
      ) then 'ok'
      else 'warn'
    end,
    coalesce(
      (select 'identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
              || ' default='  || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
         from pg_attribute a
         left join pg_attrdef d
           on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'public.suppliers'::regclass
          and a.attname = 'supplier_id' and not a.attisdropped),
      'column missing')

  union all select 80, 'suppliers.supplier_id sequence',
    case when pg_get_serial_sequence('public.suppliers', 'supplier_id') is null then 'warn' else 'ok' end,
    coalesce(pg_get_serial_sequence('public.suppliers', 'supplier_id'), 'no sequence found')

  -- products.supplier_id references suppliers.supplier_id, which therefore needs
  -- a single-column PRIMARY KEY or UNIQUE constraint.
  union all select 65, 'suppliers.supplier_id unique / primary key',
    case when exists (
      select 1 from pg_constraint c
       where c.conrelid = 'public.suppliers'::regclass
         and c.contype in ('p', 'u')
         and c.conkey = array[(select a.attnum from pg_attribute a
                                where a.attrelid = 'public.suppliers'::regclass
                                  and a.attname = 'supplier_id' and not a.attisdropped)]::int2[]
    ) then 'ok' else 'fail' end,
    'required as the target of products.supplier_id'

  -- ------------------------------------------------------------------ orders
  union all select 90, 'orders.id type',
    case
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.orders'::regclass and a.attname = 'id' and not a.attisdropped)
           in ('smallint', 'integer', 'bigint') then 'ok'
      else 'fail'
    end,
    coalesce((select format_type(a.atttypid, a.atttypmod) from pg_attribute a
               where a.attrelid = 'public.orders'::regclass and a.attname = 'id' and not a.attisdropped),
             'column missing')

  union all select 100, 'orders.order_number exists',
    case when exists (select 1 from pg_attribute
                       where attrelid = 'public.orders'::regclass
                         and attname = 'order_number' and not attisdropped)
         then 'ok' else 'info' end,
    'added by 0001; existing rows are backfilled as ORD-#####'

  union all select 95, 'orders.id default / identity',
    case
      when not exists (select 1 from pg_attribute a
                        where a.attrelid = 'public.orders'::regclass
                          and a.attname = 'id' and not a.attisdropped) then 'fail'
      when exists (select 1 from pg_attribute a
                    where a.attrelid = 'public.orders'::regclass
                      and a.attname = 'id' and not a.attisdropped
                      and (a.attidentity in ('a', 'd')
                           or exists (select 1 from pg_attrdef d
                                       where d.adrelid = a.attrelid and d.adnum = a.attnum)))
      then 'ok' else 'warn' end,
    coalesce(
      (select 'identity=' || coalesce(nullif(a.attidentity::text, ''), '-')
              || ' default='  || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
         from pg_attribute a
         left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
        where a.attrelid = 'public.orders'::regclass
          and a.attname = 'id' and not a.attisdropped),
      'column missing')

  union all select 110, 'orders has idempotency_key',
    case when exists (select 1 from pg_attribute a
                       where a.attrelid = 'public.orders'::regclass and a.attname = 'idempotency_key' and not a.attisdropped)
         then 'ok' else 'info' end,
    'migration 0001 adds it'

  -- This is the exposure 0003 is here to remove. It is a WARNING, not a blocker:
  -- failing preflight on the condition the migration fixes would stop the fix
  -- from being applied. Verify row 58 proves the revoke afterwards.
  union all select 117, 'legacy users.password_hash exposure',
    case when has_table_privilege('anon', 'public.users', 'SELECT')
           or has_table_privilege('authenticated', 'public.users', 'SELECT') then 'warn'
         else 'ok' end,
    (select count(*)::text from public.users where password_hash is not null)
    || ' password_hash value(s) exist; 0003 revokes all API access (expected warning before migration), purge them separately with owner approval'

  -- place_order() stores the buyer in customer_id and never writes the legacy
  -- integer user_id, so that column must accept NULL or guest checkout fails.
  union all select 118, 'orders.user_id nullable (guest checkout)',
    case when not exists (select 1 from pg_attribute a
                           where a.attrelid = 'public.orders'::regclass
                             and a.attname = 'user_id' and not a.attisdropped and a.attnotnull)
         then 'ok' else 'warn' end,
    'a NOT NULL user_id would reject guest orders; 0001 relaxes it'

  -- ------------------------------------------------------- data to preserve
  -- Baseline counts from the captured backup. A decrease is a FAIL and is
  -- never repaired by this script.
  union all select 120, 'row count: products >= 24',
    case when (select count(*) from public.products) < 24 then 'fail' else 'ok' end,
    'baseline 24, current ' || (select count(*)::text from public.products)

  union all select 121, 'row count: orders >= 1',
    case when (select count(*) from public.orders) < 1 then 'fail' else 'ok' end,
    'baseline 1, current ' || (select count(*)::text from public.orders)

  union all select 122, 'row count: order_item >= 1',
    case when (select count(*) from public.order_item) < 1 then 'fail' else 'ok' end,
    'baseline 1, current ' || (select count(*)::text from public.order_item)

  union all select 123, 'row count: users >= 1',
    case when (select count(*) from public.users) < 1 then 'fail' else 'ok' end,
    'baseline 1, current ' || (select count(*)::text from public.users)

  -- Baseline is zero, so a decrease is impossible: this row only reports the
  -- current count. Any supplier added later is an increase and is fine.
  union all select 124, 'row count: suppliers (informational)',
    'info',
    'baseline 0, current ' || (select count(*)::text from public.suppliers)

  union all select 125, 'no table below its baseline',
    case when (select count(*) from public.products)  < 24
           or (select count(*) from public.orders)    < 1
           or (select count(*) from public.order_item) < 1
           or (select count(*) from public.users)     < 1 then 'fail' else 'ok' end,
    'baselines: products 24, orders 1, order_item 1, users 1, suppliers 0'

  union all select 130, 'products with NULL stock',
    case when (select count(*) from public.products where stock is null) = 0 then 'ok' else 'warn' end,
    (select count(*)::text from public.products where stock is null) || ' rows; checkout treats NULL as 0'

  union all select 140, 'products with NULL size_stocks',
    'info',
    (select count(*)::text from public.products where size_stocks is null) || ' rows keep per-size stock unset'

  -- ------------------------------------------------------------ rls / grants
  union all select 150, 'tables without RLS',
    case when count(*) = 0 then 'ok' else 'warn' end,
    coalesce(string_agg(c.relname, ', '), 'all public tables have RLS enabled')
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity

  union all select 160, 'authenticated can UPDATE orders',
    case when has_table_privilege('authenticated', 'public.orders', 'UPDATE') then 'warn' else 'ok' end,
    'expected to become false after 0003 (status changes go through set_order_status)'

  union all select 170, 'anon can UPDATE orders',
    case when has_table_privilege('anon', 'public.orders', 'UPDATE') then 'warn' else 'ok' end,
    'expected true today (Supabase default grant); 0003 revokes it'

  union all select 180, 'existing place_order signature',
    'info',
    coalesce((select string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
                from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.proname = 'place_order'),
             'none')

  union all select 190, 'existing security-definer functions in public',
    'info',
    coalesce((select string_agg(p.proname, ', ' order by p.proname)
                from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = 'public' and p.prosecdef),
             'none')

  union all select 200, 'default privileges in schema public',
    'info',
    coalesce((select string_agg(
                       format('%s by %s -> %s',
                              d.defaclobjtype,
                              coalesce((select rl.rolname from pg_roles rl where rl.oid = d.defaclrole), 'role#' || d.defaclrole::text),
                              d.defaclacl::text),
                       ' | ' order by coalesce((select rl.rolname from pg_roles rl where rl.oid = d.defaclrole), '-'),
                                    d.defaclobjtype)
                from pg_default_acl d
                join pg_namespace n on n.oid = d.defaclnamespace
               where n.nspname = 'public'),
             'no custom default ACLs')

  union all select 210, 'api roles present',
    case when (select count(*) from pg_roles where rolname in ('anon', 'authenticated')) = 2 then 'ok' else 'fail' end,
    (select string_agg(rolname, ', ') from pg_roles where rolname in ('anon', 'authenticated', 'service_role'))

  -- ----------------------------------------------------------------- storage
  union all select 220, 'avatars bucket',
    case
      when not exists (select 1 from storage.buckets where id = 'avatars') then 'info'
      when (select public from storage.buckets where id = 'avatars') then 'warn'
      else 'ok'
    end,
    coalesce((select 'public=' || public::text from storage.buckets where id = 'avatars'),
             'missing: 0004 creates it as a private bucket')

  -- 0004 builds its policies from whichever ownership column exists. Report the
  -- real shape first: `owner` is uuid and deprecated, `owner_id` is text and is
  -- what the Storage API fills today. If neither exists, 0004 aborts by design.
  union all select 221, 'storage.objects ownership columns',
    case
      when exists (select 1 from pg_attribute a
                    where a.attrelid = to_regclass('storage.objects')
                      and a.attname = 'owner_id' and not a.attisdropped) then 'ok'
      when exists (select 1 from pg_attribute a
                    where a.attrelid = to_regclass('storage.objects')
                      and a.attname = 'owner' and not a.attisdropped) then 'warn'
      else 'fail'
    end,
    coalesce((select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attname)
                from pg_attribute a
               where a.attrelid = to_regclass('storage.objects')
                 and a.attname in ('owner', 'owner_id')
                 and not a.attisdropped),
             'storage.objects not visible') ||
    ' -> 0004 compares the text-cast ownership column with auth.uid()::text'

  -- 0004 removes every policy that can reach the avatars bucket — including
  -- the live project's "Allow public avatar uploads" — before it recreates the
  -- four owner-only policies. This read-only row shows what is there today, so
  -- the legacy policy is visible BEFORE the migration, not only afterwards.
  union all select 222, 'storage policies that can reach the avatars bucket',
    case when count(*) = 0 then 'ok'
         when bool_or(exists (select 1 from unnest(p.roles) r
                               where r::text in ('anon', 'public'))) then 'warn'
         else 'info' end,
    coalesce(string_agg(p.policyname || ' [' || p.cmd || ' to '
                        || array_to_string(p.roles, ',') || ']', '; ' order by p.policyname),
             'none; 0004 creates the four owner-only policies')
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and (
          p.policyname ilike '%avatar%'
          or coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
          or (
               p.permissive = 'PERMISSIVE'
               and exists (select 1 from unnest(p.roles) r
                            where r::text in ('anon', 'public'))
               and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
             )
         )

  -- Which buckets does each storage policy actually reach? This is the read-only
  -- answer to "what else does the avatars policy touch": a policy with no
  -- bucket_id filter applies to EVERY bucket, so removing it would also remove
  -- access to product-images unless it is replaced. 0004 does exactly that: one
  -- bucket-scoped copy per other bucket, then the bucket-wide original is
  -- dropped. Nothing here changes anything.
  union all select 223, 'storage policy reach (buckets each policy affects)',
    'info',
    coalesce(string_agg(
      p.policyname || ' [' || p.cmd || ' to ' || array_to_string(p.roles, ',') || '] -> '
      || case
           when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
             then 'EVERY bucket (no bucket_id filter)'
           when coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%avatars%'
             then 'includes the avatars bucket'
           else 'other buckets only'
         end
      || ': ' || coalesce(
           (select string_agg(b.id, ', ' order by b.id)
              from storage.buckets b
             where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%' || b.id || '%'),
           'no bucket id named in the condition'),
      ' | ' order by p.policyname), 'no storage policies visible')
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'

  -- These are the policies 0004 re-scopes instead of deleting, so the buckets
  -- they serve today keep their access. Review the list: the access is
  -- preserved verbatim (command, roles and condition), only the bucket filter
  -- is added.
  union all select 224, 'bucket-wide policies 0004 re-scopes per bucket',
    case when count(*) = 0 then 'ok' else 'warn' end,
    coalesce(string_agg(p.policyname || ' [' || p.cmd || ' to '
                        || array_to_string(p.roles, ',') || ']', '; ' order by p.policyname),
             'none: every storage policy is already bucket-scoped')
    || ' -> 0004 creates one bucket-scoped copy per other bucket, then drops the original'
    from pg_policies p
   where p.schemaname = 'storage' and p.tablename = 'objects'
     and p.permissive = 'PERMISSIVE'
     and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%bucket_id%'
     and coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') not ilike '%avatars%'

  -- --------------------------------------------------------- orders_guard
  -- public.orders_guard() (0002) compares every column listed below on UPDATE
  -- and also forces new.id := old.id, so a missing legacy column would make the
  -- trigger fail at runtime. These eight are legacy columns: they must already
  -- exist before the migration runs.
  union all select 230, 'orders legacy columns used by orders_guard',
    case when count(*) = 8 then 'ok' else 'fail' end,
    count(*)::text || '/8 present: ' || coalesce(string_agg(attname, ', ' order by attname), 'none')
    from pg_attribute
   where attrelid = 'public.orders'::regclass
     and not attisdropped and attnum > 0
     and attname in ('id', 'customer_name', 'customer_email', 'phone',
                     'address', 'payment_method', 'total_amount', 'items')

  -- orders_guard uses IS DISTINCT FROM on orders.items, which has no equality
  -- operator for json, so 0001 converts it to jsonb. It must already be
  -- json/jsonb to be convertible.
  union all select 235, 'orders.items type (compared by orders_guard)',
    case
      when (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
             where a.attrelid = 'public.orders'::regclass and a.attname = 'items' and not a.attisdropped)
           in ('json', 'jsonb') then 'ok'
      else 'fail'
    end,
    coalesce(
      (select format_type(a.atttypid, a.atttypmod) from pg_attribute a
        where a.attrelid = 'public.orders'::regclass and a.attname = 'items' and not a.attisdropped),
      'column missing')

  -- orders_guard also compares org_id, customer_id and order_number. These are
  -- added by 0001, so their absence on a legacy database is expected.
  union all select 240, 'orders columns added by 0001 and used by orders_guard',
    'info',
    count(*)::text || '/3 present: ' || coalesce(string_agg(attname, ', ' order by attname), 'none (0001 adds them)')
    from pg_attribute
   where attrelid = 'public.orders'::regclass
     and not attisdropped and attnum > 0
     and attname in ('org_id', 'customer_id', 'order_number')

  -- ------------------------------------------------------- legacy order_item
  -- 0001 copies every public.order_item row into public.order_items. The
  -- source rows stay where they are; these checks confirm that the columns and
  -- types the copy reads are present, and that each row has a parent order (a
  -- row without one cannot satisfy the order_items foreign key, so it is left
  -- untouched in order_item and reported here instead of being dropped).
  union all select 245, 'legacy order_item columns for the copy',
    case when count(*) = 6 then 'ok' else 'fail' end,
    count(*)::text || '/6 present: '
    || coalesce(string_agg(attname || ':' || format_type(atttypid, atttypmod), ', ' order by attname), 'none')
    from pg_attribute
   where attrelid = 'public.order_item'::regclass
     and not attisdropped and attnum > 0
     and attname in ('order_item_id', 'order_id', 'product_id', 'quantity', 'unit_price', 'created_at')

  union all select 246, 'legacy order_item numeric types',
    case
      when (select count(*) from pg_attribute a
             where a.attrelid = 'public.order_item'::regclass and not a.attisdropped
               and a.attname in ('order_item_id', 'order_id', 'quantity', 'unit_price')
               and a.atttypid in ('smallint'::regtype, 'integer'::regtype,
                                  'bigint'::regtype, 'numeric'::regtype)) = 4
       and not exists (
         select 1 from pg_attribute a
          where a.attrelid = 'public.order_item'::regclass and not a.attisdropped
            and a.attname = 'product_id'
            and a.atttypid not in ('smallint'::regtype, 'integer'::regtype, 'bigint'::regtype))
      then 'ok' else 'fail'
    end,
    'order_item_id/order_id/quantity/unit_price must be integer or numeric; product_id must be integer'

  union all select 247, 'legacy order_item rows with a parent order',
    case when (select count(*) from public.order_item oi
                where not exists (select 1 from public.orders o where o.id = oi.order_id)) = 0
         then 'ok' else 'warn' end,
    (select count(*)::text from public.order_item) || ' legacy rows, '
    || (select count(*)::text from public.order_item oi
         where not exists (select 1 from public.orders o where o.id = oi.order_id))
    || ' without a parent order (kept in order_item, reported, never deleted)'

  -- 0001 copies quantity, unit_price and created_at VERBATIM into order_items,
  -- whose constraints are quantity > 0, unit_price >= 0, created_at NOT NULL.
  -- Any row that violates them makes 0001 abort instead of clamping the value,
  -- so the problem is reported here first.
  union all select 248, 'legacy order_item values fit target constraints',
    case when (select count(*) from public.order_item
                where quantity is null or quantity <= 0
                   or unit_price is null or unit_price < 0
                   or created_at is null) = 0
         then 'ok' else 'fail' end,
    (select count(*)::text from public.order_item where quantity is null or quantity <= 0)
    || ' with quantity NULL/<=0, '
    || (select count(*)::text from public.order_item where unit_price is null or unit_price < 0)
    || ' with unit_price NULL/<0, '
    || (select count(*)::text from public.order_item where created_at is null)
    || ' with created_at NULL (0001 aborts rather than clamping)'

  -- When the product behind a legacy line no longer exists, 0001 stores
  -- order_items.product_id as NULL (FK is ON DELETE SET NULL) and a fallback
  -- name, because order_items.name is NOT NULL. The source row is untouched.
  union all select 249, 'legacy order_item product references still exist',
    case when (select count(*) from public.order_item oi
                where oi.product_id is not null
                  and not exists (select 1 from public.products p where p.id = oi.product_id)) = 0
         then 'ok' else 'warn' end,
    (select count(*)::text from public.order_item oi
      where oi.product_id is not null
        and not exists (select 1 from public.products p where p.id = oi.product_id))
    || ' legacy row(s) point at a deleted product; the copy stores product_id NULL and a fallback name'

  -- ------------------------------------------------- policies / privileges
  -- Current effective privileges for the roles the API uses, on the five
  -- tables the migrations touch. S=select I=insert U=update D=delete, -=none.
  -- Read-only: has_table_privilege() only reports what is already granted.
  union all select 260 + t.ord, 'privileges: ' || t.name,
    case when to_regclass('public.' || t.name) is null then 'fail' else 'info' end,
    case when to_regclass('public.' || t.name) is null then 'table missing'
         else format('anon=%s authenticated=%s (S=select I=insert U=update D=delete, -=none)',
           coalesce(nullif(concat_ws('',
             case when has_table_privilege('anon', 'public.' || t.name, 'SELECT') then 'S' end,
             case when has_table_privilege('anon', 'public.' || t.name, 'INSERT') then 'I' end,
             case when has_table_privilege('anon', 'public.' || t.name, 'UPDATE') then 'U' end,
             case when has_table_privilege('anon', 'public.' || t.name, 'DELETE') then 'D' end), ''), '-'),
           coalesce(nullif(concat_ws('',
             case when has_table_privilege('authenticated', 'public.' || t.name, 'SELECT') then 'S' end,
             case when has_table_privilege('authenticated', 'public.' || t.name, 'INSERT') then 'I' end,
             case when has_table_privilege('authenticated', 'public.' || t.name, 'UPDATE') then 'U' end,
             case when has_table_privilege('authenticated', 'public.' || t.name, 'DELETE') then 'D' end), ''), '-'))
    end
    from (values (1, 'products'), (2, 'suppliers'), (3, 'orders'),
                 (4, 'order_item'), (5, 'users')) as t(ord, name)

  union all select 270, 'existing RLS policies',
    'info',
    coalesce((select string_agg(p.tablename || '.' || p.policyname
                                 || ' [' || p.cmd || ' to ' || array_to_string(p.roles, ',') || ']',
                                '; ' order by p.tablename, p.policyname)
                from pg_policies p
               where p.schemaname = 'public'
                 and p.tablename in ('products', 'suppliers', 'orders', 'order_item', 'users')),
             'none: 0003 creates the policies')

  union all select 275, 'RLS currently enabled on the five tables',
    'info',
    (select count(*)::text from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and c.relname in ('products', 'suppliers', 'orders', 'order_item', 'users')
        and c.relrowsecurity)
    || '/5 enabled (0003 enables the rest)'
)
select ord, check_name, severity, detail
  from checks
 order by ord;
