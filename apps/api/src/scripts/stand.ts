import { withoutAccount } from '@agentut/shared';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { TestModule } from '../app.module.js';
import { attachSocket, createApp } from '../bootstrap.js';
import { config } from '../core/config.js';
import { Clock } from '../core/clock.js';
import { Db } from '../core/db.js';
import { Jobs } from '../core/jobs.js';
import { SessionReader } from '../core/session.js';
import { Factory } from './factory.js';

const adminUrl = () => { const u = new URL(config.DATABASE_ADMIN_URL); u.pathname = new URL(config.DATABASE_URL).pathname; return u.toString(); };
export interface Reply { status: number; body: any; headers: Headers }
export class Person {
  supplierId?: string; token = '';
  constructor(private readonly url: string, public readonly user: any) {}
  get id() { return this.user.id as string; }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const r = await fetch(`${this.url}${path}`, { method, redirect: 'manual', headers: { ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...(this.supplierId ? { 'x-supplier-id': this.supplierId } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(method === 'GET' ? {} : { 'idempotency-key': randomUUID() }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await r.text(); let j: any = text; try { j = text ? JSON.parse(text) : null; } catch { /* not JSON */ } return { status: r.status, body: j, headers: r.headers };
  }
  /** Expects success and returns the body. */
  async ok(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<any> { const r = await this.call(method, path, body, headers); if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body).slice(0, 700)}`); return r.body; }
  get(p: string) { return this.ok('GET', p); } post(p: string, b: unknown = {}, h?: Record<string, string>) { return this.ok('POST', p, b, h); }
  patch(p: string, b: unknown) { return this.ok('PATCH', p, b); } put(p: string, b: unknown) { return this.ok('PUT', p, b); } del(p: string, b?: unknown) { return this.ok('DELETE', p, b); }
  /** Expects a refusal and returns its code. */
  async no(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; code: string; message: string; details?: any }> { const r = await this.call(method, path, body, headers); if (r.status < 400) throw new Error(`${method} ${path} should be refused, got ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); return { status: r.status, ...(r.body?.error ?? {}) }; }
}
/** A running platform that tests and the demo data use through its real API. */
export class Stand {
  app!: INestApplication; url = ''; db!: Db; clock!: Clock; jobs!: Jobs; make!: Factory; private admin!: pg.Client; private n = 0;
  async up() { this.app = await createApp(TestModule, { quiet: true }); await this.app.listen(0, '127.0.0.1'); attachSocket(this.app); this.url = `http://127.0.0.1:${(this.app.getHttpServer().address() as AddressInfo).port}`; this.db = this.app.get(Db); this.clock = this.app.get(Clock); this.jobs = this.app.get(Jobs); this.make = new Factory(this.app); this.admin = new pg.Client({ connectionString: adminUrl() }); await this.admin.connect(); }
  async down() { await this.app?.close(); await this.admin?.end(); }
  get<T>(c: new (...a: any[]) => T): T { return this.app.get(c); }
  guest() { return new Person(this.url, { id: '' }); }
  async sign(user: any, audience: 'app' | 'staff' = 'app', platform = 'web') { const p = new Person(this.url, user); const s = await this.app.get(SessionReader).issue(user.id, audience, { id: `dev-${user.id}`, name: 'Test', platform, ip: '127.0.0.1' }); p.token = s.access; return p; }
  async person(o: { email?: string; name?: string; country?: string; state?: string; mfa?: boolean } = {}) { const u = await this.make.person(o.email ?? `person${++this.n}@test.example`, { name: o.name ?? `Person ${this.n}`, country: o.country, state: o.state }); if (o.mfa) await this.db.s.q('update users set totp_enabled = true where id = $1', [u.id]); return this.sign(u); }
  async employee(...roles: any[]) { return this.sign(await this.make.employee(`staff${++this.n}@agentut.example`, roles, `Staff ${this.n}`), 'staff'); }
  async supplier({ by, ...o }: { by?: Person; [k: string]: unknown } = {}) { const p = by ?? await this.person({ mfa: true, country: (o.country as string) ?? 'US' }); const s = await this.make.supplier(p.id, { name: `Studio ${++this.n}`, ...o } as any); p.supplierId = s.id; await this.renew(p); return Object.assign(p, { supplier: s }); }
  async renew(p: Person) { p.token = (await this.sign(p.user)).token; return p; }
  /** Moves the time of the whole platform and runs what became due. */
  async travel(ms: number) { this.clock.setShift(this.clock['shiftMs'] + ms); await this.admin.query('update app_clock set shift = make_interval(secs => $1)', [this.clock['shiftMs'] / 1000]); }
  /** Returns to the real time. */
  async back() { this.clock.setShift(0); await this.admin.query('update app_clock set shift = make_interval(secs => 0)'); }
  async work(kinds?: string[]) { return this.jobs.drain(500, kinds); }
  /** Buys a plan through the checkout and the payment page. */
  async buy(p: Person, planId: string, o: Record<string, unknown> = {}) { const { card, ...rest } = o as any; const order = await p.post('/v1/orders', { plan_id: planId, start_now: true, ...rest }); const done = async (session: string | null) => { let o = await p.get(`/v1/orders/${order.id}`); if (o.license_id && o.status === 'paid') { await p.post('/v1/installations', { license_id: o.license_id }); o = await p.get(`/v1/orders/${order.id}`); } return { order: o, session }; }; if (order.status === 'paid') return done(null); const c = await p.post('/v1/checkout/card', { order_id: order.id }); const session = String(c.checkout_url).split('/').at(-1)!; await p.post(`/v1/sandbox-pay/${session}`, { action: 'pay', ...(card ? { card } : {}) }); await this.work(); return done(session); }
  /** Connects made-up services, allows everything the agent asks for and finishes the setup. */
  async ready(p: Person, installationId: string) {
    const i = await p.get(`/v1/installations/${installationId}`); const scopes = i.grants.filter((g: any) => !withoutAccount(g.service)).map((g: any) => g.scope); let connection_id: string | undefined; if (scopes.length) connection_id = (await this.db.s.insert('connections', { user_id: p.id, provider: 'practice', account: 'Practice data', scopes, status: 'active' })).id;
    if (i.grants.length) await p.put(`/v1/installations/${installationId}/grants`, { grants: i.grants.map((g: any) => ({ scope: g.scope, allow: true, ...(withoutAccount(g.service) ? {} : { connection_id }) })) }); await p.post(`/v1/installations/${installationId}/ready`); return i;
  }
  async run(p: Person, installationId: string, task: string, more: Record<string, unknown> = {}) { const r = await p.post('/v1/runs', { installation_id: installationId, task, ...more }); await this.work(['run.execute']); return p.get(`/v1/runs/${r.id}`); }
}
