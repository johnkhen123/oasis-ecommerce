#!/usr/bin/env node
/**
 * Oasis — legacy avatar exposure check.
 *
 * READ-ONLY and credential-free. It sends HEAD requests only: no GET, no body,
 * no apikey, no service-role key. It therefore cannot download an image, list a
 * bucket, upload, overwrite or delete anything.
 *
 * It answers one question: can a client with no credentials at all read the
 * three legacy avatar objects right now?
 *
 * Usage:
 *   node supabase/tests/avatar_exposure_check.mjs
 *       report the current state, always exit 0 (sanity failures still exit 2)
 *   node supabase/tests/avatar_exposure_check.mjs --expect=private
 *       exit 1 if any legacy object is still readable without credentials
 *   node supabase/tests/avatar_exposure_check.mjs --expect=public
 *       exit 1 unless all three are readable (documents the pre-fix state)
 *
 * Project ref: `OASIS_PROJECT_REF`, else the live project named in the report.
 *
 * Exit codes: 0 expected state / report mode, 1 unexpected state, 2 the probe
 * itself is not trustworthy (a control request did not behave as required).
 *
 * Why a control matters: if a nonexistent object and the bucket root also
 * returned 200, a 200 would prove nothing. Both must be non-200 for the probe
 * to mean "this object exists and is being served".
 */

const PROJECT_REF = process.env.OASIS_PROJECT_REF || 'wmqyhtncfrwbetdhhzsb';
const BASE = `https://${PROJECT_REF}.supabase.co/storage/v1`;

// Exact object names, verbatim from the audit. Keys are relative to the bucket.
const LEGACY = [
  '0.04229469341977965.jpg',
  '0.1886278892180553.jpg',
  '1794752475596_w65gdoxyx9.jpg'
];

const CONTROL_OBJECT = 'oasis-exposure-check-nonexistent-control.jpg';

const args = process.argv.slice(2);
const expectArg = args.find((a) => a.startsWith('--expect='));
const expect = expectArg ? expectArg.slice('--expect='.length) : 'report';

if (!['report', 'private', 'public'].includes(expect)) {
  console.error(`Unknown --expect value "${expect}". Use report, private or public.`);
  process.exit(2);
}

/** HEAD only, no credentials, no redirect following. Returns status + headers. */
async function head(url) {
  const response = await fetch(url, {
    method: 'HEAD',
    redirect: 'manual',
    headers: { 'Cache-Control': 'no-store' }
  });
  return {
    status: response.status,
    length: response.headers.get('content-length'),
    type: response.headers.get('content-type'),
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified')
  };
}

function readable(status) {
  return status >= 200 && status < 300;
}

const rows = [];
let sane = true;

for (const name of LEGACY) {
  const pub = await head(`${BASE}/object/public/avatars/${encodeURIComponent(name)}`);
  const direct = await head(`${BASE}/object/avatars/${encodeURIComponent(name)}`);
  rows.push({ name, pub, direct });
}

const control = await head(`${BASE}/object/public/avatars/${CONTROL_OBJECT}`);
const root = await head(`${BASE}/object/public/avatars/`);

if (readable(control.status)) {
  sane = false;
  console.error(
    `PROBE NOT TRUSTWORTHY: a nonexistent object returned ${control.status}. ` +
    'A 200 on the real names would prove nothing.'
  );
}
if (readable(root.status)) {
  sane = false;
  console.error(
    `PROBE NOT TRUSTWORTHY: the bucket root returned ${root.status}. ` +
    'Anonymous listing would be a second, separate finding.'
  );
}
if (!sane) process.exit(2);

const exposed = rows.filter((r) => readable(r.pub.status));

console.log('Oasis — legacy avatar exposure check (read-only, HEAD only, no credentials)');
console.log(`project: ${PROJECT_REF}`);
console.log(`mode:    ${expect}`);
console.log('');
console.log('name                              public-route  object-route  bytes   same-bytes');
console.log('--------------------------------  ------------  ------------  ------  ----------');

const firstEtag = rows[0]?.pub.etag ?? null;
const firstLength = rows[0]?.pub.length ?? null;

for (const { name, pub, direct } of rows) {
  const sameBytes =
    pub.etag && firstEtag
      ? pub.etag === firstEtag
      : pub.length != null && pub.length === firstLength;
  console.log(
    `${name.padEnd(32)}  ${String(pub.status).padEnd(12)}  ${String(direct.status).padEnd(12)}  ` +
    `${String(pub.length ?? '-').padEnd(6)}  ${sameBytes ? 'yes' : 'no'}`
  );
}

console.log('');
console.log(`control (nonexistent object): ${control.status} (must not be 2xx)`);
console.log(`control (bucket root):        ${root.status} (must not be 2xx)`);

const anonymousReadable = exposed.length;
console.log('');
console.log(
  anonymousReadable === 0
    ? 'VERDICT: no legacy avatar object is readable without credentials.'
    : `VERDICT: EXPOSED — ${anonymousReadable} of ${LEGACY.length} legacy avatar object(s) readable without credentials.`
);

if (expect === 'private' && anonymousReadable > 0) {
  console.error('\nFAIL: expected every legacy object to require credentials.');
  process.exit(1);
}

if (expect === 'public' && anonymousReadable !== LEGACY.length) {
  console.error('\nFAIL: expected all three legacy objects to be readable (pre-fix state).');
  process.exit(1);
}

if (expect !== 'report') {
  console.log(`\nPASS: state matches --expect=${expect}.`);
}
