import { expect, test } from '@playwright/test';
import { call, fresh, open, quiet, saved } from '../lib';

test('a new person signs up, buys an agent, sets it up and gets the first result', async ({ page, context }) => {
  test.setTimeout(120_000); await quiet(context); const email = fresh();
  await page.goto('/sign-up'); await page.getByLabel('Email').fill(email); await page.getByLabel('I am 18 or older').check(); await page.getByRole('button', { name: 'Continue with email' }).click();
  const hint = await page.getByText(/Development code: \d{6}/).textContent(); await page.getByLabel('Code from the email').fill(hint!.match(/\d{6}/)![0]); await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What do you want to hand off?' })).toBeVisible(); await page.getByRole('button', { name: /mail|calendar|email/i }).first().click(); await page.getByRole('button', { name: 'Next', exact: true }).click(); await page.getByLabel(/Your name/).fill('Robin Vale'); await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Start with one of these|You are ready/ })).toBeVisible();
  await page.goto('/agents/inbox-brief'); await expect(page.getByRole('heading', { name: /What it can access/i })).toBeVisible(); await page.locator('a, button').filter({ hasText: /^(Subscribe for|Start free|Buy for)/ }).first().click();
  await expect(page).toHaveURL(/\/checkout/); const pay = page.getByRole('button', { name: /^(Pay \$|Start free|Get it for)/ }); await page.getByLabel('State').selectOption('NY'); await expect(pay).toBeEnabled(); const label = await pay.textContent(); await pay.dblclick();
  if (label!.startsWith('Pay')) { await expect(page).toHaveURL(/\/pay\//); await page.getByRole('button', { name: /^Pay \$/ }).click(); }
  await expect(page.getByRole('link', { name: /Set up|Open agent/ }).first()).toBeVisible({ timeout: 20_000 }); await page.getByRole('link', { name: /Set up|Open agent/ }).first().click();
  await expect(page.getByRole('heading', { name: /What .+ may do/ })).toBeVisible(); await page.getByRole('button', { name: 'Allow selected' }).click(); await expect(page.getByRole('heading', { name: 'Connect services' })).toBeVisible();
  await page.getByRole('button', { name: /Practice/ }).first().click(); const dialog = page.getByRole('dialog'); if (await dialog.isVisible().catch(() => false)) await dialog.getByRole('button', { name: /Connect|Allow|Use/ }).first().click();
  const next = page.getByRole('button', { name: 'Continue', exact: true }); await expect(next).toBeEnabled(); await next.click(); await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.getByLabel('First task').fill('What is important today?'); await page.getByRole('button', { name: 'Run now' }).click(); await expect(page.getByRole('heading', { name: 'Your agent did its first task' })).toBeVisible({ timeout: 30_000 });
  // One purchase in the list, although the button was pressed twice (PAY-1).
  await page.goto('/orders'); await expect(page.getByRole('row').filter({ hasText: 'Inbox Brief' })).toHaveCount(1);
});

test('a purchase made in one place opens on another device within ten seconds (APP-1)', async ({ browser }) => {
  const email = fresh(); const a = await open(browser, email); const b = await open(browser, email); await b.goto('/app/agents'); await expect(b.getByRole('heading', { name: 'My agents' })).toBeVisible(); const { items } = await call(a, 'GET', '/v1/agents?max_price=0&limit=1'); const agent = await call(a, 'GET', `/v1/agents/${items[0].slug}`);
  const at = Date.now(); const o = await call(a, 'POST', '/v1/orders', { kind: 'agent', plan_id: agent.plans[0].id, country: 'US', state: 'NY' }); expect(o.status).toBe('paid'); await expect(b.getByText(items[0].name).first()).toBeVisible({ timeout: 10_000 }); expect(Date.now() - at).toBeLessThan(10_000); await a.context().close(); await b.context().close();
});

test('an agent starts by a signal of another service, and the address is shown once (RUN-1)', async ({ browser, playwright }) => {
  const other = await playwright.request.newContext(); // another service has no cookies of this person
  const p = await (await saved(browser, 'maya')).newPage(); const task = `Read the signal ${Date.now()}`; await p.goto('/schedules'); await p.getByRole('button', { name: 'New schedule' }).click(); const d = p.getByRole('dialog'); await d.getByLabel('Agent').selectOption({ label: 'Table Keeper' }); await d.getByLabel('Task').fill(task); await d.getByLabel('When to start').selectOption({ label: 'When another service sends a signal' }); await expect(d.getByLabel('Time zone')).toHaveCount(0); await d.getByRole('button', { name: 'Save' }).click();
  const address = (await d.getByText(/\/v1\/in\//).textContent())!; await d.getByRole('button', { name: 'I saved it' }).click(); const card = p.getByRole('listitem').filter({ hasText: task }); await expect(card).toContainText('When another service sends a signal'); await expect(p.getByText('/v1/in/')).toHaveCount(0);
  const sent = await other.post(address, { data: { table: 4 }, headers: { 'idempotency-key': task } }); expect(sent.status()).toBe(202); const { run_id } = await sent.json(); const again = await other.post(address, { data: { table: 4 }, headers: { 'idempotency-key': task } }); expect((await again.json()).run_id).toBe(run_id); await p.goto(`/runs/${run_id}`); await expect(p.getByText(task).first()).toBeVisible();
  await p.goto('/schedules'); await card.getByRole('button', { name: /More for/ }).click(); await p.getByRole('menuitem', { name: 'Delete' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await expect(card).toHaveCount(0); expect((await other.post(address, { data: {} })).status()).toBe(404);
});

test('a person buys Pro, changes the card and the period, cancels and changes their mind', async ({ browser }) => {
  const p = await open(browser, fresh()); await quiet(p.context()); await p.goto('/pricing'); await p.getByRole('listitem').filter({ has: p.getByRole('heading', { name: 'Pro', exact: true }) }).getByRole('link', { name: 'Choose plan' }).click(); await p.getByLabel('State').selectOption('NY'); await p.getByRole('button', { name: /^Pay \$/ }).click(); await expect(p).toHaveURL(/\/pay\//); await p.getByRole('button', { name: /^Pay \$/ }).click(); await expect(p.getByText('The plan works now')).toBeVisible({ timeout: 20_000 });
  await p.goto('/subscriptions'); await expect(p.getByText('$9/mo')).toBeVisible(); await p.getByRole('button', { name: 'Change card' }).click(); await expect(p.getByRole('heading', { name: 'Another card' })).toBeVisible(); await p.getByLabel('Test card').fill('4242 4242 4242 4242'); await p.getByRole('button', { name: 'Save card' }).click(); await expect(p.getByText('The next payment uses the card you chose')).toBeVisible(); expect(new URL(p.url()).search).toBe('');
  await p.getByRole('button', { name: 'Change plan' }).click(); const d = p.getByRole('dialog'); await d.getByLabel(/^Yearly/).check(); await d.getByRole('button', { name: 'See what changes' }).click(); await expect(d.getByText(/After that \$90\.00 every year/)).toBeVisible(); await d.getByRole('button', { name: 'Change plan' }).click(); await expect(d).toHaveCount(0); await expect(p.getByText(/^From .+: Pro, \$90\/yr$/)).toBeVisible();
  await p.getByRole('button', { name: 'Cancel', exact: true }).click(); await d.getByRole('button', { name: 'Cancel plan' }).click(); await expect(p.getByText(/then ends\. No more charges/)).toBeVisible(); await p.getByRole('button', { name: 'Keep plan' }).click(); await expect(p.getByText(/^Next charge/)).toBeVisible(); await p.context().close();
});
