#!/usr/bin/env node
// Load of the platform: people who look, people who sign in, tasks of agents. The stream does not wait for slow answers,
// like real people do not, so a platform that falls behind is seen at once.
//   node tests/load/load.mjs --minutes 120 --people 50 --tasks 5 [--base https://test.agentut.example/api] [--buyers 40] [--report report.json]
// The defaults are double the load expected at the launch: 10,000 people and 20,000 tasks a day, ten times more in the busiest minute.
// Runs only where DEV_LOGIN shows codes and the bank is a practice one: on a developer's computer and in the test environment.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Agent } from 'node:http';
import * as http from 'node:http';
import * as https from 'node:https';

const opt = (n, or) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? or : process.argv[i + 1]; };
const base = new URL(opt('base', 'http://localhost:4000')); const minutes = Number(opt('minutes', 2)); const people = Number(opt('people', 50)); const tasks = Number(opt('tasks', 5)); const buyers = Number(opt('buyers', 40)); const slug = opt('agent', 'invoice-sorter');
// Goals of the specification. Errors are answers of the server above 499 and connections that break.
const GOALS = { catalog: { p95: 300 }, page: { p95: 500 }, private: { p95: 500 }, start: { p95: 3000 } }; const ERRORS = 0.001;
const lib = base.protocol === 'https:' ? https : http; const agent = base.protocol === 'https:' ? new https.Agent({ keepAlive: true, maxSockets: 512 }) : new Agent({ keepAlive: true, maxSockets: 512 }); const times = {}; const codes = {}; let broken = 0; let all = 0; let measuring = false;
const address = () => `198.51.${100 + Math.floor(Math.random() * 100)}.${1 + Math.floor(Math.random() * 250)}`;

