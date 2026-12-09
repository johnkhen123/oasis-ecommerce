/**
 * Oasis Clothing — product reviews harness (PGlite / WASM PostgreSQL)
 *
 * Local development check for supabase/migrations/20261203000100_product_reviews.sql.
 * It builds a throwaway PostgreSQL, stubs `auth` and the five legacy tables from
 * the columns the live project reported, applies 0001..0003 plus the PROPOSED
 * review file, and proves the rules the storefront depends on:
 *
 *   * a review can only come from the buyer of a Completed, received order line
 *   * pending, processing and cancelled orders are refused
 *   * receipt confirmation is buyer-only, Completed-only and idempotent
 *   * public.orders_guard() (0002) lets the received_at-only receipt update
 *     through and still refuses every protected order column, both at the
 *     privilege layer and in the trigger itself
 *   * one review per order line, rating 1..5, optional body
 *   * every review foreign key refuses deletion (RESTRICT / NO ACTION), so a
 *     review cannot be erased by deleting a product, order, order line or
 *     customer; archiving a product still works
 *   * archiving a product hides its reviews and its rating row from the public
 *     views, while every review row is preserved and un-archiving republishes it
 *   * the public views join products on id AND org_id, so a review filed under
 *     the wrong organization publishes no review and no rating
 *   * nothing marks an existing order received: received_at has no default and
 *     a newly created Completed order stays NULL until its buyer confirms
 *   * the public views publish only the default organization's reviews and
 *     ratings, and expose no customer ids, order ids or emails
 *   * anon and signed-in customers cannot write the review table directly
 *   * the stored review name comes from the real public.order_items.name column
 *     and stays a snapshot when the product is renamed afterwards
 *   * a product belonging to another organization cannot be reviewed through
 *     an order of this one (and the reverse), and neither attempt writes a row
 *   * submit_product_review() locks the order row, so a status change made
 *     between two submissions is honoured instead of being raced
 *   * the foreign-key step replaces only the five named keys: a re-run converges
 *     on the same five, and an unknown key stops the run instead of being
 *     silently dropped
 *
 * It is NOT the live database: nothing here runs against the Supabase project,
 * and PostgREST, its schema cache and real customer data are not exercised.
 *
 * Run:  node supabase/tests/product_reviews_harness.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

const MIGRATIONS = [
  'supabase/migrations/20261127000100_core_schema.sql',
  'supabase/migrations/20261127000200_functions.sql',
  'supabase/migrations/20261127000300_rls_grants.sql'
].map(read);

const REVIEWS = read('supabase/migrations/20261203000100_product_reviews.sql');

const U = {
  owner: '11111111-1111-4111-8111-111111111111',
  alice: '22222222-2222-4222-8222-222222222222', // owns orders 10, 12, 13
  bob: '33333333-3333-4333-8333-333333333333' // owns orders 11 and 14
};

const OTHER_ORG = '44444444-4444-4444-8444-444444444444';

const results = [];
const check = (name, ok, detail = '') =>
  results.push({ name, ok: !!ok, detail: String(detail ?? '') });
const eq = (name, actual, expected) =>
  check(name, actual === expected, `expected ${expected}, got ${actual}`);
const throws = async (name, fn, pattern) => {
  try {
    await fn();
    check(name, false, 'no error raised');
  } catch (error) {
    const message = String(error.message ?? error);
    check(name, pattern.test(message), message.split('\n')[0]);
  }
};

async function newDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;

    create schema auth;
    create schema storage;
    grant usage on schema public, auth, storage to anon, authenticated;

    create table auth.users (
      id uuid primary key,
      email text,
      raw_user_meta_data jsonb default '{}'::jsonb,
      created_at timestamptz not null default now()
    );

    create function auth.uid()
    returns uuid
    language sql
    stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

    -- ---- live legacy schema (columns exactly as the live project reported) --
    create table public.products (
      id integer primary key,
      name text,
      category text,
      size text,
      color text,
      price numeric(12, 2),
      stock integer,
      status text,
      created_at timestamptz not null default now(),
      image_url text,
      size_stocks json
    );

    create table public.orders (
      id integer primary key,
      customer_name text,
      phone text,
      address text,
      payment_method text,
      items json,
      total_amount numeric(12, 2),
      status text,
      created_at timestamptz not null default now(),
      user_id integer not null,
      customer_email text
    );

    create table public.users (
      user_id integer primary key,
      full_name text,
      email text,
      password_hash text,
      role text,
      created_at timestamptz not null default now()
    );

    create table public.order_item (
      order_item_id integer primary key,
      order_id integer,
      product_id integer,
      quantity integer,
      unit_price numeric(12, 2),
      created_at timestamptz not null default now()
    );

    create table public.suppliers (
      supplier_id integer primary key,
      supplier_name text,
      contact_person text,
      email text,
      phone text,
      address text,
      created_at timestamptz not null default now()
    );

    grant all on all tables in schema public to anon, authenticated;
    alter default privileges in schema public
      grant select, insert, update, delete on tables to anon, authenticated;
    alter default privileges in schema public
      grant usage, select on sequences to anon, authenticated;

    insert into auth.users (id, email, raw_user_meta_data) values
      ('${U.owner}', 'johnkhenecube@gmail.com', '{"full_name":"Oasis Owner"}'::jsonb),
      ('${U.alice}', 'alice@example.com', '{"full_name":"Alice Customer"}'::jsonb),
      ('${U.bob}',   'bob@example.com',   '{"full_name":"Bob Customer"}'::jsonb);

    insert into public.products (id, name, category, size, color, price, stock, status, image_url, size_stocks)
    select g, 'Product ' || g, 'Shirts', 'M', 'Black', 100 + g, 20, 'Available',
           'https://example.invalid/p' || g || '.jpg', '{"S":5,"M":10,"L":4}'::json
      from generate_series(1, 24) g;

    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount, status,
       user_id, customer_email, created_at)
    values
      (10, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":2,"name":"Product 2","price":102,"quantity":2,"size":"M"}]'::json,
       204, 'Pending', 2, 'alice@example.com', now() - interval '2 days');

    insert into public.users (user_id, full_name, email, password_hash, role)
    values (2, 'Alice Customer', 'alice@example.com', 'customer_default', 'customer');

    insert into public.order_item (order_item_id, order_id, product_id, quantity, unit_price, created_at)
    values (1, 10, 2, 2, 102, now() - interval '2 days');
  `);

  return db;
}

// --- session helpers -------------------------------------------------------
const asOwner = (db) =>
  db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
const asUser = async (db, uid) => {
  await db.exec('reset role; set role authenticated;');
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false);`);
};
const asAnon = async (db) => {
  await db.exec('reset role; set role anon;');
  await db.exec(`select set_config('request.jwt.claim.sub', '', false);`);
};

// Full row image. Read as the owner on purpose: authenticated only holds a
// column-level SELECT grant on public.orders, so to_jsonb(o) would be refused.
const orderSnapshot = async (db, id) =>
  (await db.query(`select to_jsonb(o) as row from public.orders o where o.id = ${id}`))
    .rows[0].row;
const changedKeys = (before, after) =>
  Object.keys({ ...before, ...after })
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .sort();

async function main() {
  const db = await newDb();

  for (const sql of MIGRATIONS) await db.exec(sql);
  await db.exec(REVIEWS);

  const orgId = (await db.query(
    `select id::text as id from public.organizations where slug = 'oasis-clothing'`
  )).rows[0].id;

  // ---- seed orders that cover every status -------------------------------
  await db.exec(`
    -- staff completed Alice's original order (set_order_status() is exercised
    -- by the existing migration harness; here the staff action is a direct
    -- update so this file stays about reviews)
    update public.orders set status = 'Completed' where id = 10;

    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount,
       status, user_id, customer_email, org_id, customer_id)
    values
      (11, 'Bob Customer', '09171111111', '2 Test Street, Cebu', 'GCash',
       '[{"id":4,"name":"Product 4","price":104,"quantity":1,"size":"M"}]'::json,
       104, 'Completed', 3, 'bob@example.com', '${orgId}', '${U.bob}'),
      (12, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":5,"name":"Product 5","price":105,"quantity":1,"size":"M"}]'::json,
       105, 'Pending', 2, 'alice@example.com', '${orgId}', '${U.alice}'),
      (13, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":6,"name":"Product 6","price":106,"quantity":1,"size":"M"}]'::json,
       106, 'Cancelled', 2, 'alice@example.com', '${orgId}', '${U.alice}');

    insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price)
    values
      (10, 3, 'Product 3', 'M', 'Black', 1, 103),
      (11, 4, 'Product 4', 'M', 'Black', 1, 104),
      (12, 5, 'Product 5', 'M', 'Black', 1, 105),
      (13, 6, 'Product 6', 'M', 'Black', 1, 106);
  `);

  const itemIds = Object.fromEntries(
    (await db.query(
      `select id::text as id, product_id::text as product_id from public.order_items order by id`
    )).rows.map((row) => [row.product_id, row.id])
  );
  const legacyItemId = (
    await db.query(`select id::text as id from public.order_items where order_id = 10 order by id limit 1`)
  ).rows[0].id;

  // ---- 0. the columns the migration reads exist exactly as written -------
  // submit_product_review() copies v_item.name, so public.order_items really
  // must have a `name` column (0001: `name text not null`). If a future schema
  // renames it, this fails here rather than at runtime inside the RPC.
  const itemNameColumns = (
    await db.query(`
      select column_name, data_type, is_nullable
        from information_schema.columns
       where table_schema = 'public' and table_name = 'order_items'
         and column_name in ('name', 'product_name', 'title')
       order by column_name
    `)
  ).rows;
  eq('public.order_items has exactly one product-name column',
    itemNameColumns.map((c) => c.column_name).join(','), 'name',
    JSON.stringify(itemNameColumns));
  const itemNameColumn = itemNameColumns.find((c) => c.column_name === 'name') ?? {};
  check('public.order_items.name is a NOT NULL text column (the column the review copies)',
    itemNameColumn.data_type === 'text' && itemNameColumn.is_nullable === 'NO',
    JSON.stringify(itemNameColumn));

  const legacyItemName = (
    await db.query(`select name from public.order_items where id = ${legacyItemId}`)
  ).rows[0].name;

  const reviewCount = async () =>
    (await db.query(`select count(*)::int as n from public.product_reviews`)).rows[0].n;
  const publicReviewCount = async () =>
    (await db.query(`select count(*)::int as n from public.product_reviews_public`)).rows[0].n;
  const publicRatingCount = async () =>
    (await db.query(`select count(*)::int as n from public.product_ratings_public`)).rows[0].n;

  // ---- 1. nothing exists before a review ---------------------------------
  await asAnon(db);
  eq('anon reads the public review view (empty)', await publicReviewCount(), 0);
  eq('anon reads the ratings view (empty)', await publicRatingCount(), 0);

  const publicColumns = (
    await db.query(`
      select column_name from information_schema.columns
       where table_schema = 'public' and table_name = 'product_reviews_public'
       order by ordinal_position
    `)
  ).rows.map((row) => row.column_name);
  eq('public review view exposes only publishable columns', publicColumns.join(','),
    'id,product_id,product_name,rating,body,author_name,created_at');
  check('public review view has no customer, order, email or org column',
    !publicColumns.some((name) => /customer|order|email|org/i.test(name)),
    publicColumns.join(','));

  // ---- 2. no direct writes from the browser ------------------------------
  await throws('anon cannot insert a review', () =>
    db.exec(`insert into public.product_reviews
      (org_id, product_id, product_name, customer_id, order_id, order_item_id, rating)
      values ('${orgId}', 2, 'Product 2', '${U.alice}', 10, ${legacyItemId}, 5)`),
  /permission denied/i);

  await throws('anon cannot call submit_product_review', () =>
    db.exec(`select public.submit_product_review(${legacyItemId}, 5, null)`),
  /permission denied/i);

  await throws('anon cannot call confirm_order_receipt', () =>
    db.exec(`select public.confirm_order_receipt(10)`),
  /permission denied/i);

  await asUser(db, U.alice);
  await throws('a signed-in customer cannot insert a review directly', () =>
    db.exec(`insert into public.product_reviews
      (org_id, product_id, product_name, customer_id, order_id, order_item_id, rating)
      values ('${orgId}', 2, 'Product 2', '${U.alice}', 10, ${legacyItemId}, 5)`),
  /row-level security|permission denied/i);

  // ---- 3. receipt confirmation rules -------------------------------------
  await throws('Alice cannot confirm a still-pending order', () =>
    db.exec(`select public.confirm_order_receipt(12)`), /still pending/i);

  await throws('Alice cannot confirm a cancelled order', () =>
    db.exec(`select public.confirm_order_receipt(13)`), /cancelled/i);

  await asUser(db, U.bob);
  await throws("Bob cannot confirm Alice's order", () =>
    db.exec(`select public.confirm_order_receipt(10)`), /only the customer/i);

  // ---- 4. reviews are refused until receipt is confirmed -----------------
  await asUser(db, U.alice);
  await throws('Alice cannot review before confirming receipt', () =>
    db.exec(`select public.submit_product_review(${legacyItemId}, 5, 'Lovely')`),
  /confirm that you received/i);

  // ---- 5. orders_guard: the receipt path vs the protected order columns ---
  //
  // public.orders_guard() (0002) is a BEFORE UPDATE row trigger. Unless the
  // transaction-local oasis.order_write flag is 'on' (only place_order() sets
  // it), it raises when any of the ten columns it compares changes.
  // orders.received_at is not one of them, so received_at-only receipt writes
  // pass; orders.status is not one either (set_order_status() must change it)
  // and is closed to the browser by the missing UPDATE grant instead. Both
  // halves are checked here against the real trigger, not a re-implementation.
  await asOwner(db);

  const guard = (
    await db.query(`
      select pg_get_triggerdef(t.oid) as def, p.prosrc as src
        from pg_trigger t
        join pg_proc p on p.oid = t.tgfoid
       where t.tgrelid = 'public.orders'::regclass
         and t.tgname = 'orders_guard'
         and not t.tgisinternal
    `)
  ).rows[0];
  check('orders_guard exists on public.orders as a BEFORE UPDATE row trigger',
    !!guard && /BEFORE UPDATE/.test(guard.def) && /FOR EACH ROW/.test(guard.def),
    guard?.def);
  check('orders_guard still gates the protected columns on the write flag',
    !!guard && /oasis\.order_write/.test(guard.src) &&
      ['total_amount', 'items', 'customer_id', 'customer_name', 'customer_email',
        'phone', 'address', 'payment_method', 'org_id', 'order_number']
        .every((column) =>
          new RegExp(`new\\.${column}\\s+is distinct from old\\.${column}`).test(guard.src)),
    guard?.src?.replace(/\s+/g, ' ').slice(0, 200));
  check('orders_guard does not compare received_at, so the receipt update is allowed',
    !!guard && !/new\.received_at/.test(guard.src));
  eq('orders_guard is not executable by the API roles',
    (await db.query(`
      select has_function_privilege('authenticated', 'public.orders_guard()', 'execute') as auth,
             has_function_privilege('anon', 'public.orders_guard()', 'execute') as anon
    `)).rows.map((row) => `${row.auth}/${row.anon}`).join(','), 'false/false');

  // Point 1-3: a customer who owns a Completed order confirms its receipt, and
  // the function writes received_at and nothing else.
  const receiptBefore = await orderSnapshot(db, 10);
  await asUser(db, U.alice);

  const confirm = (await db.query(`select public.confirm_order_receipt(10) as r`)).rows[0].r;
  check('Alice confirms receipt of her completed order', confirm.unchanged === false, JSON.stringify(confirm));
  check('confirm_order_receipt set orders.received_at', !!confirm.received_at, JSON.stringify(confirm));
  eq('the buyer reads the new received_at through her column grant',
    (await db.query(`select to_jsonb(received_at) as r from public.orders where id = 10`)).rows[0].r,
    confirm.received_at);

  await asOwner(db);
  const receiptAfter = await orderSnapshot(db, 10);
  const receiptChanges = changedKeys(receiptBefore, receiptAfter);
  check('the receipt update wrote only received_at (updated_at aside)',
    receiptChanges.includes('received_at') &&
      receiptChanges.every((key) => key === 'received_at' || key === 'updated_at'),
    receiptChanges.join(','));

  // Point 6: a repeated confirmation is idempotent and performs no write.
  await asUser(db, U.alice);
  const again = (await db.query(`select public.confirm_order_receipt(10) as r`)).rows[0].r;
  eq('a repeated confirmation is idempotent (unchanged)', again.unchanged, true);
  eq('the repeat returns the same receipt timestamp', again.received_at, confirm.received_at);

  await asOwner(db);
  const receiptAfterRepeat = await orderSnapshot(db, 10);
  eq('the repeat performs no write at all',
    changedKeys(receiptAfter, receiptAfterRepeat).join(','), '');

  // Point 4: another customer cannot confirm the order, and the refusal leaves
  // the buyer's receipt untouched.
  await asUser(db, U.bob);
  await throws("Bob cannot confirm Alice's order", () =>
    db.exec(`select public.confirm_order_receipt(10)`), /only the customer/i);

  await asOwner(db);
  eq("Bob's refusal left Alice's receipt untouched",
    (await orderSnapshot(db, 10)).received_at, confirm.received_at);

  // Point 5a: with the live privilege model (0003 revoked every table grant and
  // granted only column-level SELECT on orders), no order write reaches the
  // table from the browser at all — including a direct received_at write.
  const orderPrivileges = (
    await db.query(`
      select has_table_privilege('authenticated', 'public.orders', 'insert') as ins,
             has_table_privilege('authenticated', 'public.orders', 'update') as upd,
             has_table_privilege('authenticated', 'public.orders', 'delete') as del
    `)
  ).rows[0];
  check('the API role holds no INSERT, UPDATE or DELETE on public.orders',
    orderPrivileges.ins === false && orderPrivileges.upd === false && orderPrivileges.del === false,
    JSON.stringify(orderPrivileges));

  await asUser(db, U.alice);
  const directWrites = [
    ['a customer cannot rewrite an order total', `update public.orders set total_amount = 1 where id = 10`],
    ['a customer cannot change an order status', `update public.orders set status = 'Pending' where id = 10`],
    ['a customer cannot move an order to another customer', `update public.orders set customer_id = '${U.bob}' where id = 10`],
    ['a customer cannot set received_at directly (the RPC is the only path)',
      `update public.orders set received_at = null where id = 10`]
  ];
  for (const [name, sql] of directWrites) await throws(name, () => db.exec(sql), /permission denied/i);

  // Point 5b: the trigger refuses those columns on its own, so the protection
  // does not rest on the grant alone. Run as the owner (which holds UPDATE) so
  // nothing can mask the trigger.
  await asOwner(db);
  const guardRefusals = [
    ['the trigger refuses a total rewrite', `update public.orders set total_amount = total_amount + 1 where id = 10`],
    ['the trigger refuses a customer change', `update public.orders set customer_id = '${U.bob}' where id = 10`],
    ['the trigger refuses an item snapshot rewrite', `update public.orders set items = '[{"id":1}]'::jsonb where id = 10`],
    ['the trigger refuses an order number change', `update public.orders set order_number = 'ORD-99999' where id = 10`],
    ['the trigger refuses a payment method change', `update public.orders set payment_method = 'GCash' where id = 10`],
    ['the trigger refuses an organization change', `update public.orders set org_id = gen_random_uuid() where id = 10`]
  ];
  for (const [name, sql] of guardRefusals) await throws(name, () => db.exec(sql), /immutable/i);

  // ...and it allows a received_at-only update, which is exactly what the RPC
  // does. Wrapped in a rolled-back transaction so order 11 stays unreceived for
  // the later Bob tests.
  let receiptOnlyWriteAllowed = false;
  await db.exec('begin');
  try {
    await db.exec(`update public.orders set received_at = now() where id = 11`);
    receiptOnlyWriteAllowed = true;
  } finally {
    await db.exec('rollback');
  }
  check('the trigger allows a received_at-only update (the receipt path)', receiptOnlyWriteAllowed);

  // The fix must not be "switch the guard off": confirm_order_receipt is
  // SECURITY DEFINER with a pinned search_path, and it never sets the flag.
  const confirmDef = (
    await db.query(`
      select prosecdef as secdef, proconfig as cfg, prosrc as src
        from pg_proc
       where oid = 'public.confirm_order_receipt(bigint)'::regprocedure
    `)
  ).rows[0];
  check('confirm_order_receipt is SECURITY DEFINER with a pinned search_path',
    confirmDef.secdef === true && /search_path/.test(String(confirmDef.cfg ?? '')),
    JSON.stringify(confirmDef.cfg));
  check('confirm_order_receipt does not turn the orders_guard write flag on',
    !/oasis\.order_write/.test(confirmDef.src));

  await asUser(db, U.alice);

  // ---- 6. eligibility of the order line ----------------------------------
  await throws('Alice cannot review a pending order line', () =>
    db.exec(`select public.submit_product_review(${itemIds['5']}, 5, null)`),
  /once your order is completed/i);

  await throws('Alice cannot review a cancelled order line', () =>
    db.exec(`select public.submit_product_review(${itemIds['6']}, 5, null)`),
  /cancelled/i);

  await throws("Alice cannot review Bob's order line", () =>
    db.exec(`select public.submit_product_review(${itemIds['4']}, 5, null)`),
  /your own orders/i);

  await throws('a rating outside 1..5 is refused', () =>
    db.exec(`select public.submit_product_review(${legacyItemId}, 6, null)`),
  /1 to 5/i);

  await throws('a review body over 2000 characters is refused', () =>
    db.exec(`select public.submit_product_review(${legacyItemId}, 5, repeat('a', 2001))`),
  /2000/i);

  // ---- 7. a valid review is stored and published ------------------------
  const submitted = (
    await db.query(`select public.submit_product_review(${legacyItemId}, 5, '  Beautifully made.  ') as r`)
  ).rows[0].r;
  eq('the review is stored with the trimmed body', submitted.body, 'Beautifully made.');
  eq('the public author name is the first name only', submitted.author_name, 'Alice');
  eq('the stored product name is the purchased order_items.name',
    submitted.product_name, legacyItemName);
  eq('product reviews table has one row', await reviewCount(), 1);

  await throws('the same order line cannot be reviewed twice', () =>
    db.exec(`select public.submit_product_review(${legacyItemId}, 4, 'Again')`),
  /already reviewed/i);

  eq('Alice can read her own review', await reviewCount(), 1);

  // The name is a purchase-time snapshot, not a join to the live product row:
  // renaming the product afterwards must not rewrite the published review. The
  // temporary rename is reverted immediately so later catalogue checks hold.
  await asOwner(db);
  await db.exec(`update public.products set name = 'Product 2 (renamed)' where id = 2`);
  eq('renaming the product does not rewrite the published review name', (
    await db.query(`select product_name from public.product_reviews_public where product_id = 2`)
  ).rows[0].product_name, legacyItemName);
  await db.exec(`update public.products set name = 'Product 2' where id = 2`);
  eq('the temporary rename is fully reverted', (
    await db.query(`select name from public.products where id = 2`)
  ).rows[0].name, 'Product 2');
  await asUser(db, U.alice);

  // ---- 8. second customer, real average ---------------------------------
  await asUser(db, U.bob);
  await db.exec(`select public.confirm_order_receipt(11)`);
  await db.exec(`select public.submit_product_review(${itemIds['4']}, 4, null)`);

  await asAnon(db);
  let ratings = (
    await db.query(`select product_id::text as id, review_count, average_rating::text as avg
                      from public.product_ratings_public order by product_id`)
  ).rows;
  eq('ratings view has one row per reviewed product', ratings.length, 2,
    JSON.stringify(ratings));
  eq('product 2 average equals its single review', ratings[0].avg, '5.00');
  eq("product 4 reflects Bob's review", ratings[1].avg, '4.00');

  let published = (
    await db.query(`select author_name, product_name, rating, body
                      from public.product_reviews_public order by created_at`)
  ).rows;
  eq('the storefront reads two real reviews', published.length, 2);
  eq('a review without text is still published with its rating', published[1].body, null);
  eq('the published product name is the purchased item', published[1].product_name, 'Product 4');

  await throws('anon cannot read the review table itself', () =>
    db.query(`select count(*)::int as n from public.product_reviews`),
  /permission denied/i);

  await asUser(db, U.bob);
  eq('Bob sees only his own review row', await reviewCount(), 1);

  // ---- 9. review history is protected by RESTRICT keys -------------------
  await asOwner(db);

  const keys = (
    await db.query(`
      select conname, confdeltype
        from pg_constraint
       where conrelid = 'public.product_reviews'::regclass
         and contype = 'f'
       order by conname
    `)
  ).rows;
  eq('all five review foreign keys exist', keys.length, 5,
    keys.map((k) => k.conname).join(','));
  check('no review foreign key cascades, nulls or defaults',
    keys.every((k) => k.confdeltype === 'r' || k.confdeltype === 'a'),
    keys.map((k) => `${k.conname}:${k.confdeltype}`).join(', '));
  check('the product, order, order line and customer keys are RESTRICT',
    ['product_reviews_customer_fk', 'product_reviews_order_fk',
      'product_reviews_order_item_fk', 'product_reviews_product_fk']
      .every((name) => keys.some((k) => k.conname === name && k.confdeltype === 'r')),
    keys.map((k) => `${k.conname}:${k.confdeltype}`).join(', '));

  // PostgreSQL reports "violates RESTRICT setting of foreign key constraint".
  // A customer delete is refused by two independent guards: the review key and
  // orders_guard (profiles -> orders.customer_id is ON DELETE SET NULL, which
  // would rewrite an order). Either refusal is enough; the review must survive.
  const FK_REFUSAL = /violates .*foreign key|immutable/i;

  await throws('deleting a reviewed product is refused', () =>
    db.exec(`delete from public.products where id = 2`), FK_REFUSAL);
  await throws('deleting a reviewed order is refused', () =>
    db.exec(`delete from public.orders where id = 10`), FK_REFUSAL);
  await throws('deleting a reviewed order line is refused', () =>
    db.exec(`delete from public.order_items where id = ${legacyItemId}`), FK_REFUSAL);
  await throws('deleting a customer who wrote a review is refused', () =>
    db.exec(`delete from public.profiles where id = '${U.alice}'`), FK_REFUSAL);
  await throws('deleting the auth user behind that customer is refused', () =>
    db.exec(`delete from auth.users where id = '${U.alice}'`), FK_REFUSAL);
  await throws('deleting the organization that owns the reviews is refused', () =>
    db.exec(`delete from public.organizations where id = '${orgId}'`), FK_REFUSAL);

  eq('both reviews survive every refused delete', await reviewCount(), 2);
  eq('the reviewed product still exists',
    (await db.query(`select count(*)::int as n from public.products where id = 2`)).rows[0].n, 1);
  eq('the reviewed order still exists',
    (await db.query(`select count(*)::int as n from public.orders where id = 10`)).rows[0].n, 1);

  // Archiving, not deleting, is the supported way to retire a product.
  await db.exec(`update public.products set archived_at = now() where id = 2`);
  eq('archiving a reviewed product still works',
    (await db.query(`select count(*)::int as n from public.products where id = 2 and archived_at is not null`))
      .rows[0].n, 1);
  eq('the archived product leaves the storefront catalogue',
    (await db.query(`select count(*)::int as n from public.products_public`)).rows[0].n, 23);
  eq('archiving hides the archived product review from the public view',
    await publicReviewCount(), 1);
  eq('archiving keeps both review rows in the table', await reviewCount(), 2);
  await db.exec(`update public.products set archived_at = null where id = 2`);
  eq('un-archiving restores the catalogue',
    (await db.query(`select count(*)::int as n from public.products_public`)).rows[0].n, 24);
  eq('un-archiving publishes the preserved review again', await publicReviewCount(), 2);

  // ---- 10. public views are scoped to the default organization -----------
  await asOwner(db);
  await db.exec(`
    insert into public.organizations (id, slug, name)
    values ('${OTHER_ORG}', 'other-store', 'Another Store');

    insert into public.products
      (id, name, category, size, color, price, stock, status, org_id, image_url, size_stocks)
    values (30, 'Other Store Dress', 'Dresses', 'M', 'Sage', 999, 5, 'Available',
            '${OTHER_ORG}', 'https://example.invalid/other.jpg', '{}'::json);

    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount,
       status, user_id, customer_email, org_id, customer_id, received_at)
    values
      (14, 'Bob Customer', '09171111111', '2 Test Street, Cebu', 'GCash',
       '[{"id":30,"name":"Other Store Dress","price":999,"quantity":1,"size":"M"}]'::json,
       999, 'Completed', 3, 'bob@example.com', '${OTHER_ORG}', '${U.bob}', now());

    insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price)
    values (14, 30, 'Other Store Dress', 'M', 'Sage', 1, 999);
  `);

  const otherItemId = (
    await db.query(`select id::text as id from public.order_items where order_id = 14`)
  ).rows[0].id;

  await asUser(db, U.bob);
  const otherReview = (
    await db.query(`select public.submit_product_review(${otherItemId}, 3, 'From the other store') as r`)
  ).rows[0].r;
  eq('a review is stored under its own order organization',
    (await db.query(`select org_id::text as o from public.product_reviews where id = ${otherReview.review_id}`))
      .rows[0].o, OTHER_ORG);

  // The other organization's review is real data, but this storefront must not
  // publish it.
  await asAnon(db);
  eq('anon still sees only the default organization reviews', await publicReviewCount(), 2);
  eq('anon still sees only the default organization products\u2019 ratings',
    await publicRatingCount(), 2);
  eq('the other organization product has no public rating', (
    await db.query(`select count(*)::int as n from public.product_ratings_public where product_id = 30`)
  ).rows[0].n, 0);
  eq('no public review names the other organization product', (
    await db.query(`select count(*)::int as n from public.product_reviews_public where product_id = 30`)
  ).rows[0].n, 0);
  eq('the storefront catalogue stays at 24 default-org products', (
    await db.query(`select count(*)::int as n from public.products_public`)
  ).rows[0].n, 24);

  // The same isolation holds for a signed-in reader; the views bypass RLS.
  await asUser(db, U.bob);
  eq('a signed-in reader also sees only the default organization reviews',
    await publicReviewCount(), 2);

  // Bob can still read his own review rows, including the other store\u2019s.
  eq('the reviewer still owns both of their review rows', await reviewCount(), 2);

  // ---- 10b. the product must belong to the order's organization ----------
  //
  // Two mismatched orders are created inside a transaction that is rolled back
  // at the end, so no extra order, line or review survives this section. A
  // savepoint keeps the transaction usable after each expected refusal.
  await asOwner(db);
  await db.exec('begin');
  await db.exec(`
    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount,
       status, user_id, customer_email, org_id, customer_id, received_at)
    values
      (15, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":30,"name":"Other Store Dress","price":999,"quantity":1,"size":"M"}]'::json,
       999, 'Completed', 2, 'alice@example.com', '${orgId}', '${U.alice}', now()),
      (16, 'Bob Customer', '09171111111', '2 Test Street, Cebu', 'GCash',
       '[{"id":1,"name":"Product 1","price":101,"quantity":1,"size":"M"}]'::json,
       101, 'Completed', 3, 'bob@example.com', '${OTHER_ORG}', '${U.bob}', now());

    insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price)
    values
      (15, 30, 'Other Store Dress', 'M', 'Sage',  1, 999),
      (16, 1,  'Product 1',        'M', 'Black', 1, 101);
  `);

  const mismatchItems = Object.fromEntries(
    (await db.query(`
      select order_id::text as o, id::text as id
        from public.order_items where order_id in (15, 16)
    `)).rows.map((row) => [row.o, row.id])
  );

  await db.exec('savepoint before_mismatch');
  await asUser(db, U.alice);
  await throws("a default-org order cannot review another organization's product", () =>
    db.exec(`select public.submit_product_review(${mismatchItems['15']}, 5, null)`),
  /not sold by the store/i);

  await db.exec('rollback to savepoint before_mismatch');
  await asUser(db, U.bob);
  await throws("an other-org order cannot review a default organization's product", () =>
    db.exec(`select public.submit_product_review(${mismatchItems['16']}, 5, null)`),
  /not sold by the store/i);

  await db.exec('rollback to savepoint before_mismatch');
  await asOwner(db);
  eq('neither mismatched submission wrote a review', (
    await db.query(`select count(*)::int as n from public.product_reviews where order_id in (15, 16)`)
  ).rows[0].n, 0);
  await db.exec('rollback');

  eq('the mismatch probes left no order behind', (
    await db.query(`select count(*)::int as n from public.orders where id in (15, 16)`)
  ).rows[0].n, 0);

  // ---- 10c. the order row is locked and re-read at submission time -------
  await asOwner(db);
  const submitDef = (
    await db.query(`
      select prosecdef as secdef, proconfig as cfg, prosrc as src
        from pg_proc
       where oid = 'public.submit_product_review(bigint, integer, text)'::regprocedure
    `)
  ).rows[0];
  check('submit_product_review is SECURITY DEFINER with a pinned search_path',
    submitDef.secdef === true && /search_path/.test(String(submitDef.cfg ?? '')),
    JSON.stringify(submitDef.cfg));
  check('submit_product_review locks the order row with SELECT ... FOR UPDATE',
    /from\s+public\.orders[\s\S]{0,240}?\bfor\s+update\b/i.test(submitDef.src),
    submitDef.src.replace(/\s+/g, ' ').slice(0, 240));

  // PGlite is one connection, so a second session cannot be made to block here
  // and pg_locks never reports row locks taken in fast-path mode. PostgreSQL
  // does refuse FOR UPDATE inside a read-only transaction, though, so this is a
  // deterministic behavioural proof that the read really asks for a row lock: the
  // RPC dies on that statement, before any of its own validation runs.
  await asUser(db, U.alice);
  await db.exec('begin read only');
  await throws('the submission performs a locking read (FOR UPDATE is refused in a read-only transaction)', () =>
    db.exec(`select public.submit_product_review(${itemIds['4']}, 5, null)`),
  /read-only transaction|cannot execute select for update/i);
  await db.exec('rollback');

  await asOwner(db);
  await db.exec('begin');
  await db.exec(`
    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount,
       status, user_id, customer_email, org_id, customer_id, received_at)
    values
      (17, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":7,"name":"Product 7","price":107,"quantity":1,"size":"M"}]'::json,
       107, 'Completed', 2, 'alice@example.com', '${orgId}', '${U.alice}', now());

    insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price)
    values
      (17, 7, 'Product 7', 'M', 'Black', 1, 107),
      (17, 8, 'Product 8', 'M', 'Black', 1, 108);
  `);
  const lockedItems = (
    await db.query(`select id::text as id from public.order_items where order_id = 17 order by id`)
  ).rows.map((row) => row.id);

  await asUser(db, U.alice);
  const firstOfPair = (
    await db.query(`select public.submit_product_review(${lockedItems[0]}, 5, null) as r`)
  ).rows[0].r;
  eq('the first of two lines on a received completed order is reviewed',
    firstOfPair.rating, 5);

  // A status change between two submissions: the RPC re-reads the status of the
  // locked row on every call, so the second line is refused instead of racing.
  await asOwner(db);
  await db.exec(`update public.orders set status = 'Processing' where id = 17`);
  await db.exec('savepoint after_status_change');

  await asUser(db, U.alice);
  await throws('a status change made after submission is honoured on the next review', () =>
    db.exec(`select public.submit_product_review(${lockedItems[1]}, 5, null)`),
  /once your order is completed/i);

  await db.exec('rollback to savepoint after_status_change');
  await asUser(db, U.alice);
  await throws('confirm_order_receipt re-reads the status of the locked row too', () =>
    db.exec(`select public.confirm_order_receipt(17)`), /still processing/i);

  await db.exec('rollback');

  eq('the concurrency probe left no order or review behind',
    `${(await db.query(`select count(*)::int as n from public.orders where id = 17`)).rows[0].n}/` +
    `${(await db.query(`select count(*)::int as n from public.product_reviews where order_id = 17`)).rows[0].n}`,
    '0/0');

  // ---- 11. nothing else was touched --------------------------------------
  await asOwner(db);
  eq('every product still exists (24 default org + 1 other org)',
    (await db.query(`select count(*)::int as n from public.products`)).rows[0].n, 25);
  eq('every order still exists',
    (await db.query(`select count(*)::int as n from public.orders`)).rows[0].n, 5);
  eq('every order line still exists',
    (await db.query(`select count(*)::int as n from public.order_items`)).rows[0].n, 6);
  // Nine catalogue columns plus size_stocks (added by the cancellation
  // migration so the size picker can disable a sold-out size).
  eq('the storefront catalogue view keeps its ten expected columns',
    (await db.query(`
      select count(*)::int as n from information_schema.columns
       where table_schema = 'public' and table_name = 'products_public'
    `)).rows[0].n, 10);
  eq('the catalogue view adds only size_stocks',
    (await db.query(`
      select count(*)::int as n from information_schema.columns
       where table_schema = 'public' and table_name = 'products_public'
         and column_name in ('cost_price', 'supplier_id', 'sku', 'description', 'org_id', 'archived_at')
    `)).rows[0].n, 0);
  eq('no order status was rewritten',
    (await db.query(`select string_agg(id || ':' || status, ',' order by id) as s from public.orders`))
      .rows[0].s,
    '10:Completed,11:Completed,12:Pending,13:Cancelled,14:Completed');

  // ---- 12. ordinary deletes still work when no review points at the row --
  await db.exec(`delete from public.products where id = 21`);
  eq('an unreviewed product can still be deleted',
    (await db.query(`select count(*)::int as n from public.products where id = 21`)).rows[0].n, 0);

  await db.exec(`delete from public.orders where id = 12`);
  eq('an unreviewed order can still be deleted',
    (await db.query(`select count(*)::int as n from public.orders where id = 12`)).rows[0].n, 0);
  eq('its order line still cascades with the order',
    (await db.query(`select count(*)::int as n from public.order_items where order_id = 12`)).rows[0].n, 0);
  eq('the protected reviews are still intact', await reviewCount(), 3);

  // ---- 13. the foreign-key step is targeted and re-runnable --------------  
  const FIVE_KEYS =
    'product_reviews_customer_fk,product_reviews_order_fk,product_reviews_order_item_fk,product_reviews_org_fk,product_reviews_product_fk';
  const reviewKeys = async () =>
    (await db.query(`
      select conname from pg_constraint
       where conrelid = 'public.product_reviews'::regclass and contype = 'f'
       order by conname
    `)).rows.map((k) => k.conname).join(',');

  await asOwner(db);
  eq('the review keys are exactly the five intended constraints',
    await reviewKeys(), FIVE_KEYS);

  const reviewsBeforeRerun = await reviewCount();
  const publicBeforeRerun = await publicReviewCount();
  await db.exec(REVIEWS);
  eq('re-running the migration leaves exactly the same five keys',
    await reviewKeys(), FIVE_KEYS);
  eq('re-running the migration changes no review row',
    await reviewCount(), reviewsBeforeRerun);
  eq('re-running the migration keeps the published review count',
    await publicReviewCount(), publicBeforeRerun);

  // A foreign key this migration does not own must stop the run, not be dropped
  // by a sweeping loop. The probe constraint lives in a transaction that is
  // rolled back, so the throwaway database is left as it was.
  await db.exec('begin');
  await db.exec(`
    alter table public.product_reviews
      add constraint product_reviews_sentinel_fk
      foreign key (product_id) references public.products (id)
  `);
  await throws('a foreign key this migration does not own stops the run instead of being dropped', () =>
    db.exec(REVIEWS), /does not manage/);
  await db.exec('rollback');

  eq('the unknown key did not survive the rolled-back attempt',
    await reviewKeys(), FIVE_KEYS);
  eq('the refused run left every review row intact',
    await reviewCount(), reviewsBeforeRerun);

  // ---- 14. archived products leave the public surfaces, rows are kept -----
  await asOwner(db);
  const p2ReviewRows = (
    await db.query(`select count(*)::int as n from public.product_reviews where product_id = 2`)
  ).rows[0].n;
  const p2PublicBefore = (
    await db.query(`select count(*)::int as n from public.product_reviews_public where product_id = 2`)
  ).rows[0].n;
  const p2RatingsBefore = (
    await db.query(`select count(*)::int as n from public.product_ratings_public where product_id = 2`)
  ).rows[0].n;
  const publishedBefore = await publicReviewCount();
  const ratingsBefore = await publicRatingCount();
  const reviewRowsBefore = await reviewCount();

  check('product 2 has a published review and a rating row before archiving',
    p2PublicBefore > 0 && p2RatingsBefore > 0,
    `${p2PublicBefore}/${p2RatingsBefore}`);

  await db.exec(`update public.products set archived_at = now() where id = 2`);

  await asAnon(db);
  eq("archiving hides that product's reviews from the public view",
    await publicReviewCount(), publishedBefore - p2PublicBefore);
  eq('the archived product has no public review row',
    (await db.query(`select count(*)::int as n from public.product_reviews_public where product_id = 2`)).rows[0].n,
    0);
  eq("archiving removes the product's rating row",
    await publicRatingCount(), ratingsBefore - p2RatingsBefore);
  eq('the archived product has no public rating row',
    (await db.query(`select count(*)::int as n from public.product_ratings_public where product_id = 2`)).rows[0].n,
    0);

  await asOwner(db);
  eq('archiving keeps every review row in the table',
    await reviewCount(), reviewRowsBefore);
  eq('the archived product keeps its review row',
    (await db.query(`select count(*)::int as n from public.product_reviews where product_id = 2`)).rows[0].n,
    p2ReviewRows);

  await asUser(db, U.alice);
  check('the author still reads her own review of the archived product',
    (await db.query(`select count(*)::int as n from public.product_reviews
                      where product_id = 2 and customer_id = '${U.alice}'`)).rows[0].n > 0);

  await asOwner(db);
  await db.exec(`update public.products set archived_at = null where id = 2`);
  await asAnon(db);
  eq('un-archiving republishes the preserved reviews',
    await publicReviewCount(), publishedBefore);
  eq('un-archiving restores the preserved rating row',
    await publicRatingCount(), ratingsBefore);

  await asOwner(db);
  eq('the preserved review row was never rewritten',
    (await db.query(`select count(*)::int as n from public.product_reviews where product_id = 2`)).rows[0].n,
    p2ReviewRows);

  // ---- 15. the view itself enforces organization consistency --------------
  // submit_product_review() refuses such a line, so only the table owner can
  // create this row. It proves the view does not rely on the RPC: a review
  // filed under the default org for another org's product publishes nothing.
  // Rolled back, so no order, line or review survives.
  await asOwner(db);
  const otherOrgProduct = (
    await db.query(`select id::text as id from public.products where org_id <> '${orgId}' limit 1`)
  ).rows[0].id;

  await db.exec('begin');
  await db.exec(`
    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount,
       status, user_id, customer_email, org_id, customer_id)
    values
      (18, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":9,"name":"Other org piece","price":109,"quantity":1,"size":"M"}]'::json,
       109, 'Completed', 2, 'alice@example.com', '${orgId}', '${U.alice}');

    insert into public.order_items (order_id, product_id, name, size, color, quantity, unit_price)
    values (18, ${otherOrgProduct}, 'Other org piece', 'M', 'Black', 1, 109);
  `);
  const mismatchItem = (
    await db.query(`select id::text as id from public.order_items where order_id = 18`)
  ).rows[0].id;

  await db.exec(`
    insert into public.product_reviews
      (org_id, product_id, product_name, customer_id, order_id, order_item_id, rating)
    values
      ('${orgId}', ${otherOrgProduct}, 'Other org piece', '${U.alice}', 18, ${mismatchItem}, 5)
  `);

  await asAnon(db);
  eq('a review whose product belongs to another organization is not published',
    (await db.query(`select count(*)::int as n from public.product_reviews_public where product_id = ${otherOrgProduct}`)).rows[0].n,
    0);
  eq('that mismatched review adds no rating row for the product',
    (await db.query(`select count(*)::int as n from public.product_ratings_public where product_id = ${otherOrgProduct}`)).rows[0].n,
    0);
  eq("that mismatched review does not reach the default organization's public count",
    await publicReviewCount(), publishedBefore);

  await asOwner(db);
  await db.exec('rollback');
  eq('the organization-consistency probe left no order behind',
    (await db.query(`select count(*)::int as n from public.orders where id = 18`)).rows[0].n, 0);

  // ---- 16. applying this migration never marks an order received ----------
  const receivedColumn = (
    await db.query(`
      select column_default, is_nullable
        from information_schema.columns
       where table_schema = 'public' and table_name = 'orders'
         and column_name = 'received_at'
    `)
  ).rows[0];
  check('orders.received_at has no default, so existing orders start unreceived',
    receivedColumn?.column_default === null && receivedColumn?.is_nullable === 'YES',
    JSON.stringify(receivedColumn));

  // A brand-new Completed order is not marked received by anything: only the
  // buyer's confirm_order_receipt() call writes the column. The probe order is
  // rolled back, so the fixture keeps its five orders.
  await asOwner(db);
  await db.exec('begin');
  await db.exec(`
    insert into public.orders
      (id, customer_name, phone, address, payment_method, items, total_amount,
       status, user_id, customer_email, org_id, customer_id)
    values
      (19, 'Alice Customer', '09170000000', '1 Test Street, Manila', 'COD',
       '[{"id":10,"name":"Product 10","price":110,"quantity":1,"size":"M"}]'::json,
       110, 'Completed', 2, 'alice@example.com', '${orgId}', '${U.alice}')
  `);
  const freshReceipt = (
    await db.query(`select to_jsonb(received_at) as r from public.orders where id = 19`)
  ).rows[0].r;
  await db.exec('rollback');
  eq('a Completed order created after the migration is not marked received',
    freshReceipt, null);
  eq('the received_at probe left no order behind',
    (await db.query(`select count(*)::int as n from public.orders where id = 19`)).rows[0].n, 0);

  await db.close();

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  -> ${r.detail}`}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error) => {
  for (const r of results) {
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  -> ${r.detail}`}`);
  }
  console.error(error);
  process.exit(1);
});
