# Oasis Clothing — Database Migration Safety Audit

**Scope:** `supabase/migrations/0001…0006`, `supabase/preflight/preflight_readonly.sql`,
`supabase/verify/post_migration_verify.sql`, and the frontend queries they must support.

**Nothing was applied to the live Supabase project.** No row was created, changed or deleted.
No SQL was run against `wmqyhtncfrwbetdhhzsb.supabase.co` beyond read-only REST `GET`s.

---

## 1. How this was checked

| Check | Method | Result |
| --- | --- | --- |
| Live schema shape (tables, columns, missing objects) | Read-only PostgREST `GET` with the anon key | `profiles` missing; live columns captured (see §2) |
| Live grants / RLS | Same, plus the recorded preflight results | RLS off, anon holds SIUD on all five tables |
| SQL validity, ordering, idempotency | Executed against **PostgreSQL 19 (PGlite/WASM)** in a throwaway database, with `auth`/`storage` schemas and roles `anon`/`authenticated` stubbed, and the legacy tables rebuilt from the live column list | 0001–0006 apply cleanly; **286 behavioural checks pass across three storage layouts, six id-sequence states and a blended-policy abort case, 0 fail**; a second full pass creates no duplicates, keeps the bucket-scoped copies unduplicated and removes a re-seeded legacy policy again |
| Storage ownership shape | Supabase Storage docs (`owner_id` is the documented `text` column; `owner` is a deprecated `uuid`) plus the tracked `text = uuid` policy bug reports | `owner_id` is what the Storage API fills; `owner` is being removed |
| Storage policies | 0004 executed against three stubbed `storage.objects` shapes: both columns, `owner_id` only, `owner` only | Policies created in all three; own-object insert/select/update/delete allowed, foreign object and foreign folder denied |
| Legacy storage policy (this review) | The live project's `Allow public avatar uploads` seeded as a permissive `for all to public using (true)` policy, plus `avatars_public_read`, an unscoped anon insert policy and an unrelated `product-images` policy, **before** 0004 runs | All three avatars-related policies removed, but the two bucket-wide ones replaced first by `preserved … on product-images` copies, so anonymous read/write on `product-images` still works; anon insert/select/update/delete on avatars denied afterwards; the unrelated bucket policy untouched; the negative control proves anon could write before 0004 and cannot after; verification is proven to FAIL if the legacy policy is re-added; a policy spanning avatars and another bucket is proven to abort with a full rollback |
| Frontend compatibility | Reviewed every `.from()/.rpc()` call in `src/`, and every column each screen reads | Storefront reads the catalogue view; orders read an explicit column list; manager screens unchanged |
| Build / lint | `npm run build`, `npm run lint` | exit 0 / 0 errors (20 pre-existing warnings) |

The harness is **not** a substitute for the live database. It stubs `storage.objects` itself and
does not run the Storage API, so it proves the policy *logic* (including which policies 0004
removes) but not how the API sets `owner_id`, how signed URLs behave, or whether the SQL editor's
role may alter `storage.objects` in the real project — a privilege failure there aborts 0004 with a
message rather than leaving the bucket open. It also does not run PostgREST, the real schema
cache, or the real data. Repeat it with:

```bash
npm install --no-save @electric-sql/pglite
node supabase/tests/migration_harness.mjs
```

---

## 2. Live database as found (read-only evidence)

```
products   : id, name, category, size, color, price, stock, status, created_at, image_url, size_stocks
orders     : id, customer_name, phone, address, payment_method, items, total_amount, status,
             created_at, user_id, customer_email          <- integer user_id, no customer_id
users      : user_id, full_name, email, password_hash, role, created_at
order_item : order_item_id, order_id, product_id, quantity, unit_price, created_at
suppliers  : supplier_id, supplier_name, contact_person, email, phone, address, created_at  (0 rows)
```

`GET /rest/v1/users` returned `password_hash: "customer_default"`; `GET /rest/v1/orders`
returned order `10`; `public.profiles` returned 404. Rows: products 24, orders 1,
order_item 1, users 1, suppliers 0.

---

## 3. Security issues found

### Critical (live exposure today)

**S1. `public.profiles` does not exist.**
Every sign-in authenticates but resolves to no role, so nothing can be authorized. Nothing in the
frontend can fix this; the schema is the missing piece.

