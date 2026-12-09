/**
 * Oasis Clothing — avatar containment harness (PGlite / WASM PostgreSQL)
 *
 * This is a local development check. It is NOT the live database and proves
 * nothing about the live project except that the SQL is logically correct
 * against a schema shaped like the one the owner reported.
 *
 * What it exercises:
 *   * the Option A block EXTRACTED FROM THE RUNBOOK (between the
 *     `runbook-sql:option-a` marker and the next ```sql fence). The tested text
 *     is therefore the text the owner would paste — not a copy that can drift;
 *   * the success path, including preservation of all six avatar objects, the
 *     three acknowledged ownerless names and the product-images bucket;
 *   * every abort path: missing target, ambiguous target, bucket-wide policy,
 *     a policy spanning two buckets, a second anonymous grant, an unreviewed
 *     ownerless object, RLS disabled, owner policies already applied, an
 *     invalid v_also_drop entry, and a legacy policy that is not anonymous;
 *   * after every abort: the full policy/bucket/object state is byte-identical
 *     to the state before the run (nothing partially applied);
 *   * the reworked read-only diagnostic (rev 2): section 6 must report nine
 *     checks, all PASS/INFO, with the exact live policy name in the detail, and
 *     section 4b / 7c must report their PASS verdicts.
 *
 * What it does NOT prove:
 *   * that the SQL editor role owns storage.objects in the real project;
 *   * the real storage.objects column types, or how the Storage API fills
 *     owner_id;
 *   * how many policies actually exist live beyond the owner's report;
 *   * any live HTTP, upload, signed-URL or deletion behaviour.
 *
 * Run:  node supabase/tests/avatar_policy_harness.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

const RUNBOOK = read('supabase/proposed/AVATAR_CONTAINMENT_RUNBOOK.md');
const DIAGNOSTIC = read('supabase/diagnostics/avatar_write_access_review.sql');

// The exact policy name the owner's read-only diagnostic reported on
// 2026-12-08. The trailing "_0" is a collision suffix, so the transaction is
// required to work without it too.
const LIVE_POLICY = 'Allow public avatar uploads 1oj01fe_0';
const OWNER_POLICIES = [
  'avatars_select_own',
  'avatars_insert_own',
  'avatars_update_own',
  'avatars_delete_own',
];
const ACK = [
  '0.04229469341977965.jpg',
  '0.1886278892180553.jpg',
  '1794752475596_w65gdoxyx9.jpg',
];

const U = {
  alice: '22222222-2222-4222-8222-222222222222',
  bob: '33333333-3333-4333-8333-333333333333',
  carol: '44444444-4444-4444-8444-444444444444',
};

// ---------------------------------------------------------------------------
// extract the shipped SQL
// ---------------------------------------------------------------------------
function optionASql() {
  const marker = '<!-- runbook-sql:option-a -->';
  const at = RUNBOOK.indexOf(marker);
  if (at < 0) throw new Error(`marker "${marker}" is missing from the runbook`);
  const m = RUNBOOK.slice(at + marker.length).match(/```sql\r?\n([\s\S]*?)```/);
  if (!m) throw new Error('no ```sql fence found after the option-a marker');
  return m[1];
}

const OPTION_A = optionASql();

/** Replaces the v_also_drop literal on the line the harness marker names. */
function withAlsoDrop(sql, names) {
  const line = /^.*-- runbook:also-drop.*$/m;
  if (!line.test(sql)) throw new Error('the "-- runbook:also-drop" marker line is missing');
  const list = names.map((n) => `'${n.replace(/'/g, "''")}'`).join(', ');
  return sql.replace(
    line,
    `  v_also_drop   text[] := array[${list}]::text[];   -- runbook:also-drop`
  );
}

