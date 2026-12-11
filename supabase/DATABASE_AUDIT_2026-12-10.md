# Oasis Clothing — Database Audit, Phase 1 (read-only)

**Project:** `wmqyhtncfrwbetdhhzsb.supabase.co`
**Date:** 10 December 2026
**Scope:** every object in `public`, the storage buckets, and the source references that use them.

**Nothing was changed.** No table, view, column, row, policy, grant, sequence, function,
trigger, bucket or auth user was created, altered or deleted. No migration was applied.
This pass added two files only: this report and
`supabase/diagnostics/database_inventory_readonly.sql` (a read-only query).

---

## 0. What was inspected, and the limits

| Evidence | Method |
| --- | --- |
| Object definitions, columns, keys, policies, grants, functions, triggers | The applied migration files in `supabase/migrations`, read in full |
| Which objects exist **live** and how many rows they hold | Read-only PostgREST `GET` with the anon key from `.env.local` (role claim `anon`, project ref matches) |
| Which objects are **readable by the anon key** | Same probes; a real row returned proves read access |
| Which objects the app uses | Every `.from()`, `.rpc()` and `.storage.from()` call in `src/`, plus the screen that issues it |
| RLS state, exact grants, indexes, triggers, sequences, migration history | **Not readable with the anon key.** `database_inventory_readonly.sql` returns them; the owner must run it |

Two limits, stated plainly:

1. **The screenshot is not in my workspace.** I could not read it. The inventory below comes
   from the live probes and the migrations instead. An object that exists only in the live
   project and in no migration would not appear here; section 10 of the read-only script lists
   every such object.
2. **No service-role key and no database password exist in this project.** Row counts and
   grants for tables the anon key cannot read are therefore unknown, not zero.

---

## 1. Live state on 10 December 2026

Read-only probes, anon key.

| Object | Type | Live | anon can read | Rows |
| --- | --- | --- | --- | --- |
| `products` | table | yes | **YES — incl. `cost_price`, `sku`, `supplier_id`** | 24 |
| `products_public` | view | yes | yes (9 columns) | 24 |
| `orders` | table | yes | **YES — incl. `notes`, `idempotency_key`, `user_id`** | 5 |
| `order_items` | table | yes | **YES** | 6 |
| `inventory_movements` | table | yes | **YES** | 5 |
| `order_item` | table | yes | **YES** | 0 |
| `product_reviews` | table | yes | no (`42501`) | 1 |
| `product_reviews_public` | view | yes | yes | 1 |
| `product_ratings_public` | view | yes | yes | 1 |
| `profiles` | table | yes | no (`42501`) | unknown |
| `suppliers` | table | yes | no (`42501`) | unknown |
| `organizations` | table | yes | no (`42501`) | unknown |
| `users` | table | yes | no (`42501`) | unknown (1 in the 27 Nov backup) |
| `order_tracking_attempts` | table | yes | no (`42501`) | unknown |

### 1.1 Critical finding: the anon key reads customer orders and cost data

Verified with real returned rows, not with an error code:

* `GET /rest/v1/orders?select=id,notes,idempotency_key,user_id` returned
  `{"id":12,"notes":null,"idempotency_key":"40fed3c8-…","user_id":null}` and `Content-Range 0-1/5`.
* `GET /rest/v1/orders?select=id,order_number,customer_name,customer_email,total_amount`
  returned a real name and email. Customer name, email, phone and address are readable by
  anyone who holds the site's public key.
* `GET /rest/v1/products?select=id,sku,cost_price,supplier_id` returned rows, so cost price is
  readable too.
* `GET /rest/v1/inventory_movements` returned the stock ledger with `org_id`.

`public.profiles`, `public.suppliers`, `public.organizations` and `public.users` correctly
answer `42501`, so the lock-down is not missing everywhere. The four tables above behave as if
`0003_rls_grants.sql` never ran on them, or as if a later permissive policy or table grant was
added. **The cause cannot be seen from the API.** Sections 50 and 60 of
`database_inventory_readonly.sql` show whether RLS is off or a permissive policy exists.

