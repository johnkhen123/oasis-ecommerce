# Oasis Clothing — Historical dataset audit and seeding plan

**Project:** `wmqyhtncfrwbetdhhzsb.supabase.co`
**Date:** 10 December 2026
**Scope:** read-only audit of every object a 2024–2026 sales history would touch.
**Target:** about 5,000 primary records, subject to the real structure.

**Nothing was changed.** No row, table, column, policy, grant, function or bucket was
created, altered or deleted. No seed data was generated. This report and
`supabase/diagnostics/historical_seed_preflight.sql` are new files only.

---

## 0. Evidence and limits

| Claim | Evidence |
| --- | --- |
| Columns, keys, constraints, triggers, functions | Applied migrations in `supabase/migrations`, read in full |
| Which tables the app uses | Every `.from()` / `.rpc()` call in `src/`, plus the screen that makes it |
| Live row counts, ids, prices, stock, movement reasons | Read-only PostgREST `GET` with the project anon key on 10 Dec 2026 |
| RLS, policies, grants, exact column types live | Not readable with the anon key. `historical_seed_preflight.sql` returns them; the owner runs it |
| Whether migration `20261207000100` ran | **No.** `orders.cancelled_at` answers `42703`. `20261207000200` is unknown |

Live counts on 10 Dec 2026: `products` 24 (ids 1–25, gaps at 6 and 7), `orders` 5 (ids 12–14),
`order_items` 6, `inventory_movements` 5 (all `sale`), `order_item` 0, `users` 1,
`product_reviews` 1, `suppliers` 0, `organizations` 1. `received_at` exists (`200`).
Prices 220.00–1250.00 PHP. Stock 25–112 units.

**One open risk:** the anon key currently reads `orders`, `order_items`, `products` and
`inventory_movements` (see `SECURITY_REVIEW_2026-12-10.md`). Any customer-like data added now
is public. Fix that before seeding.

---

## 1. Tables and columns that matter

### 1.1 `products` — product master and stock position

`id` bigint PK, `name` text, `category` text (comma list, e.g. `Outerwear, Men`), `size` text,
`color` text, `price` numeric(12,2), `stock` integer, `status` text
(`In Stock` / `Low Stock` / `Out of Stock`), `image_url` text, `size_stocks` jsonb
(`{"S":5,"M":2}`), `org_id` uuid NOT NULL, `supplier_id` integer, `sku` text,
`description` text, `cost_price` numeric(12,2), `archived_at` timestamptz, `created_at`,
`updated_at`.

The storefront sees only `products_public`: 9 columns, no `size_stocks` live (the column arrives
with the unapplied `20261207000100`).

### 1.2 `orders` — order header plus JSON line snapshot

`id` bigint PK, `org_id` uuid NOT NULL, `customer_id` uuid NULL → `profiles.id`,
`customer_name`, `customer_email`, `phone`, `address`, `payment_method` (`COD` default),
`items` jsonb (line snapshot), `total_amount` numeric(12,2), `status` text,
`order_number` text UNIQUE, `notes`, `idempotency_key`, `user_id` (legacy integer),
`received_at` timestamptz, `created_at`, `updated_at`. `cancelled_at`, `cancelled_by`,
`cancellation_reason` **do not exist live**.

### 1.3 `order_items` — relational lines

`id` bigint PK, `order_id` bigint NOT NULL → `orders.id` ON DELETE CASCADE,
`product_id` bigint NULL → `products.id` ON DELETE SET NULL, `name` text NOT NULL,
`size`, `color`, `quantity` integer CHECK > 0, `unit_price` numeric(12,2) CHECK >= 0,
`created_at`, `legacy_order_item_id` bigint (unique when not null).

### 1.4 `inventory_movements` — append-only stock ledger

`id` bigint PK, `org_id` NOT NULL, `product_id` NOT NULL → `products.id` ON DELETE CASCADE,
`size`, `delta` integer NOT NULL, `reason` CHECK in
(`restock`, `sale`, `adjustment`, `return`, `initial`), `note`, `created_by`, `created_at`.

### 1.5 `profiles` — customer identity

`id` uuid PK → `auth.users.id` ON DELETE CASCADE, `org_id`, `email`, `full_name`, `phone`,
`address`, `avatar_url`, `role` CHECK (`manager`, `staff`, `customer`), timestamps.
**A profile row cannot exist without an `auth.users` row.**

