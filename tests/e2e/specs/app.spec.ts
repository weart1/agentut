import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demo, fresh, totp } from '../lib';

const APP = process.env.APP_URL ?? 'http://localhost:3010';
/** Signs in on the screens of the app. The key of the phone is made here too. */
async function enter(p: Page, email: string, o: { strong?: boolean } = {}) { const free = await turn(email); try { await signIn(p, email, o); } finally { free(); } }
/** Only the newest code of an address works, so two tests never sign in to one account at the same moment. */
async function turn(email: string) { const dir = join(tmpdir(), `agentut-turn-${email.replace(/\W/g, '_')}`); for (let i = 0; i < 200; i++) { try { mkdirSync(dir); return () => rmdirSync(dir); } catch { if (Date.now() - (statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 30_000) try { rmdirSync(dir); } catch { /* another test did it */ } await new Promise((r) => setTimeout(r, 150)); } } throw new Error(`${email} is busy`); }
async function signIn(p: Page, email: string, o: { strong?: boolean }) {
  await p.goto('/sign-in'); await p.getByLabel('Email', { exact: true }).fill(email); await p.getByRole('button', { name: 'Continue with email' }).click(); const hint = await p.getByText(/Development code: \d+/).textContent(); await p.getByLabel('Code from the email').fill(hint!.match(/\d{6}/)![0]); await p.getByRole('button', { name: 'Continue', exact: true }).click();
  const bio = p.getByRole('button', { name: o.strong === false ? 'Not now' : /^Use (Face|a finger)/ }); const two = p.getByLabel('Code', { exact: true }); await expect(bio.or(two).first()).toBeVisible(); if (await two.isVisible()) { await two.fill(totp()); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); } await bio.click(); await expect(bio).toBeHidden();
}
const api = async (p: Page, method: string, path: string, data?: unknown) => { const t = await token(p); const r = await p.request.fetch(`${APP}${path}`, { method, data, headers: { authorization: `Bearer ${t}`, 'idempotency-key': randomUUID() } }); const b = await r.json().catch(() => null); if (!r.ok()) throw new Error(`${method} ${path}: ${r.status()} ${JSON.stringify(b)}`); return b; };
/** The app never shows its token, so the test takes it from a request that the app sends itself. */
const tokens = new WeakMap<Page, string>(); const watch = (p: Page) => p.on('request', (r) => { const a = r.headers()['authorization']; if (a?.startsWith('Bearer ')) tokens.set(p, a.slice(7)); }); const token = async (p: Page) => { await expect.poll(() => tokens.get(p)).toBeTruthy(); return tokens.get(p)!; };
async function phone(browser: Browser, email: string | null, o: { strong?: boolean; system?: 'ios' | 'android'; set?: Record<string, string> } = {}) { const c = await browser.newContext({ baseURL: APP, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'America/New_York' }); await c.addInitScript((x) => { for (const [k, v] of Object.entries(x)) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, v); }, { agt_system: o.system ?? 'ios', ...(o.set ?? {}) }); const p = await c.newPage(); watch(p); if (email) await enter(p, email, o); return p; }

