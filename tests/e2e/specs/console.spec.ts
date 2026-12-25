import { expect, test, type Browser, type Page } from '@playwright/test';
import { ADMIN, call, demo, fresh, open, saved } from '../lib';

const staff = async (b: Browser, name: string) => (await saved(b, name, { base: ADMIN })).newPage();
/** Fills the reason, presses the button and passes the check of the person if it is asked. */
async function confirm(p: Page, button: string | RegExp, reason?: string) {
  const d = p.getByRole('dialog').last(); if (reason) await d.getByLabel(/Reason/).last().fill(reason); await d.getByRole('button', { name: button }).click(); const again = p.getByRole('dialog', { name: 'Confirm it’s you' });
  await Promise.race([again.waitFor({ timeout: 4000 }).catch(() => null), d.waitFor({ state: 'hidden', timeout: 10_000 })]); if (await again.isVisible().catch(() => false)) { const hint = await again.getByText(/\d{6}/).first().textContent().catch(() => null); if (hint) await again.getByLabel(/code/i).fill(hint.match(/\d{6}/)![0]); await again.getByRole('button', { name: /Confirm|Continue/ }).click(); await again.waitFor({ state: 'hidden' }); }
}

test('a large discount works only after another administrator agrees', async ({ browser }) => {
  const owner = await open(browser, fresh()); const company = `Test Company ${Date.now()}`; await call(owner, 'POST', '/v1/orgs', { name: company, country: 'US', state: 'NY', size: 'small', industry: 'retail' });
  const a = await staff(browser, 'admin'); await a.goto('/companies'); await a.getByRole('link', { name: company }).first().click(); await a.getByRole('button', { name: 'Change terms' }).click(); const percent = 15 + Math.floor(Math.random() * 30); const reason = `Contract for two years, ${Date.now()}`; await a.getByRole('dialog').getByLabel('Discount, %').fill(String(percent)); await confirm(a, 'Save', reason);
  await expect(a.getByText(/Sent to a second person/)).toBeVisible(); await a.goto('/requests'); const mine = a.getByRole('listitem').filter({ hasText: reason }); await expect(mine).toBeVisible(); await expect(mine.getByRole('button', { name: 'Agree' })).toHaveCount(0);
  const b = await staff(browser, 'admin2'); await b.goto('/requests'); await b.getByRole('listitem').filter({ hasText: reason }).getByRole('button', { name: 'Agree' }).click(); await confirm(b, 'Agree'); await expect(b.getByText('You agreed. The action is done')).toBeVisible();
  await a.goto('/companies'); await expect(a.getByRole('row').filter({ hasText: company })).toContainText(`${percent}%`);
});

test('a report about a page is decided with a rule and a reason', async ({ browser }) => {
  const guest = await open(browser, null); const { items } = await call(guest, 'GET', '/v1/agents?limit=1'); const detail = `The name copies another product, ${Date.now()}`; await call(guest, 'POST', '/v1/reports', { target_type: 'agent', target_id: items[0].id, reason: 'other', detail, email: 'person@demo.agentut.example', good_faith: true });
  const m = await staff(browser, 'moderator'); await m.goto('/content'); const card = m.getByRole('listitem').filter({ hasText: detail }); await card.getByRole('button', { name: 'Keep' }).click(); await confirm(m, 'Keep', 'The name is a common word and is used by many products'); await expect(m.getByText('The decision is sent')).toBeVisible(); await expect(card).toHaveCount(0);
  await m.getByRole('button', { name: 'Decided' }).click(); await expect(m.getByRole('listitem').filter({ hasText: detail })).toContainText('No rule is broken');
});

test('the author appeals a decision, and only another employee can answer', async ({ browser }) => {
  const guest = await open(browser, null); const agent = await call(guest, 'GET', '/v1/agents/daybreak'); const detail = `The picture is of another agent, ${Date.now()}`; await call(guest, 'POST', '/v1/reports', { target_type: 'agent', target_id: agent.id, reason: 'misleading', detail, email: 'person@demo.agentut.example', good_faith: true }); const reason = `The picture shows a screen that the agent does not have, ${Date.now()}`;
  const m = await staff(browser, 'moderator'); await m.goto('/content'); await m.getByRole('listitem').filter({ hasText: detail }).getByRole('button', { name: 'Warn' }).click(); await confirm(m, 'Warn', reason); await expect(m.getByText('The decision is sent')).toBeVisible();
  const s = await (await saved(browser, 'quiet')).newPage(); await s.goto('/app/notifications'); await s.getByRole('listitem').filter({ hasText: reason }).getByRole('link').click(); await expect(s.getByRole('heading', { name: 'Appeal a decision' })).toBeVisible(); await expect(s.getByText(reason)).toBeVisible(); const words = `The screen is in version 1.0 under Settings, ${Date.now()}`; await s.getByLabel('Why is the decision wrong?').fill(words); await s.getByRole('button', { name: 'Send appeal' }).click(); await expect(s.getByText(words)).toBeVisible();
  const row = (p: Page) => p.getByRole('row').filter({ hasText: 'Daybreak' }).filter({ hasText: 'Removed content' }).first(); await m.goto('/appeals'); await expect(row(m)).toContainText('You'); await row(m).getByRole('link').first().click(); await expect(m.getByText('Another employee has to answer this appeal')).toBeVisible(); await expect(m.getByRole('button', { name: 'Keep the decision' })).toHaveCount(0);
  const n = await staff(browser, 'moderator2'); await n.goto('/appeals'); await row(n).getByRole('link').first().click(); await expect(n.getByText(words)).toBeVisible(); await n.getByRole('button', { name: 'Take it back' }).click(); await confirm(n, 'Take it back', 'The screen is really in the settings of this version'); await expect(n.getByText('The first decision is taken back')).toBeVisible();
  await s.reload(); await expect(s.getByText('The screen is really in the settings of this version').first()).toBeVisible();
});

test('a card of a person opens only with the number of a request, and the log keeps it', async ({ browser }) => {
  const s = await staff(browser, 'support'); await s.goto('/users'); await s.getByLabel(/Email, number/).fill(demo('maya')); await s.getByRole('button', { name: 'Find' }).click(); await s.getByRole('row').filter({ hasText: 'Maya' }).first().click(); const d = s.getByRole('dialog'); await d.getByLabel(/Number of the request|request/i).first().fill('CASE-5002'); await d.getByRole('button', { name: 'Open' }).click();
  await expect(s.getByRole('heading', { name: 'Maya Collins' })).toBeVisible(); await s.getByRole('tab', { name: /Tasks/ }).click(); await expect(s.getByText('Plan my day')).toHaveCount(0);
  const a = await staff(browser, 'auditor'); await a.goto('/audit'); await a.getByLabel('Request', { exact: true }).fill('CASE-5002'); await a.getByRole('button', { name: 'Search' }).click(); await expect(a.getByRole('row').filter({ hasText: 'Rosa Kim' }).first()).toBeVisible(); await a.getByRole('button', { name: 'Check the chain' }).click(); await expect(a.getByText(/entries are in order/)).toBeVisible();
});

test('each role sees only its own sections', async ({ browser }) => {
  const p = await staff(browser, 'editor'); await p.goto('/'); const menu = p.getByRole('navigation').first(); await expect(menu.getByRole('link', { name: 'Storefront' })).toBeVisible(); for (const x of ['Payouts and checks', 'Users', 'Security center']) await expect(menu.getByRole('link', { name: x })).toHaveCount(0); await p.goto('/payouts'); await expect(p.getByRole('heading', { name: 'Payouts and checks' })).toHaveCount(0);
});
