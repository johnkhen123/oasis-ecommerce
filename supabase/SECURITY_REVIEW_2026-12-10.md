# Anonymous data exposure — review and proposed fix

Date: 10 December 2026
Project: Oasis Clothing (`wmqyhtncfrwbetdhhzsb`)
Status: **review only. Nothing was executed, applied or committed.**

Proposed files (not applied):

- `supabase/proposed/20261210000100_revoke_anon_direct_reads.sql`
- `supabase/proposed/20261210000100_rollback_revoke_anon_reads.sql`

---

## 1. Confirmed facts

From your diagnostic run:

1. `orders`, `order_items`, `inventory_movements` and `products` have permissive
   SELECT policies for `anon` with `using (true)`.
2. `anon` has SELECT table grants and column grants on these four tables.
3. `orders` exposes customer and order columns to `anon`.
4. `products` exposes `cost_price` and `supplier_id` to `anon`.
5. `order_item` has 1 row.
6. `users` has 1 row, holds `password_hash`, and `orders.user_id` has a foreign
   key to `users.user_id`.
7. The `avatars` bucket is public and has a public INSERT policy.
8. Migration history is unavailable to the diagnostic.

From the application code (this review):

| Where | Call | Role |
| --- | --- | --- |
| `src/pages/CustomerShop.jsx:95` | `from('products_public').select('*')` | anon |
| `src/pages/CustomerShop.jsx:289` | `from('products_public').select('*').in('id', …)` | anon |
| `src/pages/CustomerShop.jsx:307` | `rpc('place_order', …)` | anon |
| `src/pages/CustomerShop.jsx:376` | `rpc('track_order', …)` | anon |
| `src/lib/reviews.js:22, :48` | `product_ratings_public`, `product_reviews_public` | anon |
| `src/lib/reviews.js:66` | `from('product_reviews')` | authenticated |
| `src/lib/reviews.js:82, :87` | `confirm_order_receipt`, `submit_product_review` | authenticated |
| `src/components/storefront/AccountPanel.jsx:85, :100, :102` | `orders`, `order_items` (after `getSession()`) | authenticated |
| `src/pages/ProductCatalog.jsx`, `Inventory.jsx`, `Reports.jsx`, `Customers.jsx`, `SalesTransactions.jsx`, `ClothingDashboard.jsx`, `Suppliers.jsx` | `products`, `orders`, `suppliers`, `inventory_movements` | authenticated |

No storefront component queries a table. `src/components/storefront/*` holds no
`supabase` import except `AccountPanel.jsx`, which works only for a signed-in
user.

Two findings from the earlier audit change: `order_item` and `users` have 1 row
each, not 0. The foreign key `orders.user_id → users.user_id` means `users`
cannot be removed while that key exists. Cleanup stays postponed.

## 2. Assumptions

Each assumption is marked where it is used.

- A1. The live policies are permissive and granted to `anon` or `PUBLIC`, as your
  run shows. Their **names** are not known, so the fix does not use names.
- A2. `products_public` is an owner-rights view (no `security_invoker`). The fix
  checks this before it changes anything.
- A3. Each of the four tables still has a SELECT policy for `authenticated`
  (managers and customers). The fix checks this too.
- A4. The browser holds only the anon key. `.env.local` has no service-role key.
- A5. `place_order`, `track_order` and `default_org` are SECURITY DEFINER and
  owned by the table owner, so they keep working without table grants. Confirmed
  in the migration source; not confirmed live.

## 3. A. Anonymous access the storefront really needs

| Object | Needed by anon | Why |
| --- | --- | --- |
| `products_public` (view) | yes | the only catalogue read |
| `product_reviews_public` (view) | yes | storefront reviews |
| `product_ratings_public` (view) | yes | star ratings |
| `place_order(jsonb, jsonb, text)` | yes | guest and customer checkout |
| `track_order(bigint, text)` | yes | guest order tracking |
| `default_org()` | yes (harmless) | helper used inside the views |
| `products`, `orders`, `order_items`, `inventory_movements` | **no** | no anon code path reads them |
| `profiles`, `suppliers`, `organizations`, `users`, `order_item`, `product_reviews`, `order_tracking_attempts` | **no** | signed-in or internal only |

Nothing in the storefront or checkout needs anon to read a private table. The
only writes are the two RPCs.

## 4. B. Smallest safe change

Three steps, one transaction, in
`supabase/proposed/20261210000100_revoke_anon_direct_reads.sql`:

0. **Preconditions.** Abort before any change if a view is missing, if
   `products_public` is `security_invoker=true`, or if a table has no
   `authenticated` SELECT policy.
1. **Drop the permissive anon/PUBLIC SELECT policies** on the four tables. The
   block matches on table, command, permissiveness and roles — not on names —
   because the names are unknown. Policies for `authenticated` do not match.
2. **Revoke table and column grants** from `anon` and `PUBLIC` on the four
   tables. A table REVOKE does not remove column grants, so a second loop
   revokes those too.
3. **Re-assert the view grants** (idempotent), so the public read surface is
   explicit.

Step 4 is optional and commented out: it removes anon EXECUTE from every function
except the three allowed ones, and re-grants `authenticated` only where its ACL
already had a grant. Enable it only if section 50 shows an anon grant you do not
expect.

Why this is the smallest change: it touches four tables and no data. It does not
touch the views, the RPCs, `authenticated`, Storage, or any other table. It does
not depend on migration history.

## 5. C. Can `products_public` replace direct anon reads?

Yes. It already does.

- Columns: `id, name, category, size, color, price, stock, status, image_url`
  (nine). `size_stocks` is added by `20261207000100`, which is not applied.
- Excludes `cost_price`, `supplier_id`, `sku`, `description`, `org_id`,
  `archived_at`.