### 1.6 Other objects

`organizations` (1 row, `oasis-clothing`), `suppliers` (0 rows; `supplier_id` integer PK),
`product_reviews` (1 row; needs a real buyer, order and order line), `order_tracking_attempts`
(internal, deny-all), `users` and `order_item` (frozen legacy archives). Views:
`products_public`, `product_reviews_public`, `product_ratings_public`.

---

## 2. Keys, constraints and relationships

| Child → parent | On delete | Effect on seeding |
| --- | --- | --- |
| `profiles.id` → `auth.users.id` | CASCADE | Cannot create a simulated customer without an Auth user |
| `profiles.org_id` → `organizations.id` | SET NULL | Must use the live org uuid |
| `products.org_id` → `organizations.id` | — | Same |
| `products.supplier_id` → `suppliers.supplier_id` | SET NULL | Leave NULL or use an existing supplier (0 live) |
| `orders.org_id` → `organizations.id` | — | Required |
| `orders.customer_id` → `profiles.id` | SET NULL | NULL = guest order. Valid |
| `order_items.order_id` → `orders.id` | CASCADE | Lines must point at a real order |
| `order_items.product_id` → `products.id` | SET NULL | Must use ids 1–25 minus 6, 7 |
| `inventory_movements.product_id` → `products.id` | CASCADE | Same 23 ids |
| `product_reviews.*` → order, line, profile, product | RESTRICT | Blocks deletion of reviewed rows |

Other rules: `orders.order_number` UNIQUE; `orders(org_id, idempotency_key)` UNIQUE when the key
is not null; `orders.status` has no CHECK in the migrations (**unconfirmed live** — preflight
check 34 reports it); `orders_guard()` makes customer data, totals, `items`, `org_id` and
`order_number` immutable on UPDATE; `product_reviews` allows one review per order line.

---

## 3. What the app actually uses

| Table / view | Read by | Written by |
| --- | --- | --- |
| `products_public` | `CustomerShop.jsx` (catalogue, detail) | — |
| `products` | `ProductCatalog`, `Inventory`, `Reports`, `ClothingDashboard`, `Suppliers` | manager form, `adjust_stock()` |
| `orders` | `ClothingDashboard`, `SalesTransactions`, `Reports`, `Customers`, `AccountPanel`, `track_order()` | `place_order()`, `set_order_status()` |
| `order_items` | `AccountPanel` (after `getSession()`) | `place_order()` |
| `inventory_movements` | `Inventory` (latest 50) | `place_order()`, `adjust_stock()` |
| `profiles` | `auth.jsx`, `AccountPanel`, `Customers` | trigger, self-update, manager |
| `suppliers` | `Suppliers`, `ProductCatalog`, `Reports` | manager form, archive RPC |
| `product_reviews*` | storefront and account panel | review RPCs |
| `organizations` | `ProductCatalog`, `Suppliers` | migrations |
| `users`, `order_item` | **nobody** | **nobody** (frozen) |

Every table in the plan has a live reader. None is decorative.

---

## 4. How sales, stock and cancellations work today

* **Sale:** `place_order(customer jsonb, items jsonb, idempotency_key)` — a `SECURITY DEFINER`
  RPC. It validates input, locks each product row, rejects the order if any line cannot be
  fulfilled, takes the price from `products.price`, decrements `stock` (and the matching
  `size_stocks` key when that size exists), inserts one `order_items` row and one
  `inventory_movements` row (`delta = -qty`, `reason = 'sale'`, `note = 'Order #<id>'`), then
  writes `total_amount`, the `items` JSON snapshot and `order_number` (`ORD-` + 5 digits).
* **Stock status:** derived in the same call: `0` → `Out of Stock`, `<= 5` → `Low Stock`,
  else `In Stock`.
* **Totals:** `total_amount = Σ(unit_price × quantity)`, computed from the database price.
  There is no tax, shipping or discount in the system.
* **Other stock changes:** `adjust_stock(product, delta, size, reason, note)` — manager only,
  writes one ledger row. `size_stocks` is updated only when the size key already exists.
