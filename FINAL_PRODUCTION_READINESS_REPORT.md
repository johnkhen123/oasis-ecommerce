# Oasis Clothing — Final Production Readiness Report

**Date:** 7 December 2026
**Application:** Oasis Clothing Management + Storefront (React 19 + Vite + Tailwind 4 + Supabase)
**Live project observed:** `wmqyhtncfrwbetdhhzsb.supabase.co` (Clothing organization)
**Scope:** full re-audit of the existing codebase, completion of the highest-value incomplete
modules, regression tests, a read-only browser session, and a second completion pass covering
migration preparation, avatar review, security regression tests and performance planning.

> **What this revision did and did not do**
>
> * Code and SQL were changed and verified **locally** (lint, build, four harnesses, a dev
>   server and read-only live probes).
> * **No SQL was applied to the live Supabase project.** No table, column, policy, storage
>   object or record was created, changed or deleted by this pass. No live migration or
>   storage policy was run.
> * No manager account was used, so manager-only screens (dashboard, catalog, inventory,
>   sales, suppliers, customers, reports) were **not clicked through**. Their figures,
>   filters, paging and CSV rows are now tested as shipped helpers; rendering and live
>   Supabase responses are still **NEEDS LIVE VERIFICATION**.
> * The live storefront **was** opened and rendered real data in the earlier pass. This pass
>   re-checked the live view shape and RPC surface read-only. Those are the only live
>   verifications claimed below.
> * The three legacy avatar files were confirmed publicly reachable by HTTP `HEAD` (status
>   only, no content downloaded). They were not deleted, moved or modified. Section 13 is a
>   focused investigation of exactly that exposure: the cause, the assets, the remediation
>   order and the rollback.

---

## 1. Completion labels used

| Label | Meaning in this report |
| --- | --- |
| **VERIFIED** | Exercised and confirmed, with the evidence named. |
| **CODE COMPLETE** | Implemented and locally compiled/tested, but not exercised in the real environment. |
| **NEEDS LIVE VERIFICATION** | Requires the live Supabase project or a signed-in deployed session to confirm. |
| **BLOCKED** | Cannot be completed safely without owner information, approval or a live change. |

---

## 2. Architecture (as it exists)

- **Identity:** Supabase Auth → `public.profiles` (1:1 with `auth.users`). Roles are
  `manager | staff | customer`. `profiles_guard()` prevents any client session, manager
  included, from changing a role or moving itself between organizations.
- **Tenancy:** `organizations` (one row, `oasis-clothing`), `org_id` on `profiles`,
  `products`, `suppliers`, `orders`, `inventory_movements`. Every manager policy calls
  `is_manager_of(<row org>)`; supplier links are guarded by `products_supplier_guard()`.
- **Storefront:** reads `public.products_public`, an owner-rights view limited to catalogue
  columns of active default-org products. `anon` has no grant on `public.products`, so
  `cost_price`, `sku`, `supplier_id`, `description`, `org_id` and `archived_at` do not leak.
- **Writes:** `place_order`, `adjust_stock`, `set_order_status`, `cancel_order`,
  `set_supplier_archived`, `track_order`, `confirm_order_receipt`, `submit_product_review`.
  `orders` has no INSERT/UPDATE/DELETE grant; `orders_guard()` keeps customer details,
  totals, items, payment method, order number and organization immutable.
- **Stock:** `products.stock`, `products.size_stocks` (jsonb), append-only
  `inventory_movements`. Checkout locks the product row and decrements both; cancellation
  restores both through one RPC.
- **Auth surfaces:** manager sign-in, customer sign-in/registration in the storefront account
  panel, forgot-password email, and a `PASSWORD_RECOVERY` reset screen.
- **Reporting:** in-app sales analytics, inventory/low-stock, customer purchase and supplier
  reports, each with a CSV export of exactly the rows shown.

---

## 3. Module status

| Module | Status | Evidence / notes |
| --- | --- | --- |
| Manager auth, roles, org scope | **NEEDS LIVE VERIFICATION** | RLS/functions proven in the PGlite harness; live sign-in not attempted. Login screen verified in the browser. |
| Manager dashboard | **CODE COMPLETE** | New real counts: active/total/archived products, out-of-stock, low-stock, units in stock, orders, pending, processing, completed, cancelled, customers, suppliers, revenue day/week/month/all-time, recent orders, top sellers, trend, status summary. |
| Product catalog | **CODE COMPLETE** | Add/edit/view/archive/restore, search, category filter, sort, SKU check, supplier assignment, images (one URL), per-size stock, archived excluded from storefront. |
| Inventory | **CODE COMPLETE** | Stock in/out/adjustment through `adjust_stock`, ledger, low/out filters, per-size tracking, paging. |
| Sales & orders | **CODE COMPLETE** | Search, status and date filters, paging, CSV, receipt view, status changes through RPC, cancellation with restock and audit. |
| Suppliers | **CODE COMPLETE** | Add/edit/view/archive/restore, search, linked products, organization-scoped, no delete path. |
| Customers | **CODE COMPLETE** | Registered + guest records, stable keys (profile id / checkout email), purchase history, totals. |
| Storefront | **CODE COMPLETE / partially VERIFIED** | Live home, category and product dialog rendered from the live catalogue. Checkout and order writes not executed. |
| Reviews | **VERIFIED (live, read-only)** | The live storefront rendered one published review and a 5.0 rating, so the review migration is applied live. |
| Reports | **CODE COMPLETE** | Sales, inventory, customer purchase and supplier reports; CSV exports match displayed rows; print/PDF via browser print. |
| Profile / avatar | **BLOCKED (live policy)** | Upload + signed-URL code exists; the private-bucket proposal still awaits owner approval. What remains blocked is the public bucket and the three legacy names — investigated in §13. |
| Password recovery | **CODE COMPLETE** | Recovery email request and reset screen exist; delivery/redirect needs the owner's Supabase Auth settings. |
| Payments | **CODE COMPLETE (by design)** | No gateway is simulated. Payment state is derived from order status and labelled as derived. |

---

## 4. Defects fixed in this pass

1. **Dashboard metric gaps (F5).**
   Added database-backed active/total/archived product counts, out-of-stock and units-in-stock
   totals, completed and cancelled order counts, registered customer count, active supplier
   count, and an explicit order-status summary. Counts use `head` requests, so no rows are
   transferred; a failed count shows `—` instead of a fabricated zero.
2. **No pagination on manager lists (F6).**
   Added a shared `Paginator` to Products, Inventory, Orders, Customers and Suppliers, with a
   page-size selector and correct "showing X–Y of N" text. Filters reset to page 1.
3. **Orders screen had no date range or export.**
   Added Today / 7 days / This month / All-time filters and a CSV export of the filtered set.
   The screen now tolerates a database without the cancellation audit columns and explains
   which migration is missing instead of failing the whole list.
4. **Cancellation errors were raw PostgREST text.**
   A missing `cancel_order()` or audit column now produces the exact migration name to apply.
5. **Per-size availability was invisible before choosing a size.**
   The product dialog now labels every size with its available quantity, disables sold-out
   sizes, starts on the first buyable size, clamps quantity to that size, and explains a
   sold-out selection. It falls back to total stock when the live view lacks `size_stocks`.
6. **Editing a legacy product assigned its stock to an arbitrary size.**
   Removed. A product with no size map now keeps its recorded units as **unallocated stock**;
   only quantities the manager explicitly types are assigned to a size. The form says so.
7. **Stock inputs could be saved as negative/non-integer values.**
   The product form now rejects non-integer or negative per-size stock, an implausible total,
   invalid price, empty name/categories/colours.
8. **Reports were sales-only.**
   Added inventory (with low/out counts and retail value), customer purchase (grouped by email)
   and supplier reports, each with its own CSV export. The existing sales CSV now uses the
   same quoting helper.
9. **Catalog fetched every column, including cost data it never rendered.**
   It now selects only the columns the screen and edit form use.

No working feature was removed, no table/column/row/policy was dropped, and no record was
deleted.

---

## 5. New files and notable changes

