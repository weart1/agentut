import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { DAY } from '../src/core/clock.js';
import { Billing } from '../src/modules/billing.js';
import { Ledger } from '../src/modules/ledger.js';
import { Providers } from '../src/modules/providers.js';
import { useKit, type Person } from './kit.js';

const k = useKit(); let n = 0;
const bank = async () => { await k.get(Billing)['sandboxBilling'](); await k.work(); await k.get(Billing).cycle(); await k.work(); };
const pass = async (days: number, ...people: Person[]) => { await k.travel(days * DAY); await bank(); for (const p of people) await k.renew(p); };
const pay = async (p: Person, o: any, card?: string) => { if (o.status === 'paid') return o; const c = await p.post('/v1/checkout/card', { order_id: o.id }); await p.post(`/v1/sandbox-pay/${c.checkout_url.split('/').at(-1)}`, { action: 'pay', ...(card ? { card } : {}) }); await k.work(); return p.get(`/v1/orders/${o.id}`); };
const buy = async (p: Person, body: any, card?: string) => pay(p, await p.post('/v1/orders', { start_now: true, ...body }), card);
const plan = (p: Person, id: string, more: any = {}, card?: string) => buy(p, { kind: 'platform_plan', platform_plan: id, ...more }, card);
const shop = async (plans: any[] = [{}], agent: any = {}) => { const s = await k.supplier(); const a = await k.make.agent(s.supplier.id, { name: `Planned ${++n} ${randomUUID().slice(0, 4)}`, plans: plans.map((x) => ({ model: 'subscription', price_month: 2400, price_year: 24000, runs: 100, ...x })), ...agent }); return { s, a, plans: a.plans }; };
const user = (p: Person) => k.db.s.one('select plan, plan_renews_at from users where id = $1', [p.id]);
const mine = async (p: Person, org?: string) => (await p.get(`/v1/subscriptions${org ? `?org_id=${org}` : ''}`)).subscription;
const books = async () => { const c = await k.get(Ledger).selfCheck(); expect(c.balanced).toBe(true); expect(c.suppliers).toEqual([]); };
const company = async () => { const p = await k.person({ mfa: true }); const o = await p.post('/v1/orgs', { name: `Planned ${++n}`, country: 'US', state: 'TX' }); await k.renew(p); return { p, id: o.id as string }; };

