> **Superseded for live facts by `supabase/DATABASE_AUDIT_2026-12-10.md`.**
> The review objects listed here as "not deployed" now exist and hold data, and the
> live row counts and anon access have changed. Keep this file for its analysis of
> the view and the legacy tables; use the 10 December report for current state.

# Oasis Clothing — Database Inventory & Security Audit

**Project:** `wmqyhtncfrwbetdhhzsb.supabase.co`
**Date:** 3 December 2026
**Scope:** every table and view in `public`, plus the storage objects the app depends on.

**Nothing was created, altered, deleted, renamed or truncated. No migration, policy or row was
touched.** This report is a new file only (`supabase/DATABASE_INVENTORY.md`).

---

## 0. How each claim was verified

| Evidence | Method |
| --- | --- |
| Object definitions, columns, constraints, RLS policies, grants, function bodies | Read the applied migration package: `supabase/migrations/20261127000100…000600` |
| Which objects actually exist in the live project | Read-only PostgREST probes with the project's anon key (the same key the browser ships). Unknown relation → `PGRST205`; existing but ungranted → `42501`; readable → `200` |
| `products_public` column boundary | Live `select=` probes for each column |
| Which tables/views the app really uses | Every `.from()` / `.rpc()` / `.storage.from()` call in `src/`, plus the screen that issues it |
| Write paths | `place_order()`, `adjust_stock()`, `set_order_status()`, `set_supplier_archived()`, `track_order()`, `handle_new_user()`, `profiles_guard()` in `20261127000200_functions.sql` |
| Not applied | `supabase/migrations/20261203000100` (reviews) and `supabase/proposed/20261229000100` (cancel/restock) — confirmed absent live |

### Live probe results (read-only, anon key)

```
products_public           200  (returns rows)
organizations             401  42501 permission denied   -> exists, locked
profiles                  401  42501 permission denied   -> exists, locked
suppliers                 401  42501                     -> exists, locked
products                  401  42501                     -> exists, locked
orders                    401  42501                     -> exists, locked
order_items               401  42501                     -> exists, locked
inventory_movements       401  42501                     -> exists, locked
order_tracking_attempts   401  42501                     -> exists, locked
users                     401  42501                     -> exists, locked
order_item                401  42501                     -> exists, locked
product_reviews           404  PGRST205                   -> does NOT exist
product_reviews_public    404  PGRST205                   -> does NOT exist
product_ratings_public    404  PGRST205                   -> does NOT exist
```

`42501` is returned *after* PostgreSQL resolves the relation, so it proves the object exists and
that `anon` has no privilege on it. `PGRST205` proves the review objects are absent, i.e. the
migration 20261203000100 has never been applied to this project.

`products_public` live columns, probed one at a time:

```
id, name, category, size, color, price, stock, status, image_url   -> 200
size_stocks                                                        -> 400 42703 does not exist
cost_price                                                         -> 400 42703 does not exist
supplier_id                                                        -> 400 42703 does not exist
org_id                                                             -> 400 42703 does not exist
```

That matches `20261127000300` exactly: nine storefront columns, no cost/supplier/organization/
archive data, and `size_stocks` is *not* exposed (the proposed `20261129000100` would add it).

**Limitation:** the anon key cannot read `pg_class`, `pg_policies` or `information_schema`. The
RLS/policy/grant rows below therefore come from the applied migration SQL plus the live `42501`
evidence, not from a live catalog dump. `supabase/verify/post_migration_verify.sql` (owner-run,
read-only) is the way to confirm them against the catalog.

---

## 1. Everything at a glance