| File | Change |
| --- | --- |
| `src/lib/csv.js` | New shared CSV builder/downloader with correct quote escaping and a UTF-8 BOM. |
| `src/components/ui.jsx` | New `Paginator` component. |
| `src/pages/ClothingDashboard.jsx` | Real counts, catalogue/order/customer/supplier metrics, status summary, friendly cancel error. |
| `src/pages/SalesTransactions.jsx` | Date range, paging, CSV export, column fallback, friendly cancel error. |
| `src/pages/ProductCatalog.jsx` | Explicit columns, paging, filter resets. |
| `src/pages/Inventory.jsx`, `Customers.jsx`, `Suppliers.jsx` | Paging, filter resets. |
| `src/pages/Reports.jsx` | Inventory, customer purchase and supplier reports + CSV; shared CSV helper. |
| `src/components/storefront/ProductDetailModal.jsx` | Per-size availability, sold-out disabling, quantity clamping. |
| `src/components/AddEditProductModal.jsx` | Validated stock entry, unallocated-stock preservation, no arbitrary size assignment. |
| `src/lib/format.js` | `cancellationErrorMessage()` helper. |
| `src/lib/storefront.js` | Import specifier made explicit so the helpers can be tested in Node. |
| `supabase/tests/ui_logic_harness.mjs` | Node harness over the shipped helpers; now 22 checks including password-recovery URL logic. |
| `src/lib/admin.js` | New pure dashboard/order/report logic used by the shipped screens, so the figures can be tested without a browser. |
| `src/lib/authRedirect.js` | Recovery redirect and recovery-link detection helpers used by the manager login, account panel and app shell. |
| `supabase/tests/admin_logic_harness.mjs` | New 21-check harness: dashboard counts, order filters/paging, CSV rows, inventory/customer/supplier reports. |
| `supabase/tests/migration_harness.mjs` | New assertions: exact ten-column view, customer/manager role guards, profile isolation, SKU pre-check abort with no index, and cancellation with a removed size key. |
| `supabase/preflight/20261207000100_00200_preflight.sql` | Read-only preflight for the two pending migrations. |
| `supabase/preflight/20261207000100_00200_RUNBOOK.md` | Exact migration review, checksums, order, rollback and controlled cancellation check. |
| `supabase/diagnostics/legacy_avatar_objects.sql` | Read-only diagnostic for the three legacy avatar objects and their references. |
| `supabase/tests/avatar_exposure_check.mjs` | Credential-free read-only probe: reports whether the three legacy objects are anonymously readable; `--expect=private` asserts the post-fix state. |
| `supabase/proposed/AVATAR_CONTAINMENT_RUNBOOK.md` | Owner approval package: anon write-capability decision table, Option A (immediate containment) vs Option B (attribution-first), exact guarded SQL, order, expected results, rollback, verification and a 14-case test plan. |
| `supabase/proposed/AVATAR_STORAGE_REVIEW.md` | Safe owner-only policy design and separate no-deletion cleanup plan. |
| `docs/PERFORMANCE_REVIEW.md` | Staged server-side paging/aggregate/index plan; no schema change applied. |
| `package.json` | `test`, `test:ui`, `test:admin`, `test:db`, `test:reviews` scripts. |
| `FINAL_PRODUCTION_READINESS_REPORT.md` | This report. |

Database changes: **none in this pass.** The two migrations from the previous pass remain
unapplied and are listed in section 9.

---

## 6. Test results

### 6.1 Code-level / local (actually run)

| Check | Command | Result |
| --- | --- | --- |
| Database migrations & RLS | `node supabase/tests/migration_harness.mjs` | **383/383 checks, 0 failed** |
| Reviews & receipts | `node supabase/tests/product_reviews_harness.mjs` | **134/134 checks, 0 failed** |
| UI logic (format, stock, filters, CSV, recovery URL) | `node supabase/tests/ui_logic_harness.mjs` | **22/22 checks passed** |
| Manager-screen logic (dashboard, orders, reports) | `node supabase/tests/admin_logic_harness.mjs` | **21/21 checks passed** |
| Lint | `npm run lint` | **exit 0, 0 errors, 20 warnings** |
| Production build | `npm run build` | **exit 0** — 676.55 kB JS (178.43 kB gzip), 60.98 kB CSS |

The 20 lint warnings are the pre-existing `set-state-in-effect` / `purity` / fast-refresh
patterns in this codebase, not errors. No rule was disabled and no assertion was weakened.
The read-only migration preflight was also executed against a stub schema as a syntax check:
**8 result sets, exit 0**. That is a syntax check, not a live result.

The database harness proves, among other things:
- anon can read the catalogue view but not `products`, `orders`, `users` or cost columns;
- one order without a size restores its stock exactly once, including size stock, ledger and
  audit fields; a retry restores nothing;
- `set_order_status(..., 'Cancelled')` routes through `cancel_order`, and a cancelled order
  cannot be reopened;
- duplicate active SKUs are rejected, case/space-insensitively; archiving releases a SKU;
- blank SKUs coexist, and the SKU migration aborts on real duplicates without creating its
  index or changing a SKU;
- the storefront view returns per-size values, has exactly the ten intended columns, and hides
  description, organization, archive and cost columns;
- a customer sees only their own profile, a customer cannot promote themselves, a manager
  cannot promote another profile, and cross-customer profile/order reads return nothing;
- cancellation restores total stock but does not invent a size key that was removed from the
  map, and rejects an over-long reason before writing anything;
- the full migration set is idempotent and post-migration verification has 0 FAIL.

### 6.2 Read-only browser smoke test (**VERIFIED**)

Dev server: `http://127.0.0.1:5178` (Vite, loopback).

- Home page rendered with **24 live products**, category counts, new arrivals, best sellers
  and one **live published review** (5.0, “Drawstring Board Shorts”).
- The product dialog opened from a product card and rendered live price, colours, and per-size
  labels.
- “Staff access” opened the **Clothing Manager Sign In** screen with email/password fields and
  “Forgot your password?”.
- Browser console contained no errors (only Vite/React dev notices).

**Confirmed from the live project (read-only, this revision):**

- `products_public` returns exactly nine columns and **no `size_stocks`**; migration
  `20261207000100` is **not applied live**.
- The anon RPC probe for `public.cancel_order` returned `PGRST202` (“Could not find the
  function … in the schema cache”). On its own that can mean either a missing function or no
  anon EXECUTE, so it is supporting evidence only; the conclusive proof is the nine-column view
  (00100 creates the function and the view in one transaction).
- `product_reviews_public` exists and is readable, so the review migration **is** live.
- The three legacy avatar objects return **HTTP 200** from the public object endpoint; the
  bucket is currently exposing them. No content was downloaded.

**Not browser-tested:** any signed-in manager screen, checkout, cancellation, avatar upload,
password email delivery, or CSV download. Those need a live manager/customer session and, for
checkout/cancellation, the migration. The manager figures and CSV rows are tested as pure
shipped helpers (21/21), not against live Supabase responses.

---

## 7. Security findings

Verified in the local PostgreSQL harness (RLS with stubbed `auth.uid()`):

- Organization isolation: manager policies use `is_manager_of(row.org_id)`; another
  organization's products/orders are not visible, and cross-org supplier links are refused.
- Orders: customers read only their own rows; managers read their organization's; the API
  role has no INSERT/UPDATE/DELETE; totals/customer/items are immutable even for the owner
  role outside `place_order`.
- Internal columns (`idempotency_key`, `notes`, legacy `user_id`) are not granted.
- Guests can place and track orders; `track_order` requires id **and** email, stores only a
  SHA-256 email hash, throttles failures, and returns a fixed non-identifying projection.
- The catalogue view is owner-rights by design; its `WHERE` clause is the boundary. Adding
  columns is a security change and must be reviewed.
- No service-role key is used in the client; `supabaseClient.js` refuses to start when the
  configured key's JWT role is not `anon`.
- SQL functions are `SECURITY DEFINER` with pinned `search_path`, explicit authorization and
  bounded input; EXECUTE is revoked from PUBLIC and granted narrowly.
- Profile reads are self-or-manager: a customer sees one profile row (their own) and cannot
  read another customer's profile.
- Role escalation is blocked in the database: a customer cannot promote themselves and a
  manager cannot promote another profile; `profiles_guard()` restores the old role on every
  client-session update.
- Cancellation authorization is inside the RPC: a customer cannot cancel another customer's
  order (`Not authorized`), and anon cannot execute it at all.