* **Status:** `set_order_status()` allows `Pending`, `Processing`, `Completed`, `Cancelled`.
  **`Cancelled` is currently a label only** — live code has no restock path, because
  `cancel_order()` arrives with the unapplied `20261207000100`.
* **Guest tracking:** `track_order(order, email)` returns a fixed projection; it works for any
  order with a matching email, no account needed.
* **Immutability:** `orders_guard()` fires only on UPDATE. A direct INSERT of a historical order
  is not blocked, as long as totals and snapshot are written in the same statement.
* **Two sources of truth:** the screens read `orders.items` (JSON); the account panel and the
  review flow read `order_items`. Both must describe the same lines or the app contradicts
  itself.

---

## 5. Reports and dashboards that exist

| Screen | What it shows | Can it use 3 years of data? |
| --- | --- | --- |
| `Reports.jsx` | All-time / today / week / month filter; revenue, units, turnover; 7-day trend; sales by category; top items; inventory; customer purchases by email; supplier report; CSV; print | **Yes.** "All-time" loads every order and aggregates in the browser. The other filters are only today, last 7 days and the **current** month — there is no year or custom range |
| `ClothingDashboard.jsx` | Revenue today / week / month / all, units, buyers, status counts, low stock | **Yes** for "all" and month-to-date; no year filter |
| `SalesTransactions.jsx` | Search, status filter, date filter (same 4 options), pagination, CSV | **Yes**, but it loads all orders into the browser first |
| `Customers.jsx` | Customer list from `profiles` plus their orders | Only for profiles that exist, i.e. real accounts — not guest history |
| `Inventory.jsx` | Stock list, latest 50 movements, adjust stock | Yes; the ledger view is capped at 50 rows |
| `src/lib/admin.js` | Pure aggregation used by the screens | Yes |

Consequences for a 2024–2026 dataset: growth is visible only through "All-time", the 7-day trend
and month-to-date figures. Per-year comparisons need a new filter or a SQL report. Load size is
acceptable at ~1,600 orders, but every page load pulls the whole history.

---

## 6. Can historical rows be inserted safely?

| Table | Insert | Conditions |
| --- | --- | --- |
| `orders` | **Yes** | Use the live `org_id`; `customer_id` NULL for guests; compute `order_number` yourself; set `items`, `total_amount`, `status`, `created_at` in one INSERT. Do not use `place_order()` for backdated sales |
| `order_items` | **Yes** | Must point at an inserted order and at one of the 23 live product ids; `quantity > 0`; `unit_price >= 0`; `created_at >= order.created_at` in practice |
| `inventory_movements` | **Yes** | Reason must be one of the five; `delta <> 0` in practice; must not change `products.stock` |
| `products` | Not required | **Never change `stock`, `price`, `size_stocks`** to fit history. Today's stock is real data |
| `profiles` | **No, not directly** | Needs `auth.users` (service role). Skip, or create test users through Supabase Auth first |
| `product_reviews` | **No** by default | Needs a real customer profile, order, line and buyer confirmation |
| `suppliers` | Yes, but no need | 0 rows; `supplier_id` is optional on products |

**Will it break checkout, accounts, inventory or order history?**

* Checkout: no. `place_order()` reads `products` and inserts new rows. It never scans history.
  `orders_number_uidx` is unique on `order_number`, so the seed must not reuse it.
* Customer accounts: no, as long as simulated orders use `customer_id = NULL` or a real profile
  id. A fake uuid would fail the FK.
* Inventory: **only if the seed changes `products.stock`.** A ledger-only seed leaves stock
  untouched, so the storefront keeps selling the correct quantity.
* Order history: no. `AccountPanel` filters by `customer_id = auth.uid()`, so guest rows stay
  invisible to real customers. Managers see them in Sales and Reports.
* Reviews: RESTRICT keys mean a seeded order that somehow gets a review becomes undeletable
  without removing the review first.
* Tracking: `track_order()` works on seeded orders. Anyone who knows an order id and the fake
  email can read it. Use clearly fake emails.

---

## 7. Duplicates, legacy and unused objects