| Object | Type | Class | Category | Live | anon | authenticated | Written by |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `organizations` | table | **Active** | organization | yes | none | SELECT | migrations (1 row) |
| `profiles` | table | **Active** | auth / customer | yes | none | SELECT, UPDATE | `handle_new_user()`, self-update |
| `products` | table | **Active** | inventory / catalogue | yes | none | SELECT, INSERT, UPDATE | manager UI |
| `products_public` | **view** | **Active** | catalogue projection | yes | SELECT | SELECT | — (owner-rights view) |
| `orders` | table | **Active** | orders | yes | none | SELECT (14 columns) | `place_order()`, `set_order_status()` |
| `order_items` | table | **Active** | orders | yes | none | SELECT | `place_order()` |
| `inventory_movements` | table | **Active** | inventory | yes | none | SELECT | `place_order()`, `adjust_stock()` |
| `order_tracking_attempts` | table | **Active (internal)** | orders | yes | none | none | `track_order()` |
| `suppliers` | table | **Active** | suppliers | yes | none | SELECT, INSERT, UPDATE | manager UI, archive RPC |
| `users` | table | **Legacy** | auth (retired) | yes | none | none | nothing (frozen) |
| `order_item` | table | **Legacy** | orders (archive) | yes | none | none | nothing (frozen) |
| `product_reviews` | table | **Not deployed** | reviews | **no** | — | — | migration 20261203000100 (pending apply) |
| `product_reviews_public` | view | **Not deployed** | reviews | **no** | — | — | migration 20261203000100 (pending apply) |
| `product_ratings_public` | view | **Not deployed** | reviews | **no** | — | — | migration 20261203000100 (pending apply) |

Also present but outside `public` and outside this audit's control:
`auth.users` (Supabase Auth), `storage.buckets`, `storage.objects` (private `avatars` bucket,
policies in `20261127000400`).

---

## 2. Active tables

### 2.1 `organizations` — organization scope
One row today: `oasis-clothing` / "Oasis House — Clothing Organization". Every RLS decision is
organization-scoped through `profiles.org_id` and the `org_id` columns on products, suppliers and
orders.

* **Read by:** `src/pages/ProductCatalog.jsx:70`, `src/pages/Suppliers.jsx:54` — both fetch the
  single org id so an insert can carry it explicitly.
* **Written by:** migrations only. The app never creates an organization.
* **Security:** RLS on; policy `organizations_read` (`select to authenticated using id =
  current_org()`); `grant select` to `authenticated`; nothing to `anon`.
* **Recommendation:** keep. It is the tenancy boundary even while there is one row.

### 2.2 `profiles` — the authentication identity record
One row per `auth.users` row (`id uuid primary key references auth.users(id) on delete cascade`).
Carries `role` (`manager | staff | customer`), `org_id`, name/phone/address/avatar.

* **Created by:** `handle_new_user()` trigger on `auth.users` insert, and the 0001 backfill for
  accounts that predate the schema. There is deliberately **no INSERT policy and no INSERT grant**.
* **Read by:** `src/lib/auth.jsx:49` (session role), `AccountPanel.jsx:80` (own details),
  `Customers.jsx:22` (customer list, manager only).
* **Updated by:** `AccountPanel.jsx:249` (name/phone/address), `AccountPanel.jsx:293`
  (`avatar_url`), `CustomerShop.jsx:293` (refresh contact details after guest→account checkout).
  `Customers.jsx` and `ProductCatalog.jsx` also update rows in the manager flows.
* **Security:** RLS on. `profiles_select` = own row or `is_manager_of(org_id)`; `profiles_update_self`
  = own row; `profiles_manager_write` = manager of the row's org. `profiles_guard()` restores
  `role`/`org_id` for any client session, so **no browser session can change a role** — promotion is
  owner-only SQL (`supabase/ops/promote_manager_account.sql`).
* **Recommendation:** keep. This is the only auth-linked table and the source of every role.

### 2.3 `products` — inventory source of truth
Legacy table extended with `org_id`, `supplier_id`, `sku`, `description`, `cost_price`,
`archived_at`, `updated_at`; `size_stocks` normalised to `jsonb`.

* **Read by:** `ProductCatalog.jsx:43` (`select *`, includes cost), `Inventory.jsx:38-39`,
  `Reports.jsx:32`, `ClothingDashboard.jsx:162`.
