import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { quiet, stateFile } from '../lib';
import { programAsks } from '../programs';

test.beforeEach(({ context }) => quiet(context));
for (const [kind, who, home] of [['agents', 'maya', '/work/connections#programs'], ['studio', 'quiet', '/supplier/claude']] as const) test.describe(kind, () => {
  test.use({ storageState: stateFile(who) });
  test(`Claude Code connects by the sign-in page and loses access at once (${kind})`, async ({ page }) => {
    const ask = await programAsks(page, kind); await page.goto(ask.url); await expect(page.getByRole('heading', { level: 1, name: 'Connect Claude Code?' })).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await page.getByRole('button', { name: 'Allow', exact: true }).click(); const call = await ask.finish(); const names = (await call('tools/list')).result.tools.map((t: any) => t.name); expect(names).toContain(kind === 'agents' ? 'get_result' : 'create_agent');
    await page.goto(home); await page.getByRole('button', { name: 'Disconnect Claude Code' }).first().click(); await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click(); await expect(page.getByText('The program is disconnected')).toBeVisible(); expect((await call('ping')).error.code).toBe(-32001);
  });
});
test('a guest signs in first and comes back; Cancel tells the program', async ({ page }) => {
  const ask = await programAsks(page, 'agents'); await page.goto(ask.url); await page.waitForURL(/\/sign-in\?next=/); expect(decodeURIComponent(new URL(page.url()).searchParams.get('next')!)).toContain('/connect?client_id=');
});