**S2. RLS is disabled on all five tables and `anon` holds SELECT/INSERT/UPDATE/DELETE.**
The publishable/anon key can read and write customers, orders and suppliers, and read
`users.password_hash`. Anyone with the site's anon key (it ships in the JS bundle) can do this.
Fixed by `0003`.

**S3. Legacy credentials are stored in `public.users.password_hash` (`"customer_default"`).**
`0003` removes all API access to that table, but the value itself stays in the database.
Purging it is a data change and needs your explicit approval — see §7, item R3.

### High (defects in the migration package itself)

**S4. `public.products.cost_price` would have leaked to the storefront.**
`0001` adds `cost_price`, `sku` and `supplier_id`; the original `0003` granted `anon` `SELECT` on
the whole table. RLS filters rows, not columns, so every catalogue visitor could read cost prices.
**Fixed:** `anon` now has no grant on `public.products`; the storefront reads a narrow view
`public.products_public` (id, name, category, size, color, price, stock, status, image_url) that
only returns active products of the default organization. `src/pages/CustomerShop.jsx` was
switched to that view.

**S5. `0003` would have aborted on a real PostgreSQL server.**
`v_roles := v_roles || current_user || 'postgres'` — `current_user` and `pg_roles.rolname` are of
type `name`, and PL/pgSQL resolves the chain through SPI as `text || text`, raising
`malformed array literal: "postgres"`. The whole lock-down migration would have rolled back.
**Fixed:** the role list is built with `array_append(..., ::text)`. This is exactly the class of
bug that only appears when the SQL is executed, which is why it was run in §1.

**S6. Existing orders would have disappeared from the customer's history.**
Live `orders` has `user_id` (integer, legacy `public.users`) and no auth-uuid column. `0001`
added `customer_id` but never populated it, so the one existing order matched nobody.
**Fixed:** `0001` links existing orders to the profile that owns the same email address, and only
for rows whose `customer_id` is still NULL.

**S7. Guest checkout could have failed on `orders.user_id NOT NULL`.**
`place_order()` writes `customer_id` and never `user_id`. If the legacy column is NOT NULL, every
guest order would be rejected. **Fixed:** `0001` drops that constraint when it is present (notice
logged) and the preflight reports it.

**S8. Id sequences could be behind the data.**
Rows seeded with explicit ids do not advance a sequence. `0001` now advances `products.id` and
`orders.id` sequences — identity columns included — past `max(id)`, and `0006` does the same for
`suppliers.supplier_id`. Without this, "Add Product" and checkout can fail with a duplicate key.
The first version of that block compared `last_value` with `max(id)`, which is wrong in both
directions: with `is_called = false` the stored `last_value` **is** the next value, so
`last_value = max(id)` (`setval(max, false)`, or a fresh identity sequence) left the sequence
about to reuse an existing key; with `is_called = true` a sequence already in step
(`last_value = max(id)`, next = `max(id) + 1`) was treated as behind. Both branches now compute
`case when is_called then last_value + 1 else last_value end` and test `next <= max(id)`, exactly
as `0006` does, and both re-read the state afterwards and `raise exception` if the next id would not
be strictly greater than every existing id. A sequence already ahead of the data is never rewound.

**S9. `staff` held full manager powers.**
`is_manager_of()` accepted `('manager','staff')` while the dashboard is manager-only. A staff
account would have had database-level access to orders, stock and suppliers that the UI never
shows. **Fixed:** the function now means manager only.

**S10. Any manager could change roles from the browser.**
`profiles_guard` only restored `role` for callers who were *not* managers, so a stolen manager
session could promote an accomplice or demote the owner. **Fixed:** no client session can change
any role; promotions are owner-only SQL (`auth.uid()` is null in the SQL editor).

