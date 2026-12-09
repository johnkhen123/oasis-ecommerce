/**
 * Oasis Clothing — migration harness (PGlite / WASM PostgreSQL)
 *
 * This is a local development check. It is NOT the live database: it builds a
 * throwaway PostgreSQL, stubs `auth`/`storage` and the five legacy tables from
 * the columns the live project reported, then applies 0001..0006 in order and
 * exercises the behaviour the frontend depends on.
 *
 * What it does NOT prove:
 *   * that the SQL editor's role owns storage.objects in the real project;
 *   * how the Storage API fills owner_id, or how signed URLs behave;
 *   * PostgREST, its schema cache, or real customer data.
 *
 * Run:  npm install --no-save @electric-sql/pglite
 *       node supabase/tests/migration_harness.mjs
 *
 * 2026-11 revision: seeds the legacy policy that the live project actually had
 * ("Allow public avatar uploads") plus two other permissive legacy shapes
 * before 0004, and proves anonymous access is gone afterwards — under each
 * storage ownership layout.
 *
 * 2026-11-29 revision: the legacy policy has no bucket_id filter, so it also
 * served the other buckets. 0004 now replaces such a policy with one
 * bucket-scoped copy per other bucket BEFORE dropping it; these checks prove
 * that product-images access survives, that the copies never mention avatars,
 * that a re-run does not duplicate them, and that a policy spanning avatars and
 * another bucket aborts the whole file with the transaction rolled back.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

const FILES = {
  preflight: read('supabase/preflight/preflight_readonly.sql'),
  verify: read('supabase/verify/post_migration_verify.sql'),
  migrations: [
    'supabase/migrations/20261127000100_core_schema.sql',
    'supabase/migrations/20261127000200_functions.sql',
    'supabase/migrations/20261127000300_rls_grants.sql',
    'supabase/migrations/20261127000400_storage_avatars.sql',
    'supabase/migrations/20261127000500_defaults.sql',
    'supabase/migrations/20261127000600_supplier_id_default.sql',
    'supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql',
    'supabase/migrations/20261207000200_products_sku_unique.sql',
  ].map(read),
};

const U = {
  owner: '11111111-1111-4111-8111-111111111111', // johnkhenecube@gmail.com
  alice: '22222222-2222-4222-8222-222222222222', // alice@example.com (owns order 10)
  bob: '33333333-3333-4333-8333-333333333333',
};

const AVATAR_POLICIES = [
  'avatars_select_own',
  'avatars_insert_own',
  'avatars_update_own',
  'avatars_delete_own',
];
const LEGACY_NAMES = [
  'Allow public avatar uploads',
  'avatars_public_read',
  'anon can upload anywhere',
];

// ---------------------------------------------------------------------------
// assert helpers
// ---------------------------------------------------------------------------
let results = [];
let currentLayout = '';

function check(name, ok, detail = '') {
  results.push({ layout: currentLayout, name, ok: !!ok, detail: String(detail ?? '') });
}
function eq(name, actual, expected) {
  check(name, actual === expected, `expected ${expected}, got ${actual}`);
}

async function throws(name, fn, pattern) {
  try {
    await fn();
    check(name, false, 'expected an error, none raised');
  } catch (err) {
    const msg = String(err.message ?? err);
    const match = pattern ? pattern.test(msg) : true;
    check(name, match, match ? msg.split('\n')[0] : `wrong error: ${msg.split('\n')[0]}`);
  }
}

// ---------------------------------------------------------------------------
// stub environment
// ---------------------------------------------------------------------------
function objectsDdl({ owner, ownerId }) {
  return `
    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text not null references storage.buckets (id),
      name text not null,
      ${owner ? 'owner uuid,' : ''}
      ${ownerId ? 'owner_id text,' : ''}
      metadata jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    alter table storage.objects enable row level security;
    grant select, insert, update, delete on storage.objects to anon, authenticated;
  `;
}

function objectInsert({ owner, ownerId }, bucket, name, uid, { legacyOwnerOnly = false } = {}) {
  const cols = ['bucket_id', 'name'];
  const vals = [`'${bucket}'`, `'${name}'`];
  if (ownerId && !legacyOwnerOnly) {
    cols.push('owner_id');
    vals.push(uid ? `'${uid}'` : 'null');
  }
  if (owner) {
    cols.push('owner');
    vals.push(uid ? `'${uid}'` : 'null');
  }
  return `insert into storage.objects (${cols.join(', ')}) values (${vals.join(', ')})`;
}

/**
 * Puts a legacy table's id into one of the sequence states 0001 has to survive.
 *   called-at-max     serial-style and in step with the data (next = max + 1)
 *   uncalled-at-max   setval(max, false): the next value IS the existing max
 *   called-behind     used, then the table was seeded with higher explicit ids
 *   uncalled-ahead    setval(max + 5, false): already ahead, must not be rewound
 *   identity          generated always/binary identity, never drawn from
 */
async function configureSequence(db, table, maxId, mode) {
  const seq = `public.${table}_id_seq`;

  if (mode === 'identity') {
    // A fresh identity sequence starts at last_value = 1, is_called = false,
    // so its first nextval() would collide with the seeded ids.
    await db.exec(`
      alter table public.${table}
        alter column id add generated by default as identity;
    `);
    return seq;
  }

  await db.exec(`
    create sequence ${seq};
    alter table public.${table} alter column id set default nextval('${seq}'::regclass);
    alter sequence ${seq} owned by public.${table}.id;
  `);

  if (mode === 'called-at-max') await db.exec(`select setval('${seq}', ${maxId}, true)`);
  if (mode === 'uncalled-at-max') await db.exec(`select setval('${seq}', ${maxId}, false)`);
  if (mode === 'called-behind') await db.exec(`select setval('${seq}', 2, true)`);
  if (mode === 'uncalled-ahead') await db.exec(`select setval('${seq}', ${maxId + 5}, false)`);

  return seq;
}