describe('Pro of a person', () => {
  it('renews every month with new credits, and a cancelled one works to the end', async () => {
    const p = await k.person(); const o = await plan(p, 'pro'); expect(o).toMatchObject({ status: 'paid', net_cents: 900 }); expect((await p.get('/v1/credits')).balance.plan).toBe(1000); expect((await p.no('POST', '/v1/orders', { kind: 'platform_plan', platform_plan: 'pro', start_now: true })).code).toBe('already_owned');
    await pass(32, p); expect((await user(p))!.plan).toBe('pro'); expect((await mine(p))).toMatchObject({ status: 'active', auto_renew: true }); expect((await p.get('/v1/credits')).balance.plan).toBe(2000); expect((await k.db.s.q("select id from orders where user_id = $1 and status = 'paid'", [p.id]))).toHaveLength(2);
    const s = await mine(p); expect((await p.post(`/v1/subscriptions/${s.id}/cancel`, { reason: 'expensive' })).access_until).toBeTruthy(); await p.post(`/v1/subscriptions/${s.id}/resume`); expect((await mine(p)).cancel_at_period_end).toBe(false); await p.post(`/v1/subscriptions/${s.id}/cancel`, {}); expect((await user(p))!.plan).toBe('pro');
    const other = await k.person(); expect((await other.no('POST', `/v1/subscriptions/${s.id}/cancel`, {})).status).toBe(404);
    await pass(32, p); expect(await user(p)).toMatchObject({ plan: 'free', plan_renews_at: null }); expect(await mine(p)).toBeNull(); expect((await k.db.s.q("select id from orders where user_id = $1 and status = 'paid'", [p.id]))).toHaveLength(2); await books();
  });
  it('PAY-7: a declined card is changed on the page of the bank and pays at once', async () => {
    const p = await k.person(); await plan(p, 'pro', {}, '4000000000000341'); await pass(31, p); const s = await mine(p); expect(s.status).toBe('past_due'); expect((await user(p))!.plan).toBe('pro'); expect((await p.no('POST', `/v1/subscriptions/${s.id}/pay`)).code).toBe('declined');
    const { url } = await p.post(`/v1/subscriptions/${s.id}/card`); const sid = url.split('/').at(-1); expect(await p.get(`/v1/sandbox-pay/${sid}`)).toMatchObject({ method: 'setup', back: `/subscriptions?card=${s.id}` }); await p.post(`/v1/sandbox-pay/${sid}`, { action: 'pay', card: '4242424242424242' });
    expect(await p.post(`/v1/subscriptions/${s.id}/pay`)).toMatchObject({ charged: true }); await k.work(); expect(await mine(p)).toMatchObject({ status: 'active' }); await books();
  });
  it('without a payment the plan is paused after 7 days and closed after 30 more', async () => {
    const p = await k.person(); await plan(p, 'pro', {}, '4000000000000341'); const seen: string[] = []; await pass(31, p); for (let d = 0; d < 10; d++) { const s = (await mine(p)).status; if (seen.at(-1) !== s) seen.push(s); await pass(1, p); } expect(seen).toEqual(['past_due', 'paused']); expect((await user(p))!.plan).toBe('free'); await pass(31, p); expect(await mine(p)).toBeNull(); expect((await k.db.s.q("select 1 from notifications where user_id = $1 and event = 'payment.failed'", [p.id])).length).toBeGreaterThanOrEqual(4);
  });
  it('a year paid at once still brings credits every month, and the period changes from the next charge', async () => {
    const p = await k.person(); await plan(p, 'pro'); const s = await mine(p); expect((await p.no('POST', '/v1/orders', { kind: 'platform_plan', platform_plan: 'pro', period: 'year', start_now: true })).code).toBe('use_downgrade'); expect(await p.post(`/v1/subscriptions/${s.id}/plan`, { period: 'year', apply: true })).toMatchObject({ when: 'next_period', then_cents: 9000, applied: true });
    await pass(32, p); expect(await mine(p)).toMatchObject({ period: 'year', price_cents: 9000, next: null }); expect((await p.get('/v1/credits')).balance.plan).toBe(2000); await pass(31, p); await pass(31, p); expect((await p.get('/v1/credits')).balance.plan).toBe(4000); expect((await k.db.s.q("select id from orders where user_id = $1 and status = 'paid'", [p.id]))).toHaveLength(2); await books();
  });
  it('a refund takes the plan and its unused credits back', async () => {
    const p = await k.person(); const o = await plan(p, 'pro'); const x = (await k.db.s.one('select id from payments where order_id = $1', [o.id]))!.id; expect(await p.post(`/v1/payments/${x}/refund-requests`, { reason: 'bought_by_mistake' })).toMatchObject({ automatic: true }); await k.work(); expect((await user(p))!.plan).toBe('free'); expect((await p.get('/v1/credits')).balance.plan).toBe(0); expect(await mine(p)).toBeNull(); await books();
  });
  it('credits that are already spent are not returned', async () => {
    const { plans } = await shop([{ model: 'usage', price_month: 300, price_year: null, runs: 0 }]); const p = await k.person(); const c = await buy(p, { kind: 'credits', credits_cents: 1000 }); const x = (await k.db.s.one('select id from payments where order_id = $1', [c.id]))!.id; const { order } = await k.buy(p, plans[0].id); await k.ready(p, order.installation.id); for (let i = 0; i < 2; i++) await k.run(p, order.installation.id, 'Work');
    expect(await p.post(`/v1/payments/${x}/refund-requests`, { reason: 'other', detail: 'Not needed' })).toMatchObject({ automatic: false, amount_cents: 400 }); await books();
  });
  it('schedules above the plan wait and come back with it', async () => {
    const { plans } = await shop([{}], { manifest: { schedule: { allowed: true, min_interval: '1h' } } }); const p = await k.person(); const { order } = await k.buy(p, plans[0].id); const id = order.installation.id; await k.ready(p, id); const add = (i: number) => ({ task: `Task ${i}`, frequency: 'daily', at_time: '09:00' }); const path = `/v1/installations/${id}/schedules`;
    for (let i = 0; i < 3; i++) await p.post(path, add(i)); const no = await p.no('POST', path, add(3)); expect(no).toMatchObject({ status: 402, code: 'plan_limit' }); expect(no.message).toMatch(/Free has 3 active schedules\. Pro has 20/);
    await plan(p, 'pro'); for (let i = 3; i < 6; i++) await p.post(path, add(i)); await p.post(`/v1/subscriptions/${(await mine(p)).id}/cancel`, {}); await pass(32, p); const list = async () => (await p.get('/v1/schedules')).items; const now = await list(); expect(now.filter((s: any) => s.status === 'active')).toHaveLength(3); expect(now.filter((s: any) => s.pause_reason === 'plan').map((s: any) => s.task).sort()).toEqual(['Task 3', 'Task 4', 'Task 5']);
    await plan(p, 'pro'); expect((await list()).filter((s: any) => s.status === 'active')).toHaveLength(6);
  });
  it('the log goes back 30 days for free and a year in Pro, and paid tasks go first', async () => {
    const { plans } = await shop(); const p = await k.person(); const { order } = await k.buy(p, plans[0].id); const row = (days: number) => k.db.s.insert('action_log', { user_id: p.id, installation_id: order.installation.id, agent_id: order.agent_id, kind: 'read', tool: 'mail.read', service: 'mail', summary: `Day ${days}`, result: 'done', at: new Date(k.clock.ms() - days * DAY) }); await row(3); await row(50); await row(400);
    const see = async () => { const l = await p.get('/v1/activity'); return [l.days, l.items.map((x: any) => x.summary).sort()]; }; expect(await see()).toEqual([30, ['Day 3']]);
    const at = async () => { const r = await p.post('/v1/runs', { installation_id: order.installation.id, task: 'Work' }); const j = (await k.db.s.one("select extract(epoch from created_at - run_at)::int as s from jobs where kind = 'run.execute' and payload->>'id' = $1", [r.id]))!.s; await k.work(); return j; }; await k.ready(p, order.installation.id); expect(await at()).toBe(0); await plan(p, 'pro'); expect(await see()).toEqual([365, ['Day 3', 'Day 50']]); expect(await at()).toBe(60);
  });
});