**S19. A legacy Storage policy would have kept the avatars bucket open.**
The live project carried a policy named `Allow public avatar uploads` on `storage.objects`. The
previous 0004 draft only dropped the `avatars_*` names it created, and verify row 310 only looked
for `avatars_public_read` / `avatars_public_select`; both would have passed with the legacy policy
still in place. Storage policies are permissive by default and OR-ed together, so one anon/PUBLIC
policy defeats all four owner policies — the 41/41 PGlite run could not see this because it never
seeded the live policy.
**Fixed:** 0004 reads `pg_policies` and removes every policy that can reach the avatars bucket: the
known legacy names, anything whose `USING`/`WITH CHECK` expression references the `avatars` bucket,
and any bucket-wide permissive policy with no `bucket_id` filter (which applies to every bucket).
Policies scoped to another bucket are left exactly as they are; a bucket-wide policy is not deleted
but re-scoped per bucket first (S21). Verify rows 310/311/312 now assert the known names are gone,
that no anon/PUBLIC policy can reach avatars by any route, and that nothing beyond the four intended
policies touches the bucket; row 320 checks the four definitions themselves. The harness re-adds the
legacy policy and proves verification then fails.

**S21 (this review). A bucket-wide policy made the avatars sweep a multi-bucket problem.**
Phase 1 dropped every permissive anon/PUBLIC policy whose expression has no `bucket_id` filter.
Such a policy applies to every row of `storage.objects`, so that `DROP` also removed whatever it
granted on `product-images` — and on any bucket added later. The live offender is exactly that
shape: `Allow public avatar uploads` is `for all to public using (true) with check (true)`, so
dropping it would have revoked anonymous reads/writes on `product-images` as a side effect of a
security fix, visible only in a NOTICE. A security migration must not silently break another
feature, and a policy that grants every role access to every bucket is also the single largest
permission in the project, so its removal has to be deliberate.
**Fixed:** 0004 now classifies every `storage.objects` policy by the buckets it can reach, before it
touches anything: no `bucket_id` anywhere -> bucket-wide (reaches avatars); `bucket_id` present and
the condition names `avatars` -> avatars-scoped; `bucket_id` present and avatars is not named ->
cannot reach the bucket and is left alone. For each bucket-wide policy it creates one bucket-scoped
copy **per other bucket in `storage.buckets`**, keeping the original command, roles and condition
verbatim and appending `bucket_id = any (array[<bucket>]::text[])` to both `USING` and `WITH CHECK`
(`WITH CHECK` falling back to `USING` when the original omitted it). The copies never mention the
avatars bucket, so they cannot be a second path into it. Only after the copies exist is the original
dropped — a failed create aborts the file with the original still in place, so no bucket ever loses
access. A policy whose condition names avatars **and** another bucket cannot be split from text, so
the file aborts before any DDL, naming the policy and telling the owner to split it; a bucket-wide
policy with unreadable `storage.buckets` aborts for the same reason. Remaining policies are listed
in a NOTICE (a restrictive bucket-wide policy cannot grant access, so it is left rather than
removed, which would loosen every other bucket). Preflight rows 223/224 report the reach of every
policy and exactly which ones will be re-scoped, read-only, before anything runs. Trade-off: the
copies enumerate today's buckets; a bucket created later needs its own policy, which is the price of
not keeping a wildcard that also covers avatars. Harness: anonymous read and write on
`product-images` still work after 0004, the copies are asserted to name only `product-images` and
never avatars, a second run does not duplicate them, and a blended avatars+product-images policy is
proven to abort the whole file with the bucket upsert rolled back.

**S22 (this review). Row 250 demanded a change Postgres refuses by design.**
`0003`'s default-privilege block loops over every role that has a default ACL in `public`, including
`supabase_admin`, and raises a warning when it cannot act for it. Verify row 250 then failed on exactly
those rows. On this project `current_user = postgres`, it is not a superuser, and
`pg_has_role(current_user, 'supabase_admin', ...)` is false for both `MEMBER` and `USAGE`, so
`alter default privileges for role supabase_admin ...` is refused with `42501`; `set role supabase_admin`
is denied and `grant supabase_admin to postgres` is refused because Supabase reserves those memberships.
Supabase documents all three, and states that these ACLs are written when the database is created and
apply **only** to objects `supabase_admin` creates in `public` (extension objects installed there; the
services keep their objects in their own schemas). They are inherited platform configuration, not a
migration failure — and because row 250 could never pass, it would also have masked a real leak in the
rows this role *can* control.
**Fixed:** row 250 keeps its FAIL semantics but only for default ACLs where
`pg_has_role(defaclrole, 'MEMBER')` is true — the ones this session can actually revoke — and still
names role, object type, grantee and privilege. Row 251 tags every inventory entry `alterable` or
`platform-managed, refused by design`. New row 252 checks the exposure that matters: a public table
owned by a role this session cannot alter, with RLS disabled and an `anon`/`authenticated` grant. It is
`PASS` here because `supabase_admin` owns no tables in `public` (the only source would be an extension
installed there; none is needed — `gen_random_uuid()` is core). `0003` is unchanged apart from comments
and must not be re-run; its warning remains the correct record of what happened.
**Residual:** an extension installed **into `public`** later will have its objects created as
`supabase_admin`, inherit these grants, and cannot have RLS enabled by `postgres`. Documented remedy:
`create extension ... with schema extensions`, or Supabase Support for a non-relocatable extension such
as PostGIS. `diagnostics/default_acl_diagnostic.sql` reports whether that has happened.