async function newDb(layout, { seqMode = 'none' } = {}) {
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

    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );

    insert into storage.buckets (id, name, public)
    values ('avatars', 'avatars', true), ('product-images', 'product-images', true);

    ${objectsDdl(layout)}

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

    -- the exposure the migration has to remove
    grant all on all tables in schema public to anon, authenticated;
    alter default privileges in schema public
      grant select, insert, update, delete on tables to anon, authenticated;

    insert into auth.users (id, email, raw_user_meta_data) values
      ('${U.owner}', 'johnkhenecube@gmail.com', '{"full_name":"Oasis Owner"}'::jsonb),
      ('${U.alice}', 'alice@example.com', '{"full_name":"Alice Customer"}'::jsonb),
      ('${U.bob}',   'bob@example.com',   '{"full_name":"Bob Customer"}'::jsonb);

    insert into public.products (id, name, category, size, color, price, stock, status, image_url, size_stocks)
    select g, 'Product ' || g, 'Shirts', 'M', 'Black', 100 + g, 20, 'Available',
           'https://example.invalid/p' || g || '.jpg', '{"S":5,"M":10,"L":4}'::json
      from generate_series(1, 24) g;
    update public.products set price = 102 where id = 2;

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
  // Sequence states are applied after the legacy rows exist, exactly as a
  // serial column on a seeded legacy table would look.
  if (seqMode !== 'none') {
    await configureSequence(db, 'products', 24, seqMode);
    await configureSequence(db, 'orders', 10, seqMode);
  }

  return db;
}