* **Written by:** `ProductCatalog.jsx:162-163` (insert/update from the product form),
  `adjust_stock()` (stock + derived status).
* **Security:** RLS on with manager-only policies (`products_manager_select/insert/update`).
  `anon` has **no** grant; `authenticated` has SELECT/INSERT/UPDATE. Customers are also
  `authenticated`, so row visibility depends on the policy, not the grant — a customer gets zero
  rows, never a cost price.
* **Recommendation:** keep. Never grant `anon` here: RLS filters rows, not columns, so a table grant
  would expose `cost_price`/`sku` to the storefront. That is exactly why the view exists.

### 2.4 `orders` — order headers + JSON line snapshot
Retains the legacy columns and adds `org_id`, `customer_id`, `order_number`, `notes`,
`idempotency_key`, `updated_at`, and (once migration 20261203000100 runs) `received_at`.

* **Written by:** `place_order()` only (plus `set_order_status()` for status),
  `orders_guard()` makes the immutable fields immutable.
* **Read by:** `ClothingDashboard.jsx:158`, `SalesTransactions.jsx:28`, `Reports.jsx:24`,
  `Customers.jsx:27`, `AccountPanel.jsx:97`, and `AccountPanel.jsx:112` (`received_at`, only when
  reviews are available).
* **Security:** RLS on; `orders_select_own` (`customer_id = auth.uid()`) and
  `orders_select_manager` (`is_manager_of(org_id)`). **No INSERT/UPDATE/DELETE grant at all.**
  SELECT is a *column* grant (id, org_id, customer_id, customer_name, customer_email, phone,
  address, payment_method, items, total_amount, status, order_number, created_at, updated_at);
  `idempotency_key`, `notes` and legacy `user_id` are unreadable by any browser session,
  customer or manager.
* **Recommendation:** keep. `select('*')` on this table is intentionally denied — every query must
  name its columns.

### 2.5 `order_items` — relational order lines (active)
`id, order_id, product_id, name, size, color, quantity, unit_price, created_at,
legacy_order_item_id`. Written by `place_order()` for every checkout line
(`20261127000200_functions.sql:426`). Legacy `order_item` rows were **copied** into it, keyed by
`legacy_order_item_id`.

* **Read by:** `AccountPanel.jsx:114` — but only inside
  `if (reviewResult.available && …)`, and `fetchMyReviews()` reports `available: false` while
  `product_reviews` does not exist. **So today the only reader of this table is dormant**, while
  the writer is live on every order. It becomes visible to the account panel the moment the review
  migration is applied.
* **Security:** RLS on; `order_items_select` requires a parent order the caller owns or manages.
  `grant select` to `authenticated`; nothing to `anon`.
* **Recommendation:** keep. It is not a duplicate of `order_item` — see §5.

### 2.6 `inventory_movements` — append-only stock ledger
`delta`, `reason` (`restock|sale|adjustment|return|initial`), `size`, `note`, `created_by`.

* **Written by:** `place_order()` (reason `sale`, negative delta) and `adjust_stock()` (manager
  restock/adjustment). The browser never inserts directly.
* **Read by:** `Inventory.jsx:41` (latest 50).
* **Security:** RLS on; `inventory_movements_select` = `is_manager_of(org_id)`; `grant select` to
  `authenticated` only.
* **Recommendation:** keep. It is the audit trail that makes stock changes explainable.

### 2.7 `order_tracking_attempts` — guest-tracking rate limit
`email_hash` (SHA-256, never the address), `order_id`, `succeeded`, `created_at`. Written by
`track_order()` (`functions.sql:702`), read by nothing.

* **Security:** RLS on, **no policy and no grant** for `anon`/`authenticated` — deny-all except
  the `security definer` function and `service_role`. Live probe confirms `42501`.
* **Recommendation:** keep as-is. It is operational state; only its growth needs a retention policy
  later (see §6).

