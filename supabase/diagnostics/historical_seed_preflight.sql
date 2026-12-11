-- ============================================================================
-- Oasis Clothing — READ-ONLY preflight for the 2024–2026 historical seed.
--
-- Run this before generating or importing any historical row.
-- It reports what the seed depends on. It changes nothing: no DDL, no DML,
-- no GRANT, no REVOKE, no sequence change, no policy change.
--
-- Every row is section + check + severity (ok | warn | fail) + detail.
-- A "fail" means: stop. The seed would break a constraint or leave the data
-- inconsistent.
-- ============================================================================

with checks as (

  -- ------------------------------------------------------------------ 10 shape
  select 10 as ord, 'tables and views present' as check_name, 'info' as severity,
         coalesce(string_agg(t.name, ', ' order by t.name), 'none') as detail
    from (values ('organizations'), ('profiles'), ('products'), ('products_public'),
                 ('suppliers'), ('orders'), ('order_items'), ('inventory_movements'),
                 ('product_reviews'), ('order_tracking_attempts')) t(name)
   where to_regclass('public.' || t.name) is not null

  union all select 11, 'objects missing that the seed needs',
    case when count(*) = 0 then 'ok' else 'fail' end,
    coalesce(string_agg(t.name, ', ' order by t.name), 'none missing')
    from (values ('organizations'), ('products'), ('orders'), ('order_items'),
                 ('inventory_movements')) t(name)
   where to_regclass('public.' || t.name) is null

  -- The three cancellation columns arrive with 20261207000100. Without them a
  -- seeded cancellation has a status but no audit trail.
  union all select 12, 'orders cancellation audit columns',
    case when count(*) = 3 then 'ok' else 'warn' end,
    count(*)::text || '/3 present: '
    || coalesce(string_agg(a.attname, ', ' order by a.attname), 'none')
    from pg_attribute a
   where a.attrelid = 'public.orders'::regclass
     and not a.attisdropped and a.attnum > 0
     and a.attname in ('cancelled_at', 'cancelled_by', 'cancellation_reason')

  union all select 13, 'orders.received_at exists (reviews migration)',
    case when exists (select 1 from pg_attribute a
                       where a.attrelid = 'public.orders'::regclass
                         and a.attname = 'received_at' and not a.attisdropped)
         then 'ok' else 'warn' end,
    'set for completed historical orders only'

  union all select 14, 'products.size_stocks type',
    coalesce((select format_type(a.atttypid, a.atttypmod) from pg_attribute a
               where a.attrelid = 'public.products'::regclass
                 and a.attname = 'size_stocks' and not a.attisdropped), 'missing'),
    'expected jsonb'

  -- -------------------------------------------------------------- 20 contents
  union all select 20, 'row counts (baseline for the seed)',
    'info',
    'products ' || (select count(*) from public.products)
    || ', orders ' || (select count(*) from public.orders)
    || ', order_items ' || (select count(*) from public.order_items)
    || ', inventory_movements ' || (select count(*) from public.inventory_movements)
    || ', profiles ' || (select count(*) from public.profiles)
    || ', suppliers ' || (select count(*) from public.suppliers)
    || ', product_reviews ' || (select count(*) from public.product_reviews)

  union all select 21, 'orders that are not simulated (real history to preserve)',
    'info',
    (select count(*)::text from public.orders where order_number not like 'HIST-%')
    || ' real order(s); max id ' || coalesce((select max(id)::text from public.orders), 'none')

  -- pg_sequences, not public.<table>_id_seq: the live sequence name is a
  -- migration detail, and a hard reference would abort this whole script if it
  -- differs. A missing sequence is reported as 'no sequence'.
  union all select 22, 'sequence position (must stay above max id)',
    'info',
    coalesce((select string_agg(t.name || ' last_value=' || coalesce(s.last_value::text, 'none'), ', '
                                order by t.name)
                from (values ('products'), ('orders'), ('order_items')) t(name)
                left join pg_sequences s
                  on s.schemaname = 'public'
                 and s.sequencename = t.name || '_id_seq'), 'none')

  union all select 23, 'orders status values in use',
    'info',
    coalesce((select string_agg(status || ' (' || n || ')', ', ' order by status)
                from (select status, count(*) as n from public.orders group by status) s),
             'no orders')

  -- ---------------------------------------------------- 30 constraints / rules
  union all select 30, 'orders.order_number unique index',
    case when exists (select 1 from pg_index i
                       join pg_class c on c.oid = i.indexrelid
                      where i.indrelid = 'public.orders'::regclass
                        and i.indisunique and c.relname = 'orders_number_uidx')
         then 'ok' else 'fail' end,
    'the HIST- prefix must be unique'

  union all select 31, 'orders idempotency unique index (partial)',
    case when exists (select 1 from pg_index i
                       join pg_class c on c.oid = i.indexrelid
                      where i.indrelid = 'public.orders'::regclass
                        and i.indisunique and c.relname = 'orders_idempotency_uidx')
         then 'ok' else 'info' end,
    'NULL keys do not collide; the seed uses NULL'

  union all select 32, 'foreign keys on the seed tables',
    'info',
    coalesce(string_agg(format('%s.%s -> %s (%s)',
             c.conrelid::regclass, a.attname,
             c.confrelid::regclass, c.confdeltype), '; ' order by c.conrelid::regclass::text, a.attname),
             'none')
    from pg_constraint c
    join lateral unnest(c.conkey) with ordinality k(attnum, i) on true
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
   where c.contype = 'f'
     and c.conrelid in ('public.orders'::regclass, 'public.order_items'::regclass,
                        'public.inventory_movements'::regclass, 'public.products'::regclass,
                        'public.profiles'::regclass)
     and k.i = 1

  union all select 33, 'CHECK constraints on the seed tables',
    'info',
    coalesce(string_agg(c.conrelid::regclass || ': ' || pg_get_constraintdef(c.oid), '; '),
             'none')
    from pg_constraint c
   where c.contype = 'c'
     and c.conrelid in ('public.orders'::regclass, 'public.order_items'::regclass,
                        'public.inventory_movements'::regclass, 'public.products'::regclass)

  -- The app writes four statuses. A narrower live CHECK would reject a seeded
  -- cancellation or completion.
  union all select 34, 'orders.status CHECK (live)',
    'info',
    coalesce((select string_agg(pg_get_constraintdef(c.oid), '; ')
                from pg_constraint c
               where c.conrelid = 'public.orders'::regclass
                 and c.contype = 'c'
                 and pg_get_constraintdef(c.oid) ilike '%status%'),
             'no status CHECK; the app allows Pending, Processing, Completed, Cancelled')

  -- -------------------------------------------------------- 40 data integrity
  union all select 40, 'product ids available to the seed',
    'info',
    (select count(*)::text from public.products) || ' products: ids '
    || coalesce((select string_agg(id::text, ',' order by id) from public.products), 'none')

  union all select 41, 'product ids referenced by existing lines',
    'info',
    coalesce((select string_agg(distinct oi.product_id::text, ',' order by oi.product_id::text)
                from public.order_items oi where oi.product_id is not null), 'none')

  union all select 42, 'stock vs ledger (today, before seeding)',
    'info',
    coalesce((select string_agg(p.id || ': stock ' || p.stock || ', ledger ' || l.total, '; '
                                order by p.id)
                from public.products p
                left join (select product_id, sum(delta) as total
                             from public.inventory_movements group by product_id) l
                  on l.product_id = p.id), 'none')

  union all select 43, 'orphan order lines (must be 0)',
    case when (select count(*) from public.order_items oi
                where not exists (select 1 from public.orders o where o.id = oi.order_id)) = 0
         then 'ok' else 'fail' end,
    (select count(*)::text from public.order_items oi
      where not exists (select 1 from public.orders o where o.id = oi.order_id))
    || ' line(s) without a parent order'

  union all select 44, 'order lines pointing at a missing product (allowed, must be known)',
    'info',
    (select count(*)::text from public.order_items oi
      where oi.product_id is not null
        and not exists (select 1 from public.products p where p.id = oi.product_id))
    || ' line(s) with product_id NULL or missing product'

  -- A real order whose total or snapshot disagrees with its lines proves the
  -- app has two sources of truth. The seed must keep both in step.
  union all select 45, 'real orders: total vs line sum',
    coalesce((select string_agg(o.id || ': total ' || o.total_amount || ', lines ' || coalesce(s.line_total, 0), '; '
                                order by o.id)
                from public.orders o
                left join (select order_id, sum(quantity * unit_price) as line_total
                             from public.order_items group by order_id) s
                  on s.order_id = o.id
               where o.order_number not like 'HIST-%'
                 and o.total_amount is distinct from coalesce(s.line_total, 0)), 'all agree'),
    'informational for existing rows; the seed must agree exactly'

  union all select 46, 'clients with a profile (valid customer_id targets)',
    'info',
    (select count(*)::text from public.profiles) || ' profile(s); guest orders use customer_id NULL'

  -- --------------------------------------------------------------- 50 safety
  union all select 50, 'anon can read orders (seeded PII would be public)',
    case when has_table_privilege('anon', 'public.orders', 'SELECT')
           or has_table_privilege('anon', 'public.order_items', 'SELECT')
         then 'warn' else 'ok' end,
    'fix the anon read exposure before seeding customer-like rows'

  union all select 51, 'RLS and policies on the seed tables',
    'info',
    coalesce((select string_agg(p.tablename || '.' || p.policyname
                                 || ' [' || p.cmd || ' to ' || array_to_string(p.roles, ',') || ']',
                               '; ' order by p.tablename, p.policyname)
                from pg_policies p
               where p.schemaname = 'public'
                 and p.tablename in ('orders', 'order_items', 'inventory_movements')), 'none')

  union all select 52, 'INSERT grants (browser cannot seed; owner SQL can)',
    'info',
    format('anon orders I=%s U=%s, authenticated orders I=%s U=%s; seed runs as owner',
           has_table_privilege('anon', 'public.orders', 'INSERT'),
           has_table_privilege('anon', 'public.orders', 'UPDATE'),
           has_table_privilege('authenticated', 'public.orders', 'INSERT'),
           has_table_privilege('authenticated', 'public.orders', 'UPDATE'))

  union all select 53, 'triggers that fire on the seed tables',
    'info',
    coalesce((select string_agg(t.tgrelid::regclass || '.' || t.tgname, '; '
                                order by t.tgrelid::regclass::text, t.tgname)
                from pg_trigger t
               where not t.tgisinternal
                 and t.tgrelid in ('public.orders'::regclass, 'public.order_items'::regclass,
                                   'public.inventory_movements'::regclass,
                                   'public.products'::regclass)), 'none')

  union all select 54, 'orders_guard blocks UPDATE, not INSERT',
    'info',
    'customer details, totals, items, org and order_number are immutable on UPDATE; '
    || 'a backdated INSERT with correct values is accepted'

  union all select 55, 'existing HIST- rows (a previous partial seed)',
    case when (select count(*) from public.orders where order_number like 'HIST-%') = 0
         then 'ok' else 'warn' end,
    (select count(*)::text from public.orders where order_number like 'HIST-%')
    || ' simulated order(s) already present; roll them back before re-seeding'
)
select ord, check_name, severity, detail
  from checks
 order by ord;
