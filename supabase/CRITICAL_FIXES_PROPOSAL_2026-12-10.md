# Two critical fixes — technical proposal (review only)

**Project:** `wmqyhtncfrwbetdhhzsb.supabase.co`
**Date:** 10 December 2026
**Status:** proposed. Nothing is applied, committed or deployed. The historical dataset
files are unchanged.

| Issue | Migration | Rollback | Verify |
| --- | --- | --- | --- |
| 1. Anonymous read exposure | `supabase/proposed/20261210000100_revoke_anon_direct_reads.sql` | `…_rollback_revoke_anon_reads.sql` | `supabase/verify/anon_read_denied_verify.sql` |
| 2. Cancelled order can be reopened | `supabase/proposed/20261210000200_cancelled_order_guard.sql` | `…_rollback_cancelled_order_guard.sql` | `supabase/verify/cancelled_order_guard_verify.sql` |

Recommended order: **issue 1 first** (it is a live data leak), then issue 2 (it protects the
numbers). Both are small, single-transaction files with a rollback file.

---

# Issue 1 — anonymous read exposure

## 1.1 What exists now

Read-only probes with the project anon key, 10 Dec 2026:

| Object | anon read | What came back |
| --- | --- | --- |
| `orders` | **yes** | 5 rows, including name, email, phone, address, `notes`, `idempotency_key`, `user_id` |
| `products` | **yes** | 24 rows, including `cost_price`, `sku`, `supplier_id` |
| `order_items` | **yes** | 6 rows |
| `inventory_movements` | **yes** | 5 rows with `org_id` |
| `profiles`, `suppliers`, `organizations`, `users`, `product_reviews` | no | `42501` |
| `products_public`, `product_reviews_public`, `product_ratings_public` | yes | storefront columns only |

Migration `0003` intends the opposite: anon gets the three views and EXECUTE on three functions,
and nothing else. `orders` is granted to `authenticated` **column by column**; `idempotency_key`,
`notes` and `user_id` are deliberately excluded.

## 1.2 Root cause

Three things stack up:

1. **A permissive SELECT policy for anon or PUBLIC exists on the four tables**, with
   `using (true)`. Policies are the row gate; with one in place, any grant shows every row.
2. **Table-level and column-level grants for anon (or PUBLIC) exist**, because a revoke from
   migration `0003` did not stick: either it never ran, a later grant was added, or a
   `supabase_admin` default privilege put it back.
3. **RLS does not filter columns.** Even with the right policy, a table SELECT grant exposes
   `cost_price`, `notes` and `idempotency_key`. That is why `0003` uses a view and a column list.

The exact cause cannot be read through the API. Sections 50/60 of
`diagnostics/database_inventory_readonly.sql` show whether RLS is off, and which policy is
permissive.

## 1.3 Smallest safe fix

One transaction, in this order:

1. **Drop** every policy that is on the four tables, covers `SELECT` or `ALL`, is `PERMISSIVE`,
   and is granted to `anon` or `public`. Name-independent: the live policy names are unknown.
2. **Revoke** the table-level grants, then the column-level grants (a table revoke does not
   remove column grants).
3. **Restate** the three public view grants.
4. **Keep** every `authenticated` grant and policy, and anon's EXECUTE on `place_order`,
   `track_order` and `default_org`.

Nothing is dropped, renamed or deleted. No row is read or changed. Step 0 aborts before any
change if `products_public` is `security_invoker=true` (the storefront would empty), or if a
table has no `authenticated` SELECT policy.

An optional, commented Step 4 hardens function ACLs. It stays off until section 50 shows an
unexpected anon EXECUTE grant.

### 1.3a Authenticated grants and PUBLIC inheritance (revision 2)

`authenticated` reads `orders` **column by column** (migration `0003`), and the other three
tables at table level. Two facts follow:

* `REVOKE ... FROM anon, PUBLIC` never names `authenticated`, so its table-level and column-level
grants cannot be removed by these statements. The file now proves this instead of assuming it:
  * Step 0 stores the exact `orders` column list that `authenticated` can read, in the
    transaction setting `oasis.orders_auth_cols`.
  * Step 2b compares the list after the revoke and **aborts the transaction** on any difference.
  * Step 2b also aborts if `authenticated` lost read access on any of the four tables, or if
    `anon` or `PUBLIC` kept any table or column grant.