### 2.8 `products_public` — the storefront view (active)
The single view the storefront reads: `CustomerShop.jsx:88`
(`supabase.from('products_public').select('*').order('name')`). See §4 for its full analysis.

### 2.9 `suppliers` — supplier records
Legacy table plus `org_id`, `notes`, `archived_at`, `created_by`, `updated_at`. Currently 0 rows.

* **Read by:** `Suppliers.jsx:35` (`select *`), `ProductCatalog.jsx:59`
  (`supplier_id, supplier_name, archived_at`).
* **Written by:** `Suppliers.jsx:103-104` (insert/update) and `set_supplier_archived()` (soft
  delete). Nothing is ever hard-deleted.
* **Security:** RLS on; select/insert/update are manager-scoped to the caller's org; no DELETE
  grant. `app` cannot remove a supplier, only archive it.
* **Recommendation:** keep. It is the FK target of `products.supplier_id`
  (`on delete set null`).

---

## 3. Legacy tables (retained on purpose)

### 3.1 `users`
`user_id, full_name, email, password_hash, role, created_at`.

* **Not a duplicate of `profiles`.** It predates Supabase Auth: an integer-keyed, client-written
  table whose `password_hash` held the literal `"customer_default"`. It is not referenced by any
  frontend query (`grep` for `from('users')` in `src/` finds nothing), has no FK from `orders` that
  the app uses any more, and is not written by any function.
* **Security:** RLS enabled, **no policies**, and `revoke all … from public, anon, authenticated`
  (`0003` §11). Live probe: `42501`. Nobody with a browser key can read the hashes any more.
* **Residual:** the `password_hash` values are still stored, unreachable through the API. Purging
  them is a data change and needs explicit owner approval (`MIGRATION_AUDIT.md` R1) — deliberately
  not done here.
* **Recommendation:** retain. Do not drop while `orders.user_id` still points into it conceptually
  and the archive has not been exported. If cleanup is ever approved, archive-then-drop, never
  truncate.

### 3.2 `order_item`
`order_item_id, order_id, product_id, quantity, unit_price, created_at`.

* **Not a duplicate of `order_items`.** It is the original line table written straight from the
  browser. `0001` **copied** every row into `order_items` (`legacy_order_item_id` keeps the link)
  and left this table untouched; rows whose parent order no longer exists stay here and cannot be
  copied (the FK would fail).
* **Security:** identical treatment to `users` — RLS on, no policy, all grants revoked, live `42501`.
* **Recommendation:** retain as the untouched archive. `order_items` is the table going forward.

---

## 4. `products_public` and the "UNRESTRICTED" badge

### 4.1 The actual definition (live, from `20261127000300_rls_grants.sql:262`)

```sql
create or replace view public.products_public as
select p.id,
       p.name,
       p.category,
       p.size,
       p.color,
       p.price,
       p.stock,
       p.status,
       p.image_url
  from public.products p
 where p.archived_at is null
   and p.org_id = public.default_org();

revoke all on public.products_public from public;
grant select on public.products_public to anon, authenticated;
```

There is **no `with (security_invoker = true)`** and no `security_barrier`. The migration comment
states the omission is deliberate.

### 4.2 Why the badge says UNRESTRICTED

PostgreSQL creates views as **security definer** by default: the view body runs with the
*owner's* privileges (the migration role, which owns `public.products`), not the caller's. Two
consequences:

1. The view bypasses RLS on `public.products` — the base table's policies are not applied for
   `anon` or for a customer.
2. Supabase's Table Editor flags exactly that on a view: *"Data is publicly accessible via API as
   this is a Security definer view."* The same condition is Supabase Advisor lint
   `0010_security_definer_view` ("View bypasses row-level security", level ERROR). The badge is
   attached to the **view**, not to `public.products` (which has RLS enabled and manager-only
   policies).

So the badge is accurate about the mechanism and does not, by itself, mean the catalogue is
over-exposed.

### 4.3 What actually constrains it

