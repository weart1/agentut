import { expect, it } from 'vitest';
import { config, loadConfig } from '../src/core/config.js';
import { FREE_RUNS, house } from '../src/demo/house.js';
import { useKit } from './kit.js';

const k = useKit();
const LIVE = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(64), KMS_LOCAL_KEY: Buffer.alloc(32, 7).toString('base64'), AUDIT_LOCAL: 'true', PAYMENT_MODE: 'off', VAT_PROVIDER: 'vies', MAIL_API_URL: 'https://mail.example/emails', MAIL_API_KEY: 'key', SIGNING_BUILD_KEY: 'a', SIGNING_RELEASE_KEY: 'b' };

it('one server opens without Stripe, but never with codes on the page, practice payments or without letters', () => {
  expect(loadConfig(LIVE).PAYMENT_MODE).toBe('off');
  for (const [change, name] of [[{ DEV_LOGIN: 'true' }, 'DEV_LOGIN'], [{ PAYMENT_MODE: 'sandbox' }, 'PAYMENT_MODE'], [{ PAYMENT_MODE: 'stripe' }, 'STRIPE_WEBHOOK_SECRET'], [{ MAIL_API_KEY: '' }, 'MAIL_API_KEY'], [{ AUDIT_LOCAL: 'false' }, 'AUDIT_BUCKET'], [{ KMS_LOCAL_KEY: '' }, 'KMS_KEY_ARN'], [{ SIGNING_BUILD_KEY: '' }, 'SIGNING']] as const) expect(() => loadConfig({ ...LIVE, ...change }), name).toThrow(name);
});

it('the first catalog is honest: one maker, free agents, no people, ratings or purchases', async () => {
  const r = await house((k as any).app, { owner: 'owner@live.example', contact: 'support@live.example', legal: 'Digital Demons LLC' }); expect(r.agents).toBeGreaterThan(30); const n = async (sql: string) => (await k.db.s.one(`select count(*)::int as n from ${sql}`))!.n;
  expect(await n('suppliers')).toBe(1); expect(await n('users')).toBe(1); for (const t of ['reviews', 'orders', 'installations', 'runs', 'staff']) expect(await n(t), t).toBe(0); expect(await n("plans where model <> 'free' or price_month <> 0")).toBe(0); expect(await n("agents where installs <> 0 or format <> 'builder' or risk = 'high'")).toBe(0);
  const list = await k.guest().get('/v1/agents'); expect(list.items.length).toBeGreaterThan(0); expect(JSON.stringify(list)).not.toContain('demo.agentut');
});

it('while payments are closed free agents work, and paid plans, trials and foreign code are refused', async () => {
  const s = await k.supplier(); const paid = await k.make.agent(s.supplier.id, { name: 'Paid Helper', plans: [{ price_month: 900, trial_days: 7 }] }); const free = (await k.db.s.one("select id from plans where model = 'free' limit 1"))!; const p = await k.person();
  config.PAYMENT_MODE = 'off'; config.SUPPLIER_CODE = false;
  try {
    expect((await k.guest().get('/v1/auth/methods')).payments).toBe(false);
    for (const more of [{}, { trial: true }]) expect((await p.no('POST', '/v1/orders', { plan_id: paid.plans[0]!.id, start_now: true, ...more })).code).toBe('payments_closed');
    const o = await p.post('/v1/orders', { plan_id: free.id, start_now: true }); expect(o.status).toBe('paid'); expect((await k.db.s.one('select runs_limit from licenses where id = $1', [o.license_id]))!.runs_limit).toBe(FREE_RUNS);
    expect((await k.guest().call('POST', '/webhooks/stripe', { id: 'x' })).status).toBeGreaterThanOrEqual(400);
    for (const format of ['package', 'local']) expect((await s.no('POST', '/v1/supplier/agents', { name: `Code ${format}`, format })).code).toBe('not_open'); await s.post('/v1/supplier/agents', { name: 'Made in the builder' });
  } finally { config.PAYMENT_MODE = 'sandbox'; config.SUPPLIER_CODE = true; }
});