| Object | Verdict for this task |
| --- | --- |
| `order_item` | Frozen archive, 0 rows. **Do not seed.** Lines go to `order_items` |
| `users` | Retired identity table, 1 row with placeholder hashes. **Do not seed.** Customers are guests or `profiles` |
| `orders.user_id` | Legacy integer. Leave NULL. New history links through `customer_id` and the email snapshot |
| `orders.items` vs `order_items` | Not duplicates: snapshot and relation. **Both must be written, consistently** |
| `products_public` | Read-only projection. Never insert into it |
| `product_reviews*` | Live, empty-ish. Out of scope for the first seed |
| `orders.notes` | Not readable by the app, but not exposed to anon either. Useful as an internal "seeded" marker, not as the only one (a manager screen cannot show it) |

No duplicate table exists. No table needs to be created for this task.

---

## 8. Proposed dataset distribution

### 8.1 Definition of "record"

"5,000 records" is ambiguous with two child tables. The proposal counts **orders + order items**
(the sales records) as about 5,000, and reports the stock ledger separately because it is derived
from them.

### 8.2 Main plan (recommended)

| Table | 2024 | 2025 | 2026 (1 Jan – 10 Dec) | Total |
| --- | --- | --- | --- | --- |
| `orders` | 520 | 600 | 480 | **1,600** |
| `order_items` | 1,092 | 1,260 | 1,008 | **3,360** |
| primary sales records | 1,612 | 1,860 | 1,488 | **4,960 ≈ 5,000** |
| `inventory_movements` — `sale` | 1,092 | 1,260 | 1,008 | 3,360 |
| `inventory_movements` — `return` (cancelled lines) | 66 | 88 | 81 | 235 |
| `inventory_movements` — `restock` (1 per product per year) | 24 | 24 | 24 | 72 |
| `inventory_movements` — `initial` (opening balance) | 24 | 0 | 0 | 24 |
| ledger rows total | 1,206 | 1,372 | 1,113 | **3,691** |
| **all new rows** | 2,818 | 3,232 | 2,601 | **8,651** |

Average 2.1 lines per order; growth of about 15% per year; 2026 covers 344 days, not a full year.

### 8.3 Shape inside each year

* **Orders per month:** seasonal, not flat. Peaks in June–July and November–December; January
  low. 2026 stops at 10 December, with the December peak partly present.
* **Status:** `Completed` 82–88% for 2024 and 2025, `Cancelled` 6–8%, and a small
  `Pending`/`Processing` tail that shrinks with age. 2026 keeps more `Pending`/`Processing`
  because those orders are recent.
* **Cancelled orders:** about 6% in 2024, 7% in 2025, 8% in 2026 (31 / 42 / 38 orders). Each
  cancelled order keeps its `sale` rows and gains one `return` row per line, so the net stock
  effect is zero.
* **Order value:** `total_amount` = Σ line totals, 1–5 lines, 1–3 units per line. Lines use
  the real `products.price` or a price within ±10% to look historical. Average order
  ≈ 1,100–1,300 PHP.
* **Customers:** 180–220 distinct fake names and emails, 25–30% repeat buyers, so the customer
  report has realistic groups. `customer_id` is NULL unless the owner creates test accounts.
* **Payment:** `COD` 70%, `GCash` 30%. These are the only two options the cart
  offers (`CartDrawer.jsx`), so no other value appears in history.
* **Products:** all 23 existing ids are used; best sellers follow the real catalogue (outerwear
  and dresses sell more). `order_items.name`, `size` and `color` are copied from the product at
  the order date. A few lines use an archived product name to look like discontinued stock.

### 8.4 Ledger consistency rule

`products.stock` is **not** touched. For each product:

```
opening (initial, 1 Jan 2024)
  = current stock + units sold − units restocked + net of the ledger rows that exist today
```

The last term is easy to forget: 5 real `sale` rows already exist. If the opening balance
ignores them, the combined ledger overshoots stock by those units. Every `sale` delta is
negative, every `return` and `restock` delta is positive, and `Σ delta = current stock` per
product once the real rows are counted. The opening rows make the ledger add up without rewriting
today's stock. Per-size totals cannot be reconciled exactly: `size_stocks` holds today's figure,
and the system never stored per-size history, so the seed records `size` on the lines and ledger
rows but does not pretend the per-size numbers sum to `size_stocks`.

### 8.5 Compact alternative

If every row counts toward the 5,000: 900 orders (2024: 300, 2025: 340, 2026: 260) and 1,890
lines (630 / 714 / 546), with the same rules. Ledger ≈ 2,080 rows. Total ≈ 4,870.