- CSV exports are generated in the manager's browser from rows already permitted by RLS; there
  is no public export endpoint. They do contain customer name, email and phone, so the file
  inherits the manager's device/retention risk.
- The recovery redirect is origin + path only, and both the manager login and account panel
  use it; the app detects `type=recovery` in the hash before showing the reset form.

Open security items:
- **Avatar storage policies remain unapplied** (private-bucket v2 proposal). The live bucket
  is still public: all three legacy objects returned HTTP 200, and the earlier preflight found
  the legacy permissive upload policy. This is an active privacy finding, not a hypothetical.
  §13 identifies the exact cause (the bucket flag, not a policy), shows the three names are one
  stored image, and gives the containment order and rollback.
- `products_public.size_stocks` will expose per-size quantities to anonymous shoppers when
  applied. That is intentional and non-sensitive, but it is a public surface change.

---

## 8. Remaining issues and limitations

1. **Client-side pagination, not server-side.** Lists still load their rows, then page in the
   browser. At current volume this is correct and fast; at tens of thousands of orders the
   dashboard/report aggregation will need an aggregate view or RPC (`security invoker` or
   manager-gated) rather than reading every row. No such migration was added because it would
   change the live database and needs review.
2. **Dashboard aggregates read all orders.** All-time revenue, units sold and top sellers need
   the full history. Same scale limitation as above.
3. **Per-size storefront availability needs the live migration.** Code is ready and falls back
   safely; sold-out size disabling cannot be live-verified until `20261207000100` is applied.
4. **Cancellation needs the live migration.** Until applied, the app shows a clear instruction
   instead of a raw error.
5. **Avatar policies remain blocked** on the Section 0 preflight and the decision about the
   three legacy ownerless objects.
6. **Password reset delivery is untested.** The owner must allow the app origin in Supabase
   Auth redirect URLs and test with a real inbox.
7. **No multi-image gallery.** The schema stores one `image_url` per product; a gallery needs a
   new table/bucket design and was not invented here.
8. **No customer account-status field.** The schema has no `status`/`disabled` column, so no
   enable/disable UI was faked.
9. **Cancellation uses `window.prompt`/`window.alert`.** Functional, accessible enough for a
   manager flow, but not visually consistent with the app; replacing it with a modal is a
   UI polish task.
10. **Bundle size warning.** 676 kB / 178 kB gzip is a single chunk; code-splitting the admin
    panel would remove the warning but is not a correctness issue.
11. **Supplier history** is limited to currently linked products; there is no purchase-order or
    price-history table, so none was simulated.

---

## 9. Required manual migration steps (owner)

Nothing below was executed by the assistant. The full review, checksums, exact order,
controlled cancellation SQL and rollback notes are in
**`supabase/preflight/20261207000100_00200_RUNBOOK.md`**.

1. Run **`supabase/preflight/20261207000100_00200_preflight.sql`** (read-only). Expect the
   three pending facts and zero integrity/duplicate failures.
2. Apply **`supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql`**
   - adds three nullable cancellation audit columns + column SELECT grants;
   - adds `cancel_order(bigint, text)` with exact-once restock and audit;
   - routes `set_order_status(..., 'Cancelled')` through it and makes Cancelled terminal;
   - replaces `products_public` with `size_stocks` appended (same nine columns first).
3. Apply **`supabase/migrations/20261207000200_products_sku_unique.sql`**
   - aborts with a readable list if duplicate active SKUs already exist;
   - creates the partial unique index `products_org_sku_uidx`.
4. Run **`supabase/verify/post_migration_verify.sql`**; expect `FAIL=0` (65 checks locally).
5. Test one manager cancellation: stock and per-size stock rise once, one `return` ledger row,
   the order shows who cancelled it and why, and a retry changes nothing.
6. Open a product with recorded per-size stock in the storefront: sold-out sizes must be
   disabled and the dialog must show the real remaining quantity.
7. **Avatars:** run `supabase/diagnostics/legacy_avatar_objects.sql` (read-only), review
   **`supabase/proposed/AVATAR_STORAGE_REVIEW.md`**, then run v2 Section 0 only. Apply
   1A/1B/1C with an explicit decision for each of the three legacy files. Do not make the
   bucket public and do not delete an object without written approval.
8. **Reviews:** already live (observed). No action needed.
9. **Password reset:** in Supabase → Authentication → URL Configuration, allow the app origin
   and the recovery redirect; send one real reset email before relying on it.

Suggested order: 1 → 2 → 3 → 4 → 5 → 6. The app remains usable between steps; the only
degraded behaviour without step 2 is cancellation (clear error) and per-size storefront limits
(total stock fallback).

---

## 10. Deployment checklist

- [ ] Back up / confirm a Supabase restore point before applying SQL (owner action).
- [ ] Run `supabase/preflight/20261207000100_00200_preflight.sql` and read every result.
- [ ] Apply migrations in the runbook order; re-run verification until `FAIL=0`.
- [ ] Confirm `products_public` has exactly the ten intended columns and still no
      `cost_price`/`sku`/`supplier_id`/`description`/`org_id`/`archived_at`.
- [ ] Run `supabase/diagnostics/legacy_avatar_objects.sql`; decide each legacy file.
- [ ] Confirm the `avatars` bucket is private and only the four owner policies exist.
- [ ] Set the production auth redirect URLs (login + password recovery).
- [ ] Run `npm run test` (UI 22/22, admin 21/21, migrations 383/383, reviews 134/134).
- [ ] Run `npm run lint` (0 errors) and `npm run build` (exit 0).
- [ ] Before changing pagination/aggregation, record the `EXPLAIN` plans from
      `docs/PERFORMANCE_REVIEW.md` section 6.
- [ ] Sign in as manager on the deployed origin and exercise: dashboard counts → add product
      with per-size stock → adjust stock → checkout in a private window → status change →
      cancel → confirm restock and ledger → export each report.
- [ ] Verify a sold-out size cannot be selected in the storefront.
- [ ] Verify guest tracking with the order number and checkout email.
- [ ] Verify avatar upload/display with the private bucket and signed URLs.
- [ ] Confirm no console errors and no service-role key in the built bundle.
- [ ] Keep this report, `AUDIT_REPORT.md`, the migration runbook, the avatar review and the
      performance review with the deployment.

---

## 11. Bottom line

The application is structurally sound: organization-scoped RLS, RPC-only writes, an
append-only stock ledger, idempotent checkout and exact-once cancellation. This pass closed
the remaining dashboard, pagination, reporting, CSV, per-size selection and stock-editing
gaps, added a fourth regression harness (manager-screen logic), and confirmed the live
storefront renders.

It is not yet “production verified”: the two cancellation/SKU/per-size migrations are pending
(the live view still has nine columns and the anon `cancel_order` probe is `PGRST202`), manager workflows were not
exercised against the live project, and avatars still need the owner's storage decision — all
three legacy files are currently publicly readable. Apply section 9, then repeat the section 10
checks on the deployed origin. Until then, treat cancellation, per-size storefront limits and
avatar display as **NEEDS LIVE VERIFICATION**, and avatar policies as **BLOCKED**.

---

## 12. Second completion pass — required deliverables

### 12.1 Work completed

- Re-read the report, the two pending migrations, the verification script, the review migration
  and all four harnesses; re-checked the live project read-only.
- Extracted the dashboard/order/report calculations into `src/lib/admin.js` and wired the
  shipped Dashboard, Sales and Reports screens to it. The same code now has 21 regression
  checks instead of only being exercised by rendering.
- Added password-recovery URL helpers and wired the manager login, account panel and app
  shell; UI harness grew from 20 to 22 checks.
- Added database cases for profile isolation, role-escalation refusal, the SKU pre-check abort
  path, exact ten-column view shape and cancellation with a removed size key. Migration
  harness grew from 349 to 383 checks.
- Wrote a read-only migration preflight and runbook, a focused legacy-avatar diagnostic,
  an avatar policy/cleanup review and a performance review. No SQL was applied.
- Confirmed live: `products_public` has nine columns (conclusive that 00100 is pending); the
  anon `cancel_order` probe returned `PGRST202`; reviews are live; all three legacy avatar files
  return HTTP 200 publicly.