- Rows: `archived_at is null and org_id = public.default_org()`.
- It is owner-rights, so it reads the base table after anon loses the grant.

Two conditions:

1. Keep it owner-rights. With `security_invoker=true` the view would need anon's
   grant on `products` and the storefront would go empty. Step 0 checks this.
2. A future storefront need for another product column must be added to the view
   on purpose. Do not grant the table.

`src/lib/storefront.js` documents the same boundary, and `sizeStockFor()` already
falls back to total stock when `size_stocks` is absent.

## 6. D. RPC and function review

| Function | anon EXECUTE | What it reaches | Verdict |
| --- | --- | --- | --- |
| `default_org()` | yes | returns one uuid | keep |
| `place_order(jsonb, jsonb, text)` | yes | definer; validates input; prices and stock come from the database under a row lock; idempotent on the key; returns order id, number, total and items | keep |
| `track_order(bigint, text)` | yes | definer; needs order id **and** email; logs attempts; 5 failures per email per 15 minutes; returns name, status, total, address and items of that one order | keep |
| `adjust_stock`, `set_order_status`, `set_supplier_archived`, `cancel_order` | no | manager writes | keep authenticated only |
| `confirm_order_receipt`, `submit_product_review` | no | buyer writes on their own order | keep authenticated only |
| `current_org`, `is_manager`, `is_manager_of` | no | policy helpers | authenticated only |
| `handle_new_user`, `profiles_guard`, `orders_guard`, `products_supplier_guard`, `touch_updated_at` | no | triggers | no role |

Notes:

- `place_order` does not return the customer name, email or address. A repeated
  idempotency key returns order number, total and items only. A guessed key
  would reveal those, not identity. Optional future hardening: match the email
  in the replay lookup.
- `track_order` is a PII endpoint by design: whoever knows the order number and
  the checkout email sees that order. The throttle limits guessing. Keep it.
- Live anon EXECUTE grants are not confirmed. Section 50 of
  `anon_exposure_readonly.sql` lists them. Use Step 4 only if that list is
  longer than the three functions above.

## 7. E. Rollback and verification

Rollback: `supabase/proposed/20261210000100_rollback_revoke_anon_reads.sql`.
It recreates one permissive `to anon using (true)` SELECT policy per table under
a new name (`anon_restore_<table>`) and grants table SELECT. The old names are
unknown, so the names differ; access is the same as before.

Verification, after the fix:

```sql
-- V1. Policies on the four tables. Expect no row with anon or {public}.
select tablename, policyname, cmd, roles::text, qual
  from pg_policies
 where schemaname = 'public'
   and tablename in ('orders','order_items','inventory_movements','products')
 order by tablename, policyname;

-- V2. anon versus authenticated table SELECT. Expect false / true.
select t as table_name,
       has_table_privilege('anon', 'public.'||t, 'SELECT')          as anon_select,
       has_table_privilege('authenticated', 'public.'||t, 'SELECT') as auth_select
  from unnest(array['orders','order_items','inventory_movements','products']) t;

-- V3. anon column grants on the four tables. Expect 0 rows.
select table_name, column_name, privilege_type
  from information_schema.role_column_grants
 where table_schema = 'public'
   and grantee = 'anon'
   and table_name in ('orders','order_items','inventory_movements','products');

-- V4. Public views stay readable and stay owner-rights.
select c.relname, c.reloptions,
       has_table_privilege('anon', 'public.'||c.relname, 'SELECT') as anon_select
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'v'
 order by c.relname;

-- V5. anon EXECUTE. Expect only default_org, place_order, track_order.
select p.proname, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.prokind = 'f'
   and has_function_privilege('anon', p.oid, 'EXECUTE')
 order by p.proname;
```

Then check the API, not the catalog:

| Request (anon key) | Safe result |
| --- | --- |
| `GET /rest/v1/products_public?select=name&limit=1` | 200 with rows |
| `GET /rest/v1/products?select=cost_price&limit=1` | 401, `42501 permission denied` |
| `GET /rest/v1/orders?select=id&limit=1` | 401, `42501` |
| `GET /rest/v1/order_items?select=id&limit=1` | 401, `42501` |
| `GET /rest/v1/product_reviews_public?select=id&limit=1` | 200 |

Then check the screens: storefront catalogue, product detail, add to bag, guest
checkout, track order, sign in, account order history, and one manager screen
(orders and inventory).

## 8. F. Frontend changes before applying the SQL

None required. The storefront already reads only the views and the two RPCs.

Watch items:

1. If `products_public` is `security_invoker=true` live, stop. Step 0 will abort.
2. Any future storefront code that calls `.from('products')` will now fail. Keep
   the catalogue read on `products_public`.
3. The checkout stock re-check (`CustomerShop.jsx:289`) uses `products_public`.
   It does not need `products`.
4. The `size_stocks` column is still absent live. That is a pending migration
   issue, not a security issue.

## 9. G. Avatar issue — separate

The `avatars` bucket is public and has a public INSERT policy. That is a Storage
write path, not a table read path. It has its own review and its own rollback, so
it must not be mixed with this change:

- `supabase/diagnostics/avatar_write_access_review.sql`
- `supabase/diagnostics/storage_policy_inventory.sql`
- `supabase/proposed/20261204000100_storage_avatars_owner_policies_v2.sql`

This proposal changes no bucket, object or Storage policy.

## 10. Limits of this review

- No live SQL was executed. All facts above come from your diagnostic output, the
  migration source and the application code.
- The live policy names and the live function ACLs are not known. The fix is
  written to work without them.
- Migration history is unavailable, so this review does not claim that migration
  `0003` never ran. The exposure may come from a later manual grant or policy.
- The proposed SQL was tested on a temporary PostgreSQL database, not on the
  production project. See the test result reported with this review.
