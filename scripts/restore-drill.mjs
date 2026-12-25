#!/usr/bin/env node
// The drill of recovery: a backup counts only when somebody has started the platform from it.
//   node scripts/restore-drill.mjs                       copies the three databases next to themselves and starts the API on the copies
//   node scripts/restore-drill.mjs compare copies.json   compares databases that the cloud has restored (see docs/runbooks/restore.md)
// The script removes nothing: at the end it names the copies, and a person decides when they may go.
// Goals: money loses nothing, everything else at most 5 minutes, and the platform works again within an hour.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const pg = createRequire(`${root}apps/api/package.json`)('pg');
const env = process.env;
const from = Date.now();
const secs = () => (Date.now() - from) / 1000;
const LOSS = 300;
const RECOVERY = 3600;

const results = [];
const left = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${secs().toFixed(1).padStart(7)} s  ${name}${detail ? ` (${detail})` : ''}`);
};

const admin = env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const app = env.DATABASE_URL ?? 'postgres://agentut_app:app_dev@localhost:5432/agentut';
const vault = env.DATABASE_VAULT_URL ?? 'postgres://agentut_vault:vault_dev@localhost:5432/agentut';
const urls = {
  main: env.DATABASE_SERVICE_URL ?? 'postgres://agentut_service:service_dev@localhost:5432/agentut',
  us: env.CONTENT_DB_US ?? 'postgres://agentut_service:service_dev@localhost:5432/agentut_content_us',
  eu: env.CONTENT_DB_EU ?? 'postgres://agentut_service:service_dev@localhost:5432/agentut_content_eu',
};
const admins = { main: admin, us: env.CONTENT_US_ADMIN_URL ?? admin, eu: env.CONTENT_EU_ADMIN_URL ?? admin };
const at = (url, name) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };
const nameOf = (url) => new URL(url).pathname.slice(1);
const open = async (url) => { const c = new pg.Client({ connectionString: url }); await c.connect(); return c; };
const tool = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`${cmd}: ${(r.stderr || r.error?.message || '').trim().slice(0, 800)}`);
};

/** Rows of every table, from one moment. */
async function rows(c) {
  const tables = (await c.query("select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by 1")).rows;
  const out = {};
  for (const { t } of tables) out[t] = Number((await c.query(`select count(*) from ${t}`)).rows[0].count);
  return out;
}

/** Money up to one transaction: the ledger only grows, so a copy has to hold exactly the same beginning. */
async function money(c, last) {
  const top = last ?? Number((await c.query('select coalesce(max(id), 0) as id from ledger_tx')).rows[0].id);
  const accounts = (await c.query("select account, coalesce(owner::text, '') as owner, sum(debit)::text as debit, sum(credit)::text as credit from ledger_lines where tx_id <= $1 group by 1, 2 order by 1, 2", [top])).rows;
  const total = (k) => accounts.reduce((a, r) => a + BigInt(r[k]), 0n);
  return { top, accounts: JSON.stringify(accounts), count: accounts.length, debit: total('debit'), credit: total('credit') };
}

/** The same calculation as Audit.verify of the API: any changed or missing row breaks the chain. */
const JOURNAL = `select count(*)::int as rows, count(*) filter (where not ok)::int as broken, max(id)::text as last, (array_agg(hash order by id desc))[1] as hash, max(at) as at
  from (select id, at, hash, hash = encode(sha256(convert_to(concat_ws('|', coalesce(lag(hash) over (order by id), case when (select trimmed_to from audit_copies where source = 'audit_log') > 0 then prev_hash end, ''), at, actor_type, actor_id, org_id, action, object_type, object_id, result, reason, before::text, after::text), 'utf8')), 'hex') as ok from audit_log) x`;

async function compare(source, copy, sameMoment) {
  const b = await money(copy);
  const a = await money(source, b.top);
  check('debit is equal to credit', b.debit === b.credit, `$${(Number(b.debit) / 1e6).toFixed(2)}`);
  check('every account of the ledger is the same', a.accounts === b.accounts, `${b.count} accounts, ${b.top} transactions`);
  const j = (await copy.query(JOURNAL)).rows[0];
  check('the chain of the journal is whole', j.broken === 0, `${j.rows} rows`);
  const twin = j.last && (await source.query('select hash from audit_log where id = $1', [j.last])).rows[0];
  check('the journal ends with a row the source knows', !j.last || twin?.hash === j.hash);
  if (sameMoment) return;
  const missing = (await source.query('select count(*)::int as n, min(at) as at from ledger_tx where id > $1', [b.top])).rows[0];
  check('no operation with money is lost', missing.n === 0, missing.n ? `${missing.n}, the first at ${missing.at.toISOString()}: take them from the payment providers, docs/runbooks/restore.md` : '');
  const gap = (await source.query('select extract(epoch from max(at) - $1::timestamptz)::float as s from audit_log', [j.at])).rows[0].s ?? 0;
  check('at most 5 minutes are lost', gap <= LOSS, `${Math.round(gap)} s`);
}

async function copyOf(k, mark, dir, copies) {
  const name = nameOf(urls[k]);
  const source = at(admins[k], name);
  const c = await open(source);
  try {
    // The numbers and the backup look at the same moment, although people go on working.
    await c.query('begin isolation level repeatable read read only');
    const { snapshot } = (await c.query('select pg_export_snapshot() as snapshot')).rows[0];
    const before = await rows(c);
    const size = Number((await c.query('select pg_database_size(current_database()) as s')).rows[0].s);
    tool('pg_dump', ['--format=directory', '--jobs=4', '--enable-row-security', `--snapshot=${snapshot}`, `--file=${join(dir, k)}`, source]);
    copies[k] = `${name}_${mark}`;
    const boss = await open(admins[k]);
    await boss.query(`create database ${copies[k]}`);
    await boss.end();
    left.push(`the database ${copies[k]}`);
    tool('pg_restore', ['--jobs=4', '--exit-on-error', `--dbname=${at(admins[k], copies[k])}`, join(dir, k)]);
    const d = await open(at(admins[k], copies[k]));
    try {
      const after = await rows(d);
      const other = Object.keys({ ...before, ...after }).filter((t) => before[t] !== after[t]);
      check(`${name}: every table has all rows`, !other.length, other.length ? other.slice(0, 5).join(', ') : `${Object.keys(after).length} tables, ${Object.values(after).reduce((x, y) => x + y, 0)} rows, ${(size / 1e6).toFixed(0)} MB`);
      if (k === 'main') {
        await compare(c, d, true);
        const stranger = await open(at(app, copies.main));
        check('rules of rows work in the copy', Number((await stranger.query('select count(*) from users')).rows[0].count) === 0);
        await stranger.end();
      }
    } finally { await d.end(); }
    await c.query('commit');
  } finally { await c.end(); }
}

async function startOn(copies) {
  const port = 4900 + (process.pid % 90);
  let log = '';
  const server = spawn(process.execPath, ['--no-deprecation', 'dist/main.js'], {
    cwd: `${root}apps/api`,
    env: { ...env, PORT: String(port), INLINE_WORKER: 'false', DATABASE_URL: at(app, copies.main), DATABASE_SERVICE_URL: at(urls.main, copies.main), DATABASE_VAULT_URL: at(vault, copies.main), CONTENT_DB_US: at(urls.us, copies.us), CONTENT_DB_EU: at(urls.eu, copies.eu) },
  });
  for (const s of [server.stdout, server.stderr]) s.on('data', (x) => { log += x; });
  try {
    const get = (p) => fetch(`http://127.0.0.1:${port}${p}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    for (let i = 0; i < 100 && server.exitCode === null && !(await get('/healthz')); i++) await new Promise((r) => setTimeout(r, 300));
    const shop = await get('/v1/agents');
    check('the platform starts from the copy and shows the catalog', (shop?.items?.length ?? 0) > 0, shop ? `${shop.items.length} agents on the first page` : log.slice(-300));
  } finally { if (server.exitCode === null) { server.kill(); await new Promise((r) => server.once('exit', r)); } }
}