describe('plans of a company', () => {
  it('after the trial tasks stop until a plan is paid; the first days are free', async () => {
    const { plans } = await shop([{ model: 'per_seat', price_month: 500 }]); const c = await company(); const { order } = await k.buy(c.p, plans[0].id, { org_id: c.id, seats: 2 }); const id = order.installation.id; await k.ready(c.p, id); expect((await k.run(c.p, id, 'Work')).status).toBe('succeeded'); await pass(15, c.p);
    expect((await c.p.get(`/v1/orgs/${c.id}/billing`)).plan.works).toBe(false); expect(await c.p.no('POST', '/v1/runs', { installation_id: id, task: 'Work' })).toMatchObject({ status: 402, code: 'company_plan' }); expect((await c.p.no('POST', '/v1/orders', { plan_id: (await shop()).plans[0].id, org_id: c.id, start_now: true })).code).toBe('company_plan');
    await plan(c.p, 'team', { org_id: c.id, seats: 5 }); expect((await c.p.get(`/v1/orgs/${c.id}/billing`))).toMatchObject({ plan: { works: true, id: 'team' }, subscription: { price_cents: 4900, status: 'active' } }); expect((await k.run(c.p, id, 'Work')).status).toBe('succeeded'); await books();
  });
  it('more people and a higher plan are paid for the rest of the period, fewer people from the next charge', async () => {
    const c = await company(); const at = { org_id: c.id }; await plan(c.p, 'team', { ...at, seats: 5 }); await pass(15, c.p); const s = await mine(c.p, c.id); const look = await c.p.post(`/v1/subscriptions/${s.id}/plan`, { seats: 10 }); expect(look).toMatchObject({ when: 'now', then_cents: 8900 }); expect(look.pay_now_cents).toBeGreaterThan(1500); expect(look.pay_now_cents).toBeLessThan(2500);
    const o = await buy(c.p, look.order); expect(o.net_cents).toBe(look.pay_now_cents); expect(await mine(c.p, c.id)).toMatchObject({ seats: 10, price_cents: 8900 }); expect((await k.db.s.one('select plan_seats from orgs where id = $1', [c.id]))!.plan_seats).toBe(10);
    await plan(c.p, 'business', { ...at, seats: 20 }); expect(await mine(c.p, c.id)).toMatchObject({ plan: 'business', price_cents: 19_900 }); expect((await c.p.no('POST', '/v1/orders', { kind: 'platform_plan', platform_plan: 'team', ...at, seats: 5, start_now: true })).code).toBe('use_downgrade'); expect(await c.p.post(`/v1/subscriptions/${s.id}/plan`, { plan: 'team', seats: 6, apply: true })).toMatchObject({ when: 'next_period', then_cents: 5700 });
    await pass(17, c.p); expect(await mine(c.p, c.id)).toMatchObject({ plan: 'team', seats: 6, price_cents: 5700, next: null }); expect((await k.db.s.q("select net_cents from orders where org_id = $1 and status = 'paid' order by created_at", [c.id])).at(-1)!.net_cents).toBe(5700);
    await (await k.employee('admin')).post(`/v1/staff/orgs/${c.id}/terms`, { discount_bps: 1000, reason: 'A long friendship' }); await pass(31, c.p); expect((await mine(c.p, c.id)).price_cents).toBe(5130);
    await (await k.employee('admin')).post(`/v1/staff/orgs/${c.id}/terms`, { plan: 'enterprise', contract: { number: 'E-1', manager: 'Dana' }, reason: 'A contract is signed' }); expect(await mine(c.p, c.id)).toBeNull(); expect((await c.p.get(`/v1/orgs/${c.id}/billing`)).plan).toMatchObject({ id: 'enterprise', works: true }); await books();
  });
  it('a company can’t keep fewer places than people, and only money roles change the plan', async () => {
    const c = await company(); await plan(c.p, 'team', { org_id: c.id, seats: 8 }); const s = await mine(c.p, c.id); for (let i = 0; i < 6; i++) await k.db.s.insert('org_members', { org_id: c.id, user_id: (await k.person()).id, role: 'employee' }, ''); expect((await c.p.no('POST', `/v1/subscriptions/${s.id}/plan`, { seats: 5, apply: true })).code).toBe('seats_in_use'); const e = await k.person(); await k.db.s.insert('org_members', { org_id: c.id, user_id: e.id, role: 'employee' }, ''); expect((await e.no('POST', `/v1/subscriptions/${s.id}/cancel`, {})).status).toBe(403);
  });
});

