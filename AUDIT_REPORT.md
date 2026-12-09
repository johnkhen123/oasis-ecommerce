# Oasis Clothing Org — System Audit and Repair Report

**Date:** 7 December 2026
**Application:** Oasis Clothing Org (React 19 + Vite + Tailwind 4 + Supabase)
**Live project:** `wmqyhtncfrwbetdhhzsb.supabase.co` (Clothing organization only)
**Scope of this pass:** whole frontend, every SQL migration, the live-schema evidence
already recorded in `supabase/DATABASE_INVENTORY.md` and `supabase/MIGRATION_AUDIT.md`,
and the two local PGlite harnesses.

> **What was and was not done.** Code and SQL changes were made and verified locally.
> **No SQL was executed against the live Supabase project**, no live row was read or
> written by this pass, and no live table, policy or storage object was changed.
> The three new/changed migration files must be applied by the owner (section 6).
> Live-only behaviour (real login, real checkout, real avatar upload) was **not**
> verified here and is not claimed to work.

---

## 1. How the audit was performed

| Area | Method | Result |
| --- | --- | --- |
| Application structure | Read all 40 source files under `src/` | React SPA, one provider (`AuthProvider`), manager panel + customer storefront in one app |
| Authorization model | Read migrations `0001`–`0006`, `20261203000100`, the two proposals | Organization-scoped RLS; all sensitive writes through `SECURITY DEFINER` RPCs |
| Business logic | Traced every `.from()` and `.rpc()` call from UI to SQL | Dashboard, catalog, inventory, suppliers, customers, reports, checkout, tracking, reviews, profile |
| Database behaviour | `supabase/tests/migration_harness.mjs` (PGlite/WASM PostgreSQL) | **337/337 checks pass**, including a full second (idempotent) migration pass |
| Review/order behaviour | `supabase/tests/product_reviews_harness.mjs` | **134/134 checks pass** |
| Frontend build | `npm run build` | exit 0 (657 kB bundle; chunk-size warning only) |
| Lint | `npm run lint` | exit 0, **0 errors**, 21 warnings (mostly pre-existing `set-state-in-effect` / `purity` notes, 2 from the new code) |
| Unit / integration / E2E tests | None exist in the project | Not run; see section 7 |
| Live Supabase | No credential/session available to this environment | **Not verified**; all live statements below are from recorded evidence |

A PGlite run proves SQL logic and idempotency. It does **not** prove the live project,
PostgREST, the Storage API, or real user data.

---

## 2. Architecture as it actually is

- **Identity:** Supabase Auth → `profiles` (1:1 with `auth.users`). `role` is
  `manager | staff | customer`; **no client session can change a role**
  (`profiles_guard()`); promotion is owner-only SQL.
- **Tenancy:** `organizations` (one row, `oasis-clothing`), `org_id` on `profiles`,
  `products`, `suppliers`, `orders`. Every manager policy calls
  `is_manager_of(<row org>)`. Supplier links are guarded by
  `products_supplier_guard()`.
- **Storefront:** reads `public.products_public`, an owner-rights view limited to
  catalogue columns and the default organization. `anon` has **no** grant on
  `public.products`, so `cost_price`, `sku`, `supplier_id`, `org_id` never leak.
- **Writes:** `place_order`, `adjust_stock`, `set_order_status`, `set_supplier_archived`,
  `track_order`, `confirm_order_receipt`, `submit_product_review`, and now
  `cancel_order`. `orders` has **no** INSERT/UPDATE/DELETE grant; `orders_guard()`
  makes customer data, totals and the item snapshot immutable.
- **Stock:** `products.stock` + `size_stocks` (jsonb) + append-only
  `inventory_movements` ledger. Checkout locks the product row and decrements both.
- **Guest checkout/tracking:** `place_order` accepts an idempotency key; `track_order`
  matches id **and** email and is rate-limited through `order_tracking_attempts`
  (SHA-256 email hash only).