// ---------------------------------------------------------------------------
// assertions
// ---------------------------------------------------------------------------
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail ?? '') });
}
function eq(name, actual, expected) {
  check(name, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function has(name, actual, needle) {
  check(name, String(actual).includes(needle), `${JSON.stringify(needle)} not found in ${String(actual).slice(0, 400)}`);
}
function notHas(name, actual, needle) {
  check(name, !String(actual).includes(needle), `${JSON.stringify(needle)} unexpectedly found`);
}

// ---------------------------------------------------------------------------
// stub schema
// ---------------------------------------------------------------------------
function seedObjects() {
  const rows = [
    ['avatars', `${U.alice}/1700000000001.jpg`, U.alice],
    ['avatars', `${U.bob}/1700000000002.jpg`, U.bob],
    ['avatars', `${U.carol}/1700000000003.png`, U.carol],
    ['avatars', '0.04229469341977965.jpg', null],
    ['avatars', '0.1886278892180553.jpg', null],
    ['avatars', '1794752475596_w65gdoxyx9.jpg', null],
    ['product-images', 'tee-black.jpg', U.carol],
  ];
  return rows
    .map(
      ([bucket, name, uid]) => `
      insert into storage.objects (bucket_id, name, owner, owner_id, metadata, created_at)
      values ('${bucket}', '${name}', ${uid ? `'${uid}'` : 'null'},
              ${uid ? `'${uid}'` : 'null'},
              '{"size":"24345","mimetype":"image/jpeg"}',
              timestamptz '2026-11-15 14:10:18+00');`
    )
    .join('\n');
}

function policySql(p) {
  const roles = p.roles ?? 'public';
  const parts = [`create policy ${q(p.name)} on storage.objects`];
  parts.push(`for ${p.cmd ?? 'insert'}`);
  parts.push(`to ${roles}`);
  if (p.using) parts.push(`using (${p.using})`);
  if (p.withCheck) parts.push(`with check (${p.withCheck})`);
  return parts.join('\n  ') + ';';
}
function q(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function newDb(opts = {}) {
  const {
    policyName = LIVE_POLICY,
    policyCmd = 'insert',
    policyRoles = 'public',
    policyCheck = `bucket_id = 'avatars'`,
    policyUsing = null,
    extraPolicies = [],
    extraObjects = [],
    rls = true,
    ownerPolicies = false,
    legacy = true,
  } = opts;

  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;

    create schema auth;
    create schema storage;
    grant usage on schema auth, storage to anon, authenticated;

    create function auth.uid()
    returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

    create table storage.buckets (
      id text primary key,
      name text not null,
      public boolean default false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );

    -- exactly the live preflight values: public, no limits
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('avatars', 'avatars', true, null, null),
           ('product-images', 'product-images', true, null, null);

    create table storage.objects (
      id uuid primary key default gen_random_uuid(),
      bucket_id text not null references storage.buckets (id),
      name text not null,
      owner uuid,
      owner_id text,
      metadata jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    grant select, insert, update, delete on storage.objects to anon, authenticated;

    ${seedObjects()}
    ${extraObjects
      .map(
        (o) => `insert into storage.objects (bucket_id, name, owner, owner_id, metadata, created_at)
                values ('${o.bucket ?? 'avatars'}', '${o.name}', null, null, '{}'::jsonb,
                        timestamptz '2026-11-15 14:10:18+00');`
      )
      .join('\n')}
  `);

  if (rls) {
    await db.exec(`alter table storage.objects enable row level security;`);
  }

  // The policy set the owner reported: one unused legacy policy for
  // product-images, plus the legacy avatar upload policy.
  await db.exec(`
    create policy product_images_read on storage.objects
      for select to anon, authenticated
      using (bucket_id = 'product-images');
  `);

  if (legacy) {
    await db.exec(policySql({
      name: policyName,
      cmd: policyCmd,
      roles: policyRoles,
      withCheck: policyCheck,
      using: policyUsing,
    }));
  }

  for (const p of extraPolicies) await db.exec(policySql(p));

  if (ownerPolicies) {
    await db.exec(`
      create policy avatars_select_own on storage.objects for select to authenticated
        using (bucket_id = 'avatars' and owner_id = (select auth.uid()::text));
      create policy avatars_insert_own on storage.objects for insert to authenticated
        with check (bucket_id = 'avatars' and owner_id = (select auth.uid()::text));
      create policy avatars_update_own on storage.objects for update to authenticated
        using (bucket_id = 'avatars' and owner_id = (select auth.uid()::text));
      create policy avatars_delete_own on storage.objects for delete to authenticated
        using (bucket_id = 'avatars' and owner_id = (select auth.uid()::text));
    `);
  }

  return { db, policyName };
}

/** Full comparable state: policies, buckets and object rows. */
async function state(db) {
  const policies = await db.query(`
    select policyname, cmd, permissive, array_to_string(roles, ',') as roles,
           coalesce(qual, '') as qual, coalesce(with_check, '') as with_check
      from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
     order by policyname`);
  const buckets = await db.query(`
    select id, public, file_size_limit, coalesce(allowed_mime_types::text, '') as mime
      from storage.buckets order by id`);
  const objects = await db.query(`
    select id::text, bucket_id, name, owner::text as owner, owner_id,
           coalesce(metadata::text, '') as metadata, created_at::text
      from storage.objects order by id`);
  return JSON.stringify({ p: policies.rows, b: buckets.rows, o: objects.rows });
}

async function cleanup(db) {
  try {
    await db.exec('rollback');
  } catch {
    /* no open transaction */
  }
}

async function execOptionA(db, sql = OPTION_A) {
  try {
    await db.exec(sql);
    return { ok: true, message: '' };
  } catch (err) {
    return { ok: false, message: String(err.message ?? err) };
  }
}

// ---------------------------------------------------------------------------
// abort paths
// ---------------------------------------------------------------------------
async function abortCase({ name, opts, pattern, patch, expectLegacyName }) {
  const { db, policyName } = await newDb(opts);
  const before = await state(db);
  const sql = patch ? patch(OPTION_A) : OPTION_A;

  const run = await execOptionA(db, sql);
  check(`${name} — abort raised`, !run.ok, run.ok ? 'the transaction committed' : run.message.split('\n')[0]);
  check(
    `${name} — message matches`,
    !run.ok && pattern.test(run.message),
    run.ok ? 'no error' : run.message.split('\n').slice(0, 3).join(' | ')
  );

  await cleanup(db);

  const after = await state(db);
  check(`${name} — nothing changed`, before === after, 'policy/bucket/object state differs after the abort');

  const pol = await db.query(
    `select count(*)::int as c from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = $1`,
    [expectLegacyName ?? policyName]
  );
  eq(`${name} — legacy policy still present`, pol.rows[0].c, 1);

  const b = await db.query(`select public, file_size_limit from storage.buckets where id = 'avatars'`);
  eq(`${name} — bucket still public`, b.rows[0].public, true);
  eq(`${name} — bucket limits still unset`, b.rows[0].file_size_limit, null);

  const n = await db.query(`select count(*)::int as c from pg_policies where schemaname = 'storage' and tablename = 'objects'`);
  eq(`${name} — policy count unchanged`, n.rows[0].c, 2 + (opts?.extraPolicies?.length ?? 0) + (opts?.ownerPolicies ? 4 : 0));

  await db.close();
}

// ---------------------------------------------------------------------------
// success paths
// ---------------------------------------------------------------------------
async function successCase({ name, opts = {}, patch, dropped = [], expectObjects = 7 }) {
  const { db } = await newDb(opts);
  const before = await state(db);
  const beforeRows = JSON.parse(before);

  const run = await execOptionA(db, patch ? patch(OPTION_A) : OPTION_A);
  check(`${name} — commits`, run.ok, run.ok ? 'committed' : run.message.split('\n')[0]);
  if (!run.ok) {
    await db.close();
    return;
  }

  const bucket = (
    await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'avatars'`)
  ).rows[0];
  eq(`${name} — bucket private`, bucket.public, false);
  eq(`${name} — 5 MiB size limit`, Number(bucket.file_size_limit), 5242880);
  check(
    `${name} — image-only MIME allowlist`,
    Array.isArray(bucket.allowed_mime_types) &&
      bucket.allowed_mime_types.length === 4 &&
      bucket.allowed_mime_types.every((m) => m.startsWith('image/')),
    JSON.stringify(bucket.allowed_mime_types)
  );

  const owners = await db.query(`
    select policyname, array_to_string(roles, ',') as roles, cmd
      from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname = any ($1::text[]) order by policyname`, [OWNER_POLICIES]);
  eq(`${name} — four owner policies`, owners.rows.length, 4);
  check(
    `${name} — all four are authenticated-only`,
    owners.rows.every((r) => r.roles === 'authenticated'),
    JSON.stringify(owners.rows)
  );

  const left = await db.query(
    `select count(*)::int as c from pg_policies
      where schemaname = 'storage' and tablename = 'objects' and policyname like 'Allow public avatar uploads%'`);
  eq(`${name} — no legacy upload policy remains`, left.rows[0].c, 0);

  for (const target of dropped) {
    const c = await db.query(
      `select count(*)::int as c from pg_policies
        where schemaname = 'storage' and tablename = 'objects' and policyname = $1`, [target]);
    eq(`${name} — dropped "${target}"`, c.rows[0].c, 0);
  }

  const anon = await db.query(`
    select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and permissive = 'PERMISSIVE'
       and ('anon' = any (roles) or 'public' = any (roles))
       and (coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%avatars%'
         or coalesce(qual, '') || ' ' || coalesce(with_check, '') not ilike '%bucket_id%')`);
  eq(`${name} — no anonymous policy reaches avatars`, anon.rows.length, 0);

  const others = await db.query(`
    select policyname from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and permissive = 'PERMISSIVE'
       and policyname <> all ($1::text[])
       and (coalesce(qual, '') || ' ' || coalesce(with_check, '') ilike '%avatars%'
         or coalesce(qual, '') || ' ' || coalesce(with_check, '') not ilike '%bucket_id%')`,
    [OWNER_POLICIES]);
  eq(`${name} — no other permissive policy reaches avatars`, others.rows.length, 0);

  const sel = await db.query(
    `select coalesce(qual, '') as q from pg_policies where policyname = 'avatars_select_own'`);
  has(`${name} — select policy reads by owner`, sel.rows[0].q, 'auth.uid()');
  has(`${name} — select policy is bucket-scoped`, sel.rows[0].q, 'avatars');

  // product-images must be untouched.
  const piPol = await db.query(
    `select cmd, array_to_string(roles, ',') as roles, coalesce(qual, '') as q
       from pg_policies where policyname = 'product_images_read'`);
  eq(`${name} — product-images policy survives`, piPol.rows.length, 1);
  eq(`${name} — product-images policy unchanged`, piPol.rows[0]?.q, `(bucket_id = 'product-images'::text)`);

  const piBucket = (
    await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'product-images'`)
  ).rows[0];
  const piBefore = beforeRows.b.find((b) => b.id === 'product-images');
  eq(`${name} — product-images bucket public flag unchanged`, piBucket.public, piBefore.public);
  eq(`${name} — product-images bucket limits unchanged`, piBucket.file_size_limit, piBefore.file_size_limit);

  // Objects: every row, by id and name, with identical metadata and created_at.
  const after = JSON.parse(await state(db));
  eq(`${name} — storage.objects row count unchanged`, after.o.length, expectObjects);
  eq(`${name} — object ids and names unchanged`, JSON.stringify(after.o), JSON.stringify(beforeRows.o));

  const avatars = await db.query(`select count(*)::int as c from storage.objects where bucket_id = 'avatars'`);
  eq(`${name} — six avatar objects preserved`, avatars.rows[0].c, 6);

  const orphans = await db.query(`
    select name from storage.objects
     where bucket_id = 'avatars'
       and coalesce(owner_id, owner::text) is null
       and split_part(name, '/', 1) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     order by name`);
  eq(`${name} — three acknowledged ownerless objects still stored`, orphanNames(orphans.rows), ACK.join('|'));

  await db.close();
}

function orphanNames(rows) {
  return rows.map((r) => r.name).join('|');
}

// ---------------------------------------------------------------------------
// the read-only diagnostic, run against the same stub
// ---------------------------------------------------------------------------
function findResult(list, ...fields) {
  return list.find((r) => r && r.fields && fields.every((f) => r.fields.some((x) => x.name === f)));
}

async function diagnosticCase() {
  const { db } = await newDb();

  const chunks = DIAGNOSTIC.split(/^-- #{20,}\s*$/m);
  const out = [];
  for (const chunk of chunks) {
    if (!/\bselect\b/i.test(chunk)) continue;
    try {
      const res = await db.exec(chunk);
      const list = Array.isArray(res) ? res : [res];
      for (const r of list) if (r && r.fields) out.push(r);
    } catch (err) {
      out.push({ error: String(err.message ?? err) });
      check('diagnostic — every section executes', false, String(err.message ?? err).split('\n')[0]);
    }
  }

  const errors = out.filter((r) => r.error);
  check('diagnostic — every section executes', errors.length === 0, JSON.stringify(errors.slice(0, 2)));

  const checks = findResult(out, 'step', 'check_name', 'result');
  check('diagnostic §6 — returns a check table', !!checks, `results: ${out.length}`);
  if (!checks) {
    await db.close();
    return;
  }

  eq('diagnostic §6 — nine checks', checks.rows.length, 9);
  for (const row of checks.rows) {
    check(
      `diagnostic §6 step ${row.step} — ${row.check_name}`,
      /^(PASS|INFO)/.test(String(row.result)),
      `${row.result} — ${row.detail ?? ''}`
    );
  }

  const live = checks.rows.find((r) => Number(r.step) === 2);
  has('diagnostic §6 step 2 — names the exact live policy', live?.detail ?? '', LIVE_POLICY);
  notHas('diagnostic §6 step 2 — no ambiguity on the live shape', live?.result ?? '', 'AMBIGUOUS');

  const inventory = findResult(out, 'avatar_objects', 'verdict');
  eq('diagnostic §4b — inventory verdict', inventory?.rows?.[0]?.verdict, 'MATCHES the acknowledged list exactly');
  eq('diagnostic §4b — ownerless count', Number(inventory?.rows?.[0]?.ownerless_objects), 3);

  const artifact = findResult(out, 'policies_captured', 'verdict');
  has('diagnostic §7c — rollback artifact complete', artifact?.rows?.[0]?.verdict ?? '', 'PASS');

  const recreate = findResult(out, 'recreate_sql');
  const recreateText = (recreate?.rows ?? []).map((r) => r.recreate_sql).join('\n');
  has('diagnostic §7a — recreates the exact live policy name', recreateText, `"${LIVE_POLICY}"`);

  const drops = findResult(out, 'drop_sql');
  has(
    'diagnostic §7d — prints the exact drop statement',
    (drops?.rows ?? []).map((r) => r.drop_sql).join('\n'),
    `drop policy "${LIVE_POLICY}" on storage.objects;`
  );

  const caps = findResult(out, 'capability', 'verdict');
  const insert = caps?.rows?.find((r) => String(r.capability).startsWith('INSERT'));
  has('diagnostic §3 — anon INSERT is GRANTED', insert?.verdict ?? '', 'GRANTED');
  const del = caps?.rows?.find((r) => String(r.capability).startsWith('DELETE'));
  has('diagnostic §3 — anon DELETE is DENIED', del?.verdict ?? '', 'DENIED');
  const upd = caps?.rows?.find((r) => String(r.capability).startsWith('UPDATE'));
  has('diagnostic §3 — anon UPDATE is DENIED', upd?.verdict ?? '', 'DENIED');

  const rls = findResult(out, 'rls_enabled');
  eq('diagnostic §3b — RLS reported on', rls?.rows?.[0]?.rls_enabled, true);

  await db.close();
}

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------
console.log(`Option A SQL extracted from the runbook: ${OPTION_A.split('\n').length} lines`);

await successCase({ name: 'success (live shape)', dropped: [LIVE_POLICY] });

await successCase({
  name: 'success after an owner-named extra drop',
  opts: {
    extraPolicies: [
      { name: 'anon can upload avatars', cmd: 'insert', roles: 'anon', withCheck: `bucket_id = 'avatars'` },
    ],
  },
  patch: (sql) => withAlsoDrop(sql, ['anon can upload avatars']),
  dropped: [LIVE_POLICY, 'anon can upload avatars'],
});

for (const c of [
  {
    name: 'abort: ambiguous name prefix',
    opts: {
      policyName: 'Allow public avatar uploads',
      extraPolicies: [
        { name: 'Allow public avatar uploads copy', cmd: 'insert', roles: 'public', withCheck: `bucket_id = 'avatars'` },
      ],
    },
    pattern: /Ambiguous target/,
    expectLegacyName: 'Allow public avatar uploads',
  },
  {
    name: 'abort: no matching target',
    opts: { policyName: 'legacy avatar upload', expectLegacy: true },
    pattern: /No permissive anon\/public INSERT/,
    expectLegacyName: 'legacy avatar upload',
  },
  {
    name: 'abort: legacy policy is not anonymous',
    opts: { policyRoles: 'authenticated' },
    pattern: /No permissive anon\/public INSERT/,
  },
  {
    name: 'abort: no bucket filter (would revoke other buckets)',
    opts: { policyCheck: 'true' },
    pattern: /no bucket_id filter/,
  },
  {
    name: 'abort: policy names avatars and product-images',
    opts: { policyCheck: `bucket_id = any (array['avatars','product-images'])` },
    pattern: /spans the avatars bucket/,
  },
  {
    name: 'abort: a prefixed second anonymous grant when the exact name resolves',
    opts: {
      extraPolicies: [
        { name: 'Allow public avatar uploads copy', cmd: 'insert', roles: 'public', withCheck: `bucket_id = 'avatars'` },
      ],
    },
    pattern: /Another permissive policy/,
  },
  {
    name: 'abort: a second anonymous grant would survive',
    opts: {
      extraPolicies: [
        { name: 'anon can upload avatars', cmd: 'insert', roles: 'anon', withCheck: `bucket_id = 'avatars'` },
      ],
    },
    pattern: /Another permissive policy/,
  },
  {
    name: 'abort: an unlisted anonymous SELECT policy',
    opts: {
      extraPolicies: [
        { name: 'anon can list avatars', cmd: 'select', roles: 'public', using: `bucket_id = 'avatars'` },
      ],
    },
    pattern: /Another permissive policy/,
  },
  {
    name: 'abort: an authenticated-only policy reaching avatars',
    opts: {
      extraPolicies: [
        { name: 'any customer reads every avatar', cmd: 'select', roles: 'authenticated', using: `bucket_id = 'avatars'` },
      ],
    },
    pattern: /still reach avatars|Another permissive policy/,
  },
  {
    name: 'abort: unreviewed fourth ownerless object',
    opts: { extraObjects: [{ name: 'mystery-upload.jpg' }] },
    pattern: /do not match the ownerless avatar objects/,
  },
  {
    name: 'abort: RLS disabled on storage.objects',
    opts: { rls: false },
    pattern: /Row level security is NOT enabled/,
  },
  {
    name: 'abort: owner policies already applied',
    opts: { ownerPolicies: true },
    pattern: /Owner policies already exist/,
  },
  {
    name: 'abort: v_also_drop names a policy that does not exist',
    patch: (sql) => withAlsoDrop(sql, ['nope']),
    pattern: /v_also_drop names/,
  },
  {
    name: 'abort: v_also_drop names an authenticated-only policy',
    opts: {
      extraPolicies: [
        { name: 'customer reads avatars', cmd: 'select', roles: 'authenticated', using: `bucket_id = 'avatars'` },
      ],
    },
    patch: (sql) => withAlsoDrop(sql, ['customer reads avatars']),
    pattern: /v_also_drop names/,
  },
  {
    name: 'abort: v_also_drop repeats the target',
    patch: (sql) => withAlsoDrop(sql, [LIVE_POLICY]),
    pattern: /v_also_drop names|listed more than once/,
  },
]) {
  await abortCase(c);
}

// A contained bucket must refuse a second run rather than drop anything.
{
  const { db } = await newDb();
  await db.exec(OPTION_A);
  const before = await state(db);
  const again = await execOptionA(db);
  check('re-run on a contained bucket — abort raised', !again.ok, again.ok ? 'committed twice' : '');
  check(
    're-run on a contained bucket — message matches',
    !again.ok && /Owner policies already exist/.test(again.message),
    again.message.split('\n')[0]
  );
  await cleanup(db);
  check('re-run on a contained bucket — nothing changed', before === (await state(db)), 'state changed');
  await db.close();
}

await diagnosticCase();

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
for (const f of failed) console.log(`FAIL  ${f.name}${f.detail ? ` — ${f.detail}` : ''}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