This is a security issue, not a cleanup issue. It is reported, not fixed, because this phase
must not change policies or grants.

### 1.2 Schema state (which migrations are applied)

| Migration | Applied? | Evidence |
| --- | --- | --- |
| `0001` core schema | yes | all added columns present; `order_items.id=1` carries `legacy_order_item_id=7` |
| `0002` functions and triggers | yes (assumed) | no direct probe; `received_at` and the review RPCs work only with it |
| `0003` RLS and grants | **partly contradicted live** | see 1.1 |
| `0004` storage avatars | not probed (storage not readable) | — |
| `0005` column defaults | yes (assumed) | `ORG_ID` present on new rows |
| `0006` supplier_id default | yes (assumed) | `suppliers` exists but is not readable |
| `20261203000100` product reviews | **yes** | `product_reviews` exists with 1 row; both public views answer |
| `20261207000100` cancel and sizes | **no** | `orders.cancelled_at` → `42703`; `products_public.size_stocks` → `42703` |
| `20261207000200` SKU unique index | unknown | an index cannot be read through the API |
| `proposed/*` | no | still proposals |

The repo's `DATABASE_INVENTORY.md` (3 December) says the review objects do not exist. That is
now out of date: they exist and hold one review. That file is marked as superseded.

---

## 2. Complete object inventory

### 2.1 Base tables (11)

| Object | Purpose | Rows | RLS / policy (from migrations) | Grants (from migrations) | Class |
| --- | --- | --- | --- | --- | --- |
| `organizations` | Tenancy row; one row, `oasis-clothing` | unknown | RLS on; read own org | `authenticated: SELECT` | **KEEP** |
| `profiles` | One row per `auth.users`; holds `role` and `org_id` — the source of every permission | unknown | RLS on; own row, manager of org, self-update | `authenticated: SELECT, UPDATE`; no INSERT | **KEEP** |
| `products` | Inventory and price source of truth for managers | 24 | RLS on; manager only | `authenticated: SELECT, INSERT, UPDATE`; anon must have none — **live differs** | **KEEP** |
| `suppliers` | Supplier records; FK target of `products.supplier_id` | unknown (0 on 27 Nov) | RLS on; manager, org-scoped | `authenticated: SELECT, INSERT, UPDATE`; no DELETE | **KEEP** |
| `orders` | Order header plus a JSON line snapshot | 5 | RLS on; own rows, manager of org | column-level SELECT only — **live differs** | **KEEP** |
| `order_items` | Relational order lines; written by `place_order()` | 6 | RLS on; via parent order | `authenticated: SELECT` | **KEEP** |
| `inventory_movements` | Append-only stock ledger | 5 | RLS on; manager | `authenticated: SELECT` | **KEEP** |
| `order_tracking_attempts` | Guest tracking rate limit; SHA-256 email hash only | unknown | RLS on; **no policy** | **none** (deny-all) | **KEEP** |
| `product_reviews` | One review per order line | 1 | RLS on; own reviews | `authenticated: SELECT` only | **KEEP** |
| `users` | Retired pre-Auth table: integer key, `password_hash` | unknown (1 on 27 Nov) | RLS on; **no policy** | **none** (revoked) | **LEGACY** |
| `order_item` | Retired line table; copied into `order_items` by `0001` | **0** | RLS on; **no policy** | **none** (revoked) — live `anon` can read it | **LEGACY** |

### 2.2 Views (3)

| Object | Definition | Purpose | Class |
| --- | --- | --- | --- |
| `products_public` | 9 columns of `products`, `archived_at is null`, `org_id = default_org()` | The storefront catalogue. Read by `CustomerShop.jsx` | **KEEP** |
| `product_reviews_public` | 7 review columns, joined to a non-archived product of the same org | Public reviews | **KEEP** |
| `product_ratings_public` | `product_id`, `review_count`, `average_rating` | Star ratings | **KEEP** |

All three are owner-rights views (no `security_invoker`). Supabase shows the "UNRESTRICTED"
badge on them. That is expected: the `WHERE` clause and the column list are the boundary.
Do not add `security_invoker = true` without a customer policy on the base table, or the
storefront returns nothing.