---

## 9. Which records are simulated

No new column and no new table is allowed now, so the markers must use existing text fields:

| Marker | Where | Meaning |
| --- | --- | --- |
| `orders.order_number` starts with `HIST-` (e.g. `HIST-2024-00001`) | `orders` | This order is simulated. Visible on every screen and in CSVs |
| `inventory_movements.note` starts with `HIST seed` | `inventory_movements` | This ledger row belongs to the simulation |
| `orders.idempotency_key` is NULL | `orders` | No simulated order claims a replay key |
| `customer_email` uses the reserved domain `@example.test` | `orders` | The buyer is fake; no real address can receive mail |

The prefix replaces the normal `ORD-#####` format on purpose: it makes simulated rows obvious,
keeps them out of the real numbering range (the next real order is `ORD-00015` or higher), and
lets a rollback find them with one predicate.

---

## 10. Safe implementation plan

| Phase | Action | Reversible |
| --- | --- | --- |
| 0 | Fix the anon read exposure (`20261210000100`, proposed) or accept that seeded data is public | yes |
| 1 | Decide on migration `20261207000100`. Without it there is no `cancelled_at`, no
`cancel_order()`, and cancellations have no audit columns | — |
| 2 | Run `historical_seed_preflight.sql`. Keep the output as the baseline | read-only |
| 3 | Back up: Dashboard → Database → Backups, or `pg_dump --schema=public` | — |
| 4 | Seed in **one transaction**, in this order: `orders` → `order_items` →
`inventory_movements`. Abort on any error | yes — `ROLLBACK` |
| 5 | Verify: row counts by year, `total_amount` vs line sums, `items` JSON vs `order_items`,
FK orphans = 0, `Σ delta` = `stock`, sequences above `max(id)` | read-only |
| 6 | Check the app: Reports all-time, Sales pagination, Dashboard, tracking one seeded order,
Inventory latest movements | — |
| 7 | Keep the seed script and the preflight output with the project record | — |

Rules for phase 4:

* One transaction. `begin; … commit;` or a full `ROLLBACK` — never a partial history.
* Insert ONLY new rows. No `UPDATE` of existing orders, products, profiles or suppliers.
* Do not change `products.stock`, `size_stocks`, `price` or `status`.
* Do not insert into `profiles`, `users`, `order_item`, `product_reviews`,
  `order_tracking_attempts` or `organizations`.
* Compute `total_amount` and the `items` snapshot from the same in-memory line list, so the two
  representations cannot drift.
* Give every order `idempotency_key = NULL` and a unique `HIST-` number.
* Use explicit `created_at` values. Note that `orders_touch_updated_at` sets `updated_at = now()`
  on update only, so `updated_at` will equal the insert time, not the order date. That is
  acceptable; state it in the project report.

Rollback of the seed (owner-only, needs approval):

```sql
begin;
delete from public.inventory_movements where note like 'HIST seed%';
delete from public.orders where order_number like 'HIST-%';  -- order_items cascade
commit;
```

`product_reviews` uses RESTRICT on `order_id` and `order_item_id`, so any review on a simulated
order must be deleted first. The plan creates none.

---

## 11. Limitations and open questions

1. Live column types and constraints beyond the migrations are unconfirmed. Preflight answers
   them.
2. `orders.status` has no CHECK in the migrations. If a live CHECK is narrower than the four
   values in `set_order_status()`, seeding another value would fail. Preflight check 34 reports it.
3. Migration `20261207000100` is unapplied: no cancellation audit columns, no restock function.
   The seed can set `status = 'Cancelled'` and write `return` ledger rows, but `cancelled_at`
   stays NULL until that migration runs.
4. No Service Role key exists locally, so `auth.users` cannot be created programmatically here.
   Simulated customers are guest orders. Real profile-linked history needs test accounts created
   by the owner.
5. `size_stocks` is a current snapshot; per-size history cannot be reconciled and is not invented.
6. The browser aggregates on the client. 3 years of orders is fine at this volume, but it is not
   a database-side analytics layer. Year-over-year reporting needs a new filter or SQL views.
7. Seeding customer-like rows while `anon` can read `orders` publishes fake PII. Harmless data,
   wrong posture. Fix phase 0 first.