| Control | Value |
| --- | --- |
| Object type | view — **RLS cannot be enabled on a view**; grants are the only object-level switch |
| Grants | `select` to `anon` and `authenticated`; `revoke all` from `PUBLIC`; no INSERT/UPDATE/DELETE anywhere; live probe confirms SELECT works and every extra column is `42703` |
| Column boundary | 9 explicit columns. `cost_price`, `supplier_id`, `sku`, `description`, `org_id`, `archived_at`, `updated_at`, `size_stocks` are not projected — live-verified |
| Row boundary | `archived_at is null` **and** `org_id = default_org()` (the `oasis-clothing` row) |
| Base table | `public.products` itself: RLS on, manager-only policies, `anon` has no grant at all |

Because the view runs as its owner, the `WHERE` clause — not RLS — is the security boundary. That
is stated in the migration and is the reason the view must not be widened casually.

One precision note: the view filters on **`archived_at`, not on `status`**. The
`MIGRATION_AUDIT.md` wording "only returns active products" means "non-archived"; the `status`
column ("In Stock" / "Low Stock" / "Out of Stock") is derived from stock in `src/lib/format.js:127`
and is exposed read-only. No inactive/draft rows are hidden by `status`, because no such status
exists in this schema.

### 4.4 RLS implications, stated plainly

* **Not a leak of private columns.** Everything an anonymous visitor can see is catalogue data
  intended for the storefront: name, category, size, colour, price, stock, status, image.