* `PUBLIC` is a pseudo-role: every role inherits a PUBLIC grant. A workflow that relied **only**
on PUBLIC would break when PUBLIC is revoked, even though `authenticated` was never named. Step 0
therefore aborts when `authenticated` has no direct table-level or column-level grant on a table;
such a state means its access may come from PUBLIC alone. The same problem would exist for anon,
but anon is meant to lose access here.

The rule used: revoke from `anon` and `PUBLIC` only, require a direct grant for `authenticated`
first, then re-check the full ACL after the change.

One trap found in rehearsal: PostgreSQL's `has_table_privilege()` returns **true** for a privilege
inherited through `PUBLIC`. A check built on it would pass for a role whose only access is PUBLIC,
which is the exact case Step 0 must catch. Step 0 and the verify script therefore read `relacl` and
`attacl` with `aclexplode()` and look for an entry whose grantee is `authenticated` itself.

A second trap: a newly created function carries `EXECUTE` for `PUBLIC` by default. Verify section 70
fails when anon can call a manager RPC; that can mean the `0003` revoke never ran, not only that a
function is missing. The note is in the file.

## 1.4 Rollback

`20261210000100_rollback_revoke_anon_reads.sql` restores access, not the exact old permissions.
The old policy names, conditions and role lists are gone after the fix. The rollback:

* stops unless the fix has run and access has not been restored yet;
* recreates `to anon using (true)` policies under new names;
* restores table SELECT, or column grants only when the switch says so;
* restores PUBLIC policies and grants only when the snapshot shows they existed;
* prints the restore mode it used at the end of the run.

**Two modes, kept separate on purpose:**

| Mode | When | What it gives |
| --- | --- | --- |
| Exact | Only by hand: switches set from the snapshot, column grants pasted in step 3, then a grant-by-grant comparison | The original permission set. A recreated policy cannot copy the old name, condition or role list, so the policy part is always new |
| Minimum | Default, no snapshot or no hand work | anon read access: one new permissive policy plus a table grant per table. Broader than the snapshot when the original was column-level; narrower when PUBLIC is not restored |

Exact restoration needs the saved output of
`diagnostics/capture_anon_grants_before_fix.sql`, taken **before** the fix.
`verify/anon_access_restored_verify.sql` compares the restored state with that snapshot.
Without the snapshot, treat the result as minimum and say so in the change record.

## 1.5 Verification

* `anon_read_denied_verify.sql`: 48 read-only rows. Expect 0 FAIL.
  Covers anon table SELECT and column grants, permissive anon/PUBLIC policies, PUBLIC table and
  column grants, `authenticated` access in both shapes (table-level or column-level) plus its
  policies, the seven key `orders` columns and the full column list, the three views, anon
  EXECUTE on the three allowed functions, and anon EXECUTE on manager RPCs.
  A missing table, view or function gives a FAIL row, not a runtime error, because every object
  is resolved with `to_regclass` / `to_regprocedure` and the privilege functions run only when
  the object exists.
* API check (in the file): `GET /rest/v1/{orders,order_items,inventory_movements,products}`
  must answer `401`; `products_public` must answer `200`.
* App smoke test: storefront loads, checkout succeeds, tracking works, Sales/Reports/Dashboard
  load as a manager, Account panel loads for a customer.

Rehearsal result: after the fix the verify script returned 0 FAIL; after the rollback it
returned 8 FAIL, so the script detects the exposure.

## 1.6 Effects

| Area | Effect |
| --- | --- |
| Checkout | None. `place_order` is `SECURITY DEFINER`; anon keeps EXECUTE |
| Tracking | None. `track_order` keeps its anon grant; it never needed anon SELECT |
| Account history | None. `authenticated` keeps its column grant and its two policies |
| Sales, Reports, Dashboard | None. They run as a manager (`authenticated`) |
| Inventory | None. Manager reads keep working; writes were always RPC-only |
| Storefront | None. It reads `products_public`, which keeps its grant |
| Public API surface | Four tables become unreadable with the anon key. That is the goal |