### 2.3 Materialized views

None. No migration creates one, and no source file reads one. Section 10 of the script will
show any created outside the repo.

### 2.4 Foreign keys

| Child | Parent | On delete |
| --- | --- | --- |
| `profiles.id` | `auth.users.id` | CASCADE |
| `profiles.org_id` | `organizations.id` | SET NULL |
| `suppliers.org_id` | `organizations.id` | (default) |
| `suppliers.created_by` | `auth.users.id` | SET NULL |
| `products.org_id` | `organizations.id` | (default) |
| `products.supplier_id` | `suppliers.supplier_id` | SET NULL |
| `orders.org_id` | `organizations.id` | (default) |
| `orders.customer_id` | `profiles.id` | SET NULL |
| `orders.cancelled_by` | `auth.users.id` | SET NULL — **not applied** |
| `order_items.order_id` | `orders.id` | CASCADE |
| `order_items.product_id` | `products.id` | SET NULL |
| `inventory_movements.org_id` | `organizations.id` | (default) |
| `inventory_movements.product_id` | `products.id` | CASCADE |
| `inventory_movements.created_by` | `auth.users.id` | SET NULL |
| `product_reviews.org_id` | `organizations.id` | NO ACTION |
| `product_reviews.product_id` | `products.id` | RESTRICT |
| `product_reviews.customer_id` | `profiles.id` | RESTRICT |
| `product_reviews.order_id` | `orders.id` | RESTRICT |
| `product_reviews.order_item_id` | `order_items.id` | RESTRICT |

`order_tracking_attempts`, `users` and `order_item` have no declared foreign key in the
migrations. Section 30 of the script confirms or denies this for the live database.

### 2.5 Functions (16 live, 1 pending)

| Function | Kind | Caller | Note |
| --- | --- | --- | --- |
| `current_org()` | helper, definer | RLS policies | not called by the browser |
| `is_manager_of(uuid)` | helper, definer | RLS policies, RPC guards | manager only |
| `is_manager()` | helper, definer | policies | — |
| `default_org()` | helper, definer | view filter, column default | granted to `anon` too |
| `handle_new_user()` | trigger, definer | `auth.users` insert | creates the profile |
| `profiles_guard()` | trigger, definer | `profiles` update | blocks role changes |
| `orders_guard()` | trigger, definer | `orders` update | blocks edits to customer, totals, items |
| `products_supplier_guard()` | trigger, definer | `products` insert/update | supplier must be same org |
| `touch_updated_at()` | trigger, definer | 4 tables | — |
| `place_order(jsonb, jsonb, text)` | RPC, definer | `CustomerShop.jsx` | guest and customer checkout |
| `track_order(bigint, text)` | RPC, definer | `CustomerShop.jsx` | guest tracking, throttled |
| `adjust_stock(bigint, integer, text, text, text)` | RPC, definer | `Inventory.jsx`, `ClothingDashboard.jsx` | manager |
| `set_order_status(bigint, text)` | RPC, definer | `SalesTransactions.jsx`, `ClothingDashboard.jsx` | manager |
| `set_supplier_archived(integer, boolean)` | RPC, definer | `Suppliers.jsx` | soft delete |
| `confirm_order_receipt(bigint)` | RPC, definer | `src/lib/reviews.js` | buyer only |
| `submit_product_review(bigint, integer, text)` | RPC, definer | `src/lib/reviews.js` | buyer only |
| `cancel_order(bigint, text)` | RPC, definer | `SalesTransactions.jsx` (with fallback) | **file not applied** |

Every function is `security definer` with a fixed `search_path`. None is unused: the helpers
support policies, the triggers fire on writes, and the RPCs have a screen.

### 2.6 Triggers