### 12.2 Files changed

The new files are listed in section 5. In addition:

| File | Change |
| --- | --- |
| `src/pages/ClothingDashboard.jsx` | Uses `dashboardSnapshot`; removed duplicated metric/catalogue code and unused imports. |
| `src/pages/SalesTransactions.jsx` | Uses `filterOrders`, `paginate`, `orderCsvRows`; removed the local copies. |
| `src/pages/Reports.jsx` | Uses the tested inventory/customer/supplier report builders. |
| `src/App.jsx`, `src/pages/Login.jsx`, `src/components/storefront/AccountPanel.jsx` | Use the tested recovery URL helpers. |
| `supabase/tests/migration_harness.mjs` | 34 new checks (349 → 383). |
| `supabase/tests/ui_logic_harness.mjs` | 2 new recovery checks (20 → 22). |

No database, storage policy or production record was changed.

### 12.3 Migrations reviewed and live status

| Migration | Review result | Live status |
| --- | --- | --- |
| `20261207000100_order_cancel_and_public_sizes.sql` | Additive audit columns, exact-once `cancel_order`, terminal Cancelled, ten-column view. No delete/truncate/table recreation. | **NOT APPLIED** — `size_stocks` absent (conclusive); anon `cancel_order` probe `PGRST202`. |
| `20261207000200_products_sku_unique.sql` | Partial unique index; aborts on duplicates and changes nothing; no row rewrite. | **NOT OBSERVABLE AS ANON**; treat as not applied until `pg_indexes` is checked. |

Exact checksums, dependency order and rollback are in
`supabase/preflight/20261207000100_00200_RUNBOOK.md`.

### 12.4 Tests executed and exact results

| Area | What was actually exercised | Result / label |
| --- | --- | --- |
| Dashboard counts | 21 admin-logic checks: revenue periods, cancelled exclusion, status counts, buyers, catalogue, low stock | **VERIFIED (logic)**; live manager screen **NEEDS LIVE VERIFICATION** |
| Product pagination/filtering | Storefront filter/sort helpers (UI 22/22); manager catalog paging compiles, not clicked | **CODE COMPLETE** |
| Inventory pagination/stock editing | `adjust_stock` + ledger + role checks in 383/383; paging compiles, not clicked | **CODE COMPLETE** |
| Order pagination/filtering/CSV | `filterOrders`, `paginate`, `orderCsvRows` in 21/21; rendering/download not clicked | **VERIFIED (logic)**; UI **NEEDS LIVE VERIFICATION** |
| Customer/supplier lists | Customer grouping by email/supplier report rows in 21/21; list UI not clicked | **CODE COMPLETE** |
| Inventory/customer/supplier/sales reports | Report builders in 21/21; CSV escaping in 22/22; live data not exported | **VERIFIED (logic)**; live **NEEDS LIVE VERIFICATION** |
| Product size availability | `sizeStock`/`sizeStockFor` in 22/22; view returns per-size values in 383/383 | **CODE COMPLETE**; live view lacks the column |
| Sold-out size restriction | Dialog logic present and helper-tested; not exercised live | **NEEDS LIVE VERIFICATION** |
| Quantity limits by size | `place_order` stock decrement/limit path in 383/383; UI clamp helper-tested | **VERIFIED (database logic)**; live UI not |
| Cancellation exact-once | 383/383: lock, retry no-op, one movement, audit, removed size key, long reason refusal | **VERIFIED (local DB)**; live **NEEDS LIVE VERIFICATION** |
| Reviews/receipts | 134/134: receipt authorization, idempotency, review rules, archived/org scoping, FKs | **VERIFIED (local DB)** |
| Avatar upload/access | 383/383: anon denied, cross-user read/update/delete denied, own-folder insert | **VERIFIED (local policy logic)**; live upload **BLOCKED** |
| Password recovery | 22/22: redirect is origin+path, recovery hash detected; both entry points wired | **CODE COMPLETE**; email delivery **NEEDS LIVE VERIFICATION** |
| Lint / build | `npm run lint` 0 errors / 20 warnings; `npm run build` exit 0 | **VERIFIED (local)** |
| Preflight SQL syntax | Executed against a stub schema; 8 result sets, exit 0 | **VERIFIED (syntax only)**; live results **NEEDS LIVE VERIFICATION** |

No assertion was weakened, no test skipped and no failure was reported as a pass. The preflight
syntax check initially caught a real bug (it queried `products_public.size_stocks` before the
migration that adds it); the query now reads `public.products`, which exists in both states.

### 12.5 Security findings

- **No client-session role escalation found.** `profiles_guard()` restores the old role; the
  harness proves a customer cannot promote themselves and a manager cannot promote another
  profile. Organization moves remain guarded by the manager policy's `WITH CHECK`.
- **No cross-customer profile or order read found.** A customer sees one profile (own) and
  zero rows for another customer; order policies are self-or-manager.
- **No anon storage access found.** The storage harness proves anon cannot select, insert,
  update or delete any avatar row, and another authenticated user cannot touch an object.
- **Live privacy finding: the three legacy avatar files are publicly readable.** HTTP `HEAD`
  returned 200 for each. This is the active reason avatar policy work is **BLOCKED**; the
  cleanup review proposes attribution or explicit acknowledgement, never silent deletion.
- **CSV exposure:** exports contain customer name/email/phone and are produced only in a
  manager browser from RLS-permitted rows. There is no public export endpoint, but there is no
  export audit log or retention control; treat files as sensitive.
- **Public surface change pending:** `products_public.size_stocks` exposes per-size quantities
  to anonymous shoppers once 00100 is applied. This is intentional availability information,
  not cost or supplier data.
- **Password recovery:** the request message does not reveal whether an email exists; reset
  links are short-lived Supabase sessions. Delivery/redirect configuration remains an owner
  action.
- **No service-role key in the client.** `supabaseClient.js` refuses a non-anon JWT role.

### 12.6 Remaining blockers

1. **Live migrations** 00100/00200 — explicit owner approval and application; no live
   cancellation or per-size storefront verification until then.
2. **Avatar storage** — owner decision for each of the three legacy names; policies unapplied,
   bucket currently public. Diagnosed and sequenced in §13.
3. **Password reset delivery** — Supabase Auth redirect URLs and one real inbox test.
4. **Signed-in end-to-end pass** — no manager/customer test account was used, so rendering,
   downloads, checkout, cancellation and avatar upload remain unverified live.
5. **Scale** — client-side paging and full-history aggregates are acceptable at current volume;
   the staged plan is documented, not implemented.

### 12.7 Exact owner actions required

1. Confirm a Supabase restore point.
2. Run `supabase/preflight/20261207000100_00200_preflight.sql`; require zero integrity and
   duplicate-SKU failures.
3. Apply `20261207000100` (SHA-256 `85320e36…a30237b`), then re-run preflight sections 1/3.
4. Apply `20261207000200` (SHA-256 `e9b05ebe…3cbca01`), then run
   `supabase/verify/post_migration_verify.sql` and require `FAIL = 0`.
5. Cancel one controlled pending order; confirm stock/per-size stock rise once, one `return`
   movement, audit fields set, and a retry restores nothing.
6. Open a sold-out size in the storefront and confirm it is disabled.
7. Run `supabase/diagnostics/legacy_avatar_objects.sql`; decide each legacy file in
   `supabase/proposed/AVATAR_STORAGE_REVIEW.md`; apply v2 Section 0, then 1A/1B/1C with explicit
   orphan acknowledgement. Never make the bucket public.
8. Set the production auth redirect URLs and send one real password-reset email.
9. Sign in on the deployed origin and exercise dashboard → product/per-size stock → checkout →
   status change → cancel → each CSV export → avatar → guest tracking.

### 12.8 Production deployment checklist

- [ ] Restore point confirmed.
- [ ] Preflight clean; both migrations applied in order; verification `FAIL = 0`.
- [ ] Ten-column view; no cost/SKU/supplier/description/org/archive columns exposed.
- [ ] One controlled cancellation and one sold-out size verified live.
- [ ] Avatar diagnostic reviewed; bucket private; four owner policies; three legacy files
      attributed or explicitly acknowledged (not deleted).