// --- session helpers -------------------------------------------------------
async function asOwner(db) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
}
async function asUser(db, uid) {
  await db.exec(`reset role; set role authenticated;`);
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false);`);
}
async function asAnon(db) {
  await db.exec(`reset role; set role anon;`);
  await db.exec(`select set_config('request.jwt.claim.sub', '', false);`);
}

async function apply(db, text) {
  await db.exec(text);
}

/**
 * The storage policies the live project carried before 0004. The first one is
 * the exact name reported from the project; the other two are the permissive
 * shapes a storage setup can accumulate (an earlier draft's public read policy
 * and an unscoped anon policy that applies to every bucket).
 */
async function seedLegacyStoragePolicies(db, layout) {
  await db.exec(`
    drop policy if exists "product images public read" on storage.objects;

    create policy "Allow public avatar uploads" on storage.objects
      for all to public using (true) with check (true);

    create policy "avatars_public_read" on storage.objects
      for select to anon using (bucket_id = 'avatars');

    create policy "anon can upload anywhere" on storage.objects
      for insert to anon with check (true);

    create policy "product images public read" on storage.objects
      for select to anon using (bucket_id = 'product-images');
  `);

  // An avatar that already exists before the migration, plus one that the
  // legacy policy lets an anonymous visitor upload. Neither may be deleted.
  await db.exec(objectInsert(layout, 'avatars', `${U.alice}/existing.png`, U.alice));
  await db.exec(objectInsert(layout, 'avatars', 'anon-legacy.png', null));

  // A product image, readable through the unrelated product-images policy and
  // through the bucket-wide legacy policy. Its bucket must keep working.
  await db.exec(objectInsert(layout, 'product-images', 'public/p1.jpg', U.alice));
}

async function policies(db) {
  const { rows } = await db.query(`
    select policyname, cmd, roles::text[] as roles, qual, with_check, permissive
      from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
     order by policyname
  `);
  return rows;
}

// ---------------------------------------------------------------------------
// one full run for a storage ownership layout
// ---------------------------------------------------------------------------
async function runLayout(layout) {
  currentLayout = layout.name;
  const db = await newDb(layout);

  // ---- preflight (read-only, before anything) -----------------------------
  const pre = (await db.query(FILES.preflight)).rows;
  const blocking = pre.filter((r) => r.severity === 'fail');
  check(`preflight ran (${pre.length} rows, ${blocking.length} blocking)`, blocking.length === 0,
    blocking.length ? blocking.map((r) => `${r.ord} ${r.check_name}`).join('; ') : `${pre.length} rows`);

  // ---- 0001..0003 ---------------------------------------------------------
  for (const sql of FILES.migrations.slice(0, 3)) await apply(db, sql);
  check('0001-0003 applied', true);

  const profiles = (await db.query(`select count(*)::int as n from public.profiles`)).rows[0].n;
  eq('profiles backfilled for the three auth users', profiles, 3);
  eq('legacy order 10 linked to alice by email',
    (await db.query(`select customer_id::text as c from public.orders where id = 10`)).rows[0].c, U.alice);
  eq('legacy order_item copied once',
    (await db.query(`select count(*)::int as n from public.order_items where legacy_order_item_id = 1`)).rows[0].n, 1);
  eq('legacy order_item copy keeps unit_price verbatim',
    (await db.query(`select unit_price::text as p from public.order_items where legacy_order_item_id = 1`)).rows[0].p, '102.00');

  // ---- legacy storage policies, then 0004 ---------------------------------
  await seedLegacyStoragePolicies(db, layout);
  const before = await policies(db);
  check('legacy policy exists before 0004 (exact live name)',
    before.some((p) => p.policyname === 'Allow public avatar uploads'),
    before.map((p) => p.policyname).join(', '));

  // Negative control: while the legacy policy is present an anonymous visitor
  // can write into avatars. This is the hole 0004 has to close.
  await asAnon(db);
  try {
    await db.exec(`insert into storage.objects (bucket_id, name) values ('avatars', 'anon-before-0004.png')`);
    check('negative control: anon CAN insert before 0004 (hole reproduced)', true);
  } catch (err) {
    check('negative control: anon CAN insert before 0004 (hole reproduced)', false,
      `legacy policy did not permit the insert: ${String(err.message).split('\n')[0]}`);
  }

  await asOwner(db);
  await apply(db, FILES.migrations[3]); // 0004

  const after = await policies(db);
  const names = after.map((p) => p.policyname);

  for (const legacy of LEGACY_NAMES) {
    check(`legacy policy "${legacy}" removed`, !names.includes(legacy), names.join(', '));
  }
  check('unrelated bucket policy untouched',
    names.includes('product images public read'), names.join(', '));

  // Bucket-wide policies are replaced, not deleted: whatever they granted on
  // the OTHER buckets has to survive. One copy per other bucket, named so the
  // catalog still shows where it came from and never mentioning avatars.
  const preservedNames = names.filter((n) => n.startsWith('preserved ')).sort();
  eq('bucket-wide policies re-created bucket-scoped (ALL + INSERT)',
    preservedNames.join(', '),
    'preserved all on product-images, preserved insert on product-images');

  const preservedRows = after.filter((p) => p.policyname.startsWith('preserved '));
  check('bucket-scoped copies filter on the other bucket and never mention avatars',
    preservedRows.length === 2 && preservedRows.every((p) => {
      const expr = `${p.qual ?? ''} ${p.with_check ?? ''}`;
      return /bucket_id/i.test(expr) && /product-images/.test(expr) && !/avatar/i.test(expr);
    }),
    preservedRows.map((p) => `${p.policyname}: ${p.qual} | ${p.with_check}`).join(' || '));

  check('bucket-scoped copies keep the original command and roles',
    preservedRows.some((p) => p.cmd === 'ALL' && p.roles.join(',') === 'public')
    && preservedRows.some((p) => p.cmd === 'INSERT' && p.roles.join(',') === 'anon'),
    preservedRows.map((p) => `${p.policyname}:${p.cmd}:[${p.roles}]`).join(' | '));

  check('no policy outside the four can reach avatars or applies to every bucket',
    after.filter((p) => !AVATAR_POLICIES.includes(p.policyname)).every((p) => {
      const expr = `${p.qual ?? ''} ${p.with_check ?? ''}`;
      return !/avatars/i.test(expr) && /bucket_id/i.test(expr);
    }),
    after.filter((p) => !AVATAR_POLICIES.includes(p.policyname))
      .map((p) => `${p.policyname}: ${p.qual} | ${p.with_check}`).join(' || '));

  eq('exactly four avatars policies remain',
    names.filter((n) => AVATAR_POLICIES.includes(n)).length, 4);
  check('every avatars policy is authenticated-only and permissive',
    after.filter((p) => AVATAR_POLICIES.includes(p.policyname)).every(
      (p) => p.roles.join(',') === 'authenticated' && p.permissive === 'PERMISSIVE'),
    after.filter((p) => AVATAR_POLICIES.includes(p.policyname)).map((p) => `${p.policyname}:${p.roles}`).join(', '));

  eq('avatars bucket is private after 0004',
    (await db.query(`select public::text as p from storage.buckets where id = 'avatars'`)).rows[0].p, 'false');

  // ---- existing objects preserved -----------------------------------------
  eq('existing avatar object preserved (owner)',
    (await db.query(`select count(*)::int as n from storage.objects where name = '${U.alice}/existing.png'`)).rows[0].n, 1);
  eq('anonymous pre-migration upload preserved (not deleted)',
    (await db.query(`select count(*)::int as n from storage.objects where name = 'anon-before-0004.png'`)).rows[0].n, 1);

  // ---- anonymous access after 0004 ----------------------------------------
  await asAnon(db);
  eq('anon cannot read any avatar row',
    (await db.query(`select count(*)::int as n from storage.objects where bucket_id = 'avatars'`)).rows[0].n, 0);

  // The other bucket the wildcard policy used to cover still works for the same
  // roles: this is access preserved, not access revoked without replacement.
  eq('anon still reads product images (access preserved)',
    (await db.query(`select count(*)::int as n from storage.objects where bucket_id = 'product-images'`)).rows[0].n, 1);
  await db.exec(`insert into storage.objects (bucket_id, name) values ('product-images', 'public/anon.jpg')`);
  eq('anon can still write to product-images (wildcard copied verbatim)',
    (await db.query(`select count(*)::int as n from storage.objects where bucket_id = 'product-images'`)).rows[0].n, 2);

  await throws('anon cannot upload an avatar',
    () => db.exec(`insert into storage.objects (bucket_id, name) values ('avatars', 'anon-after.png')`),
    /row-level security/i);

  eq('anon cannot update an avatar',
    (await db.query(`with u as (update storage.objects set name = name where bucket_id = 'avatars' returning 1) select count(*)::int as n from u`)).rows[0].n, 0);
  eq('anon cannot delete an avatar',
    (await db.query(`with d as (delete from storage.objects where bucket_id = 'avatars' returning 1) select count(*)::int as n from d`)).rows[0].n, 0);

  // ---- owner-only access ---------------------------------------------------
  await asUser(db, U.alice);
  await db.exec(objectInsert(layout, 'avatars', `${U.alice}/mine.png`, U.alice));
  eq('alice can insert into her own folder', true,
    (await db.query(`select count(*)::int as n from storage.objects where name = '${U.alice}/mine.png'`)).rows[0].n === 1);

  await throws('alice cannot insert into bob folder',
    () => db.exec(objectInsert(layout, 'avatars', `${U.bob}/stolen.png`, U.alice)),
    /row-level security/i);

  eq('alice reads only her own avatars',
    (await db.query(`select count(*)::int as n from storage.objects where bucket_id = 'avatars'`)).rows[0].n, 2);
  eq('alice cannot see the anonymous legacy object',
    (await db.query(`select count(*)::int as n from storage.objects where name = 'anon-legacy.png'`)).rows[0].n, 0);

  await asUser(db, U.bob);
  await db.exec(objectInsert(layout, 'avatars', `${U.bob}/bob.png`, U.bob));
  eq('bob reads only his own avatar',
    (await db.query(`select count(*)::int as n from storage.objects where bucket_id = 'avatars'`)).rows[0].n, 1);
  eq('bob cannot update alice object',
    (await db.query(`with u as (update storage.objects set name = name where name = '${U.alice}/mine.png' returning 1) select count(*)::int as n from u`)).rows[0].n, 0);
  eq('bob cannot delete alice object',
    (await db.query(`with d as (delete from storage.objects where name = '${U.alice}/mine.png' returning 1) select count(*)::int as n from d`)).rows[0].n, 0);

  await asUser(db, U.alice);
  eq('alice can update her own object',
    (await db.query(`with u as (update storage.objects set name = '${U.alice}/mine2.png' where name = '${U.alice}/mine.png' returning 1) select count(*)::int as n from u`)).rows[0].n, 1);
  eq('alice can delete her own object',
    (await db.query(`with d as (delete from storage.objects where name = '${U.alice}/mine2.png' returning 1) select count(*)::int as n from d`)).rows[0].n, 1);

  // Legacy rows written before owner_id existed are still owned through
  // coalesce(owner_id, owner) when the project has both columns.
  if (layout.owner && layout.ownerId) {
    await asUser(db, U.alice);
    await db.exec(objectInsert(layout, 'avatars', `${U.alice}/legacy-owner.png`, U.alice,
      { legacyOwnerOnly: true }));
    eq('legacy row with only owner set is readable by its owner',
      (await db.query(`select count(*)::int as n from storage.objects where name = '${U.alice}/legacy-owner.png'`)).rows[0].n, 1);
  }

  // ---- 0005 / 0006 / promotion -------------------------------------------
  await asOwner(db);
  await apply(db, FILES.migrations[4]);
  await apply(db, FILES.migrations[5]);
  await apply(db, FILES.migrations[6]); // cancellation + storefront sizes
  await apply(db, FILES.migrations[7]); // SKU uniqueness
  await db.exec(`
    update public.profiles
       set role = 'manager',
           org_id = (select id from public.organizations where slug = 'oasis-clothing')
     where lower(email) = lower('johnkhenecube@gmail.com');
  `);
  eq('promotion touched exactly one profile',
    (await db.query(`select count(*)::int as n from public.profiles where role = 'manager'`)).rows[0].n, 1);

  // ---- storefront / API behaviour ----------------------------------------
  await asAnon(db);
  eq('anon reads the public catalogue', (await db.query(`select count(*)::int as n from public.products_public`)).rows[0].n, 24);
  eq('anon cannot read cost columns through the catalogue',
    (await db.query(`select count(*)::int as n from information_schema.columns
                      where table_schema='public' and table_name='products_public'
                        and column_name in ('cost_price','supplier_id','sku')`)).rows[0].n, 0);
  eq('the storefront view exposes per-size stock',
    (await db.query(`select count(*)::int as n from information_schema.columns
                      where table_schema='public' and table_name='products_public'
                        and column_name = 'size_stocks'`)).rows[0].n, 1);
  eq('the storefront view has exactly the ten intended columns',
    (await db.query(`select string_agg(column_name, ',' order by ordinal_position) as c
                       from information_schema.columns
                      where table_schema='public' and table_name='products_public'`)).rows[0].c,
    'id,name,category,size,color,price,stock,status,image_url,size_stocks');

  const viewSizes = (await db.query(
    `select size_stocks from public.products_public where id = 2`)).rows[0].size_stocks;
  check('the storefront view returns the recorded per-size values',
    viewSizes && Number(viewSizes.M) === 10 && Number(viewSizes.S) === 5,
    JSON.stringify(viewSizes));

  eq('the storefront view hides description, organization and archive columns',
    (await db.query(`select count(*)::int as n from information_schema.columns
                      where table_schema='public' and table_name='products_public'
                        and column_name in ('description','org_id','archived_at','cost_price')`)).rows[0].n, 0);
  await throws('anon cannot select public.products',
    () => db.query(`select id from public.products limit 1`), /permission denied/i);
  await throws('anon cannot select public.orders',
    () => db.query(`select id from public.orders limit 1`), /permission denied/i);
  await throws('anon cannot write public.users',
    () => db.query(`select user_id from public.users limit 1`), /permission denied/i);

  // guest checkout
  const guest = (await db.query(
    `select public.place_order($1::jsonb, $2::jsonb, $3::text) as o`,
    [
      JSON.stringify({ name: 'Guest Buyer', email: 'guest@example.com', phone: '0917', address: '9 Guest Road, Manila', payment_method: 'COD' }),
      JSON.stringify([{ product_id: 2, quantity: 2, size: 'M' }]),
      'guest-idem-key-0001',
    ],
  )).rows[0].o;
  check('guest checkout places an order', guest && guest.duplicate === false && Number(guest.total_amount) === 204,
    JSON.stringify(guest));
  const guestId = Number(guest.order_id);
  await asOwner(db); // anon has no SELECT grant on public.products
  eq('guest checkout decrements stock', (await db.query(`select stock::int as s from public.products where id = 2`)).rows[0].s, 18);
  await asAnon(db);

  const replay = (await db.query(
    `select public.place_order($1::jsonb, $2::jsonb, $3::text) as o`,
    [
      JSON.stringify({ name: 'Guest Buyer', email: 'guest@example.com', phone: '0917', address: '9 Guest Road, Manila', payment_method: 'COD' }),
      JSON.stringify([{ product_id: 2, quantity: 2, size: 'M' }]),
      'guest-idem-key-0001',
    ],
  )).rows[0].o;
  check('idempotent replay returns the original order',
    replay && replay.duplicate === true && Number(replay.order_id) === guestId, JSON.stringify(replay));
  await asOwner(db);
  eq('replay did not decrement stock twice',
    (await db.query(`select stock::int as s from public.products where id = 2`)).rows[0].s, 18);
  await asAnon(db);

  const tracked = (await db.query(`select public.track_order($1::bigint, $2::text) as o`, [guestId, 'guest@example.com'])).rows[0].o;
  check('guest tracking finds the order', tracked && Number(tracked.id) === guestId, JSON.stringify(tracked));
  eq('guest tracking rejects a wrong email',
    (await db.query(`select public.track_order($1::bigint, $2::text) as o`, [guestId, 'wrong@example.com'])).rows[0].o, null);

  await throws('anon cannot call adjust_stock', () => db.query(`select public.adjust_stock(2, 1)`), /permission denied/i);
  await throws('anon cannot call set_order_status', () => db.query(`select public.set_order_status(${guestId}, 'Completed')`), /permission denied/i);
  await throws('anon cannot call cancel_order', () => db.query(`select public.cancel_order(${guestId}, null)`), /permission denied/i);

  // customer view
  await asUser(db, U.alice);
  const aliceOrders = (await db.query(
    `select id, order_number, items, total_amount, status, created_at from public.orders order by id`)).rows;
  check('customer reads own order history with an explicit column list',
    aliceOrders.length === 1 && Number(aliceOrders[0].id) === 10, `${aliceOrders.length} row(s)`);
  await throws('customer cannot read idempotency_key',
    () => db.query(`select idempotency_key from public.orders limit 1`), /permission denied/i);
  await throws('customer cannot adjust stock', () => db.query(`select public.adjust_stock(2, 1)`), /Not authorized/i);
  await throws('customer cannot change an order status',
    () => db.query(`select public.set_order_status(${guestId}, 'Completed')`), /Not authorized/i);
  await throws('customer cannot cancel another customer\'s order',
    () => db.query(`select public.cancel_order(${guestId}, null)`), /Not authorized/i);
  eq('customer sees only their own profile row',
    (await db.query(`select count(*)::int as n from public.profiles`)).rows[0].n, 1);
  await db.exec(`update public.profiles set role = 'manager', full_name = 'Alice Customer' where id = '${U.alice}'`);
  eq('a customer cannot promote themselves',
    (await db.query(`select role from public.profiles where id = '${U.alice}'`)).rows[0].role, 'customer');

  await asUser(db, U.bob);
  eq('another customer sees no orders',
    (await db.query(`select count(*)::int as n from public.orders`)).rows[0].n, 0);
  eq('a customer cannot read another customer profile',
    (await db.query(`select count(*)::int as n from public.profiles where id = '${U.alice}'`)).rows[0].n, 0);

  // manager view and CRUD
  await asUser(db, U.owner);
  check('manager sees the organization orders',
    (await db.query(`select count(*)::int as n from public.orders`)).rows[0].n >= 2);
  await db.exec(`update public.profiles set role = 'manager' where id = '${U.bob}'`);
  eq('a manager cannot promote another profile',
    (await db.query(`select role from public.profiles where id = '${U.bob}'`)).rows[0].role, 'customer');

  const newProduct = (await db.query(
    `insert into public.products (name, category, price, stock) values ('Test Shirt', 'Shirts', 55, 5) returning id`)).rows[0];
  check('manager can add a product without sending an id or org_id',
    Number(newProduct.id) > 24, `id=${newProduct.id}`);

  const supp = (await db.query(
    `insert into public.suppliers (supplier_name, contact_person) values ('Test Supplier', 'Ana') returning supplier_id`)).rows[0];
  check('manager can add a supplier (sequence grant present)', Number(supp.supplier_id) >= 1, `id=${supp.supplier_id}`);

  const adjusted = (await db.query(`select public.adjust_stock($1::bigint, 3, 'M', 'restock', 'harness') as o`, [2])).rows[0].o;
  check('manager can adjust stock', adjusted && Number(adjusted.stock) === 21, JSON.stringify(adjusted));

  const status = (await db.query(`select public.set_order_status($1::bigint, 'Processing') as o`, [guestId])).rows[0].o;
  check('manager can change an order status', status && status.status === 'Processing', JSON.stringify(status));

  // ---- cancellation restores stock exactly once --------------------------
  // Guest order: product 2, quantity 2, size M. After checkout and the +3
  // adjustment above the product is at 21 total with size M at 8.
  const cancelled = (await db.query(
    `select public.cancel_order($1::bigint, $2::text) as o`, [guestId, 'Customer changed their mind'])).rows[0].o;
  check('cancel_order cancels the order',
    cancelled && cancelled.status === 'Cancelled' && cancelled.already_cancelled === false,
    JSON.stringify(cancelled));
  eq('cancel_order reports the restored units', Number(cancelled.units_restored), 2);
  eq('cancel_order returns the units to total stock',
    (await db.query(`select stock::int as s from public.products where id = 2`)).rows[0].s, 23);
  // Size M was 8 after checkout and 11 after the +3 size restock above.
  eq('cancel_order returns the units to the size',
    (await db.query(`select (size_stocks->>'M')::int as s from public.products where id = 2`)).rows[0].s, 13);
  eq('cancel_order writes one return movement',
    (await db.query(`select count(*)::int as n from public.inventory_movements
                      where reason = 'return' and note like 'Cancelled order%'`)).rows[0].n, 1);
  const audit = (await db.query(
    `select status, cancelled_at, cancelled_by, cancellation_reason
       from public.orders where id = $1::bigint`, [guestId])).rows[0];
  check('cancel_order records status, time, actor and reason',
    audit.status === 'Cancelled' && audit.cancelled_at !== null
      && String(audit.cancelled_by) === U.owner
      && audit.cancellation_reason === 'Customer changed their mind',
    JSON.stringify(audit));

  const again = (await db.query(`select public.cancel_order($1::bigint, null) as o`, [guestId])).rows[0].o;
  check('a second cancellation is a no-op',
    again && again.already_cancelled === true && Number(again.units_restored) === 0,
    JSON.stringify(again));
  eq('a second cancellation did not double the stock',
    (await db.query(`select stock::int as s from public.products where id = 2`)).rows[0].s, 23);
  eq('a second cancellation wrote no second movement',
    (await db.query(`select count(*)::int as n from public.inventory_movements
                      where reason = 'return' and note like 'Cancelled order%'`)).rows[0].n, 1);

  // A size that no longer exists in the current size_stocks map must not be
  // invented by cancellation. Total stock returns; the map is left alone.
  const sparse = (await db.query(
    `insert into public.products (name, category, price, stock, size_stocks)
     values ('Sparse Size', 'Test', 10, 10, '{"M":5}'::jsonb) returning id`)).rows[0];
  const sparseOrder = (await db.query(
    `select public.place_order($1::jsonb, $2::jsonb, $3::text) as o`,
    [
      JSON.stringify({ name: 'Sparse Buyer', email: 'sparse@example.com', phone: '0917', address: '1 Test Road', payment_method: 'COD' }),
      JSON.stringify([{ product_id: Number(sparse.id), quantity: 2, size: 'M' }]),
      'sparse-size-key-0001',
    ],
  )).rows[0].o;
  await db.exec(`update public.products set size_stocks = '{"S":8}'::jsonb where id = ${Number(sparse.id)}`);
  await throws('a cancellation reason over 500 characters is rejected',
    () => db.query(`select public.cancel_order($1::bigint, $2::text)`, [Number(sparseOrder.order_id), 'x'.repeat(501)]),
    /too long/i);
  eq('the rejected long reason changed no stock',
    (await db.query(`select stock::int as s from public.products where id = ${Number(sparse.id)}`)).rows[0].s, 8);
  await db.query(`select public.cancel_order($1::bigint, null) as o`, [Number(sparseOrder.order_id)]);
  eq('cancellation returns total stock for a removed size key',
    (await db.query(`select stock::int as s from public.products where id = ${Number(sparse.id)}`)).rows[0].s, 10);
  eq('cancellation does not invent a removed per-size key',
    (await db.query(`select (size_stocks->>'M') is null as m, (size_stocks->>'S')::int as s
                       from public.products where id = ${Number(sparse.id)}`)).rows[0].m, true);
  eq('cancellation leaves the remaining per-size value unchanged',
    (await db.query(`select (size_stocks->>'S')::int as s from public.products where id = ${Number(sparse.id)}`)).rows[0].s, 8);

  await throws('a cancelled order cannot be reopened',
    () => db.query(`select public.set_order_status($1::bigint, 'Pending')`, [guestId]),
    /cannot be reopened/i);
  try { await db.exec('rollback;'); } catch { /* expected RLS/exception state */ }
  await asUser(db, U.owner);

  // set_order_status('Cancelled') on a fresh order must restock too, so an
  // older client cannot cancel without returning the goods.
  const fresh = (await db.query(
    `select public.place_order($1::jsonb, $2::jsonb, $3::text) as o`,
    [
      JSON.stringify({ name: 'Guest Buyer', email: 'guest@example.com', phone: '0917', address: '9 Guest Road, Manila', payment_method: 'COD' }),
      JSON.stringify([{ product_id: 3, quantity: 1, size: 'S' }]),
      'guest-idem-key-0002',
    ],
  )).rows[0].o;
  const viaStatus = (await db.query(
    `select public.set_order_status($1::bigint, 'Cancelled') as o`, [Number(fresh.order_id)])).rows[0].o;
  check('set_order_status(Cancelled) routes through cancel_order',
    viaStatus && viaStatus.status === 'Cancelled' && viaStatus.already_cancelled === false,
    JSON.stringify(viaStatus));
  eq('set_order_status(Cancelled) restored the unit',
    (await db.query(`select stock::int as s from public.products where id = 3`)).rows[0].s, 20);

  // ---- SKU uniqueness -------------------------------------------------
  await db.exec(`update public.products set sku = 'TOP-BLK' where id = 1`);
  await throws('a duplicate active SKU is rejected by the database',
    () => db.exec(`update public.products set sku = ' top-blk ' where id = 2`),
    /duplicate key|unique/i);
  try { await db.exec('rollback;'); } catch { /* expected failed statement */ }
  await db.exec(`update public.products set sku = 'TOP-WHT' where id = 2`);
  check('a distinct SKU is accepted', true);

  // Archiving frees the SKU for a different active product, and blank SKUs
  // never collide (the index is partial).
  await db.exec(`update public.products set sku = 'REL-001', archived_at = now() where id = 4`);
  await db.exec(`update public.products set sku = 'REL-001' where id = 5`);
  check('archiving a product releases its SKU for reuse', true);
  await db.exec(`update public.products set sku = '' where id in (4, 5)`);
  check('two blank SKUs coexist without a unique violation', true);

  const archived = (await db.query(
    `select public.set_supplier_archived($1::integer, true) as o`, [Number(supp.supplier_id)])).rows[0].o;
  check('manager can archive a supplier', archived && archived.archived_at !== null, JSON.stringify(archived));

  // The guard trigger, reached as the table owner (no grant check in the way).
  await asOwner(db);
  await throws('order totals are immutable outside place_order()',
    () => db.exec(`update public.orders set total_amount = 1 where id = ${guestId}`),
    /immutable/i);

  // ---- verification -------------------------------------------------------
  const verify = (await db.query(FILES.verify)).rows;
  const fails = verify.filter((r) => r.severity === 'FAIL');
  check(`post-migration verification: no FAIL (${verify.length} rows)`, fails.length === 0,
    fails.length ? fails.map((r) => `${r.ord} ${r.check_name} (${r.detail})`).join('; ') : `${verify.length} rows, 0 FAIL`);
  check('verification covers the legacy avatar policy', verify.some((r) => Number(r.ord) === 310));
  eq('verification row 310 passes', verify.find((r) => Number(r.ord) === 310)?.severity, 'PASS');
  eq('verification row 311 passes', verify.find((r) => Number(r.ord) === 311)?.severity, 'PASS');
  eq('verification row 312 passes', verify.find((r) => Number(r.ord) === 312)?.severity, 'PASS');
  eq('verification row 320 passes', verify.find((r) => Number(r.ord) === 320)?.severity, 'PASS');

  // ---- the verification must fail if the legacy hole comes back ----------
  // Otherwise the rows could pass simply because the four expected names
  // exist, which is the failure mode this revision is about.
  if (layout.name.startsWith('owner_id only')) {
    await asOwner(db);
    await db.exec(`
      create policy "Allow public avatar uploads" on storage.objects
        for insert to anon with check (bucket_id = 'avatars');
    `);
    const leak = (await db.query(FILES.verify)).rows;
    const sev = (ord) => leak.find((r) => Number(r.ord) === ord)?.severity;
    check('verification FAILS when the legacy policy is re-added (310/311/312)',
      sev(310) === 'FAIL' && sev(311) === 'FAIL' && sev(312) === 'FAIL',
      `310=${sev(310)} 311=${sev(311)} 312=${sev(312)}`);
    check('the four intended policies still pass while the legacy one exists (320)',
      sev(320) === 'PASS', `320=${sev(320)}`);
    await db.exec(`drop policy if exists "Allow public avatar uploads" on storage.objects;`);
  }

  // ---- second full pass (idempotency) ------------------------------------
  for (const sql of FILES.migrations.slice(0, 3)) await apply(db, sql);
  await seedLegacyStoragePolicies(db, layout);
  for (const sql of FILES.migrations.slice(3)) await apply(db, sql);

  const names2 = (await policies(db)).map((p) => p.policyname);
  check('second pass removes the re-seeded legacy policy',
    !names2.includes('Allow public avatar uploads'), names2.join(', '));
  eq('second pass keeps exactly four avatars policies',
    names2.filter((n) => AVATAR_POLICIES.includes(n)).length, 4);
  eq('second pass does not duplicate the bucket-scoped replacements',
    names2.filter((n) => n.startsWith('preserved ')).sort().join(', '),
    'preserved all on product-images, preserved insert on product-images');
  eq('second pass does not duplicate the legacy order_item copy',
    (await db.query(`select count(*)::int as n from public.order_items where legacy_order_item_id = 1`)).rows[0].n, 1);

  const verify2 = (await db.query(FILES.verify)).rows;
  const fails2 = verify2.filter((r) => r.severity === 'FAIL');
  check('second pass: verification still has no FAIL', fails2.length === 0,
    fails2.length ? fails2.map((r) => `${r.ord} ${r.check_name}`).join('; ') : `${verify2.length} rows`);

  await db.close();
}

// ---------------------------------------------------------------------------
const LAYOUTS = [
  { name: 'owner_id only (text)', ownerId: true, owner: false },
  { name: 'owner_id + owner (both)', ownerId: true, owner: true },
  { name: 'owner only (deprecated uuid)', ownerId: false, owner: true },
];

// ---------------------------------------------------------------------------
// 0001 id sequences: every is_called / default / identity shape
// ---------------------------------------------------------------------------
async function runSequenceCase(mode) {
  currentLayout = `sequence — ${mode}`;
  const db = await newDb(LAYOUTS[0], { seqMode: mode });
  const productsMax = 24;
  const ordersMax = 10;

  await apply(db, FILES.migrations[0]); // 0001 only

  eq(`products rows untouched (${mode})`,
    (await db.query(`select count(*)::int as n from public.products`)).rows[0].n, 24);
  eq(`orders rows untouched (${mode})`,
    (await db.query(`select count(*)::int as n from public.orders`)).rows[0].n, 1);
  eq(`products max id unchanged (${mode})`,
    (await db.query(`select max(id)::int as m from public.products`)).rows[0].m, productsMax);
  eq(`orders max id unchanged (${mode})`,
    (await db.query(`select max(id)::int as m from public.orders`)).rows[0].m, ordersMax);

  const productInsert = `insert into public.products (name, category, price, stock, org_id)
    values ('Seq Probe', 'Shirts', 10, 1,
            (select id from public.organizations where slug = 'oasis-clothing'))
    returning id`;
  const orderInsert = `insert into public.orders (customer_name, total_amount, items)
    values ('Seq Probe', 1, '[]'::jsonb) returning id`;

  const p1 = Number((await db.query(productInsert)).rows[0].id);
  const o1 = Number((await db.query(orderInsert)).rows[0].id);

  check(`products: next id is greater than max ${productsMax} (${mode})`,
    p1 > productsMax, `id=${p1}`);
  check(`orders: next id is greater than max ${ordersMax} (${mode})`,
    o1 > ordersMax, `id=${o1}`);

  // Exact expectation per state: 25/11 when 0001 had to create or lift the
  // sequence, 29/15 when it was already ahead and must not be rewound.
  const expected = mode === 'uncalled-ahead'
    ? { products: productsMax + 5, orders: ordersMax + 5 }
    : { products: productsMax + 1, orders: ordersMax + 1 };
  eq(`products: exact next id after repair (${mode})`, p1, expected.products);
  eq(`orders: exact next id after repair (${mode})`, o1, expected.orders);

  // Idempotent re-run: must not fail and must not hand out a used id again.
  await apply(db, FILES.migrations[0]);
  const p2 = Number((await db.query(productInsert)).rows[0].id);
  const o2 = Number((await db.query(orderInsert)).rows[0].id);
  check(`products: re-run keeps the sequence advancing (${mode})`, p2 > p1, `${p1} then ${p2}`);
  check(`orders: re-run keeps the sequence advancing (${mode})`, o2 > o1, `${o1} then ${o2}`);

  await db.close();
}

// ---------------------------------------------------------------------------
// A policy that spans avatars and another bucket cannot be replaced from text,
// so 0004 has to stop before changing anything. This run proves the abort is
// clean: the policy, the bucket and the four avatars policies are unchanged.
// ---------------------------------------------------------------------------
async function runMixedScopeCase() {
  currentLayout = 'blended policy (fail-safe abort)';
  const db = await newDb(LAYOUTS[0]);
  for (const sql of FILES.migrations.slice(0, 3)) await apply(db, sql);

  await db.exec(`
    create policy "product images public read" on storage.objects
      for select to anon using (bucket_id = 'product-images');
    create policy "mixed bucket read" on storage.objects
      for select to anon using (bucket_id in ('avatars', 'product-images'));
  `);

  await throws(
    '0004 aborts when one policy spans avatars and another bucket',
    () => apply(db, FILES.migrations[3]),
    /spans the avatars bucket/i,
  );

  // The file opens its own transaction, so the raised exception leaves the
  // session in an aborted transaction; roll it back before inspecting.
  try { await db.exec('rollback;'); } catch { /* already rolled back */ }

  const names = (await policies(db)).map((p) => p.policyname);
  check('the abort left both pre-existing policies in place',
    names.includes('mixed bucket read') && names.includes('product images public read'),
    names.join(', '));
  eq('the abort rolled back the bucket upsert (avatars still public)',
    (await db.query(`select public::text as p from storage.buckets where id = 'avatars'`)).rows[0].p,
    'true');
  eq('the abort created none of the four avatars policies',
    names.filter((n) => AVATAR_POLICIES.includes(n)).length, 0);

  await db.close();
}

// ---------------------------------------------------------------------------
// The SKU migration must refuse to run on existing duplicates and leave the
// database exactly as it was, then succeed once they are resolved.
// ---------------------------------------------------------------------------
async function runSkuPrecheckCase() {
  currentLayout = 'SKU pre-check (fail-safe abort)';
  const db = await newDb(LAYOUTS[0]);
  await apply(db, FILES.migrations[0]); // 0001 only

  await db.exec(`update public.products set sku = 'DUP-1' where id = 1`);
  await db.exec(`update public.products set sku = ' dup-1 ' where id = 2`);
  await throws(
    '00200 aborts on duplicate active SKUs with a readable list',
    () => apply(db, FILES.migrations[7]),
    /Cannot enforce unique product SKUs yet/i,
  );
  try { await db.exec('rollback;'); } catch { /* expected aborted transaction */ }
  eq('the failed SKU migration created no index',
    (await db.query(`select to_regclass('public.products_org_sku_uidx')::text as idx`)).rows[0].idx,
    null);
  eq('the failed SKU migration changed no SKU',
    (await db.query(`select sku from public.products where id = 2`)).rows[0].sku, ' dup-1 ');

  await db.exec(`update public.products set sku = 'DUP-2' where id = 2`);
  await apply(db, FILES.migrations[7]);
  check('00200 creates the partial unique index after duplicates are resolved',
    (await db.query(`select to_regclass('public.products_org_sku_uidx')::text as idx`)).rows[0].idx !== null);

  await db.close();
}

for (const layout of LAYOUTS) {
  try {
    await runLayout(layout);
  } catch (err) {
    check('layout run completed', false, String(err.stack ?? err).split('\n').slice(0, 4).join(' | '));
  }
}

const SEQUENCE_MODES = [
  'none',
  'called-at-max',
  'uncalled-at-max',
  'called-behind',
  'uncalled-ahead',
  'identity',
];

for (const mode of SEQUENCE_MODES) {
  try {
    await runSequenceCase(mode);
  } catch (err) {
    check('sequence case completed', false, String(err.stack ?? err).split('\n').slice(0, 4).join(' | '));
  }
}

try {
  await runMixedScopeCase();
} catch (err) {
  check('blended-policy case completed', false, String(err.stack ?? err).split('\n').slice(0, 4).join(' | '));
}

try {
  await runSkuPrecheckCase();
} catch (err) {
  check('SKU pre-check case completed', false, String(err.stack ?? err).split('\n').slice(0, 4).join(' | '));
}

// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
let lastLayout = '';
for (const r of results) {
  if (r.layout !== lastLayout) {
    console.log(`\n=== ${r.layout} ===`);
    lastLayout = r.layout;
  }
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  -> ${r.detail}`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed, ${failed.length} failed`);
process.exit(failed.length === 0 ? 0 : 1);