| Trigger | Table | Function |
| --- | --- | --- |
| `on_auth_user_created` | `auth.users` | `handle_new_user()` |
| `profiles_guard` | `profiles` | `profiles_guard()` |
| `orders_guard` | `orders` | `orders_guard()` |
| `products_supplier_guard` | `products` | `products_supplier_guard()` |
| `suppliers_touch_updated_at` | `suppliers` | `touch_updated_at()` |
| `products_touch_updated_at` | `products` | `touch_updated_at()` |
| `orders_touch_updated_at` | `orders` | `touch_updated_at()` |
| `profiles_touch_updated_at` | `profiles` | `touch_updated_at()` |

`handle_new_user()` still writes `avatar_url` from signup metadata. That column is not used by
the UI any more, but the trigger keeps it. It is harmless and needs no change now.

### 2.7 Indexes

`profiles_org_idx`, `profiles_role_idx`, `profiles_email_idx`,
`suppliers_org_idx`, `suppliers_archived_idx`,
`products_org_idx`, `products_supplier_idx`, `products_archived_idx`,
`inventory_movements_product_idx`, `inventory_movements_org_idx`,
`orders_org_idx`, `orders_customer_idx`, `orders_number_uidx` (unique),
`orders_idempotency_uidx` (partial unique),
`order_items_order_idx`, `order_items_product_idx`, `order_items_legacy_uidx` (partial unique),
`order_tracking_attempts_hash_idx`,
`product_reviews_order_item_uidx` (unique), `product_reviews_product_idx`,
`product_reviews_customer_idx`, `product_reviews_org_idx`,
`products_org_sku_uidx` (partial unique — migration not applied).

Each serves a query the app runs. No index is an unused candidate; the only one missing live is
`products_org_sku_uidx`, which belongs to the unapplied `20261207000200`.

### 2.8 RLS policies (from the migrations)

| Table | Policy | Command | Rule |
| --- | --- | --- | --- |
| `organizations` | `organizations_read` | SELECT | own org |
| `profiles` | `profiles_select` | SELECT | own row or manager of org |
| `profiles` | `profiles_update_self` | UPDATE | own row |
| `profiles` | `profiles_manager_write` | UPDATE | manager of org |
| `suppliers` | `suppliers_select` / `_insert` / `_update` | SELECT / INSERT / UPDATE | manager, org-scoped |
| `products` | `products_manager_select` / `_insert` / `_update` | SELECT / INSERT / UPDATE | manager, org-scoped |
| `orders` | `orders_select_own` | SELECT | `customer_id = auth.uid()` |
| `orders` | `orders_select_manager` | SELECT | manager of org |
| `order_items` | `order_items_select` | SELECT | parent order owned or managed |
| `inventory_movements` | `inventory_movements_select` | SELECT | manager of org |
| `product_reviews` | `product_reviews_select_own` | SELECT | own reviews |
| `order_tracking_attempts`, `users`, `order_item` | — | — | RLS on, no policy: deny-all |

No DELETE policy exists anywhere, and no DELETE grant exists on any table. That is deliberate:
suppliers and products are archived, and orders are cancelled.

### 2.9 Grants

From the migrations: `anon` gets SELECT on `products_public`,
`product_reviews_public`, `product_ratings_public`, and EXECUTE on `place_order`,
`track_order`, `default_org`. `authenticated` gets the table grants listed in 2.1 plus EXECUTE on
the helpers and the manager/customer RPCs. `service_role` is not used by the browser.

**The live database does not match this for `products`, `orders`, `order_items` and
`inventory_movements`** — the anon key reads all four (section 1.1).

### 2.10 Sequences (7)

`products_id_seq`, `orders_id_seq`, `order_items_id_seq`, `inventory_movements_id_seq`,
`order_tracking_attempts_id_seq`, `suppliers_supplier_id_seq`, `product_reviews_id_seq`.

All are `owned by` their column, and each backs a table the app inserts into. `0001` and `0006`
advance a sequence that sits behind the data and verify the next value is above `max(id)`.

### 2.11 Migration history

Not readable with the anon key. `0001`–`0006` and `20261203000100` are applied by inference;
`20261207000100` and `20261207000200` are not. Section 110 of the script returns the real list.

---

## 3. Confirmed active tables and views

Used by a live screen or a live write path:

`organizations`, `profiles`, `products`, `products_public`, `suppliers`, `orders`,
`order_items`, `inventory_movements`, `order_tracking_attempts`, `product_reviews`,
`product_reviews_public`, `product_ratings_public`.

Two of these look dormant but are not:

* `order_items` — written by `place_order()` on every checkout. It was read only by the
  account panel when reviews were missing; the reviews migration is now live, so the read path
  is active.
* `order_tracking_attempts` — read by nothing, but it is the rate-limit state `track_order()`
  depends on. "No reader" does not mean "unused".

---

## 4. Possible duplicate tables

| Pair | Verdict | Reason |
| --- | --- | --- |
| `order_item` vs `order_items` | **Not duplicates.** Archive and live table. | `order_item` was written by the old browser app. `0001` copied its rows into `order_items` and kept `legacy_order_item_id`. Proof live: `order_items.id=1` has `legacy_order_item_id=7`. `order_item` now holds **0 rows**. |
| `users` vs `profiles` | **Not duplicates.** Retired and current identity. | `users` has an integer key and a `password_hash` column. `profiles` is 1:1 with `auth.users` and is what every policy reads. No code reads `users`. |
| `products` vs `products_public` | **Not duplicates.** Table and storefront projection. | The view hides `cost_price`, `sku`, `supplier_id`, `org_id`, `archived_at`. Managers need the table. |
| `orders.items` (jsonb) vs `order_items` | **Not duplicates.** Snapshot and relation. | The dashboard, reports and tracking render the snapshot; the review flow and cancellation need the lines. |
| `product_reviews` vs `product_reviews_public` / `product_ratings_public` | **Not duplicates.** Base table and public projections. | The views hide customer and order ids. |

No confirmed duplicate table exists. All five pairs have separate purposes and separate data.

---

## 5. Unused candidates, with evidence

| Object | Evidence | Data at risk | Recommendation |
| --- | --- | --- | --- |
| `public.order_item` | 0 rows live; no `.from('order_item')` in `src/`; no function, trigger or view uses it; its one legacy row was copied (`legacy_order_item_id=7`) | none known: the table is empty; the copy is in `order_items` | **Remove after approval.** Archive first, then move out of `public`, then drop. |
| `public.users` | No `.from('users')` in `src/`; not read by any view or function; `orders.user_id` is legacy and `place_order()` never writes it; the anon key is denied | the only copy of the old `password_hash` values; last known 1 row | **Remove after approval**, but only after a backup. The values are placeholders (`"customer_default"`), and they are already unreachable through the API. |
| `orders.notes` column | Never selected or written by the app; withheld from the browser by the column grant | internal notes, if any exist | Keep for now. Dropping a column is a schema change with no benefit. |
| `orders.user_id` column | Legacy integer key; `place_order()` writes `customer_id` only; never selected by the app | link to `users` | Keep while `users` exists. Remove only together with `users`. |
| `orders.idempotency_key` column | Written by `place_order()`; never displayed | replay protection | Keep. It is functional. |
| `staff` role in the CHECK constraint | No UI, no policy grants it | none | Leave. Inert. |

Everything else has a live caller, a live writer, a policy dependency, or is a view over an
active table.

---

## 6. Dependency analysis

| Candidate | Inbound FKs | Views | Functions / triggers | Policies / grants | Data |
| --- | --- | --- | --- | --- | --- |
| `users` | none declared; `orders.user_id` is a loose legacy reference with no constraint | none | none | RLS on, no policy, grants revoked | 1 row last known |
| `order_item` | none | none | none | RLS on, no policy, grants revoked — live `anon` can read | 0 rows |
| `orders` | `order_items.order_id`, `product_reviews.order_id` | none | `place_order`, `track_order`, `set_order_status`, `cancel_order` | 2 SELECT policies, column grant | 5 rows |
| `order_items` | `product_reviews.order_item_id` (RESTRICT) | none | `place_order`, `cancel_order`, `submit_product_review` | 1 SELECT policy | 6 rows |
| `products` | `order_items.product_id`, `inventory_movements.product_id`, `product_reviews.product_id` (RESTRICT) | `products_public`, both review views | `place_order`, `adjust_stock`, `cancel_order` | 3 manager policies | 24 rows |
| `profiles` | `orders.customer_id`, `product_reviews.customer_id` (RESTRICT) | none | `handle_new_user`, `profiles_guard`, helpers | 3 policies | unknown |
| `organizations` | `profiles`, `suppliers`, `products`, `orders`, `inventory_movements`, `product_reviews` | all three views (via `default_org()`) | `default_org()` | 1 SELECT policy | 1 row |
| `suppliers` | `products.supplier_id` | none | `set_supplier_archived` | 3 policies | unknown |