- [ ] Auth redirect URLs set; one real reset email opened and completed.
- [ ] `npm run test` → UI 22/22, admin 21/21, migrations 383/383, reviews 134/134.
- [ ] `npm run lint` 0 errors; `npm run build` exit 0.
- [ ] Manager/customer end-to-end pass on the deployed origin, no console errors.
- [ ] Performance measurements recorded before any server-side paging/aggregate/index work.
- [ ] Keep this report, the runbook, the avatar review and `AUDIT_REPORT.md` with the release.

---

## 13. Legacy avatar exposure — focused security investigation

**This section is the pre-migration deliverable for the three legacy avatar files.** It was
produced from outside the project, without credentials. No storage object was downloaded,
moved, renamed, overwritten or deleted; no bucket flag, policy, grant or database row was
changed; no migration was applied.

### 13.1 Findings

| # | Finding | Label |
| --- | --- | --- |
| F1 | Three objects in the `avatars` bucket are readable by a client with **no credentials at all** — 200 on `/object/public/avatars/<name>` **and** on `/object/avatars/<name>`, with no `apikey` and no `Authorization`. | **VERIFIED (live, HEAD only)** |
| F2 | The cause is the bucket-level flag `storage.buckets.public`, **not** an RLS policy. No policy edit alone closes this. | **VERIFIED (behaviour)**; the flag itself is re-read by diagnostic §1 / v2 §0.2 |
| F3 | All three names resolve to **one stored image** (identical `ETag` and identical 24,345-byte length). | **VERIFIED (metadata only)** |
| F4 | Which user each name belongs to cannot be settled without credentials; it needs one owner-run query. | **NEEDS LIVE VERIFICATION** |
| F5 | Anonymous **enumeration is not proven closed**: the bucket root is 400 and the storage list endpoint rejects a request with no `Authorization` header at the gateway, but an anon-key client still depends on a `SELECT` policy for role `anon`, and none is confirmed live. | **NEEDS LIVE VERIFICATION** — corrected and analysed in §14.2 |
| F6 | Whether the legacy permissive policy also lets an anon caller **write, overwrite or delete** avatar objects is unconfirmed. It moves severity from medium to high. | **NEEDS LIVE VERIFICATION — highest priority**; decision table in §14.3 |

**Severity: Medium today; High if F6 is affirmative.** Unauthenticated read of a single profile
photograph that cannot be found by browsing; the aggravating unknown is anonymous write access.

### 13.2 Exact assets

Bucket `avatars`, project `wmqyhtncfrwbetdhhzsb`. Object names verbatim:

| Object path (relative to bucket) | Bytes | MIME | `Last-Modified` |
| --- | --- | --- | --- |
| `0.04229469341977965.jpg` | 24,345 | `image/jpeg` | 2026-11-15 14:10:18 UTC |
| `0.1886278892180553.jpg` | 24,345 | `image/jpeg` | 2026-11-15 14:10:38 UTC |
| `1794752475596_w65gdoxyx9.jpg` | 24,345 | `image/jpeg` | 2026-11-15 14:21:39 UTC |

- All three sit at the bucket **root** — no `<uid>/` first segment, unlike every object the
  current client writes (`${session.user.id}/${Date.now()}.${ext}`).
- The two `0.<float>.jpg` names match a `Math.random()`-style name; the third matches
  `Date.now()` + random suffix, and `1794752475596` decodes to **2026-11-15 14:21:15 UTC** —
  24 seconds before that object's `Last-Modified`. That is consistent with a **pre-uid client
  version** writing to the root, not a manual or server-side upload. This is inferred from
  names and timestamps; the authoritative record is `storage.objects` (diagnostic §2).
- **One image, three names.** Identical `ETag` and identical length: three rows for the same
  bytes, so the number of distinct images in scope is **one**. This is the most useful fact for
  the decision — at most one photograph is involved, however many rows exist.
- No image content was read, and none is described here.

### 13.3 Why each object returns HTTP 200

Public bucket reads bypass row-level security. `storage.buckets.public = true` makes the storage
service hand out object bytes to any caller, which is why an unauthenticated `HEAD` succeeds.
Three controls make this a conclusion rather than an assumption:

1. a **nonexistent name** in the same bucket returns **400**, so 200 is object-specific;
2. the **bucket root** returns **400**, so there is no anonymous listing;
3. the response is **not a redirect** (no `Location`) and the bytes are served directly.

The `/object/avatars/<name>` route — the one that normally needs a JWT — also answered 200 with
no `apikey` and no `Authorization`. That is the same public-bucket behaviour, and it is why
"some policy is granting SELECT" is the wrong model here: **the flag is the grant.** Setting
`public = false` is necessary *and* sufficient to end the read exposure, and it applies to every
object at once, including ones nobody has classified.