**S20. 0006 failed its own post-check on a second run.**
The supplier sequence check read `last_value` as if it were the next value handed out. After the
first `nextval()` the sequence has `is_called = true`, so `last_value` equals the last id used and
the next value is `last_value + 1`. On a re-run with one supplier present the check compared
`1 <= 1` and aborted, so 0006 was not idempotent once any supplier existed. **Fixed:** both the
"advance if behind" test and the final assertion now compute
`case when is_called then last_value + 1 else last_value end`. The harness applies every migration
twice and caught this.

### Medium (integrity / operability)

**S11. Foreign-key target not guaranteed.** `products.supplier_id` references
`suppliers.supplier_id`, which must be a single-column PRIMARY KEY/UNIQUE. The preflight now fails
if it is not, instead of failing later inside `0001`.

**S12. Legacy bad values abort rather than being "repaired".** `0001` refuses to copy
`order_item` rows that violate `quantity > 0`, `unit_price >= 0`, `created_at NOT NULL`, and it
never clamps them. Check 248 of the preflight reports this first.

**S13. Storage policies used a deprecated, wrongly-typed ownership column.** `0004` compared
`owner = auth.uid()`. Supabase now documents `owner_id` (`text`) as the ownership column and marks
`owner` (`uuid`) deprecated; the two columns have different types across project vintages, and
PostgreSQL has no implicit `text` ↔ `uuid` cast, so a policy of the form `owner_id = auth.uid()`
fails at evaluation time with `operator does not exist: text = uuid`.
**Fixed:** `0004` inspects `storage.objects` at run time and builds the predicate from whichever
columns exist — `owner_id::text`, or `owner::text`, or `coalesce(owner_id::text, owner::text)` when
both exist (legacy rows) — always comparing against `(select auth.uid()::text)`. The path check
uses `split_part(name, '/', 1)` so it does not depend on a storage helper signature. If neither
column exists the migration aborts with a readable message instead of installing a policy that
matches nothing. If the migration role cannot **drop** a legacy policy, 0004 aborts — it never
reports success with the hole still in place. If it can drop but not **create** the four policies,
it warns, leaves the bucket **fail-closed** (no client access) and verify row 320 fails; the
Dashboard fallback is §5 step 7.

**S17. Preflight blocked on the exposure the migration removes.** Row 117 reported
`users.password_hash` API access as `fail`, and §4 says to abort on any `fail` — so the owner could
never reach the migration that revokes it. **Fixed:** row 117 is now a `warn` before the migration
and `ok` afterwards (verify row 58 remains the post-migration proof).

**S18. Verify row 120 assumed a table-level `orders` grant.** After the column-level grant it
would have reported `FAIL` on a correct database. **Fixed:** row 120 now checks column privileges
(the UI columns readable, `idempotency_key` not), and row 47 repeats the column detail.

### Low

**S14 — fixed in this review.** `orders` had a table-level SELECT grant, so every signed-in user
could read **every** column of the rows RLS allowed them — including `idempotency_key` (the
checkout replay token), `notes`, and the legacy integer `user_id`. **Fixed:** the table grant is
replaced by a column grant limited to the fields the UI renders (`id, org_id, customer_id,
customer_name, customer_email, phone, address, payment_method, items, total_amount, status,
order_number, created_at, updated_at`). The three internal columns are no longer readable by
`authenticated` at all — customer or manager — and the six order queries in `src/` now select
explicit columns instead of `*`. Managers keep full read access to the order rows of their
organization, which is what Sales, Customers, Reports and the Dashboard need.
**S15.** `track_order()` returns address and item lines when order id **and** email both match;
attempts are rate-limited (5 failures / 15 min) and logged by email hash only.
**S16.** No Super Admin role exists anywhere — `manager` is the highest role, which is what
requirement 9 asks for.

