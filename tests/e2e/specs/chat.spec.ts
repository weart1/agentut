import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { call, fresh, open, saved } from '../lib';

/** Two people in two browsers: CHAT-1, 2, 3, 5, 6, 7, 10 and 11. */
const write = async (p: Page, text: string) => { await p.getByRole('textbox', { name: 'Message', exact: true }).fill(text); await p.keyboard.press('Enter'); };
const log = (p: Page) => p.getByRole('log');
async function pair(browser: Parameters<typeof open>[0], first: string) {
  const buyer = await open(browser, fresh()); const seller = await (await saved(browser, 'quiet')).newPage(); const me = await call(seller, 'GET', '/v1/supplier/agents'); const slug = me.items.find((a: any) => a.status === 'selling').slug; const agent = await call(buyer, 'GET', `/v1/agents/${slug}`);
  await buyer.goto(`/messages?agent=${agent.id}`); await buyer.getByRole('textbox').last().fill(first); await buyer.getByRole('button', { name: 'Send' }).click(); await expect(buyer).toHaveURL(/\/messages\/[0-9a-f-]{36}/); const id = buyer.url().split('/').pop()!; await seller.goto(`/supplier/messages/${id}`); await expect(log(seller).getByText(first)).toBeVisible(); return { buyer, seller, id };
}
test('messages arrive without a refresh and survive a lost connection', async ({ browser }) => {
  const { buyer, seller } = await pair(browser, 'Does it read a shared mailbox?'); await write(seller, 'Yes, up to three mailboxes'); await expect(log(buyer).getByText('Yes, up to three mailboxes')).toBeVisible({ timeout: 3000 }); await expect(log(seller).getByText('Read', { exact: true })).toBeVisible();
  await buyer.context().setOffline(true); await write(buyer, 'First from the train'); await write(buyer, 'Second from the train'); await expect(buyer.getByText('We’ll send this when you’re back online').first()).toBeVisible(); await write(seller, 'Written while you were away'); await buyer.context().setOffline(false);
  for (const p of [buyer, seller]) for (const t of ['First from the train', 'Second from the train', 'Written while you were away']) await expect(log(p).getByText(t, { exact: true })).toHaveCount(1, { timeout: 15_000 });
  const order = async (p: Page) => { const t = (await log(p).textContent())!; return ['First from the train', 'Second from the train'].map((x) => t.indexOf(x)); }; for (const p of [buyer, seller]) { const [a, b] = await order(p); expect(a).toBeLessThan(b!); }
});
test('a secret stops sending, a payment outside is warned about, a program is not delivered', async ({ browser }) => {
  const { buyer, seller } = await pair(browser, 'Hello, I have a question about the setup'); const box = buyer.getByRole('textbox', { name: 'Message', exact: true }); await box.fill('My card is 4242 4242 4242 4242'); await expect(buyer.getByText(/This looks like/)).toBeVisible(); await expect(buyer.getByRole('button', { name: 'Send', exact: true })).toBeDisabled(); await box.press('Enter'); await expect(log(buyer).getByText('4242')).toHaveCount(0);
  await seller.getByRole('textbox', { name: 'Message', exact: true }).fill('Pay me directly by PayPal, it is cheaper'); await expect(seller.getByText(/Payments outside Agentut have no protection/)).toBeVisible(); await seller.keyboard.press('Enter'); await expect(log(buyer).getByText(/Don’t pay outside Agentut/)).toBeVisible();
  const file = buyer.locator('input[type=file]'); await box.fill(''); await file.setInputFiles({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ\x90\x00\x03\x00\x00\x00This program cannot be run in DOS mode', 'latin1') }); await expect(buyer.getByText(/report.pdf: File not sent: it may be harmful/)).toBeVisible();
  await file.setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Three mailboxes, two people') }); await expect(buyer.getByRole('button', { name: 'Remove notes.txt' })).toBeVisible(); await box.fill('The notes are here'); await box.press('Enter'); await expect(log(seller).getByText('notes.txt')).toBeVisible();
});
test('a conversation of other people doesn’t open', async ({ browser }) => {
  const { id } = await pair(browser, 'A private question about my contracts'); const other = await open(browser, fresh()); await other.goto(`/messages/${id}`); await expect(other.getByRole('alert').filter({ hasText: /.+/ })).toBeVisible(); await expect(other.getByText('A private question')).toHaveCount(0); await other.goto('/messages'); await other.getByLabel('Search in messages').fill('contracts'); await expect(other.getByText('Nothing found')).toBeVisible();
});
test('an offer for custom work is accepted once and paid through the platform', async ({ browser }) => {
  const { buyer, seller } = await pair(browser, 'Could you add our price list to it?'); await seller.getByRole('button', { name: 'Send offer' }).click(); const d = seller.getByRole('dialog'); await d.getByLabel('Title').fill('Add the price list'); await d.getByLabel('What you will do').fill('Load the price list and check ten answers'); await d.getByLabel('Sum').fill('120'); await d.getByLabel(/^Days/).fill('5'); await d.getByRole('button', { name: 'Send offer' }).click(); await expect(seller.getByText('The offer is sent')).toBeVisible();
  await expect(log(buyer).getByText('Add the price list')).toBeVisible(); await expect(log(buyer).getByText(/\$120/).first()).toBeVisible(); await log(buyer).getByRole('button', { name: /^Accept/ }).dblclick(); await expect(buyer).toHaveURL(/\/(checkout|pay|orders|projects)/); const { items } = await call(buyer, 'GET', '/v1/orders'); expect(items.filter((o: any) => o.total_cents >= 12_000).length).toBeLessThanOrEqual(1);
});
test('a whole conversation works with the keyboard and a screen reader hears new messages (CHAT-11)', async ({ browser }) => {
  const { buyer, seller, id } = await pair(browser, 'Can I write without a mouse?'); await buyer.goto('/messages'); const to = async (what: () => Promise<boolean>, key = 'Tab') => { for (let n = 0; n < 60; n++) { if (await what()) return; await buyer.keyboard.press(key); } throw new Error('The keyboard does not reach it'); };
  await to(() => buyer.evaluate((x) => (document.activeElement as HTMLAnchorElement | null)?.href?.endsWith(x) ?? false, id)); await buyer.keyboard.press('Enter'); await expect(buyer).toHaveURL(new RegExp(id)); await to(() => buyer.evaluate(() => document.activeElement?.tagName === 'TEXTAREA')); await buyer.keyboard.type('Written with the keyboard'); await buyer.keyboard.press('Enter'); await expect(log(seller).getByText('Written with the keyboard')).toBeVisible();
  await buyer.keyboard.type('Two'); await buyer.keyboard.press('Shift+Enter'); await buyer.keyboard.type('lines'); await expect(buyer.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('Two\nlines'); await write(seller, 'I hear you'); await expect(log(buyer).getByText('I hear you')).toBeVisible(); /* the role "log" is read aloud politely by itself */
  const bad = (await new AxeBuilder({ page: buyer }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()).violations; expect(bad.map((v) => v.id)).toEqual([]);
});
