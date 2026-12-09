# Performance review — pagination, dashboard and reports

**Status:** analysis and proposal. **No view, RPC, index or migration was added
or applied.** The current client-side approach remains in place.

---

## 1. Current behaviour (as shipped)

| Screen | Query | Processing | Limitation |
| --- | --- | --- | --- |
| Dashboard | all orders (`orders` select), all products, two `head` counts | browser filters cancelled orders, sums revenue/units, builds 14-day/8-week/6-month series and top 5 | O(all orders) transfer and render-side work |
| Sales | all orders (25/page in the browser) | `filterOrders`, `paginate`, CSV from loaded rows | O(all orders) transfer; CSV of the whole filtered set |
| Reports | all orders, all products, all suppliers | browser aggregates sales, inventory, customers, suppliers | O(all orders) transfer; category/top-item loops over every line |
| Inventory/Products/Customers/Suppliers | full table select | browser filter/sort/page | O(table) transfer |
| Storefront | `products_public` all active products | browser filter/sort | O(catalogue); acceptable at 24 products |

Existing indexes relevant today:

- `orders (org_id, created_at desc)` — list and date sort
- `orders (customer_id)`, `orders (order_number)` unique, idempotency partial unique
- `order_items (order_id)`
- `inventory_movements (org_id, created_at desc)`, `(product_id, created_at desc)`
- `products (org_id)`, `(supplier_id)`, `(archived_at)`
- `profiles (org_id)`, `(role)`, `lower(email)`
- `product_reviews (product_id)`, `(customer_id)`, `(org_id)`, unique review-per-line

There is **no** index for `orders (org_id, status, created_at desc)` and no
partial catalogue index `products (org_id) where archived_at is null`.

**Do not treat these observations as a measured production profile.** The live
order volume is unknown; the only measured figures in this pass are 24 live
products and a successful 676 kB production build. Run the measurements in
section 6 before optimizing.

---

## 2. Practical improvements, in order

### Stage 1 — bound the data before it reaches the browser

**Sales server-side pagination**

- Query with `.range(from, to)` and `{ count: 'exact' }`; keep the existing
  stable sort `created_at desc, id desc`.
- Apply status/date filters in the query (`.eq`, `.gte`, `.lt`), not after
  loading. Search across name/email/phone/order number needs `.or(...)`; keep
  it server-side with an allowlist of columns and escape commas/wildcards.
- Display `count` for “showing X–Y of N”; export either the current filtered
  page or run a separate bounded export query. A browser CSV of 100k rows is
  not acceptable.
- Acceptance: changing page/filter issues one request of at most `pageSize`
  rows; total count matches a direct SQL count; a 10k-order fixture returns
  the first page in < 300 ms locally.

**Products / Inventory / Customers / Suppliers**

- Same `.range()` approach. Products can sort on `id`, `name`, `price`,
  `stock` with a stable tie-breaker. Supplier-name search needs a join or a
  denormalized `supplier_name`; decide before indexing.
- Customer search by email can use `profiles_email_idx`; order-derived guest
  customers may not have a profile row, so the current derived list may need a
  dedicated query/RPC. Document that before changing behaviour.

### Stage 2 — one dashboard aggregate

Replace four round trips (all orders + all products + 2 counts) with one
manager-gated RPC returning JSON:

```sql
-- PROPOSAL ONLY — not created, not applied.
-- public.get_dashboard_metrics(p_org_id uuid default null)
-- returns jsonb
-- security definer, set search_path = pg_catalog, public, pg_temp
-- 1) require auth.uid() and is_manager_of(coalesce(p_org_id, current_org()))
-- 2) one aggregate over orders (cancelled excluded for revenue/units/buyers)
--    with FILTER for today/week/month/all and status counts
-- 3) one aggregate over active products (counts, units, low/out)
-- 4) counts for customers and active suppliers
-- 5) recent 6 orders and top 5 items (order_items, not JSON) in the same call
```

Why an RPC rather than a view: it can enforce `is_manager_of` explicitly,
return one JSON document, and avoid exposing a new relation to `anon`. Grant
EXECUTE to `authenticated` only; the function itself rejects non-managers. Use
the database's timezone consistently (store UTC, bucket by the organization's
local day) and state it in the function comment.