describe('Supplier Pro', () => {
  it('opens a bigger team, long analytics and price tests until it ends', async () => {
    const s = await k.supplier(); const ask = (i: number) => s.no('POST', '/v1/supplier/team/invites', { email: `team${++n}-${i}@test.example`, role: 'support' }); await s.post('/v1/supplier/team/invites', { email: `a${++n}@test.example`, role: 'support' }); await s.post('/v1/supplier/team/invites', { email: `b${++n}@test.example`, role: 'support' }); expect(await ask(1)).toMatchObject({ status: 402, code: 'plan_limit' });
    const old = `/v1/supplier/analytics?from=${new Date(k.clock.ms() - 300 * DAY).toISOString()}`; expect((await s.no('GET', old)).code).toBe('plan_limit'); await plan(s, 'supplier_pro', { supplier_id: s.supplier.id }); await s.post('/v1/supplier/team/invites', { email: `c${++n}@test.example`, role: 'support' }); expect((await s.get(old)).funnel).toBeTruthy(); const sub = (await s.get('/v1/supplier/profile')).subscription; expect(sub).toMatchObject({ plan: 'supplier_pro', price_cents: 2900 });
    await pass(32, s); expect((await s.get('/v1/supplier/profile'))).toMatchObject({ plan: 'supplier_pro', subscription: { status: 'active' } }); await s.post(`/v1/subscriptions/${sub.id}/cancel`, {}); await pass(32, s); expect((await s.get('/v1/supplier/profile'))).toMatchObject({ plan: 'supplier', subscription: null }); await books();
  });
});