### 3.1 Exact changes made in this final review

| File | Change |
| --- | --- |
| `migrations/…0004_storage_avatars.sql` | Rewritten policy block. Reads `owner_id`/`owner` from the catalog, compares the text-cast ownership value with `(select auth.uid()::text)`, keeps the per-user folder check via `split_part(name, '/', 1)`, and recreates the four policies idempotently. Before that it **classifies every policy by the buckets it can reach** and removes the ones that reach avatars: scoped-to-avatars policies are dropped; bucket-wide policies (no `bucket_id` filter) are first re-created as one bucket-scoped copy per other bucket in `storage.buckets`, keeping command, roles and condition, and only then dropped (S21); a policy spanning avatars and another bucket aborts the file before any DDL. Each DROP is its own subtransaction, a failed DROP or CREATE aborts the file (rolling everything back), the four CREATEs are in a separate block so a create failure cannot roll the removals back, and a final `pg_policies` re-read raises if any permissive policy outside the four can still reach avatars or has no bucket filter. Bucket definition (private, 5 MiB, image MIME types) unchanged; no object row is touched. |
| `migrations/…0001_core_schema.sql` | `products.id` / `orders.id` sequence repair now uses the same rule as 0006: the next value is `case when is_called then last_value + 1 else last_value end`, compared with `<= max(id)` in the identity branch, the created-default branch and the existing-default branch, each followed by an assertion that raises if the next id would not exceed `max(id)`. No row is updated or deleted and no sequence is rewound (S8). |
| `migrations/…0006_supplier_id_default.sql` | Sequence "next value" is now `case when is_called then last_value + 1 else last_value end`, both when deciding to advance and in the final assertion (S20), so a re-run after the first supplier insert no longer aborts. |
| `migrations/…0003_rls_grants.sql` | `orders`: table-level `select` replaced with a 14-column grant; `idempotency_key`, `notes` and legacy `user_id` are withheld. RLS policies unchanged. |
| `src/pages/CustomerShop.jsx` | Order history selects `id, order_number, items, total_amount, status, created_at`. |
| `src/pages/SalesTransactions.jsx` | Selects the columns the table renders (incl. `order_number`, `payment_method`). |
| `src/pages/Reports.jsx` | Selects `id, created_at, status, total_amount, items`. |
| `src/pages/ClothingDashboard.jsx` | Selects `id, customer_name, items, total_amount, status, created_at`. |
| `src/components/CustomerProfile.jsx` | Legacy, unrouted component; column list updated too so it cannot `select *` if ever mounted. |
| `preflight/preflight_readonly.sql` | Row 117 downgraded from blocking `fail` to `warn` (S17); new row 221 reports the real `owner`/`owner_id` columns and types; new row 222 lists every policy that can reach the avatars bucket, so the legacy policy is visible **before** the migration; new row 223 reports the buckets every storage policy actually affects, and row 224 lists the bucket-wide policies 0004 will re-scope, so the blast radius is reviewable before anything runs. Now 51 checks. |
| `verify/post_migration_verify.sql` | Row 120 rewritten for column privileges; new row 47 (orders columns), row 48 (orders policies), row 305 (policies use the text-cast ownership column), row 306 (ownership column inventory); row 310 rewritten and rows 311/312 added so the storage section cannot pass just because the expected policy names exist; row 320 now checks roles, commands and bucket conditions. Row 250 now judges only default ACLs this session can alter, row 251 tags each entry `alterable`/`platform-managed`, and new row 252 fails if an RLS-disabled table owned outside this role's control is reachable by the API (S22). Now 60 checks. |
| `diagnostics/default_acl_diagnostic.sql` | New read-only one-shot diagnostic (S22): the session's role/membership facts, every `public` default ACL with `alterable`/`platform-managed` and its grantees, the `public` objects owned by a role this session cannot alter (grouped by extension), the tables among them that `anon`/`authenticated` can reach today, and a summary. No DDL, DML, GRANT or REVOKE. |
| `tests/migration_harness.mjs` | New persistent PGlite harness: builds the legacy schema, seeds `Allow public avatar uploads` (plus two other permissive shapes) before 0004, applies 0001–0006 twice under three storage ownership layouts, and asserts the policy removal, anon denial, object preservation and every earlier behaviour check. Since S21 it also seeds a `product-images` object and asserts anonymous read **and** write on that bucket still work after 0004, that the bucket-scoped copies name only `product-images` and never avatars, that a second pass does not duplicate them, and that a policy spanning avatars and another bucket aborts 0004 with the bucket upsert rolled back. Also runs 0001 alone against six id-sequence states for `products` and `orders` (`none`, `called-at-max`, `uncalled-at-max`, `called-behind`, `uncalled-ahead`, `identity`), asserting the exact next id (25/11 after repair, 29/15 when already ahead), unchanged row counts, and that a second 0001 keeps the sequence advancing. |