const clean = async (p: Page) => { const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes[0]!.html.slice(0, 160)}`)).toEqual([]); };

test('the catalog is open without an account, and the app asks for nothing at the first start (P-01)', async ({ page: p }) => {
  await p.goto('/'); for (const t of ['Agents do the task', 'You control access', 'Stop anytime']) { await expect(p.getByRole('heading', { name: t })).toBeVisible(); await p.getByRole('button', { name: /^(Continue|Get started)$/ }).click(); }
  await expect(p.getByRole('heading', { name: 'Sign in to Agentut' })).toBeVisible(); await p.goto('/explore');  await expect(p.getByRole('heading', { name: 'Hand off the routine.' })).toBeVisible(); await p.getByRole('textbox').first().fill('plan my day'); await p.keyboard.press('Enter'); await p.getByRole('link', { name: /Daybreak/ }).or(p.getByRole('button', { name: /Daybreak/ })).first().click(); await expect(p.getByText('What it can do and what it can’t')).toBeVisible(); await expect(p.getByText('Agentut needs access')).toHaveCount(0);
});

test('a trial starts in the app and the agent gives the first result (P-02)', async ({ browser }) => {
  const p = await phone(browser, fresh()); await p.goto('/buy/daybreak'); await expect(p.getByText('No card is needed.', { exact: false })).toBeVisible(); await p.getByRole('button', { name: 'Start free' }).click(); await expect(p.getByText('What Daybreak may do')).toBeVisible(); await expect(p.getByRole('switch', { name: /phone/ })).not.toBeChecked();
  await p.getByRole('button', { name: 'Allow selected' }).click(); await p.getByRole('button', { name: /practice/i }).first().click(); await p.getByRole('button', { name: 'Continue', exact: true }).click(); await p.getByRole('button', { name: 'Run the first task' }).click(); await expect(p.getByText('Free time', { exact: true })).toBeVisible({ timeout: 30_000 });
});

test('a purchase goes only through the store, with its price and no other ways to pay (APP-10)', async ({ browser }) => {
  for (const system of ['ios', 'android'] as const) { const p = await phone(browser, demo('buyer4'), { system }); await p.goto('/buy/menu-and-list'); await expect(p.getByText(`The payment goes through ${system === 'ios' ? 'the App Store' : 'Google Play'}`, { exact: false })).toBeVisible(); await expect(p.getByRole('button', { name: 'Restore purchases' })).toBeVisible(); expect((await p.locator('body').innerText()).toLowerCase()).not.toMatch(/crypto|stablecoin|usdc|bitcoin|wallet address|card number/); await p.context().close(); }
});

test('an approval needs the face or the finger of the person, and a refusal changes nothing (P-04, APP-2)', async ({ browser }) => {
  const p = await phone(browser, demo('maya')); const id = await waiting(p); await p.goto(`/approval/${id}`); await expect(p.getByText('Nothing is sent until you approve')).toBeVisible();
  const yes = p.getByRole('button', { name: 'Approve', exact: true }); const no = p.getByRole('button', { name: 'Decline', exact: true }); const [a, b] = [await yes.boundingBox(), await no.boundingBox()]; expect(Math.abs(a!.width - b!.width)).toBeLessThan(2); expect(a!.height).toBe(b!.height);
  await p.evaluate(() => sessionStorage.setItem('agt_refuse', '1')); await yes.click(); await p.waitForTimeout(800); expect((await api(p, 'GET', `/v1/approvals/${id}`)).status).toBe('pending');
  await p.evaluate(() => sessionStorage.removeItem('agt_refuse')); await p.getByRole('button', { name: /^Use (Face|a finger)/ }).click(); await expect(p.getByText('You decided on this phone.')).toBeVisible(); expect((await api(p, 'GET', `/v1/approvals/${id}`)).status).toBe('approved');
  /* one look is one approval: the next request asks again */ const next = await waiting(p); await p.goto(`/approval/${next}`); await p.evaluate(() => sessionStorage.setItem('agt_refuse', '1')); await yes.click(); await expect(p.getByRole('button', { name: /^Use (Face|a finger)/ })).toBeVisible(); expect((await api(p, 'GET', `/v1/approvals/${next}`)).status).toBe('pending');
});
/** Sending a letter asks every time for a new address, so the request always comes. */
async function waiting(p: Page) { const { items } = await api(p, 'GET', '/v1/installations'); const x = items.find((i: any) => i.slug === 'table-keeper'); const r = await api(p, 'POST', '/v1/runs', { installation_id: x.id, task: `Send an email to guest-${randomUUID().slice(0, 8)}@example.com about the table` }); let id = ''; await expect.poll(async () => { const a = await api(p, 'GET', '/v1/approvals?status=pending'); id = a.items.find((y: any) => y.run_id === r.id)?.id ?? ''; return id; }, { timeout: 20_000 }).toBeTruthy(); return id; }

test('a decision on one device closes the request on the other (APP-1)', async ({ browser }) => {
  const [a, b] = [await phone(browser, demo('maya')), await phone(browser, demo('maya'), { system: 'android' })]; const id = await waiting(a); await Promise.all([a.goto(`/approval/${id}`), b.goto(`/approval/${id}`)]); await expect(b.getByRole('button', { name: 'Decline', exact: true })).toBeVisible();
  await a.getByRole('button', { name: 'Decline', exact: true }).click(); await a.getByLabel('Why not? It is not required').fill('Another day'); await a.getByRole('button', { name: 'Decline', exact: true }).click(); await expect(a.getByText('Reason: Another day', { exact: false })).toBeVisible(); await expect(b.getByText('You decided, iPhone.', { exact: false })).toBeVisible({ timeout: 10_000 });
});

test('the app explains an access first, and a refusal leaves the rest working (P-03, APP-3)', async ({ browser }) => {
  const p = await phone(browser, demo('buyer5'), { system: 'android', set: { agt_access_photos: 'denied' } }); await p.goto('/care'); await p.getByRole('button', { name: /^Find/ }).first().click(); await expect(p.getByText('What is not seen')).toBeVisible(); await expect(p.getByText('If you say no')).toBeVisible(); await expect(p.getByRole('button', { name: 'Open Settings' })).toBeVisible(); await p.getByRole('button', { name: 'Not now' }).click();
  await p.getByRole('button', { name: /^Find/ }).nth(2).click(); await p.getByRole('button', { name: 'Continue', exact: true }).click(); await expect(p.getByRole('button', { name: /Similar contacts/ }).or(p.getByText('Similar contacts')).first()).toBeVisible(); await expect(p.getByText(/groups?|records?/).first()).toBeVisible();
});

test('cleaning the phone: nothing is chosen, one photo of a group always stays by default, the rest is told honestly (P-06)', async ({ browser }) => {
  const p = await phone(browser, demo('buyer6'), { system: 'android', set: { agt_access_photos: 'allowed', agt_keep_one: '1' } }); const out: string[] = []; p.on('request', (r) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method())) out.push(r.url()); }); await p.goto('/care'); await p.getByRole('button', { name: /^Find/ }).first().click(); await p.getByRole('button', { name: /Duplicate photos|^Review/ }).first().click();
  await expect(p.getByRole('button', { name: 'Delete selected', exact: true })).toBeDisabled(); await expect(p.getByRole('checkbox', { checked: true })).toHaveCount(0); await p.getByRole('button', { name: 'Select all' }).click(); await expect(p.getByRole('checkbox', { name: /Best to keep/, checked: true })).toHaveCount(0); await expect(p.getByRole('checkbox', { checked: true }).first()).toBeVisible(); await p.getByRole('button', { name: /^Delete selected, \d+/ }).click();
  await expect(p.getByText(/\d+ deleted/)).toBeVisible(); await expect(p.getByText('1 item is still here')).toBeVisible(); expect(out.filter((u) => /photo|care|contact/.test(u))).toEqual([]);
});

test('sending from another app shows the size, warns about personal data and starts one task (P-05)', async ({ browser }) => {
  const p = await phone(browser, demo('maya')); await p.goto('/share?text=Plan%20lunch%20with%20Anna%2C%20312-555-0143&size=2400000'); await expect(p.getByText('This looks like it has a phone number')).toBeVisible(); await expect(p.getByText('IMG_2041.jpg')).toBeVisible(); await p.getByLabel('Add a task').fill('Find an hour for this lunch'); await p.getByRole('radio', { name: /Daybreak/ }).or(p.getByRole('button', { name: /Daybreak/ })).first().click(); await p.getByRole('button', { name: 'Send', exact: true }).click(); await expect(p.getByText('Find an hour for this lunch').first()).toBeVisible({ timeout: 15_000 });
});

test('without a connection a task waits and is done once (P-08, APP-9)', async ({ browser }) => {
  const p = await phone(browser, demo('maya')); const { items } = await api(p, 'GET', '/v1/installations'); const x = items.find((i: any) => i.slug === 'daybreak'); await p.goto(`/my/${x.id}`); const field = p.getByRole('textbox').first(); await expect(field).toBeVisible(); await p.waitForLoadState('networkidle'); const text = `Plan a quiet day ${randomUUID().slice(0, 6)}`;
  await p.route('**/v1/**', (r) => r.abort('internetdisconnected')); await field.fill(text); await p.getByRole('button', { name: 'Send', exact: true }).click(); await expect(p.getByText(/offline|without a connection|when you.re back/i).first()).toBeVisible(); await p.unroute('**/v1/**'); await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await api(p, 'GET', `/v1/runs?installation_id=${x.id}&text=1&limit=20`)).items.filter((r: any) => r.task === text).length, { timeout: 25_000 }).toBe(1); await p.waitForTimeout(1500); expect((await api(p, 'GET', `/v1/runs?installation_id=${x.id}&text=1&limit=20`)).items.filter((r: any) => r.task === text).length).toBe(1);
});

test('after signing out nothing of the person stays on the phone (APP-4)', async ({ browser }) => {
  const p = await phone(browser, demo('buyer7')); for (const u of ['/', '/messages', '/activity']) { await p.goto(u); await p.waitForLoadState('networkidle'); } const saved = () => p.evaluate(() => [localStorage, sessionStorage].flatMap((s) => Object.keys(s).map((k) => `${k}=${s.getItem(k)}`))); expect((await saved()).join('\n')).not.toMatch(/buyer7@|"items"/); const t = await token(p);
  await p.goto('/profile'); await p.getByRole('button', { name: 'Sign out', exact: true }).click(); await p.getByRole('button', { name: 'Sign out', exact: true }).last().click(); await expect(p.getByRole('button', { name: /Sign in/ }).first()).toBeVisible(); const left = (await saved()).filter((x) => !/^(agt_system|agt_seen|agt_welcome)/.test(x)); expect(left.join('\n')).not.toMatch(/refresh|access|device_key|data_key|v1_|installations|conversations|runs/i); expect((await p.request.get(`${APP}/v1/me`, { headers: { authorization: `Bearer ${t}` } })).status()).toBe(401);
});

test('a message to a supplier arrives, a secret is stopped', async ({ browser }) => {
  const p = await phone(browser, demo('maya')); const { items } = await api(p, 'GET', '/v1/conversations'); const c = items.find((x: any) => x.kind === 'question') ?? items[0]; await p.goto(`/message/${c.id}`); const field = p.getByRole('textbox').first(); await field.fill('My password is hunter2: password=Zx9!kd82mm'); await expect(p.getByText('Do not send it in messages', { exact: false })).toBeVisible(); await expect(p.getByRole('button', { name: 'Send', exact: true })).toBeDisabled(); const text = `Thank you ${randomUUID().slice(0, 6)}`; await field.fill(text); await p.getByRole('button', { name: 'Send', exact: true }).click(); await expect(p.getByText(text)).toBeVisible();
});

const OPEN = ['/welcome', '/sign-in', '/explore', '/agent/daybreak', '/help', '/legal?doc=terms']; const MINE = ['/', '/messages', '/profile', '/approvals', '/subscriptions', '/orders', '/connections', '/activity', '/schedules', '/security', '/privacy', '/notifications', '/phone-access', '/offline', '/support', '/care?system=android', '/share?text=Lunch', '/buy/menu-and-list'];
const look = async (p: Page, u: string) => { await p.goto(u); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(300); const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); expect(wide, `${u} is wider than the phone`).toBeLessThanOrEqual(0); const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze(); expect(r.violations.map((v) => `${u} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]); };
test('open screens have names, contrast and sizes for a screen reader (APP-8)', async ({ browser }) => { const p = await phone(browser, null); for (const u of OPEN) await test.step(u, () => look(p, u)); });
for (const part of [0, 1, 2]) test(`screens of the account, part ${part + 1} (APP-8)`, async ({ browser }) => { const p = await phone(browser, demo('maya')); for (const u of MINE.filter((_, i) => i % 3 === part)) await test.step(u, async () => { await look(p, u); }); });