function call(kind, method, path, { token, body, ip = address() } = {}) {
  return new Promise((ok) => {
    const from = performance.now(); const end = (status, text) => { if (measuring && kind) { all++; if (status >= 500 || status === 0) broken++; codes[status] = (codes[status] ?? 0) + 1; (times[kind] ??= []).push(performance.now() - from); } let json = null; try { json = JSON.parse(text); } catch { /* an empty answer */ } ok({ status, json }); };
    const q = lib.request({ agent, hostname: base.hostname, port: base.port || undefined, path: `${base.pathname.replace(/\/$/, '')}${path}`, method, timeout: 30_000, headers: { 'x-forwarded-for': ip, ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}) } }, (r) => { let t = ''; r.setEncoding('utf8'); r.on('data', (x) => { t += x; }); r.on('end', () => end(r.statusCode, t)); });
    q.on('error', () => end(0, '')); q.on('timeout', () => q.destroy(new Error('slow'))); q.end(body ? JSON.stringify(body) : undefined);
  });
}
const must = (what, r) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${r.json?.error?.message ?? ''}`); return r.json; }; const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** A new person with one agent that needs a practice mailbox. */
async function buyer(n) {
  const email = `load-${Date.now().toString(36)}-${n}@demo.agentut.example`; const ip = `203.0.113.${1 + (n % 250)}`; const { dev_code } = must('sign in', await call('', 'POST', '/v1/auth/email/start', { body: { email }, ip })); if (!dev_code) throw new Error('This environment does not show sign-in codes');
  const s = must('code', await call('', 'POST', '/v1/auth/email/verify', { ip, body: { email, code: dev_code, device: { id: randomUUID(), name: 'Load', platform: 'ios' } } })); const token = s.access_token; const me = (m, p, body) => call('', m, p, { token, body, ip }); must('profile', await me('PATCH', '/v1/me', { name: `Load ${n}`, country: 'US' }));
  const a = must('agent', await me('GET', `/v1/agents/${slug}`)); const plan = a.plans.toSorted((x, y) => (y.runs ?? 0) - (x.runs ?? 0))[0]; const order = must('order', await me('POST', '/v1/orders', { kind: 'agent', plan_id: plan.id, country: 'US', state: 'NY', start_now: true }));
  if (order.status !== 'paid') { const c = must('checkout', await me('POST', '/v1/checkout/card', { order_id: order.id })); must('payment', await me('POST', `/v1/sandbox-pay/${new URL(c.checkout_url).pathname.split('/').pop()}`, { action: 'pay' })); }
  let own; for (let i = 0; i < 100 && !own; i++) { own = must('installations', await me('GET', '/v1/installations')).items[0]; if (!own) await new Promise((r) => setTimeout(r, 200)); } const it = must('installation', await me('GET', `/v1/installations/${own.id}`)); const wants = it.grants.filter((g) => !['knowledge', 'device'].includes(g.service)); let connection_id;
  if (wants.length) connection_id = must('account', await me('POST', '/v1/connections', { provider: 'practice', scopes: wants.map((g) => g.scope) })).connection.id;
  if (it.grants.length) must('rights', await me('PUT', `/v1/installations/${it.id}/grants`, { grants: it.grants.map((g) => ({ scope: g.scope, allow: true, ...(wants.includes(g) ? { connection_id } : {}) })) })); must('ready', await me('POST', `/v1/installations/${it.id}/ready`)); return { token, ip, id: it.id };
}

const WORDS = ['mail', 'invoice', 'calendar', 'report', 'support', 'legal', 'sales', 'meeting', 'tax', 'travel']; let shop = [];
const looks = [
  [40, () => call('catalog', 'GET', '/v1/agents')], [20, () => call('catalog', 'GET', `/v1/agents?q=${pick(WORDS)}`)], [10, () => call('catalog', 'GET', `/v1/agents/suggest?q=${pick(WORDS).slice(0, 3)}`)],
  [15, () => call('page', 'GET', `/v1/agents/${pick(shop)}`)], [8, () => call('page', 'GET', '/v1/storefront')], [2, () => call('page', 'GET', '/v1/status')], [5, () => { const b = pick(ready); return call('private', 'GET', pick(['/v1/installations', '/v1/runs', '/v1/me', '/v1/notifications']), b); }],
];
const look = () => { let x = Math.random() * 100; for (const [w, f] of looks) { x -= w; if (x < 0) return f(); } return looks[0][1](); };
const ready = []; const started = []; let refused = 0;
async function task() { const b = pick(ready); const from = Date.now(); const r = await call('private', 'POST', '/v1/runs', { ...b, body: { installation_id: b.id, task: 'Say in one line what came in today' } }); if (r.status === 201 || r.status === 200) started.push({ ...b, run: r.json.id, from }); else if (r.status < 500) refused++; }

console.log(`Prepares ${buyers} people with an agent`); shop = must('catalog', await call('', 'GET', '/v1/agents?limit=60')).items.map((x) => x.slug); for (let i = 0; i < buyers; i += 8) ready.push(...await Promise.all(Array.from({ length: Math.min(8, buyers - i) }, (_, k) => buyer(i + k))));
console.log(`${people} requests and ${tasks} tasks a second for ${minutes} minutes`); measuring = true; const from = performance.now(); const until = from + minutes * 60_000; let sent = 0; let given = 0; let late = 0; const work = new Set(); const go = (p) => { work.add(p); p.finally(() => work.delete(p)); };
while (performance.now() < until) { const s = (performance.now() - from) / 1000; for (; sent < s * people; sent++) go(look()); for (; given < s * tasks; given++) go(task()); late = Math.max(late, work.size); await new Promise((r) => setTimeout(r, 10)); }
await Promise.all(work); measuring = false;
// How long people waited for the first action of an agent, by the clock of the platform.
const sample = started.length > 400 ? Array.from({ length: 400 }, () => pick(started)) : started; const ends = {}; for (let i = 0; i < sample.length; i += 20) await Promise.all(sample.slice(i, i + 20).map(async (x) => { let r; for (let k = 0; k < 120; k++) { r = (await call('', 'GET', `/v1/runs/${x.run}`, x)).json; if (r && !['queued', 'running'].includes(r.status)) break; await new Promise((q) => setTimeout(q, 500)); } ends[r?.status] = (ends[r?.status] ?? 0) + 1; if (r?.started_at) (times.start ??= []).push(new Date(r.started_at) - new Date(r.queued_at)); }));

const part = (list, q) => { const l = list.toSorted((a, b) => a - b); return Math.round(l[Math.min(l.length - 1, Math.floor(l.length * q))]); }; let bad = 0; const lines = [];
for (const [k, g] of Object.entries(GOALS)) { const l = times[k] ?? []; if (!l.length) { bad++; console.log(`FAIL ${k}: nothing was measured`); continue; } const x = { kind: k, count: l.length, half: part(l, 0.5), p95: part(l, 0.95), p99: part(l, 0.99), goal: g.p95 }; const ok = x.p95 <= g.p95; bad += ok ? 0 : 1; lines.push(x); console.log(`${ok ? 'ok  ' : 'FAIL'} ${k.padEnd(8)} ${String(x.count).padStart(7)} answers   half ${x.half} ms   95% ${x.p95} ms   99% ${x.p99} ms   goal ${g.p95} ms`); }
const share = broken / Math.max(1, all); if (share > ERRORS) bad++; console.log(`${share > ERRORS ? 'FAIL' : 'ok  '} errors   ${broken} of ${all} (${(share * 100).toFixed(3)}%), at most ${late} answers waited at once`); console.log(`     answers ${JSON.stringify(codes)}, tasks started ${started.length}, refused by limits ${refused}, ended ${JSON.stringify(ends)}`);
const report = { at: new Date().toISOString(), base: base.host, minutes, people, tasks, lines, errors: { broken, all }, codes, started: started.length, refused, ends }; if (opt('report')) writeFileSync(opt('report'), `${JSON.stringify(report, null, 1)}\n`); agent.destroy(); process.exit(bad ? 1 : 0);