* **The risk this design carries** is drift: a future `alter view` that adds a column, drops the
  `org_id = default_org()` predicate, or replaces the view through the Table Editor's "Definition →
  Open in SQL Editor" can silently widen what every anonymous visitor reads, with no RLS backstop
  and no error. Supabase's own docs warn that this editor path can also drop a
  `security_invoker` clause (issue #35823).
* **Do not "fix" the badge** by adding `security_invoker = true`: `anon` has no grant on
  `public.products` and the product policies are manager-only, so the view would start returning
  nothing (the storefront would break) — and granting `anon` on the table to compensate would
  expose `cost_price`. Security-invoker would only make sense together with a customer-facing
  policy on `products`, which is a different design.
* `security_barrier` is not needed: the view has no user-supplied predicates leaking through and
  no functions with side effects.

**Recommendation:** keep the view as written. Treat its SQL as security-sensitive: any change needs
the column list and the two `WHERE` predicates re-reviewed, and the storefront should keep reading
the view rather than the table. If the owner wants the Advisor to stop flagging it, record an
accepted-risk note (this document) rather than silencing it by changing semantics.

---

## 5. Similar names — are they duplicates?

| Pair | Verdict | Why |
| --- | --- | --- |
| `users` vs `profiles` | **Not duplicates.** Different lifecycles. | `users` is a retired pre-Auth table (integer key, client-written `password_hash`, API access revoked, no active reader). `profiles` is 1:1 with `auth.users` and is what every RLS decision reads. Keeping both is what preserves history without keeping the old credentials reachable. |
| `order_item` vs `order_items` | **Not duplicates.** Archive vs live. | `order_items` is the normalized table written by `place_order()` and copied from the archive once (`legacy_order_item_id` unique index). `order_item` is frozen, unreadable through the API, and still holds orphan rows that could not satisfy the new FK. |
| `orders.items` (jsonb) vs `order_items` | **Not duplicates.** Snapshot vs relation. | `orders.items` is the purchase-time snapshot the dashboard/reports render and `place_order()` also writes; `order_items` is the queryable line table. Deleting either would break a screen (dashboard/reports vs the review flow and future line-level queries). |
| `products` vs `products_public` | **Not duplicates.** Base table vs projection. | The table carries cost/supplier/org/archive data for managers; the view is the anonymous, column-limited projection. |
| `product_reviews*` | **Not present at all.** | Pending migration `supabase/migrations/20261203000100`, confirmed absent live with `PGRST205`. `src/lib/reviews.js` already treats a missing object as "no reviews yet" (`PGRST205`/`PGRST202`/`42P01` → `available: false`), so the storefront and account panel degrade cleanly. |

---

## 6. Unused structures and future cleanup candidates

Nothing here was changed. Each entry is a proposal, ordered by benefit vs risk.

| Candidate | Status today | Why it is a candidate | Risk if done now | Recommendation |
| --- | --- | --- | --- | --- |
| `public.users.password_hash` values | stored, unreachable via API | legacy plaintext placeholder credentials kept in the database | it is a data edit; needs owner approval and a backup | **Later.** `update public.users set password_hash = null` after an export. Do not drop the table. |
| `public.users`, `public.order_item` tables | frozen archives | no reader, no writer | loses the only record of pre-migration data and the orphan `order_item` rows | **Not now.** Archive to a file, then drop in a separate, approved change. |
| `order_items` read path | written on every order, read only when reviews exist | dormant reader | none — it is a feature dependency | **Keep.** It becomes active with the review migration. |
| `inventory_movements` / `order_tracking_attempts` growth | append-only | unbounded history | deleting rows destroys the audit trail / rate-limit state | **Later.** Retention policy (e.g. prune tracking attempts older than 90 days) rather than table removal. |
| `products.status` column | written by `adjust_stock()`, rendered by manager screens | overlaps with the stock-derived status in `format.js` | reports and the inventory filter read it | **Leave.** Deriving it once more would be a UI refactor with no security benefit. |
| `staff` role in the `profiles.role` CHECK | accepted by the schema | no UI, no policy uses it (`is_manager_of()` is manager-only by design) | removing it is a constraint migration | **Leave.** Inert; documented as not-authorizing. |
| `product_reviews*` (pending migration) | absent | storefront already asks for them | — | **Decision needed, not cleanup.** Applying `20261203000100` activates `order_items` reads, `received_at` and reviews. |

---

## 7. Security posture summary

| Object | RLS | Policy set | Grants | Verdict |
| --- | --- | --- | --- | --- |
| `organizations` | on | read own org | `authenticated: SELECT` | scoped, minimal |
| `profiles` | on | own row / manager; update self / manager | `authenticated: SELECT, UPDATE`; no INSERT | role changes blocked by trigger |
| `products` | on | manager only (S/I/U) | `authenticated: SELECT, INSERT, UPDATE`; `anon: none` | cost data manager-only |
| `products_public` | n/a (view) | none — owner-rights view | `anon, authenticated: SELECT` (9 columns) | **intentional "UNRESTRICTED"**; see §4 |
| `orders` | on | own rows / manager | `authenticated`: 14-column SELECT only | internal columns withheld; writes only via RPC |
| `order_items` | on | via parent order | `authenticated: SELECT` | no browser write path |
| `inventory_movements` | on | manager | `authenticated: SELECT` | ledger, RPC-written |
| `order_tracking_attempts` | on | **none** | **none** | deny-all to the API |
| `suppliers` | on | manager, org-scoped | `authenticated: SELECT, INSERT, UPDATE`; no DELETE | soft delete only |
| `users` | on | **none** | **none** (revoked) | archive, unreachable |
| `order_item` | on | **none** | **none** (revoked) | archive, unreachable |

Related but outside `public`: the `avatars` bucket is private with four owner-only policies from
`20261127000400`; avatar URLs are signed, and `profiles.avatar_url` stores only the object path.

---

## 8. What this audit did not verify

* Live `pg_policies`, grants and ownership: the anon key cannot read the catalog. The RLS/grants
  columns above are read from the applied migration SQL, corroborated by live `42501`/`200`
  behaviour. Run `supabase/verify/post_migration_verify.sql` (read-only, owner session) for the
  catalog-level proof.
* Storage policies and bucket settings (no anon access to `storage.*`).
* `auth.users` contents and confirmation state (no service-role key in this project).
* That migrations were applied **in order and exactly once**: object existence and the live view
  column list match `0001`–`0003`, and the review objects confirm the review migration was not
  applied, but the migration history table itself was not read.