The legacy permissive policy (the earlier preflight reported it as `Allow public avatar uploads`;
live it is `Allow public avatar uploads 1oj01fe_0` — the editor's collision suffix, see §14.1a)
is a **separate** exposure: it is plausibly what let an unauthenticated client create root-level
objects with no owner. Its live definition must be captured before any change (it is also the
rollback artifact), and its command decides the severity:

- `INSERT` only → anon could create junk objects, not touch real ones;
- `ALL` / `SELECT` / `UPDATE` / `DELETE` for `anon` or `PUBLIC` → anon could read, overwrite or
  **delete** any avatar. That is destructive and must be handled first.

That is F6, answered by `pg_policies` (v2 §0.3/§0.4 or diagnostic §7).

### 13.4 Ownership references and linked database records

Two sources can legitimately link a name to a person, both matched by exact name:

| Source | Why it counts as evidence |
| --- | --- |
| `public.profiles.avatar_url` | The app writes the object path here and signs it. A value equal to the name, or a URL whose last segment is the name, is an exact reference. |
| `auth.users.raw_user_meta_data->>'avatar_url'` | `handle_new_user()` copies this into `profiles.avatar_url`, so it can hold the same reference — or, for older signups, a full public URL. |

Ownership columns: `storage.objects.owner` (uuid, deprecated) and `owner_id` (text, what the
Storage API fills). The predicate reads `coalesce(owner_id, owner)`. Both are null for these
three, and the path has no uid, so **neither ownership route matches them**.

What cannot be settled from outside: the actual rows. `profiles_select` is `to authenticated`
only, there is no anon grant, and the names are not enumerable — so linkage, and even "is this
row referenced at all", needs a database session. It is **NEEDS LIVE VERIFICATION**, not
assumed. Run `supabase/diagnostics/legacy_avatar_objects.sql` (§2 objects, §3 profiles, §4 auth
metadata, §5 verdict, §9 duplicates).

| Result for a name | Meaning | Handling |
| --- | --- | --- |
| exactly one distinct user | attributable | §1A sets ownership; that user keeps the photo |
| zero users | unreferenced (a duplicate of the same image is likely here) | acknowledge in §1B; it stays stored and becomes unreachable |
| two or more users | ambiguous | do not guess; resolve manually or acknowledge |

Because all three names hold the same bytes, expect **duplicate or zero references** rather than
three different owners: one user re-uploading the same photo produced several rows. Attribute
each *name* by its own reference; never collapse them by content.

### 13.5 Is the content personal or sensitive?

Not determined by inspection — deliberately. The image was not downloaded or displayed. From
metadata alone:

- a 24 KB JPEG: a small, heavily compressed image in the size class of an avatar thumbnail, not
  a document scan or a full-resolution photo;
- it lives in `avatars`, was written by a client upload path, and would be referenced by
  `avatar_url` — all consistent with a **profile photograph**;
- a photograph of an identifiable person is **personal data**, and can be special-category data
  in some interpretations. Treat it as sensitive until the owner says otherwise.

**Conservative classification: personal data — treat as sensitive.** The owner can confirm by
opening one object in the Supabase dashboard; that inspection is theirs. This report contains no
image, no description of it and no personal information.

### 13.6 Risks

| Risk | Assessment |
| --- | --- |
| Unauthenticated disclosure | **Present.** Anyone with the exact URL gets the bytes, from any network, with no account. |
| Discoverability | **Low but not proven closed.** Names are random and the bucket root is 400; whether an anon-key client can list depends on a `SELECT` policy for role `anon` (§14.2). Treat as a leaked link until §11/§12 are run. |
| Link persistence | Public URLs already stored in `profiles.avatar_url`, browser caches and history keep working until the flag changes; a cached copy outlives any fix. |
| Anonymous write/overwrite/delete | **Unknown — F6.** If the legacy policy is `ALL`/`DELETE` for `anon`, avatars can be destroyed. Check first. |
| Fix causing an outage | **Controllable.** Flipping the flag hides the objects from their owners too unless they are attributed first; the app then shows the default avatar plus one console error, not a crash (§13.8). |
| Rollback re-opening the hole | **Real.** Restoring `public = true` restores the exposure exactly. Prefer a forward fix. |

### 13.7 Proposed remediation — nothing deleted, nothing applied

Order matters; every phase is independently reviewable and reversible. Phase 0 and 3 are
read-only and can run today.

**Phase 0 — capture the rollback artifact (read-only)**
1. `supabase/diagnostics/legacy_avatar_objects.sql` — save the whole output.
2. v2 §0.2–§0.4 — save the `avatars` bucket row and the **full definition of every
   `storage.objects` policy**. That text is the only way to restore the current state exactly.
3. `node supabase/tests/avatar_exposure_check.mjs` — save the "before" state (today: `EXPOSED`).

**Phase 1 — decide each name** from the §13.4 verdict (one user / none / several).

**Phase 2 — apply, in this order, with explicit owner approval**
1. v2 **§1A** — set `owner`/`owner_id` only on names with exactly one exact reference. It aborts
   unless the row count and the content fingerprint (id, name, `created_at`, metadata) are
   unchanged, so it cannot rename, replace or add an object. An empty `v_manual_owner` means
   nothing is guessed.
2. v2 **§1C** — rewrite `profiles.avatar_url` from a public URL to the object path, only where
   the object is now owned by that same profile. Without it those profiles keep requesting a
   URL that 404s the moment the bucket turns private.
3. v2 **§1B** — bucket private (5 MiB, `image/*` only) plus the four authenticated owner
   policies. It **aborts** while any object is ownerless unless its exact name is listed in
   `v_acknowledged_orphans`; acknowledging does not delete it, it only accepts that it becomes
   unreachable.

**Fast containment, if Phase 1 cannot be done today:** run **§1B alone** with all three names in
`v_acknowledged_orphans`. Exposure ends immediately and nothing is destroyed, but the photo also
stops rendering for its legitimate owner (default avatar, one console error) until §1A
attributes it and §1C rewrites the path. A defensible trade for a live privacy leak — the
owner's call, not a default.

**Phase 3 — verify** (§13.9), then observe for 30 days before any optional, separately approved
retirement of unreferenced duplicates.

### 13.8 Will this break uploads, profile images or authenticated access?

The `avatars` bucket has exactly one consumer: `src/components/storefront/AccountPanel.jsx`.
Inspected path by path:

| Path | Code | After §1B |
| --- | --- | --- |
| Upload | `upload('<uid>/<Date.now()>.<ext>', …, { upsert:false })` | Insert `WITH CHECK` requires first path segment = `auth.uid()` and owner null/self → **matches** the current client. |
| Display | `createSignedUrl(path, 3600)` | SELECT policy matches `coalesce(owner_id, owner) = auth.uid()` **or** the uid path → **matches** new uploads and legacy uid-path objects. |
| Legacy row with only `owner` set | — | Read through `coalesce(owner_id, owner)`; covered by a harness case. |
| Absolute URL already stored | `resolveAvatarUrl()` returns any `http(s)` value unchanged | **Breaks** for public-bucket URLs until §1C rewrites them; external (pasted) URLs keep working. |
| Cleanup of a failed upload | `remove([path])` | DELETE policy on the own object → still permitted. |
| Profile save | `profiles_update_self` | Untouched. |
| Other buckets | `product-images` etc. | §1B preserves bucket-wide legacy policies as per-bucket copies **before** dropping them; asserted in the migration harness (383/383), including that the copies never mention `avatars`. |

Uploads, signed-URL display and authenticated access are preserved **provided §1A runs before
§1B** for any name with a legitimate owner, or the owner accepts the temporary default avatar in
the fast-containment path. What genuinely breaks, by design, is **anonymous** read access to
those three URLs — that is the point.

Residual, unchanged by this work: a signed URL is a bearer link until it expires (3600 s here),
and `handle_new_user()` still accepts an arbitrary `avatar_url` from signup metadata, so a
profile can hold an off-platform URL. Restricting that to a same-bucket path is a separate,
additive change and is **not** included here.

### 13.9 Verification commands

Pre-fix state (run 7 Dec 2026 — result `EXPOSED`, 3 of 3):

```bash
node supabase/tests/avatar_exposure_check.mjs
```

After §1B this must exit 0 and print `no legacy avatar object is readable`:

```bash
node supabase/tests/avatar_exposure_check.mjs --expect=private
```

Raw check without the script (no credentials, headers only, no body):

```bash
BASE=https://wmqyhtncfrwbetdhhzsb.supabase.co
for n in 0.04229469341977965.jpg 0.1886278892180553.jpg 1794752475596_w65gdoxyx9.jpg; do
  curl -sS -o /dev/null -I -w "%{http_code} $n\n" "$BASE/storage/v1/object/public/avatars/$n"
done
# 400/401/403 for each after the fix; 200 means it is still exposed
```

Database-side confirmation (owner):

```sql
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars';
-- expect public = false, a limit <= 5242880, image/* only
select policyname, cmd, roles from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname like 'avatars\_%' order by 1;
-- expect exactly the four avatars_*_own policies, authenticated only
```

Then v2 §2 (expect `PASS`, plus `INFO` only for names deliberately acknowledged) and the §2.5
content fingerprint equal to the Phase 0 value — the proof that no object was renamed, replaced
or removed.

### 13.10 Rollback

Objects never change, so there is nothing to restore on the storage side; the fingerprint is the
evidence. Per phase:

**§1B (bucket + policies), in one transaction:**

```sql
-- 1. restore the bucket row captured in Phase 0
update storage.buckets
   set public = true,            -- exact captured value; do not "improve" it
       file_size_limit = null,   -- captured value
       allowed_mime_types = null -- captured value
 where id = 'avatars';

-- 2. recreate the legacy policy from the Phase 0 definition, verbatim.
--    Use the CAPTURED name exactly; live it is "Allow public avatar uploads 1oj01fe_0".
create policy "Allow public avatar uploads 1oj01fe_0" on storage.objects
  for <captured cmd> to <captured roles>
  using (<captured using>) with check (<captured with check>);

-- 3. drop the four replacement policies
drop policy if exists avatars_select_own on storage.objects;
drop policy if exists avatars_insert_own on storage.objects;
drop policy if exists avatars_update_own on storage.objects;
drop policy if exists avatars_delete_own on storage.objects;
```

This **re-opens the exposure**. It is break-glass for a broken deployment, not routine; a
forward fix (attribute the remaining name) is preferred.

**§1A (ownership).** Reverse only by object id, taken from the §1A `NOTICE` output:

```sql
update storage.objects set owner = null, owner_id = null
 where bucket_id = 'avatars' and id in ('<object-id-1>', '<object-id-2>');
```

This returns them to the ownerless state — useful for testing, and it re-creates the blocker
§1B guards against.

**§1C (profile paths).** Only meaningful together with the §1B rollback:

```sql
update public.profiles p
   set avatar_url = 'https://wmqyhtncfrwbetdhhzsb.supabase.co/storage/v1/object/public/avatars/' || p.avatar_url
 where p.id in ('<profile-id>')
   and p.avatar_url is not null
   and p.avatar_url !~* '^https?://';
```

This cannot recover a former public URL of a different shape; capture the affected rows before
§1C if that matters.

### 13.11 Owner approval steps

1. **Confirm F6 first** (v2 §0.3/§0.4): is the legacy policy `anon`-writable? If yes, treat it as
   an incident and contain before anything else.
2. Save the Phase 0 output (diagnostic, bucket row, every policy definition, the `EXPOSED`
   result) as the rollback artifact.
3. Open **one** object in the Supabase dashboard and confirm it is personal (§13.5). Do not
   share it.
4. Run the diagnostic and record the verdict per name (§13.4).
5. Approve §1A → §1C → §1B in that order, or approve **§1B alone with all three names
   acknowledged** as fast containment and attribute them later.
6. Run `--expect=private`, v2 §2 and the fingerprint comparison; attach the output.
7. Report the outcome here so the labels can move from **BLOCKED** to **VERIFIED**.

**Explicitly not done by this pass:** no object downloaded, displayed, moved, renamed, overwritten
or deleted; no bucket flag changed; no policy created, dropped or altered; no grant changed; no
`profiles` row updated; no migration applied. The only live requests were unauthenticated `HEAD`s
returning status and headers.

---

## 14. Avatar write-access review and containment decision

This section answers the open question from §13.1 (F6): **can an anonymous client write to the
`avatars` bucket?** Full package: **`supabase/proposed/AVATAR_CONTAINMENT_RUNBOOK.md`**. Nothing
was executed; no live SQL, bucket flag, policy or object was touched. Revision 2 (2026-12-08)
folds in the owner's read-only diagnostic run on production and corrects both the Option A
transaction and the diagnostic's conflict checks; see §14.1a and §14.8.

### 14.1 Findings

| # | Finding | Label |
| --- | --- | --- |
| W1 | Reads and writes are governed by **different mechanisms**. `public = true` serves object bytes; it grants **no** write. Upload, overwrite, metadata update and delete each require a permissive `storage.objects` policy for the caller's role. | **VERIFIED (platform behaviour + §13.3 controls)** |
| W2 | Anonymous **enumeration** is refused by the gateway, not by policy: the list endpoint returns 400 `headers must have required property 'authorization'` before any policy is evaluated. A real anon-key client does send that header, so listing then depends on a `SELECT` policy for role `anon`. | **VERIFIED (live, read-only)** |
| W3 | The `OPTIONS` preflight advertises `GET,HEAD,PUT,PATCH,POST,DELETE` for **every** bucket. It is CORS, not authorisation, and must not be read as "writes are allowed". | **VERIFIED (live, read-only)** |
| W4 | No owner-scoped `avatars_*_own` policy exists live. The bucket is still public and the legacy permissive policy is still present, which means `20261127000400_storage_avatars.sql` was never applied. | **VERIFIED (owner-run diagnostic, 2026-12-08)**; §6 step 1 PASS — the four owner policy names are free |
| W5 | Anonymous write capability therefore depends entirely on the legacy policy's `cmd` and `roles`. The possible shapes and their consequences are tabulated in §14.3. | **VERIFIED (owner-run diagnostic, 2026-12-08)** — `INSERT` to `{public}`: anonymous upload is granted; overwrite and delete are denied |
| W6 | All three orphan objects have `NULL` owner and a root path. The Storage API stamps `owner_id` from the JWT `sub`, so this is *consistent with* an anonymous upload path having existed — but an older Storage version would look identical. | **CIRCUMSTANTIAL — corroboration only**, now corroborated by W5's confirmed anonymous upload path |
| W7 | The legacy policy name is **not stable**: the live name is `Allow public avatar uploads 1oj01fe_0`, and the `_0` suffix is added by the policy editor when a name collides. Any guard or test that matches the full name breaks the next time the policy is saved. | **VERIFIED (live name) + platform behaviour** |
| W8 | Dropping the policy removes the RLS permission, not the SQL `GRANT`. A table-level `GRANT` to `anon` on `storage.objects` survives the drop and is inert **only** while `relrowsecurity` is true. | **CODE COMPLETE** — diagnostic §3b reports both; Option A's guard aborts if RLS is off |

### 14.1a Live results (owner-run, production, read-only, 2026-12-08)

The owner ran `supabase/diagnostics/avatar_write_access_review.sql` (revision 1) in the SQL
Editor of the production project. These are the answers §14.1 previously listed as unproven.

| # | Item | Live result |
| --- | --- | --- |
| 1 | Legacy policy name | `Allow public avatar uploads 1oj01fe_0` |
| 2 | Command | `INSERT` |
| 3 | Roles | `{public}` — includes `anon` |
| 4 | `USING` | none (INSERT has no USING clause) |
| 5 | `WITH CHECK` | `(bucket_id = 'avatars'::text)` |
| 6 | Anonymous upload | **GRANTED** |
| 7 | Anonymous delete | **DENIED** |
| 8 | Anonymous overwrite / metadata update | **DENIED** |
| 9 | Anonymous SELECT policy | none — the bucket flag controls reads |
| 10 | Objects in `avatars` | **6** |
| 11 | Ownerless objects | **3** |
| 12 | Unreviewed ownerless objects | **0** |
| 13 | Inventory verdict | `MATCHES the acknowledged list exactly` |
| 14 | `storage.buckets.public` | `true` |
| 15 | `file_size_limit` | `NULL` |
| 16 | `allowed_mime_types` | `NULL` |
| 17 | Rollback artifact completeness | `PASS` |

Two conflicts were reported by the same run:

- **step 2 `CONFLICT`** — the check looked for the policy under the unsuffixed name
  `Allow public avatar uploads`. The `_0` suffix is the policy editor's collision suffix, so the
  check could never find the live policy by that name.
- **step 3 `CONFLICT`** — the same hardcoded name was used to exclude "the legacy policy" from
  the "other anonymous grant" check, so the single real policy was counted as *another* grant.

Neither indicates a second policy: §14.1a item 17 confirms the artifact covered the whole policy
set, and the run reported exactly one policy. Both are corrected in revision 2 of the diagnostic
and in the revised transaction (§14.8).

The practical consequence, which the earlier sections could only guess at: **the exposure is an
anonymous upload path, not a full write path.** Combined with `public = true`, anyone can add a
file to the bucket and anyone can read it. Overwrite and delete were never open.

### 14.2 Corrections to §13

- **Enumeration (F5, §13.4, §13.6).** §13 said the names "are not enumerable" because the bucket
  root returns 400. That was too strong. The correct statement is narrower: an unauthenticated
  request with **no credential at all** cannot list, and the gateway rejects it before policy
  evaluation. Whether an **anon-key** client (the key is public and ships in the bundle) can list
  depends on a `SELECT` policy for role `anon` — and none is confirmed live. Until diagnostic
  §11 is run, treat discoverability as *low, not closed*.
- **Writes were never probed.** No upload, overwrite, metadata update or delete request was sent
  to the live project. A write probe is the only way to observe the policy from outside and it
  would mutate production, which is prohibited. The answer must come from `pg_policies`.

### 14.3 What decides anonymous write access

The preflight called it `Allow public avatar uploads`; the live name is
`Allow public avatar uploads 1oj01fe_0`. Its command and roles are the whole answer, and the
owner-run diagnostic supplied them: `INSERT`, roles `{public}`, `WITH CHECK (bucket_id =
'avatars'::text)`. The table below lists every shape the first draft had to allow for; **row 1 is
the live one.**

| Legacy policy shape | Anon upload | Anon overwrite | Anon delete | Anon read others' | Severity |
| --- | --- | --- | --- | --- | --- |
| `INSERT`, `anon`/`public` | **yes** | no | no | no | Medium — junk uploads served publicly |
| `SELECT`, `anon`/`public` | no | no | no | **yes (list)** | Medium — name enumeration |
| `UPDATE`, `anon`/`public` | no | **yes** | no | yes | **High** — replace any avatar |
| `DELETE`, `anon`/`public` | no | no | **yes** | — | **High** — destroy any avatar |
| `ALL`, `anon`/`public` | **yes** | **yes** | **yes** | **yes** | **Critical** — full control |
| `ALL`/`INSERT`, `authenticated` | no | no | no | per §12 | Medium — any signed-in customer |

Two properties to read off the same output, because they change the remediation:

1. **Bucket filter.** No `bucket_id` in `USING`/`WITH CHECK` means the policy serves **every**
   bucket, `product-images` included. Dropping it would revoke those too; the runbook's A3 step
   aborts in that case and hands over to v2 §1B, which recreates per-bucket copies first.
2. **Row scope.** No `auth.uid()` in the expression means *authenticated* users are not confined
   to their own folder either.

### 14.4 Current authenticated scoping, and conflict with the proposed policies

- **Today (VERIFIED):** the only policy is the legacy `INSERT` with `WITH CHECK (bucket_id =
  'avatars'::text)` — no `auth.uid()`. Any signed-in customer can therefore insert into any path
  in the bucket, and so can an anonymous caller. There is no `SELECT`, `UPDATE` or `DELETE`
  policy, so no customer can read, overwrite or delete another customer's avatar row through RLS
  today; reads are served by the public bucket flag instead.
- **Conflict with the proposal:** none exists, because the proposal's four policies do not exist
  yet. The one genuine incompatibility is with the **objects**, not the policies: the proposed
  predicates match `coalesce(owner_id, owner) = auth.uid()` or a `<uid>/` first segment, and the
  three legacy names match **neither**. That is precisely why the private-bucket change needs an
  explicit acknowledgement list instead of silently hiding them.
- **Do not run `20261127000400_storage_avatars.sql` for this.** It flips the same flag and drops
  the same policy but has **no orphan guard**, so it would hide the three names silently and skip
  the acknowledgement the runbook requires. The guarded path is the runbook, or v2 §1B.

### 14.5 Option comparison

| | **A — immediate containment** | **B — attribution-first** |
| --- | --- | --- |
| Exposure ends | minutes from approval | after attribution and rewrite complete |
| Preconditions | rollback artifact + acknowledged names | artifact + one verdict per name |
| Owner-visible impact | that one photo shows the default avatar until attributed | none |
| Destroys anything | no — objects untouched, ownership can be added later | no |
| Reversible | yes (restore artifact); reverting re-exposes | yes |
| Main risk | an unreviewed fourth ownerless name → guard aborts | exposure stays open while deciding; ambiguous names stall |

**Recommended: A now, then B's attribution steps later.** A closes a live unauthenticated read in
one reversible transaction, destroys nothing, and attribution afterwards restores the owner's
photo **without** re-opening public access. B is the better choice only if a few hours of one
default avatar is unacceptable.

### 14.6 Owner approval package

`supabase/proposed/AVATAR_CONTAINMENT_RUNBOOK.md` contains: the exact guarded `BEGIN … COMMIT`
block for Option A (with A0 preflight, A1 rollback capture, A2 bucket, A3 policy drop, A4 four
policies, A5 assertions), Option B's per-name SQL, the execution order, expected result per step,
rollback for every phase, post-change verification commands, and a 14-case test plan covering
upload, size/type limits, signed-URL retrieval, profile display after re-login, cross-user
read/delete/overwrite, anonymous read/upload/delete, own-object deletion, failed-upload cleanup,
other buckets, and a formerly-legacy name after attribution.

`supabase/diagnostics/avatar_write_access_review.sql` (revision 2) is the single read-only script
that returns the approval inputs: every policy, avatars reach, effective anon capability, RLS and
table grants, the ownerless objects and the acknowledgement verdict, the bucket configuration,
nine conflict checks (each with a `detail` column), the generated rollback SQL plus the exact
`drop policy` statement, and a one-screen summary.

Revision 1 was run by the owner on production (§14.1a); revision 2 exists because that run exposed
two name-dependent checks. The script still has to be run by the owner in the SQL Editor — **no
database credential exists on the development machine**: no service-role key, no `supabase` CLI, no
`psql`, no connection string, no `supabase/config.toml`. The browser client holds only the anon key
by construction (`src/supabaseClient.js` refuses any non-`anon` JWT), and `storage` / `pg_policies`
are not exposed through PostgREST.

No live change has been made. The bucket remains public, the three objects remain anonymously
readable, and `Allow public avatar uploads 1oj01fe_0` remains in place granting anonymous uploads,
pending explicit approval. Re-running §2.1 of the runbook is the only way to change that, and it
is refused by the guard if any of the assumptions in §14.1a changed.

### 14.7 Still unproven

1. Whether `storage.objects` carries table-level grants to `anon` that survive the drop, and that
   RLS is enabled — diagnostic §3b. The revised guard aborts if RLS is off; the grant values have
   not been read yet.
2. Whether the policy is still named `Allow public avatar uploads 1oj01fe_0` at run time. A0
   resolves the observed name, then the prefix, and aborts on ambiguity; its notice must be
   reconciled with diagnostic §6 step 2 and §7d.
3. Which user, if any, each of the three legacy names belongs to — Option B's evidence query has
   still not been run.
4. Whether a fourth ownerless object has appeared since 2026-12-08. The acknowledgement check
   aborts if it has, which is the safe outcome but must be read, not retried.
5. Live upload, overwrite and delete behaviour. The policy matrix predicts upload granted,
   overwrite and delete denied, but no write was sent to production — that is prohibited.
6. The 14-case test plan with two controlled accounts, after the change.
7. The corrected transaction and revision 2 of the diagnostic have been exercised only against a
   local PGlite stub (172/172 checks), never against the live catalog.

### 14.8 Revision 2 — what changed, and why

Five corrections, all driven by the live run:

1. **The transaction targets the resolved policy, not a fixed name.** A0 holds
   `v_live_name := 'Allow public avatar uploads 1oj01fe_0'`, resolves it when that policy is still
   a permissive anonymous `INSERT`, falls back to the prefix `Allow public avatar uploads` when the
   suffix has changed, and **aborts** when zero or more than one policy matches. The name is only
   ever used through `format('drop policy %I …')`, so spaces and the suffix are quoted correctly.
2. **The conflict checks exclude the resolved policy.** Revision 1 excluded the hardcoded name
   `Allow public avatar uploads`, so the live policy counted as *another* anonymous grant. Revision
   2 excludes the set it actually resolved, which is why step 4 is `PASS` on the live shape and
   still catches a genuine second grant.
3. **A surviving SQL `GRANT` is treated as a real question.** Dropping a policy removes the RLS
   permission, not the `GRANT`. Diagnostic §3b reports `relrowsecurity` and
   `has_table_privilege('anon', 'storage.objects', …)`; A0 aborts if RLS is off, and §6 step 9
   records the grant values as `INFO`.
4. **Preservation is asserted, not assumed.** A5 compares every non-target policy byte for byte,
   every bucket row outside `avatars`, the `storage.objects` row count, the avatar row count, and
   a content fingerprint over `id|name|created_at|metadata`. A0 snapshots all of them first.
5. **Ambiguity and extra grants are stop conditions.** A second anonymous policy must be named in
   `v_also_drop` (each entry validated) or the run aborts; an authenticated-only policy that reaches
   avatars is caught by A5 and rolls the transaction back.

Check numbering, revision 1 → revision 2 (still nine rows):

| rev 1 | rev 2 | Meaning |
| --- | --- | --- |
| step 1 | step 1 | the four proposed policy names are free |
| step 2 | step 2 | the legacy policy is resolvable and unique — now prints the exact name in `detail` |
| — | step 3 | new: the resolved policy is bucket-scoped to avatars and names no other bucket |
| step 3 | step 4 | no *other* anonymous permissive policy reaches avatars — now excludes the resolved names |
| step 4 | step 5 | no bucket-wide permissive policy |
| step 5 | step 6 | no policy spans avatars and another bucket |
| step 6 | step 7 | no restrictive policy reaches avatars (`INFO`) |
| — | step 8 | new: `relrowsecurity` on `storage.objects` |
| — | step 9 | new: table-level grants to `anon` (`INFO` unless RLS is off) |

Local evidence for the revision: `npm run test:avatar-policy` runs
`supabase/tests/avatar_policy_harness.mjs`, which extracts the Option A block **from the runbook**
and executes it against a PGlite stub shaped like the live project. **172/172 checks pass**, covering
the success path, 14 abort paths (each verified to leave every policy, bucket and object row
unchanged), a refused second run, and revision 2 of the diagnostic (nine checks all `PASS`/`INFO`,
the exact live name in step 2, `MATCHES the acknowledged list exactly`, artifact `PASS`, and the
exact `drop policy` statement).

Two files still match the **unsuffixed** name and are deliberately untouched, because neither is
part of the approved path: `supabase/migrations/20261127000400_storage_avatars.sql` (its known-name
list; it has no orphan guard and must not be run) and `supabase/verify/post_migration_verify.sql`
(which verifies that migration). If either is ever used, its name list has to be widened first —
otherwise it reports success while `Allow public avatar uploads 1oj01fe_0` remains.