try {
  if (process.argv[2] === 'compare') {
    const c = JSON.parse(readFileSync(process.argv[3], 'utf8'));
    const [a, b] = [await open(c.source), await open(c.copy)];
    const [wanted, got] = [await rows(a), await rows(b)];
    check('all tables are there', Object.keys(wanted).every((t) => t in got), `${Object.keys(got).length} tables`);
    if ('public.ledger_tx' in got) await compare(a, b, false);
    await a.end(); await b.end();
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'agentut-drill-'));
    left.push(`the folder ${dir}`);
    const copies = {};
    const mark = `drill_${Date.now().toString(36)}`;
    for (const k of ['main', 'us', 'eu']) await copyOf(k, mark, dir, copies);
    await startOn(copies);
    check('it works again within an hour', secs() < RECOVERY, `${secs().toFixed(0)} s`);
  }
} catch (e) { check('the drill reached its end', false, e.message); }

const bad = results.filter((r) => !r.ok);
if (env.DRILL_REPORT) writeFileSync(env.DRILL_REPORT, JSON.stringify({ at: new Date().toISOString(), seconds: Math.round(secs()), results }, null, 1));
if (left.length) console.log(`Left for a person to remove, they hold data of people:\n${left.map((x) => `  ${x}`).join('\n')}`);
console.log(bad.length ? `${bad.length} checks failed` : `Recovered in ${secs().toFixed(0)} s`);
process.exit(bad.length ? 1 : 0);
