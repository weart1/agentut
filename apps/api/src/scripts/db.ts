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
const MAIN = dbName(config.DATABASE_URL); const US = dbName(config.CONTENT_DB_US); const EU = dbName(config.CONTENT_DB_EU);
/** The administrator of the server that holds this database. The content of the EU lives on a server in the EU. */
const adminOf = (name: string) => (name === US && config.CONTENT_US_ADMIN_URL) || (name === EU && config.CONTENT_EU_ADMIN_URL) || config.DATABASE_ADMIN_URL;
const withDb = (name: string) => { const u = new URL(adminOf(name)); u.pathname = `/${name}`; return u.toString(); };

async function using<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> { const c = new pg.Client({ connectionString: url }); await c.connect(); try { return await fn(c); } finally { await c.end(); } }

/** Roles start without special rights. An administrator of a managed server may not even mention some of them, so the result is checked instead. */
async function roles(c: pg.Client, urls: string[]) {
  for (const url of urls) {
    const u = new URL(url); const name = u.username; const pass = decodeURIComponent(u.password).replace(/'/g, "''");
    if (!/^[a-z_]+$/.test(name)) throw new Error('Bad role name');
    await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${name}') then create role ${name} login; end if; end $$`);
    await c.query(`alter role ${name} with login password '${pass}'`);
    const r = (await c.query('select rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication as strong from pg_roles where rolname = $1', [name])).rows[0]; if (r.strong) await c.query(`alter role ${name} with nosuperuser nobypassrls nocreatedb nocreaterole noreplication`);
  }
}
/**
 * Row rules bind the owner of a table too, and on a managed server the owner is no superuser. Without this rule the owner
 * could not prepare data, and the function that links the journal into a chain would not see the previous row.
 */
const OWNER = `do $$ declare t record; begin for t in select n.nspname as s, c.relname as r from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and c.relforcerowsecurity and c.relowner = current_user::regrole and not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'owner_all')
  loop execute format('create policy owner_all on %I.%I to %I using (true) with check (true)', t.s, t.r, current_user); end loop; end $$`;
async function migrate(name: string, dir: string) {
  await using(withDb(name), async (c) => {
    await c.query('create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())');
    const done = new Set((await c.query('select name from schema_migrations')).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('begin');
      try { await c.query(readFileSync(join(dir, f), 'utf8')); await c.query(OWNER); await c.query('insert into schema_migrations (name) values ($1)', [f]); await c.query('commit'); }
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
  const names = [MAIN, US, EU];
  if (reset && process.env.NODE_ENV === 'production') throw new Error('Reset is not available in production');
  for (const server of new Set(names.map(adminOf))) await using(server, async (c) => {
    // A server with letters and files of people knows only the role that serves them.
    await roles(c, server === config.DATABASE_ADMIN_URL ? [config.DATABASE_URL, config.DATABASE_SERVICE_URL, config.DATABASE_VAULT_URL] : [server === config.CONTENT_US_ADMIN_URL ? config.CONTENT_DB_US : config.CONTENT_DB_EU]);
    for (const n of names.filter((x) => adminOf(x) === server)) {
      if (!/^[a-z0-9_]+$/.test(n)) throw new Error('Bad database name');
      if (reset) await c.query(`drop database if exists ${n} with (force)`);
      if (!(await c.query('select 1 from pg_database where datname = $1', [n])).rowCount) await c.query(`create database ${n}`);
    }
  });
  await migrate(MAIN, join(root, 'migrations'));
  for (const n of [US, EU]) await migrate(n, join(root, 'migrations-content'));
  await reference(MAIN);
}
/**
 * The first two administrators, or the way back when nobody can confirm roles any more. The console gives every other
 * role, and a second person confirms it there. So this works only while there are fewer than two administrators.
 */
export async function administrators(emails: string[]) {
  if (new Set(emails).size !== 2) throw new Error('Name two different people: node dist/scripts/db.js administrators first@… second@…');
  await using(withDb(MAIN), async (c) => {
    await c.query('begin'); await c.query('lock table staff in exclusive mode'); const now = (await c.query("select count(*)::int as n from staff where active and 'admin' = any(roles)")).rows[0].n;
    if (now >= 2) throw new Error('There are two administrators already: they give roles in the console');
    for (const e of emails) {
      const u = (await c.query("select id, exists (select 1 from passkeys k where k.user_id = u.id) or (totp_enabled and $2) as mfa from users u where lower(email) = lower($1) and status = 'active'", [e, config.NODE_ENV !== 'production'])).rows[0];
      if (!u) throw new Error(`${e} has no account yet. Create it on the site first`); if (!u.mfa) throw new Error(`${e} has no passkey yet. Employees sign in with a hardware key: add it in the profile first`);
      await c.query("insert into staff (user_id, roles, last_right_review) values ($1, '{admin}', app_now()) on conflict (user_id) do update set roles = array(select distinct unnest(staff.roles || '{admin}')), active = true", [u.id]);
      await c.query("insert into audit_log (actor_type, action, object_type, object_id, reason) values ('system', 'staff.first', 'user', $1, 'Given by the owner of the database')", [u.id]);
    }
    await c.query('commit');
  });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2); if (!['migrate', 'reset', 'administrators'].includes(cmd ?? '')) { console.error('Usage: db.js migrate | reset | administrators <email> <email>'); process.exit(1); }
  (cmd === 'administrators' ? administrators(rest) : setup(cmd === 'reset')).then(() => console.log(`Database is ready (${cmd})`), (e) => { console.error(e.message); process.exit(1); });
}