- **Avatars:** private bucket, signed URLs, owner-only policies proposed in
  `supabase/proposed/20261204000100_storage_avatars_owner_policies_v2.sql`
  (still awaiting the owner's Section 0 preflight — see section 7).

---

## 3. Findings

### 3.1 Critical / high (repaired in this pass)

**F1 — Cancelling an order never returned stock (high, data correctness).**
`set_order_status()` only changed `orders.status`. The Dashboard and Sales screens
warned *"items are NOT returned to stock automatically"*, so every cancellation left
inventory permanently understated until a manager manually rebuilt it.
**Impact:** wrong stock, wrong low-stock alerts, overselling on the next order.
**Fix:** new `public.cancel_order(order, reason)` — manager-only, locks the order,
restores each `order_items` line to total stock and to its existing size key, writes one
`return` movement per line, records `cancelled_at` / `cancelled_by` / `cancellation_reason`,
and is a no-op on a retry. `set_order_status(..., 'Cancelled')` now delegates to it, so an
older tab cannot cancel without restocking. A cancelled order can no longer be reopened.
**Verified:** harness asserts 2 units returned, size restored, exactly one ledger row,
second call restores nothing and adds no row, the audit fields, customer/anon denial.
**Database change required:** yes — `20261207000100_order_cancel_and_public_sizes.sql`.

**F2 — The storefront could not see per-size stock (high, UX/overselling).**
`products_public` omitted `size_stocks`, so `sizeStockFor()` fell back to the product
total. A shopper could add 20 units of a size with 2 left and only learn at checkout.
**Impact:** avoidable checkout failures; the size picker could not disable sold-out sizes.
**Fix:** `size_stocks` added to `products_public` (appended column, still no cost data).
`src/lib/storefront.js:sizeStockFor()` already consumes it, so the picker now respects
per-size limits with no further UI change.
**Verified:** harness reads the column as `anon`; verify row 65 checks it; the reviews
harness proves no sensitive column was added.
**Database change required:** yes — same migration (and the canonical view definition in
`0003` was aligned so a re-run cannot drop the column).

**F3 — Duplicate SKUs were possible (high, inventory identity).**
Nothing in the database prevented two active products from sharing a SKU; only the form
had no check either. **Impact:** ambiguous stock, pricing and supplier records.
**Fix:** client-side pre-check with a readable message in `ProductCatalog`, plus a
database unique index on `(org_id, lower(btrim(sku)))` for **active** products. Archiving
releases a SKU; NULL/blank SKUs are allowed.
**Verified:** harness proves `' top-blk '` clashes with `'TOP-BLK'` and a distinct SKU is
accepted; index is idempotent on the second migration pass.
**Database change required:** yes — `20261207000200_products_sku_unique.sql`. It aborts
without changing anything and names every pre-existing duplicate, so run it separately.

**F4 — No password reset (high, operability).**
A manager or customer who forgot a password had no recovery path in the app.
**Fix:** "Forgot your password?" on the manager sign-in and in the customer account
panel sends a Supabase recovery email; a new `PasswordReset` screen handles the recovery
link and calls `supabase.auth.updateUser({ password })`. Minimum length 8, confirmation
field, expired-link message.
**Verified:** build + lint only. **Email delivery and the redirect allow-list were not
tested** (needs the owner's Supabase Auth settings and a real inbox).

### 3.2 Medium (open — documented, not changed)

**F5 — Dashboard does not show every metric in the brief.**
It shows revenue (day/week/month/all), orders, units sold, buyers, low stock, recent
orders, top sellers and a zero-filled trend, all from real queries. It does **not**
surface total/active products, out-of-stock count, total inventory units, completed-order
count, total customers or total suppliers as separate cards. **Recommendation:** add two
queries (`profiles` count, non-archived `suppliers` count) and extend the operations row;
the data and grants already exist. Not done here to keep this pass focused on integrity.

**F6 — No pagination on manager lists.**
Orders, movements (limited to 50) and customers are loaded in full. At the current volume
this is fine; at thousands of orders it will slow the dashboard and reports.
**Recommendation:** server-side `.range()` pagination plus a count, ordered by
`created_at desc`. No schema change needed (indexes already exist on `orders(org_id,
created_at desc)`).

**F7 — `products_public` is an owner-rights ("security definer") view.**
Supabase Advisor flags it. This is intentional and documented: the `WHERE` clause is the
boundary. Do **not** add `security_invoker = true` without giving `anon` a customer-facing
policy on `products`, or the storefront returns nothing. Any future column addition must be
reviewed (see `DATABASE_INVENTORY.md` §4).

**F8 — Reports were print-only.**
The brief asks for CSV where useful. **Fixed in this pass:** "Export CSV" downloads exactly
the filtered rows and totals currently displayed (order, date, status, payment, customer,
email, units, total). Print remains as "Print / PDF". No server export, no fake rows.

### 3.3 Low / accepted

- Legacy `users.password_hash` values are still stored but API-unreachable; purging is a
  data edit and needs explicit owner approval (`MIGRATION_AUDIT.md` R1).
- `users` and `order_item` are frozen archives, intentionally retained.
- `order_tracking_attempts` grows; `track_order()` deletes rows older than one day on a
  successful lookup. Adequate for now.
- Bundle is 657 kB (174 kB gzip); code-splitting the manager panel would help but is not a
  correctness issue.
- `staff` is a valid role with no management privileges, by design.

---

## 4. Module status

| Module | Data source | State |
| --- | --- | --- |
| Manager auth / roles / org scope | `profiles`, Supabase Auth, RLS | Working (migrations `0001`–`0003` applied live per project history) |
| Dashboard | `orders`, `products` | Working; metric coverage gap F5 |
| Products + variants + archive | `products`, `suppliers` | Working; SKU uniqueness added |
| Inventory + ledger + adjustments | `products`, `inventory_movements`, `adjust_stock` | Working |
| Suppliers + archive + linked products | `suppliers`, `products` | Working |
| Customers + guest grouping | `profiles`, `orders` | Working |
| Orders / status / receipt | `orders`, `order_items`, `set_order_status` | Working; cancellation fixed |
| Cancellation + restock | `cancel_order`, ledger | **New, local-only until applied** |
| Reports + CSV | `orders`, `products` | Working; CSV added |
| Storefront browse / cart / checkout | `products_public`, `place_order` | Working (per-size limits after migration) |
| Guest tracking | `track_order`, attempts ledger | Working |
| Reviews / ratings | `product_reviews*` | **Not deployed live** (migration `20261203000100` unapplied); UI degrades to "no reviews" |
| Profile / avatar | `profiles`, `avatars` bucket | Upload + signed-URL display fixed in code; **live storage policies still unfixed** (v2 proposal pending owner preflight) |
| Payment | `orders.payment_method` | Correctly manual/derived; no fake gateway |

---

## 5. What changed in this pass

| File | Change |
| --- | --- |
| `supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql` | New: cancellation audit columns, `cancel_order()`, `set_order_status()` delegation + terminal-Cancelled guard, `products_public.size_stocks`. |
| `supabase/migrations/20261207000200_products_sku_unique.sql` | New: duplicate-SKU pre-check and unique index for active products. |
| `supabase/migrations/20261127000300_rls_grants.sql` | Canonical `products_public` definition now includes `size_stocks`, so re-running `0003` cannot remove the column. |
| `supabase/verify/post_migration_verify.sql` | Rows 61–65: cancel function/grants, audit columns, delegation, SKU index, view column. |
| `src/pages/SalesTransactions.jsx` | Cancellation calls `cancel_order` with an optional reason; success banner with units restored; cancellation date/reason shown. |
| `src/pages/ClothingDashboard.jsx` | Same cancellation path; refreshes stock after cancelling. |
| `src/pages/ProductCatalog.jsx` | Duplicate-SKU check with a readable message before insert/update. |
| `src/pages/Reports.jsx` | CSV export of the displayed rows; print relabelled "Print / PDF". |
| `src/pages/Login.jsx` | "Forgot your password?" sends a Supabase recovery email. |
| `src/pages/PasswordReset.jsx` | New recovery screen (new password + confirmation). |
| `src/App.jsx` | Detects `PASSWORD_RECOVERY` and shows the reset screen. |
| `src/components/storefront/AccountPanel.jsx` | "Forgot your password?" for customers. |
| `src/components/icons.jsx` | `download` icon. |
| `supabase/tests/migration_harness.mjs` | Applies the two new migrations and asserts cancellation, idempotency, audit fields, denial, per-size restore, SKU uniqueness and the view column. |
| `supabase/tests/product_reviews_harness.mjs` | View column expectation updated to the ten intended columns. |

No table, column, row, policy or storage object was dropped. No existing record was
deleted or rewritten.

---

## 6. Deployment order for the owner (not executed here)

1. Review `supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql`.
2. Review `supabase/migrations/20261207000200_products_sku_unique.sql`. If it aborts, its
   message lists the duplicate SKUs; resolve them and re-run **only that file**.
3. Apply `20261207000100` **before** using the new Cancel button. Until it is applied,
   `cancel_order` does not exist and cancellation will show
   `function public.cancel_order(...) does not exist`.
4. If `20261203000100_product_reviews.sql` has not been applied, apply it to enable
   ratings/receipts/reviews; the UI already handles its absence.
5. Run `supabase/verify/post_migration_verify.sql` and expect `FAIL=0`.
6. Test one manager cancellation and confirm the stock and ledger changed once.
7. Avatars remain blocked on the separate v2 proposal: run its **Section 0** read-only
   preflight first; do not run 1A/1B/1C without reviewing the orphan evidence.

Everything above is SQL you paste/apply; nothing here runs it for you.

---

## 7. Honest limitations

- **No live verification.** No live session or service-role access was available, so no
  statement in this report should be read as "confirmed against production".
- **Password reset email flow is untested** end-to-end; Supabase requires the site URL /
  redirect URLs to allow the app origin.
- **Reviews are not live** until `20261203000100` is applied.
- **Avatars are not fixed live.** The private-bucket v2 proposal is still a proposal; its
  Section 0 output is the next required input.
- **No unit, integration or E2E suite exists.** Only the two PGlite harnesses, build and
  lint were run. Real sign-in, checkout, cancellation and upload were not clicked through.
- **New migrations are unapplied.** Their correctness is proven locally against a replica
  of the recorded live schema, not against the live database.
- **Dashboard metric coverage (F5)** and **pagination (F6)** remain open, deliberately.

---

## 7a. Update — final completion pass (same day)

F5 (dashboard metric coverage) and F6 (pagination) are now implemented, together with
per-size storefront availability UI, safe handling of legacy unallocated stock, date/CSV
exports for orders, and inventory/customer/supplier reports. A third harness
(`supabase/tests/ui_logic_harness.mjs`) was added. A read-only browser smoke test confirmed
the live storefront renders and that `products_public.size_stocks` is still absent live, so
the new migrations remain required. See `FINAL_PRODUCTION_READINESS_REPORT.md` for the
current labels, test counts and deployment checklist.

---

## 8. Recommended next steps, in order

1. Apply `20261207000100` and `20261207000200`; verify `FAIL=0`; test one cancellation.
2. Resolve the avatar v2 Section 0 preflight (three legacy ownerless files) and apply the
   avatar policies with the explicit orphan acknowledgement.
3. Apply the reviews migration if the storefront is to show ratings and receipt
   confirmation.
4. Add the missing dashboard counters (F5) and pagination (F6).
5. Add a small automated end-to-end smoke path (sign-in → product → checkout → cancel)
   against a disposable Supabase branch, since none exists today.
