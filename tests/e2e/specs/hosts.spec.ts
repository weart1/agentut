import { expect, test, type Page } from '@playwright/test';
import { fresh, open, WEB } from '../lib';

/** The site and the workspace at two addresses, as on the server: WEB_URL=http://agentut.localhost:3000 WORK_URL=http://app.agentut.localhost:3000. */
const WORK = process.env.WORK_URL ?? ''; test.skip(!WORK, 'needs two addresses');

/** Inside the page: only the browser itself knows names that end with .localhost. */
const enter = (p: Page, email: string) => p.evaluate(async (email) => { const post = async (u: string, b: object) => (await fetch(`/api/v1/auth/email/${u}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agentut-csrf': '1', 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(b) })).json(); const s = await post('start', { email }); await post('verify', { email, code: s.dev_code, device: { id: crypto.randomUUID(), name: 'Browser test', platform: 'web' }, country: 'US', timezone: 'America/New_York', adult: true }); }, email);

test('one sign-in opens the site and the workspace, pages find their own address, signing out ends both', async ({ browser }) => {
  test.setTimeout(120_000); const p = await open(browser, null); await p.goto('/sign-in'); await enter(p, fresh()); const wrong: string[] = []; p.on('console', (m) => { if (m.type() === 'error') wrong.push(m.text()); }); p.on('pageerror', (e) => wrong.push(String(e)));
  await p.goto('/agents/inbox-brief'); await p.locator('a, button').filter({ hasText: /^(Subscribe for|Start free|Buy for)/ }).first().click(); await expect(p).toHaveURL(/\/checkout/); await p.getByLabel('State').selectOption('NY'); const pay = p.getByRole('button', { name: /^(Pay \$|Start free|Get it for)/ }); await expect(pay).toBeEnabled(); const label = await pay.textContent(); await pay.click(); if (label!.startsWith('Pay')) { await expect(p).toHaveURL(/\/pay\//); await p.getByRole('button', { name: /^Pay \$/ }).click(); }
  await p.getByRole('link', { name: /Set up|Open agent/ }).first().click(); await expect(p).toHaveURL(new RegExp(`^${WORK}/work/[0-9a-f-]+`)); await expect(p.getByRole('heading', { name: 'Connect Inbox Brief to your apps' })).toBeVisible(); const at = p.url();
  await p.getByRole('button', { name: /Practice workspace/ }).first().click(); await p.getByRole('dialog').getByRole('button', { name: 'Use practice data' }).click(); await p.getByRole('button', { name: 'Start working' }).click(); await p.getByLabel('Task for Inbox Brief').fill('What is important today?'); await p.getByRole('button', { name: 'Send', exact: true }).click(); await expect(p.getByRole('article')).toContainText('Email: 5 messages', { timeout: 30_000 });
  // The access key ends; the workspace gets a new one by itself, and the session stays whole.
  await p.context().clearCookies({ name: 'agt_all_at' }); await p.reload(); await expect(p.getByLabel('Task for Inbox Brief')).toBeVisible(); await p.goto(WORK); await expect(p).toHaveURL(at.split('?')[0]!);
  await p.getByRole('link', { name: 'Connectors', exact: true }).click(); await expect(p).toHaveURL(`${WORK}/work/connections`); await expect.poll(() => p.locator('img[src="/logos/slack.svg"]').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await p.getByRole('link', { name: 'Find an agent' }).click(); await expect(p).toHaveURL(`${WEB}/explore`); await p.goto(`${WEB}/work/connections?find=1`); await expect(p).toHaveURL(`${WORK}/work/connections?find=1`); await p.goto(`${WORK}/orders`); await expect(p).toHaveURL(`${WEB}/orders`); await expect(p.getByRole('row').filter({ hasText: 'Inbox Brief' })).toHaveCount(1);
  expect(wrong.filter((x) => !/401/.test(x))).toEqual([]);
  await p.evaluate(() => fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'x-agentut-csrf': '1' }, body: '{"audience":"app"}' })); await p.goto(at); await expect(p).toHaveURL(new RegExp(`^${WEB}/sign-in\\?next=%2Fwork%2F`)); await p.context().close();
});
test('the question about cookies is asked once for both addresses', async ({ browser }) => {
  const c = await browser.newContext(); const p = await c.newPage(); await p.goto(WEB); await p.getByRole('button', { name: 'Reject' }).click(); await p.goto(`${WORK}/api/health`); await expect.poll(async () => (await c.cookies(WORK)).some((x) => x.name === 'agentut_consent')).toBe(true); await c.close();
});
