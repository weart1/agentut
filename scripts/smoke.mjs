#!/usr/bin/env node
// The shortest real path through a running platform: sign in, buy an agent with code, allow what it asks for, start it.
//   node scripts/smoke.mjs [http://localhost:3000] [invoice-sorter]
// Works where DEV_LOGIN shows codes and payments go to the practice bank: on a developer's computer and in the test environment.
import { randomUUID } from 'node:crypto';

const base = process.argv[2] ?? 'http://localhost:3000'; const jar = new Map(); const from = Date.now(); const say = (s) => console.log(`${((Date.now() - from) / 1000).toFixed(1).padStart(6)} s  ${s}`);
async function call(method, path, body) {
  const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', 'x-agentut-csrf': '1', 'idempotency-key': randomUUID(), cookie: [...jar].map((x) => x.join('=')).join('; ') }, body: body ? JSON.stringify(body) : undefined });
  for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(';')[0].split('='); jar.set(k, v.join('=')); }
  const j = await r.json().catch(() => null); if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j?.error?.code ?? ''} ${j?.error?.message ?? ''}`); return j;
}
const until = async (what, fn, seconds = 90) => { const end = Date.now() + seconds * 1000; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`${what} took more than ${seconds} s`); await new Promise((r) => setTimeout(r, 400)); } };

const email = `smoke-${randomUUID().slice(0, 8)}@demo.agentut.example`; const code = (await call('POST', '/v1/auth/email/start', { email })).dev_code; if (!code) throw new Error('This environment does not show sign-in codes');
await call('POST', '/v1/auth/email/verify', { email, code, device: { id: randomUUID(), name: 'Smoke check', platform: 'web' } }); await call('PATCH', '/v1/me', { name: 'Smoke Check', country: 'US' }).catch(() => {}); say('Signed in');
const agent = await call('GET', `/v1/agents/${process.argv[3] ?? 'invoice-sorter'}`); say(`${agent.name}, ${agent.format}`);
const order = await call('POST', '/v1/orders', { kind: 'agent', plan_id: agent.plans[0].id, country: 'US', state: 'NY', start_now: true });
if (order.status !== 'paid') { const c = await call('POST', '/v1/checkout/card', { order_id: order.id }); await call('POST', `/v1/sandbox-pay/${new URL(c.checkout_url).pathname.split('/').pop()}`, { action: 'pay' }); }
const paid = await until('The payment', async () => { const o = await call('GET', `/v1/orders/${order.id}`); return o.status === 'paid' && o; }); say(`Paid, order ${paid.number}`);
const own = await until('The installation', async () => (await call('GET', '/v1/installations')).items.find((x) => x.slug === agent.slug || x.agent_id === agent.id)); const it = await call('GET', `/v1/installations/${own.id}`);
const accounts = it.grants.filter((g) => !['knowledge', 'device'].includes(g.service)); let connection_id;
if (accounts.length) connection_id = (await call('POST', '/v1/connections', { provider: 'practice', scopes: accounts.map((g) => g.scope) })).connection.id;
const grants = it.grants.map((g) => ({ scope: g.scope, allow: true, ...(accounts.includes(g) ? { connection_id } : {}) }));
if (grants.length) await call('PUT', `/v1/installations/${it.id}/grants`, { grants }); await call('POST', `/v1/installations/${it.id}/ready`); say('Installed and allowed');
const started = await call('POST', '/v1/runs', { installation_id: it.id, task: 'Prepare a short summary of the last documents' }); let run = await until('The task', async () => { const r = await call('GET', `/v1/runs/${started.id}`); return !['queued', 'running'].includes(r.status) && r; }, 120); say(`Task ${run.status}${run.error_text ? `: ${run.error_text}` : ''}`);
if (!['succeeded', 'waiting_approval'].includes(run.status)) process.exit(1);