The dependency graph is clean: only `users` and `order_item` sit outside it. `products`,
`profiles`, `orders` and `organizations` are load-bearing and must not be touched.

---

## 7. Recommended final database structure

```
public
  organizations            tenancy row
  profiles                 1:1 with auth.users; role + org
  products                 inventory, cost, supplier, archive
  suppliers                supplier records
  orders                   order header + JSON snapshot
  order_items              relational order lines
  inventory_movements      stock ledger
  order_tracking_attempts  guest tracking rate limit
  product_reviews          one review per order line

  products_public          storefront catalogue view
  product_reviews_public   public reviews view
  product_ratings_public   public ratings view
```

Remove (Phase 2, after approval): `public.users`, `public.order_item`.

Keep outside `public`: `auth.users`, the `avatars` bucket and its policies, all migrations and
all diagnostics. The avatar feature is retired in the UI, but its storage review is a separate
task and is not part of this cleanup.

Do first, before any removal: **fix the anon read access in section 1.1.** Removing tables
while customer orders are readable by the public key fixes the wrong problem.

---

## 8. Proposed cleanup plan, with rollback

Phase 2 needs your explicit approval for each object. No step below runs without it.

| Step | Action | Reversible? |
| --- | --- | --- |
| 0 | Run `database_inventory_readonly.sql`. Keep the output. | yes — read-only |
| 1 | Take a backup: dashboard **Database → Backups**, or `pg_dump --schema=public` from the owner's machine. Export `users` and `order_item` to CSV. | — |
| 2 | Confirm the counts: `users` rows, `order_item` rows, and that no FK points at them (section 30). | yes |
| 3 | Move each candidate out of the API schema: `create schema if not exists retired; alter table public.users set schema retired;` and the same for `order_item`. PostgREST does not expose `retired`. | **yes** — `alter table retired.users set schema public;` |
| 4 | Wait 7–14 days. Use the app: sign in, checkout, order history, tracking, admin lists. Watch for a missing relation. | yes |
| 5 | If nothing breaks: `drop schema retired cascade;` (only after the step 1 backup is verified). | from the backup only |

Rollback of steps 3–4 is a single `ALTER TABLE … SET SCHEMA public`, and it is instant. Step 5
is the only irreversible step, so it goes last and needs the backup.

Why rename/move instead of drop now: an `ALTER TABLE … SET SCHEMA` keeps every row and every
constraint, removes the object from the API surface at once, and proves in production that
nothing depends on it. A `DROP` proves nothing and cannot be undone.

Two cautions:

* Do **not** rename inside `public` instead. The new name stays exposed to PostgREST, and the
  live grant problem in section 1.1 would follow it.
* `users.password_hash` holds placeholder credentials. If you prefer to neutralise them before
  the move, that is a data update and needs its own approval.

---

## 9. What is still unknown

1. The exact RLS state and grants on `products`, `orders`, `order_items`, `inventory_movements`
   (section 1.1). The script proves whether RLS is off or a permissive policy exists.
2. Row counts for `profiles`, `suppliers`, `organizations`, `users`,
   `order_tracking_attempts`.
3. Whether `public` holds any object that no migration creates. The screenshot would have shown
   this; the script lists it.
4. The applied migration list, and whether `products_org_sku_uidx` exists.
5. Storage bucket state, which is out of scope here.

No cleanup should start until 1–4 are answered.