Risks: if a live permissive policy was the only thing serving a manager screen (unlikely, since
managers hold their own policies), a screen could lose rows. Step 0 checks that each table has an
authenticated SELECT policy, and the smoke test covers the rest. If a live column grant for anon
existed that the snapshot missed, the rollback cannot restore it.

---

# Issue 2 — a Cancelled order can become Completed

## 2.1 What exists now

* `public.set_order_status(order, status)` (migration `0002`) accepts
  `Pending`, `Processing`, `Completed`, `Cancelled` and lets an order move between any two of
  them. Manager only, scoped to the order's organization.
* `orders_guard()` protects customer data, totals and items on UPDATE. It does not protect
  `status`.
* The Sales and Dashboard status dropdowns offer all four values. Choosing `Cancelled` calls
  `public.cancel_order()`, which **does not exist live** (migration `20261207000100` is not
  applied). The UI then shows "Cancellation is not available on this database yet."
  So cancellation from the UI currently fails; a Cancelled row can only come from legacy data or
  direct SQL.
* `20261207000100` (unapplied) already implements the complete rule: `cancel_order()` restores
  stock exactly once, routes `set_order_status('Cancelled')` through it, and blocks reopening.
* There is no `cancelled_at`, `cancelled_by` or `cancellation_reason` column live.

## 2.2 Root cause

Two layers, both needed:

1. **The only status function accepts reopening.** `Cancelled → Completed` is a normal update in
   `set_order_status()`. Nothing records that the stock came back, so revenue and stock disagree.
2. **Cancellation is not automatic.** Without `20261207000100` there is no restock path and no
   audit. A manager can restock by hand with `adjust_stock()`, then flip the order to
   `Completed` with the dropdown: the sale counts twice — once as revenue, once as units back on
   the shelf. The seeded historical sample makes this concrete: its two cancelled orders already
   have `return` ledger rows.

## 2.3 Smallest safe fix

Make `Cancelled` terminal in `set_order_status()`, and nothing else:

* same four statuses, same manager and organization checks, same no-op when the status is
  unchanged;
* if the stored status is `Cancelled` and the target is anything else, raise
  `A cancelled order cannot be reopened. Cancellation is final; place a new order instead.`
* `CREATE OR REPLACE` keeps the EXECUTE grants; the file restates them anyway;
* no table, column, policy, row or ledger change.

**Message correction (live check, 10 Dec 2026).** No live order is Cancelled, no `return`
movement exists, and `cancel_order()` answers `404`. With `20261207000100` unapplied, a
cancellation does not return stock, so a message that says "its stock was already returned" would
be false. The guard still refuses to reopen the order; only the wording changed. The guard can
block a cancelled order whose stock was never returned (for example a row cancelled by direct
SQL). That is intentional: revenue must never return without a new order. Restocking such an
order stays a manual, audited action through `adjust_stock()`.

It does **not** add restocking. Restocking stays manual (`adjust_stock`) until
`20261207000100` is applied. The guard is compatible with that migration: after it runs, its
function replaces this one and applies the same rule.

Preconditions: the function and `orders.status` must exist; the file **aborts** if
`cancel_order()` already exists, because then `20261207000100` owns the function and this guard is
redundant. It cannot silently overwrite the newer body.

**Added in revision 2: compare before replace.** `CREATE OR REPLACE` deletes the old body. The
live definition cannot be read with the anon key, so the file now checks it before writing: it
aborts unless the live body holds the three markers from migration `0002` (`Not authorized to
update this order`, `Unsupported order status`, `unchanged`). It also prints the live function
ACL (`proacl`) as a notice, so the operator sees it before commit. If someone edited the function
outside the repo, the migration stops and nothing changes.

## 2.4 Rollback

`20261210000200_rollback_cancelled_order_guard.sql` restores the exact `0002` body and comment.
It refuses to run if `cancel_order()` exists, because that would also remove the restock path, and
it refuses to run if the guard is not in the live body.

Exactness, stated plainly:

* **body and comment: exact.** The text is copied from migration `0002`; verify script section 57
  checks the same markers before the guard is applied, so the rollback returns to a known body.
* **ACL: minimum.** It restores `authenticated` EXECUTE with `anon` and `PUBLIC` denied. If the
  live ACL held another grant before the guard (for example `service_role`), that grant must be
  restored by hand from the pre-migration capture.
* no data, policy, table or column is changed.

## 2.5 Verification

* `cancelled_order_guard_verify.sql`, read-only, 14 rows: function exists, contains the guard,
  does **not** claim stock was returned, is `SECURITY DEFINER` with a fixed `search_path`,
  contains **no** restocking code (`inventory_movements`, `update public.products`,
  `size_stocks`), `authenticated` can call it, `anon` and `PUBLIC` cannot, prints the ACL and the
  live body hash, no unexpected status values, counts by status, cancelled orders vs `return`
  movements, whether `cancel_order()` is installed. A missing function or table gives a FAIL row,
  not a runtime error: the data rows read through `query_to_xml`, which resolves the table at run
  time.
* Behaviour test (commented; **staging copy only**, it writes inside a transaction and rolls
  back): a cancelled order cannot become `Completed`.
* App test: as a manager, open Sales, change a non-cancelled order through
  Pending → Processing → Completed; then try to reopen a cancelled order and expect the error
  message.

Rehearsal result (19 checks, 0 failures):

| Test | Result |
| --- | --- |
| Before the guard: `Cancelled → Completed` succeeds | Confirmed the bug |
| After the guard: `Cancelled → Completed` | Blocked with the intended message |
| After the guard: `Cancelled → Processing` | Blocked |
| `Cancelled → Cancelled` | No-op, `unchanged: true` |
| `Pending → Processing → Completed` | Works |
| Unknown status (`Shipped`) | Rejected as before |
| ACL after replace | `authenticated` yes, `anon` no |
| Rollback | Restores the old behaviour |
| Guard applied when `cancel_order()` exists | Aborts, function unchanged |
| Rollback applied when `cancel_order()` exists | Aborts |

## 2.6 Effects

| Area | Effect |
| --- | --- |
| Checkout | None. `place_order` is untouched |
| Tracking | None. `track_order` returns the stored status |
| Account history | A cancelled order stays cancelled; it cannot reappear as a live purchase |
| Sales | The status dropdown on a cancelled row returns a clear error instead of reopening it. Non-cancelled orders change as before. Cancelling from the UI still needs `20261207000100` |
| Reports, Dashboard | Revenue can no longer include an order whose stock was returned. Other status changes are unchanged |
| Inventory | None. This function never touched stock |

Risks:

* A mistaken cancellation becomes permanent for managers; only owner SQL can reverse it. This
  matches the rule that a cancellation is final. The guard applies even when no stock was
  returned, because live cancellation does not restock yet.
* Without `20261207000100`, cancellation still does not restock. The guard does not fix that.
* Applying `20261207000100` later is still recommended: it adds the audit columns and the
  exactly-once restock, and repeats the same terminal rule.

---

# Execution runbook

Do not run the two migrations in one go. Each is a separate decision with its own checks.

## R1. Before anything

1. Take a database backup or confirm the provider's point-in-time restore window.
2. Capture the pre-fix permission snapshot:
   `select * from` … run `diagnostics/capture_anon_grants_before_fix.sql` and **save the output**.
   It is the only record of the old policy names, conditions and grants.
3. Record the live function definition and ACL:
   `select prosrc, proacl from pg_proc where oid = 'public.set_order_status(bigint,text)'::regprocedure;`
   Keep the output. The workspace copy is the `0002` body; if the live body differs, stop.
4. Run `verify/cancelled_order_guard_verify.sql` section 57 and `anon_read_denied_verify.sql`
   before the fix, to record the starting state (FAIL rows are expected here).

## R2. Issue 1 — anonymous read exposure

Pre-migration checks (the file repeats them and aborts on failure):

* `products_public` exists and is **not** `security_invoker=true`;
* every one of the four tables has an `authenticated` SELECT policy;
* every one of the four tables has a direct (table or column) grant for `authenticated`;
* the grant snapshot is saved.