describe('agents that are paid together or later', () => {
  it('a set renews with one payment, and an agent that is taken out lowers it', async () => {
    const { s, a } = await shop(); const b = await k.make.agent(s.supplier.id, { name: `Second ${n}`, plans: [{ model: 'subscription', price_month: 1000, runs: 50 }] }); const set = await s.post('/v1/supplier/bundles', { name: `Set ${n}`, agent_ids: [a.id, b.id], discount_percent: 10 }); const p = await k.person(); await buy(p, { kind: 'bundle', bundle: set.slug }); await pass(32, p); const items = async () => (await p.get('/v1/subscriptions')).items; expect((await items()).map((x: any) => x.status)).toEqual(['active', 'active']);
    const paid = () => k.db.s.q("select p.amount_cents from payments p join orders o on o.id = p.order_id where p.user_id = $1 and p.status = 'succeeded' order by p.created_at", [p.id]).then((r) => r.map((x) => x.amount_cents)); expect(await paid()).toEqual([3060, 3060]); await p.post(`/v1/subscriptions/${(await items()).find((x: any) => x.agent_id === b.id).id}/cancel`, {}); await pass(31, p); expect(await paid()).toEqual([3060, 3060, 2160]); expect((await items()).map((x: any) => x.status).sort()).toEqual(['active', 'ended']); await books();
  });
  it('a trial that is continued renews by itself, and a promo code counts once', async () => {
    const { s, plans } = await shop([{ trial_days: 7 }]); const p = await k.person(); const t = await p.post('/v1/orders', { plan_id: plans[0].id, trial: true }); const l = t.license_id; const o = await buy(p, { plan_id: plans[0].id, license_id: l }); expect(o.net_cents).toBe(2400); expect((await p.get('/v1/subscriptions')).items[0]).toMatchObject({ status: 'active', auto_renew: true }); await pass(32, p); expect((await k.db.s.q("select id from orders where license_id = $1 and status = 'paid' and total_cents > 0", [l]))).toHaveLength(2);
    await k.renew(s); await s.post('/v1/supplier/promo-codes', { code: `ONCE${n}`, percent: 50, max_uses: 5, expires_at: new Date(k.clock.ms() + 90 * DAY).toISOString() }); const q = await k.person(); expect(await buy(q, { plan_id: plans[0].id, promo_code: `ONCE${n}` })).toMatchObject({ net_cents: 1200 }); await pass(32, q); expect((await k.db.s.q("select net_cents from orders where user_id = $1 and status = 'paid' order by created_at", [q.id])).map((x) => x.net_cents)).toEqual([1200, 2400]); await books();
  });
  it('a prepaid agent is paid for one more period before it ends', async () => {
    const { plans } = await shop(); const p = await k.person(); const { order } = await k.buy(p, plans[0].id); expect((await p.no('POST', '/v1/orders/quote', { plan_id: plans[0].id, license_id: order.license_id, extend: true })).code).toBe('renews'); await k.db.s.q("update licenses set auto_renew = false, channel = 'stablecoin', external_subscription_id = null where id = $1", [order.license_id]); await k.travel(25 * DAY); await k.renew(p); await k.get(Billing).notices(); await k.work(); expect(await k.db.s.one("select 1 from notifications where user_id = $1 and title like '%ends in%'", [p.id])).toBeTruthy();
    const end = (await k.db.s.one('select period_end from licenses where id = $1', [order.license_id]))!.period_end; const o = await buy(p, { plan_id: plans[0].id, license_id: order.license_id, extend: true }); expect(o.net_cents).toBe(2400); const l = (await k.db.s.one('select * from licenses where id = $1', [order.license_id]))!; expect(l.period_end.getTime()).toBeGreaterThan(end.getTime() + 27 * DAY); expect(l).toMatchObject({ status: 'active', auto_renew: false }); await books();
  });
  it('a debt can’t be passed by a cheap change of the plan', async () => {
    const { plans } = await shop([{}, { name: 'Plus', price_month: 6000 }]); const p = await k.person(); const { order } = await k.buy(p, plans[0].id, { card: '4000000000000341' }); await pass(32, p); expect((await p.no('POST', '/v1/orders', { plan_id: plans[1].id, license_id: order.license_id, start_now: true })).code).toBe('past_due');
  });
  it('the payment system follows our record: price, cancellation, end', async () => {
    const { plans } = await shop([{}, { name: 'Small', price_month: 1200, price_year: 12000 }]); const p = await k.person(); const { order } = await k.buy(p, plans[0].id); const sub = `sub_live_${randomUUID()}`; await k.db.s.q('update licenses set external_subscription_id = $2 where id = $1', [order.license_id, sub]); const st = k.get(Providers).stripe; const set = vi.spyOn(st, 'subscriptionSet').mockResolvedValue(); const end = vi.spyOn(st, 'subscriptionEnd').mockResolvedValue(); const id = order.license_id;
    await p.post(`/v1/subscriptions/${id}/change`, { plan_id: plans[1].id, apply: true }); await k.work(); expect(set.mock.calls.at(-1)).toMatchObject([sub, { cents: 1200, period: 'month', cancel: false }]); await p.post(`/v1/subscriptions/${id}/cancel`, {}); await k.work(); expect(set.mock.calls.at(-1)).toMatchObject([sub, { cents: null, cancel: true }]); await p.post(`/v1/subscriptions/${id}/resume`); await k.work(); expect(set.mock.calls.at(-1)).toMatchObject([sub, { cents: 1200, cancel: false }]);
    await k.db.service((t) => k.get(Billing).end(t, id, 'refunded')); await k.work(); expect(end).toHaveBeenCalledWith(sub); set.mockRestore(); end.mockRestore();
  });
});
