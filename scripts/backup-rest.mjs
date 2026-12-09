/**
 * Read-only data backup.
 *
 * Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY from .env.local in memory and
 * writes one JSON file per table under backups/<timestamp>/. No secret is ever
 * printed and nothing is written to the database.
 */
import fs from 'node:fs';
import path from 'node:path';

const envPath = '.env.local';
if (!fs.existsSync(envPath)) {
  console.error('Missing .env.local');
  process.exit(1);
}

const env = fs.readFileSync(envPath, 'utf8');
const readKey = (name) => {
  const match = env.match(new RegExp(`^${name}=(.*)$`, 'm'));
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : null;
};

const url = readKey('VITE_SUPABASE_URL');
const key = readKey('VITE_SUPABASE_ANON_KEY');

if (!url || !key) {
  console.error('Missing Supabase URL or anon key in .env.local');
  process.exit(1);
}

const TABLES = ['products', 'orders', 'order_item', 'users', 'suppliers'];
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = path.join('backups', stamp);
fs.mkdirSync(dir, { recursive: true });

let failures = 0;

for (const table of TABLES) {
  const response = await fetch(`${url}/rest/v1/${table}?select=*`, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: 'count=exact'
    }
  });

  const body = await response.text();
  const contentRange = response.headers.get('content-range');

  if (!response.ok) {
    failures += 1;
    fs.writeFileSync(path.join(dir, `${table}.error.txt`), `HTTP ${response.status}\n${body}\n`);
    console.log(`${table}: NOT backed up (HTTP ${response.status})`);
    continue;
  }

  let rows;
  try {
    rows = JSON.parse(body || '[]');
  } catch {
    failures += 1;
    fs.writeFileSync(path.join(dir, `${table}.error.txt`), `Unparseable response\n${body}\n`);
    console.log(`${table}: NOT backed up (unparseable response)`);
    continue;
  }

  fs.writeFileSync(path.join(dir, `${table}.json`), JSON.stringify(rows, null, 2));
  console.log(`${table}: ${rows.length} rows saved (content-range: ${contentRange})`);
}

fs.writeFileSync(
  path.join(dir, '_manifest.json'),
  JSON.stringify(
    {
      createdAt: new Date().toISOString(),
      project: url,
      method: 'PostgREST GET /rest/v1/<table>?select=*',
      tables: TABLES,
      failures
    },
    null,
    2
  )
);

console.log(`\nBackup directory: ${dir}`);
if (failures > 0) {
  console.log(`${failures} table(s) could not be read with the anon key — see *.error.txt`);
}