No table, column or row was added, dropped or rewritten by this review. No frontend query gained a
table it did not already use.

---

## 4. Execution order

Run in one SQL editor session, one file at a time, in this exact order. Each file is its own
transaction; a failure rolls that file back and leaves the rest untouched.

| # | File | What it changes |
| --- | --- | --- |
| 0 | `preflight/preflight_readonly.sql` | Read-only. Abort if any row is `fail`. |
| 1 | `20261127000100_core_schema.sql` | Creates `organizations`, `profiles` (+ backfill for existing Auth users), `inventory_movements`, `order_items`, `order_tracking_attempts`; adds org/supplier/sku/cost/archive columns, `customer_id`, `order_number`, `idempotency_key`; normalises `size_stocks`/`items` to jsonb; advances id sequences; links existing orders by email; copies `order_item` → `order_items`; `updated_at` triggers. |
| 2 | `20261127000200_functions.sql` | `current_org()`, `is_manager_of()` (manager-only), `default_org()`, `handle_new_user()` + signup trigger, `profiles_guard` (owner-only roles), `orders_guard` (immutable orders), supplier guard, `place_order()`, `adjust_stock()`, `set_order_status()`, `set_supplier_archived()`, `track_order()`. |
| 3 | `20261127000300_rls_grants.sql` | Revokes anon/authenticated/PUBLIC everywhere, hardens default privileges for the roles it can alter (`supabase_admin`'s are platform-managed and correctly left alone, S22), enables RLS, adds the org-scoped policies, creates `public.products_public`, removes `users`/`order_item` from the API, grants only the RPCs the app calls. |
| 4 | `20261127000400_storage_avatars.sql` | Private `avatars` bucket (5 MiB, image types); classifies every storage policy by the buckets it reaches; replaces each bucket-wide policy (including `Allow public avatar uploads`) with bucket-scoped copies for the other buckets **before** dropping it, drops the avatars-scoped ones, then creates the four owner-only policies from the detected `owner_id`/`owner` column, compared as text. Aborts rather than finishing if it cannot preserve, drop or create a policy, and aborts instead of guessing when one policy spans avatars and another bucket. |
| 5 | `20261127000500_defaults.sql` | `org_id` defaults to `default_org()` on products/suppliers/orders, so the browser never sends an org id. |
| 6 | `20261127000600_supplier_id_default.sql` | Guarantees a `supplier_id` sequence ahead of the data, `NOT NULL`, and the sequence grant for direct inserts (must stay after 0003). Its next-value check accounts for `is_called`, so a re-run with suppliers present is safe. |
| 7 | Promotion SQL (§6) | Grants `manager` to the one Admin account. |
| 8 | `verify/post_migration_verify.sql` | Read-only. Expect `FAIL=0`. |

Do not run `0003` without `0001`/`0002`, and do not reorder `0006` before `0003`. `0004` must stay
after `0003` only for readability — it touches no `public` object — but keep the order above so a
re-run test matches production. Every file is idempotent: a second pass changes no row counts and
recreates the same four storage policies and removes a re-seeded legacy policy again.

---

## 5. Manual Supabase Dashboard steps (admin account)

1. Open the project → **Authentication → Users**.
2. Search `johnkhenecube@gmail.com`.
3. **If it does not exist:** *Add user → Create new user*, enter that email, choose a strong
   password yourself (do not share it with anyone, including this chat), and enable
   **Auto Confirm User**. `mailer_autoconfirm` is currently `false`, so an unconfirmed account
   cannot sign in.
4. **If it exists:** open it and check **Email confirmed**. If not, confirm or resend. If the
   password is unknown, use **Reset password** (or send a reset email). Do not create a second
   account for the same address.
5. Do **not** create a matching row in `public.users` — that legacy table is retired and is
   revoked from the API in `0003`.
6. Run §4 steps 0–6, then the promotion SQL in §6.
7. **Storage → Policies** (or **Storage → Buckets → avatars**): confirm the bucket is **Private**,
   that the four `avatars_*` policies exist, and that **no other policy for the `avatars` bucket
   remains** — in particular `Allow public avatar uploads`. `0004` removes those by reading
   `pg_policies`, not by name alone; if it cannot drop one (privilege error) it aborts instead of
   finishing with the bucket open. If `0004` warned that it could not create the four policies,
   add them in the Dashboard with these expressions and the `authenticated` role:

   ```sql
   -- SELECT / DELETE: using
   bucket_id = 'avatars' and owner_id = (select auth.uid()::text)

   -- INSERT: with check
   bucket_id = 'avatars'
     and owner_id = (select auth.uid()::text)
     and split_part(name, '/', 1) = (select auth.uid()::text)

   -- UPDATE: using and with check (same two lines as INSERT)
   -- If the Dashboard shows an ownership column named `owner` (older project),
   -- use owner::text = (select auth.uid()::text) instead. Never write
   -- owner_id = auth.uid(): text = uuid raises an error.
   ```

   The bucket must stay **private**: the app requests signed URLs, and a public bucket would serve
   every avatar to anyone who guesses the path, regardless of these policies.

8. Run `verify/post_migration_verify.sql` and expect `FAIL=0`.

The account is created/confirmed by you; no password is generated, stored or displayed here.

---

## 6. Promotion SQL (owner only, expect exactly 1 row)

```sql
-- 1. Confirm the profile exists and is still a customer
select p.id, p.email, p.role, p.org_id
  from public.profiles p
 where lower(p.email) = lower('johnkhenecube@gmail.com');

-- 2. Promote that single account
update public.profiles p
   set role   = 'manager',
       org_id = (select o.id from public.organizations o where o.slug = 'oasis-clothing')
 where lower(p.email) = lower('johnkhenecube@gmail.com')
returning id, email, role, org_id;
```

* 1 row → done. Open the app, sign in, the Clothing Admin Dashboard loads.
* 0 rows → the Auth account does not exist yet (or has no profile): repeat §5 step 3, then re-run.
  The signup trigger creates the profile automatically for any new Auth user.
* The `where` clause is the safety boundary: only that address is promoted, and only to `manager`
  in `oasis-clothing`. There is no Super Admin role to grant.
* To undo: `update public.profiles set role = 'customer' where lower(email) = lower('johnkhenecube@gmail.com');`

---

## 7. Residual risks and optional follow-ups

* **R1 — legacy hashes.** `public.users.password_hash` still contains `"customer_default"`.
  It is unreachable through the API after `0003`, but it is still stored. If you want it gone,
  authorize this separately (it edits a record, so it was not included):
  `update public.users set password_hash = null;`
* **R2 — unlinked orders.** Existing orders are linked by email only; an order whose email matches
  no profile stays unlinked. Managers still see it via `orders_select_manager`.
* **R3 — storage cannot be proven against the live project here.** The harness stubs
  `storage.objects`, so it proves the policy logic and the legacy-policy sweep under all three
  column layouts, but not (a) that the SQL editor's role may alter policies on the real table,
  (b) that the Storage API fills `owner_id` exactly as expected for this project's storage
  version, or (c) how the API's internal test-insert interacts with the folder check. `0004`
  aborts if it cannot drop a legacy policy (it will not report success with the hole still there)
  and warns fail-closed if it can drop but not create. Verify after migration by uploading an
  avatar, confirming a second account cannot read it (`createSignedUrl` must fail/return nothing),
  and confirming in Storage → Policies that only the four `avatars_*` policies target the bucket.
* **R4 — `size_stocks` type.** REST cannot distinguish `json` from `jsonb`. `0001` converts `json`
  and accepts `jsonb`; anything else aborts with a readable message before changing data.
* **R5 — platform default ACLs.** `supabase_admin`'s default ACLs in `public` cannot be revoked by
  `postgres`: Supabase reserves membership in that role, so `alter default privileges for role
  supabase_admin` is refused with `42501`, `set role supabase_admin` is denied and `grant
  supabase_admin to postgres` is refused. They apply only to objects `supabase_admin` creates in
  `public` — per Supabase, extension objects installed there; services keep theirs in their own
  schemas, and upgrades change neither owners nor grants. `0003` revokes the `postgres` defaults, which
  govern every table this application creates. Verify row 250 judges only ACLs the session can alter,
  row 251 tags the rest `platform-managed`, and row 252 fails if an unalterable owner ever exposes an
  RLS-disabled table. Re-run `diagnostics/default_acl_diagnostic.sql` after installing an extension,
  after a restore and after a Supabase upgrade; install extensions `with schema extensions`.
* **R6 — customer-view growth.** New storefront columns must be added to `products_public`
  explicitly; they will not appear automatically.
* **R7 — column grants require explicit column lists.** `select('*')` on `public.orders` now fails
  with `permission denied for table orders`, by design. Any future order query must list its
  columns. `select('*')` remains valid on `products`, `suppliers` and `products_public`.
* **R8 — PostgREST schema cache.** A new view/column or a changed grant can take a few seconds (or
  a `NOTIFY pgrst, 'reload schema'`) before the API serves it. A permission error immediately
  after migrating is usually this, not a wrong grant.

---

## 8. Verification afterwards

Run `supabase/verify/post_migration_verify.sql` (read-only, now 60 rows). Every row is
`PASS | FAIL | INFO`. `FAIL` on row 920 means the promotion in §6 has not been run yet; everything
else must be `PASS`. Rows that matter for this review:

| Row | Proves |
| --- | --- |
| 47 | `orders` exposes its UI columns and withholds `idempotency_key`, `notes`, `user_id`; no table-level SELECT |
| 48 | both `orders` RLS policies still exist (own rows + manager rows) |
| 120 | column-level privileges only, no INSERT/UPDATE/DELETE, no `anon` access |
| 250 | default ACLs this session can alter grant `anon`/`authenticated`/PUBLIC nothing; `supabase_admin`'s platform rows are judged separately |
| 252 | no RLS-disabled table owned outside this role's control is reachable by `anon`/`authenticated` |
| 300 | private bucket, 5 MiB limit and image-only MIME types |
| 310 | the known legacy avatar policy names (incl. `Allow public avatar uploads`) are gone |
| 311 | no permissive anon/PUBLIC policy can reach the avatars bucket, whether by name, by expression or because it has no `bucket_id` filter |
| 312 | nothing beyond the four intended policies touches the avatars bucket |
| 320 | the four policies exist, are `authenticated`, and cover SELECT/INSERT/UPDATE/DELETE on the bucket |
| 305–306 | policies compare a text-cast ownership column with `auth.uid()::text`; actual storage column types (informational) |
| 50–70 | row counts, legacy copy and order/profiles linkage preserved |

Quick manual checks in the browser after signing in:

1. Admin Panel → login with the Admin email/password → dashboard loads; Sales, Customers,
   Reports and Dashboard each render (they read a column list, not `*`).
2. Storefront in a private window (no session) → products load, no `cost_price` in the network
   payload (`/rest/v1/products_public`), guest checkout completes, tracking works.
3. Sign in as a customer → **My Orders** shows that account's orders only; the request must name
   the allowed columns and must not contain `idempotency_key`, `notes` or `user_id`.
4. Sign in as the customer, open the avatar picker, upload an image → the signed URL renders. Then
   sign in as a different account and try the first account's object path: it must not resolve.
   In Storage → Policies the avatars bucket must list **only** the four `avatars_*` policies; a
   legacy `Allow public avatar uploads` entry must not exist. Repeat the upload signed out: it
   must fail.
5. Signed out, `GET /rest/v1/users` and `GET /rest/v1/orders` must return `401/403`, not rows;
   `GET /rest/v1/orders?select=idempotency_key` must be denied even when signed in.

These are manual checks; only the SQL above was executed automatically.
