import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { parse } from 'yaml';
import { CATEGORIES, COUNTRIES } from '@agentut/shared';
import { config } from '../core/config.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = here.includes('/dist/') ? join(here, '../..') : join(here, '../..');
const dbName = (url: string) => new URL(url).pathname.slice(1);
const withDb = (name: string) => { const u = new URL(config.DATABASE_ADMIN_URL); u.pathname = `/${name}`; return u.toString(); };

async function using<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> { const c = new pg.Client({ connectionString: url }); await c.connect(); try { return await fn(c); } finally { await c.end(); } }

async function roles(c: pg.Client) {
  for (const [url, extra] of [[config.DATABASE_URL, 'nobypassrls'], [config.DATABASE_SERVICE_URL, 'nobypassrls'], [config.DATABASE_VAULT_URL, 'nobypassrls']] as const) {
    const u = new URL(url); const name = u.username; const pass = decodeURIComponent(u.password).replace(/'/g, "''");
    if (!/^[a-z_]+$/.test(name)) throw new Error('Bad role name');
    await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${name}') then create role ${name} login; end if; end $$`);
    await c.query(`alter role ${name} with login nosuperuser nocreatedb nocreaterole ${extra} password '${pass}'`);
  }
}
async function migrate(name: string, dir: string) {
  await using(withDb(name), async (c) => {
    await c.query('create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())');
    const done = new Set((await c.query('select name from schema_migrations')).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('begin');
      try { await c.query(readFileSync(join(dir, f), 'utf8')); await c.query('insert into schema_migrations (name) values ($1)', [f]); await c.query('commit'); }
      catch (e) { await c.query('rollback'); throw new Error(`${name}/${f}: ${(e as Error).message}`); }
    }
  });
}
/** Reference data every environment needs. Demo data lives in seed.ts. */
async function reference(name: string) {
  await using(withDb(name), async (c) => {
    let i = 0;
    for (const k of CATEGORIES) await c.query('insert into categories (slug, name, kind, position) values ($1,$2,$3,$4) on conflict (slug) do nothing', [k.slug, k.name, k.kind, i++]);
    for (const k of COUNTRIES) await c.query('insert into countries (code, name, open_sales, open_crypto, open_payouts, vat_rate_bps, legal_note) values ($1,$2,$3,$4,$5,$6,$7) on conflict (code) do nothing', [k.code, k.name, k.wave === 1, false, k.payouts, k.vat, k.wave === 1 ? '' : 'Opens after the lawyer and the tax consultant confirm']);
    const rules: [string, string, string, number, object, string][] = [
      ['self_purchase', 'Supplier buys own agent', 'Buyer is linked to the supplier', 90, {}, 'active'],
      ['shared_device', 'Same device as the supplier', 'Buyer and supplier signed in from one device', 60, {}, 'active'],
      ['card_velocity', 'Many cards in a day', 'More than 3 failed payments in 24 hours', 40, { failures: 3 }, 'active'],
      ['new_account_amount', 'Large first purchase', 'Account under 7 days old, order over $200', 35, { cents: 20000, days: 7 }, 'active'],
      ['country_mismatch', 'Countries do not match', 'Billing and sign-in countries differ', 25, {}, 'active'],
      ['refund_abuse', 'Many refunds', 'More than 3 refunds in 90 days', 30, { count: 3 }, 'watch'],
    ];
    for (const r of rules) await c.query('insert into fraud_rules (id, name, description, score, threshold, mode) values ($1,$2,$3,$4,$5,$6) on conflict (id) do nothing', [r[0], r[1], r[2], r[3], JSON.stringify(r[4]), r[5]]);
    const comps: [string, string][] = [['site', 'Website'], ['runs', 'Agent runs'], ['connections', 'Connections'], ['payments', 'Payments'], ['chat', 'Messages']];
    let p = 0; for (const [id, n] of comps) await c.query('insert into status_components (id, name, position) values ($1,$2,$3) on conflict (id) do nothing', [id, n, p++]);
    const flags: [string, boolean, number, string][] = [['crypto_checkout', false, 0, 'Stablecoin payments; opens to staff, then 5% of US buyers'], ['campaigns', true, 100, 'Sponsored places in the catalog'], ['workflows', true, 100, 'Chains of agents for companies'], ['remote_agents', true, 100, 'Agents on the supplier server']];
    for (const f of readdirSync(join(root, 'documents')).filter((x) => x.endsWith('.md'))) {
      const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(join(root, 'documents', f), 'utf8'))!; const d = parse(head);
      await c.query('insert into documents (slug, title, version, summary, body, effective_at, requires_consent) values ($1,$2,$3,$4,$5,$6,$7) on conflict (slug, version) do nothing', [f.slice(0, -3), d.title, d.version, JSON.stringify(d.summary), body.trim(), d.effective_at, d.requires_consent]);
    }
    for (const f of flags) await c.query('insert into feature_flags (key, enabled, percent, about) values ($1,$2,$3,$4) on conflict (key) do nothing', f);
  });
}
export async function setup(reset: boolean) {
  const main = dbName(config.DATABASE_URL); const content = [dbName(config.CONTENT_DB_US), dbName(config.CONTENT_DB_EU)];
  if (reset && process.env.NODE_ENV === 'production') throw new Error('Reset is not available in production');
  await using(config.DATABASE_ADMIN_URL, async (c) => {
    await roles(c);
    for (const n of [main, ...content]) {
      if (!/^[a-z0-9_]+$/.test(n)) throw new Error('Bad database name');
      if (reset) await c.query(`drop database if exists ${n} with (force)`);
      if (!(await c.query('select 1 from pg_database where datname = $1', [n])).rowCount) await c.query(`create database ${n}`);
    }
  });
  await migrate(main, join(root, 'migrations'));
  for (const n of content) await migrate(n, join(root, 'migrations-content'));
  await reference(main);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cmd = process.argv[2];
  setup(cmd === 'reset').then(() => console.log(`Database is ready (${cmd})`), (e) => { console.error(e.message); process.exit(1); });
}