Acceptance: one network request; numbers match `admin_logic_harness` fixtures
and a direct SQL reconciliation; `EXPLAIN (ANALYZE, BUFFERS)` shows index scans,
not a sequential scan of the whole order history for the period filters.

### Stage 3 — report queries

- Inventory: one products query (already small); aggregate retail value in SQL
  if the catalogue grows.
- Sales trend/category/top items: aggregate from `order_items` joined to the
  date-filtered orders, grouped by day/category/product; do not ship every line
  to the browser.
- Customer purchases: `group by lower(customer_email)` with `count`, `sum`,
  `max(created_at)`, excluding Cancelled; paginate.
- Supplier report: `products` grouped by `supplier_id`; left join suppliers.
- Enforce a maximum date range for exports (for example 12 months) and show
  the range in the file name.

### Stage 4 — indexes (review before applying)

Candidate indexes, with the cost stated:

```sql
-- PROPOSAL ONLY — not applied. Each adds write cost and disk.
create index concurrently if not exists orders_org_status_created_idx
  on public.orders (org_id, status, created_at desc);

create index concurrently if not exists products_org_active_idx
  on public.products (org_id)
  where archived_at is null;

-- Only if supplier-name search becomes server-side:
-- create index concurrently if not exists products_supplier_name_idx ...
```

`CONCURRENTLY` cannot run inside a transaction block; run each statement on its
own as the owner during a low-traffic window and check `pg_stat_progress_create_index`.
Do not add indexes speculatively: each one slows checkout/cancellation writes.

### Stage 5 — client hygiene

- Keep one in-flight request per screen; abort stale requests with an
  `AbortController` when filters change.
- Debounce search (200–300 ms); do not re-query on every keypress.
- Keep the current client-side paging as a fallback for small datasets; do not
  mix client and server paging in the same list.
- Memoize the derived dashboard snapshot (already done) and avoid recomputing
  charts on unrelated state changes.

---

## 3. Impact and risk

| Change | Benefit | Risk / cost | Approval needed |
| --- | --- | --- | --- |
| Server-side paging | bounded transfer, predictable memory | query/filter rewrite; search semantics must match current behavior | Code only, no DB change |
| Dashboard RPC | 4 requests → 1; less transfer | new privileged function; must enforce manager + org; timezone decisions | **Yes** (new DB object) |
| Report aggregates | less transfer; faster exports | SQL must match current displayed figures; date boundaries | **Yes** if new view/RPC |
| Indexes | faster filters/sorts | write amplification, lock during build | **Yes** |
| Abort/debounce | fewer stale responses | small UI timing change | No |

---

## 4. What not to do

- Do not add a `security definer` view exposing all orders to `anon`.
- Do not remove RLS to make aggregates easier.
- Do not precompute totals in a trigger without an audit/reconciliation plan.
- Do not switch to server-side pagination and leave the CSV exporting only the
  current page without saying so.
- Do not add indexes before measuring; the current dataset is small.

---

## 5. Rollback

- Client paging: revert the page/filter code; no data change.
- RPC/view: `drop function`/`drop view` after revoking grants; no table data
  touched. Keep the function definition in the migration history.
- Indexes: `drop index concurrently`; no row change.

---

## 6. Measurements to take before Stage 2

Run as the owner, read-only:

```sql
select count(*) from public.orders;
select count(*) from public.order_items;
select pg_size_pretty(pg_total_relation_size('public.orders')) as orders_size,
       pg_size_pretty(pg_total_relation_size('public.order_items')) as items_size;

explain (analyze, buffers)
select id, total_amount, status, created_at
  from public.orders
 where org_id = public.default_org()
   and status <> 'Cancelled'
   and created_at >= now() - interval '30 days';

explain (analyze, buffers)
select id, stock, archived_at
  from public.products
 where org_id = public.default_org() and archived_at is null;
```

Record the plan and timing in this file before changing anything. A speedup is
not claimed here because none was measured.