Apply `20261210000100_revoke_anon_direct_reads.sql` in the SQL editor. It is one transaction.

Post-migration checks:

* `anon_read_denied_verify.sql` → 48 rows, **0 FAIL**;
* API: `GET /rest/v1/{orders,order_items,inventory_movements,products}` with the anon key → `401`;
  `products_public` → `200`;
* as a manager: Sales, Reports, Dashboard, Inventory load; as a customer: Account shows orders;
* storefront: product list, product page, checkout, guest tracking work;
* record the Step 2b notices in the change log.

Rollback criteria — roll back at once if:

* a manager screen returns no rows or `42501` for a table that must be readable;
* checkout or guest tracking fails with a permission error;
* the storefront view returns `42501` or is empty.

Rollback: `20261210000100_rollback_revoke_anon_reads.sql`, then
`anon_read_denied_verify.sql` (FAIL rows are expected; access is back) and the API check
(`200` for the four tables). Say "minimum restoration" unless the snapshot was applied by hand.

## R3. Issue 2 — Cancelled order guard

Pre-migration checks (the file repeats them and aborts on failure):

* `orders.status` exists;
* `set_order_status(bigint, text)` exists and its body holds the `0002` markers;
* `cancel_order()` does **not** exist;
* the live `proacl` is recorded.

Apply `20261210000200_cancelled_order_guard.sql` in the SQL editor.

Post-migration checks:

* `cancelled_order_guard_verify.sql` → 14 rows, **0 FAIL** (section 57 shows the new body hash);
* as a manager: `Pending → Processing → Completed` still works;
* create a test cancelled order on staging (or use an existing one) and confirm the dropdown shows
  `A cancelled order cannot be reopened. Cancellation is final; place a new order instead.`;
* confirm stock is unchanged by the status change: read `products.stock` before and after.

Rollback criteria — roll back if:

* a legitimate non-cancelled status change fails;
* the error appears for an order that is not Cancelled (wrong status mapping);
* the migration aborts (then nothing was applied; investigate, do not force it).

Rollback: `20261210000200_rollback_cancelled_order_guard.sql`. It restores the exact `0002` body
and a minimum ACL. Then re-run `cancelled_order_guard_verify.sql`; sections 20, 25 and 35 will
FAIL by design.

## R4. After both

1. Decide on `20261207000100` (restock, audit columns). It repeats the terminal rule, so the guard
   becomes redundant but harmless. It also adds `cancel_order()`, which the UI already calls.
2. Re-review the historical dataset: the anon fix changes what the public can see, and the guard
   changes what a manager can do to cancelled rows.
3. Update the change record with: which mode each rollback would use, the verify row counts, and
   the saved snapshot path.

# Test evidence

All six files were rehearsed on throwaway PostgreSQL copies (PGlite) with the live catalogue
shape, stub roles, stub policies and stub auth functions.

| Rehearsal | Result |
| --- | --- |
| Issue 1 applied with the real grant shapes | `authenticated` orders column list identical before and after; anon and PUBLIC denied on all four tables |
| Issue 1 verify after the fix | 0 FAIL |
| Issue 1 verify after the rollback | FAIL rows return, so the script detects the exposure |
| Issue 1, `authenticated` holds only a PUBLIC grant | Step 0 aborts, nothing changed |
| Issue 1 verify with a table and its views dropped | FAIL rows, no runtime error |
| Issue 2 applied to the `0002` body | Guard blocks reopen with the neutral message; no restock code in the body |
| Issue 2 verify after the guard | 0 FAIL |
| Issue 2 verify with the function missing | FAIL rows, no runtime error |
| Issue 2 rollback | Exact `0002` body restored |
| Issue 2 guard applied to an edited live body | Aborts before replace, nothing changed |

18 assertions, 0 failures (`supabase/.tmp_rehearsal`, deleted afterwards). Nothing was run
against the production database.

**Known limits:** live policy names, function ACLs and migration history are still unknown to the
assistant. The Step 0 aborts and the verify scripts must confirm them on the live database. The
live `set_order_status()` body is compared by three markers, not by a full text diff.
