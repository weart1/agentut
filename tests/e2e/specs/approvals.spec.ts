import { expect, test } from '@playwright/test';
import { call, saved } from '../lib';

test('approve and decline are equal, and only the shown text is sent', async ({ browser }) => {
  const p = await (await saved(browser, 'maya')).newPage(); const { items } = await call(p, 'GET', '/v1/approvals?status=pending'); expect(items.length).toBeGreaterThan(0); await p.goto(`/approvals/${items[0].id}`); await expect(p.getByRole('heading', { name: 'Look at the action' })).toBeVisible(); const yes = p.getByRole('button', { name: 'Approve', exact: true }); const no = p.getByRole('button', { name: 'Decline', exact: true }); const [a, b] = [await yes.boundingBox(), await no.boundingBox()]; expect([Math.round(a!.width), Math.round(a!.height)]).toEqual([Math.round(b!.width), Math.round(b!.height)]);
  const look = (l: typeof yes) => l.evaluate((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.color, s.borderColor, s.fontWeight]; }); expect(await look(yes)).toEqual(await look(no)); expect(await p.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
  await no.click(); await p.getByLabel('Why not?').fill('Not this week'); await p.getByRole('button', { name: 'Decline', exact: true }).click(); await expect(p.getByText('Declined. The agent won’t do it')).toBeVisible(); await expect(p.getByText('Reason: Not this week')).toBeVisible();
});