test('the wallet opens after a look at the face, and a phone without protection can’t take money out', async ({ browser }) => {
  const p = await phone(browser, demo('north')); await p.goto('/supplier'); await p.getByRole('button', { name: 'Wallet' }).or(p.getByRole('tab', { name: 'Wallet' })).or(p.getByText('Wallet', { exact: true })).first().click(); await expect(p.getByText('Ready to withdraw')).toHaveCount(0); await p.getByRole('button', { name: 'Open', exact: true }).click(); await expect(p.getByText('Ready to withdraw')).toBeVisible(); await expect(p.getByText('Payouts are closed on this phone')).toHaveCount(0); await clean(p);
  await p.evaluate(() => sessionStorage.setItem('agt_broken', '1')); await p.goto('/security'); await expect(p.getByText('The protection of this phone is removed')).toBeVisible(); await clean(p); await p.goto('/supplier'); await p.getByText('Wallet', { exact: true }).first().click(); await p.getByRole('button', { name: 'Open', exact: true }).click(); await expect(p.getByText('Payouts are closed on this phone')).toBeVisible(); await expect(p.getByRole('button', { name: /^Withdraw/ })).toBeDisabled();
  await expect(api(p, 'POST', '/v1/supplier/payouts', {})).rejects.toThrow(/broken_device|reauth_required/); await p.context().close();
});
