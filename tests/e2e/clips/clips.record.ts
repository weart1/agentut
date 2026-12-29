import { expect, test, type Page } from '@playwright/test';
import { call, fresh, stateFile } from '../lib';
import { studio, type Film, type Size } from './film';
import { programAsks } from '../programs';

/** `npx playwright test --project=clips` films the short lessons again after a change of the screens. */
test.describe.configure({ retries: 0 });
const lesson = (id: string, title: string, who: 'new' | 'maya' | 'quiet' | 'company', scene: (f: Film, p: Page) => Promise<void>) => { for (const size of ['wide', 'tall'] as Size[]) test(`${id} ${size}`, async ({ browser }) => {
  test.setTimeout(150_000); const f = await studio(browser, size, fresh(), who === 'new' ? undefined : stateFile(who)); f.page.setDefaultTimeout(15_000); if (who === 'new') await call(f.page, 'PATCH', '/v1/me', { name: 'Sam Rivera' }); await scene(f, f.page); await f.end(id, title); await f.page.context().close();
}); };
const buy = async (p: Page, slug: string) => { await p.goto(`/agents/${slug}`); await p.locator('a:visible, button:visible').filter({ hasText: /^(Subscribe for|Buy for)/ }).first().click(); await p.waitForURL(/checkout/); await p.getByLabel('State').selectOption('NY'); const pay = p.getByRole('button', { name: /^(Pay \$|Start free|Get it for)/ }); await expect(pay).toBeEnabled(); const t = await pay.textContent(); await pay.click(); if (t!.startsWith('Pay')) { await p.waitForURL(/\/pay\//); await p.getByRole('button', { name: /^Pay \$/ }).click(); } await p.getByRole('link', { name: /Set up|Open agent/ }).first().click({ timeout: 30_000 }); await p.waitForURL(/\/work\//); return p.url().match(/work\/([0-9a-f-]{36})/)![1]!; };
const ready = async (p: Page, id: string) => { const x = await call(p, 'GET', `/v1/installations/${id}`); const { connection } = await call(p, 'POST', '/v1/connections', { provider: 'practice' }); await call(p, 'PUT', `/v1/installations/${id}/grants`, { grants: x.grants.map((g: any) => ({ scope: g.scope, allow: true, connection_id: connection.id })) }); await call(p, 'POST', `/v1/installations/${id}/ready`); };

lesson('buy', 'Choose an agent and pay', 'new', async (f, p) => {
  await p.goto('/agents/inbox-brief'); const go = p.locator('a:visible, button:visible').filter({ hasText: /^(Subscribe for|Buy for)/ }); await go.first().waitFor(); await f.start(); f.say('Open the page of an agent'); f.poster(); await f.hold(1300);
  f.say('Look at what it can access'); await f.show(p.getByRole('heading', { name: /What it can access/i }), 'start'); await f.hold(1900);
  f.say('Press the button with the price'); await f.show(p.getByRole('heading', { level: 1 })); const pay = p.getByRole('button', { name: /^(Pay \$|Start free|Get it for)/ }); await f.click(go, pay);
  f.say('Check the sum and the date of the next charge'); await f.choose(p.getByLabel('State'), 'NY'); await f.move(pay); const text = await pay.textContent();
  f.say('Confirm'); if (text!.startsWith('Pay')) { const last = p.getByRole('button', { name: /^Pay \$/ }); await f.click(pay); await f.cut(async () => { await p.waitForURL(/\/pay\//); await last.waitFor(); }); await f.click(last, p.getByRole('link', { name: /Set up|Open agent/ })); } else await f.click(pay, p.getByRole('link', { name: /Set up|Open agent/ }));
  f.say('Go on to set it up'); await f.click(p.getByRole('link', { name: /Set up|Open agent/ }), p.getByRole('heading', { name: /^Connect / }));
});
lesson('connect', 'Connect an agent to your apps', 'new', async (f, p) => {
  await buy(p, 'inbox-brief'); await p.getByLabel('What should Inbox Brief do?').waitFor(); await f.start(); f.say('Tell the helper what you want'); f.poster(); await f.hold(700); await f.type(p.getByLabel('What should Inbox Brief do?'), 'Every morning show me letters in Gmail that need an answer'); const log = p.getByRole('log', { name: 'Talk with the setup helper' });
  await f.click(p.getByRole('button', { name: 'Ask the helper' }), log.getByRole('listitem')); f.say('It suggests what to connect'); await f.show(log.getByRole('listitem').first()); await f.hold(1800);
  const own = p.getByRole('button', { name: /Practice workspace/ }).first(); f.say('Choose your service. You sign in on its own page, we never see the password'); await f.click(p.getByRole('button', { name: /^Google/ })); await f.hold(2300); await f.click(p.getByRole('dialog').getByRole('button', { name: 'Cancel' }));
  f.say('Only want to try? Take practice data'); await f.click(own); const yes = p.getByRole('dialog').getByRole('button', { name: 'Use practice data' }); f.say('See what the agent may do and confirm'); await f.hold(1200); await f.click(yes); await f.cut(() => expect(p.getByRole('button', { name: 'Start working' })).toBeEnabled());
  f.say('Press Start working'); await f.click(p.getByRole('button', { name: 'Start working' }), p.getByLabel('Task for Inbox Brief'));
});
lesson('chat', 'Give the agent a task', 'new', async (f, p) => {
  const id = await buy(p, 'inbox-brief'); await ready(p, id); await p.goto(`/work/${id}`); const box = p.getByLabel('Task for Inbox Brief'); await box.waitFor(); await f.start(); f.say('Write the task in your own words'); f.poster(); await f.hold(600); await f.type(box, 'What is important today?');
  f.say('Send it'); await f.click(p.getByRole('button', { name: 'Send', exact: true }), p.getByRole('article').getByText(/messages/)); f.say('Read the answer. The steps of the agent are folded above it'); await f.hold(2600);
  f.say('Ask more in the same chat when you need to'); await f.move(box); await f.hold(1300);
});
lesson('approve', 'Approve or decline an action', 'maya', async (f, p) => {
  await p.goto('/approvals'); const { items } = await call(p, 'GET', '/v1/approvals?status=pending'); const open = p.locator(`a[href*="${items[f.size === 'wide' ? 0 : 1].id}"]:visible`); await open.first().waitFor(); await f.start(); f.say('Open Approvals: the agent waits for you here'); await f.hold(1200);
  await f.click(open, p.getByRole('heading', { name: 'Look at the action' })); f.say('Read exactly what it wants to do'); f.poster(); await f.hold(2300); const yes = p.getByRole('button', { name: 'Approve', exact: true }); f.say('Press Approve or Decline. Nothing happens without your answer'); await f.move(p.getByRole('button', { name: 'Decline', exact: true })); await f.hold(500); await f.click(yes); await f.hold(1500);
});
lesson('stop', 'Pause an agent or take back access', 'new', async (f, p) => {
  const id = await buy(p, 'inbox-brief'); await ready(p, id); await p.goto('/app/agents'); const pause = p.getByRole('button', { name: 'Pause', exact: true }); await pause.waitFor(); await f.start(); f.say('Open My agents'); f.poster(); await f.hold(1100); f.say('Press Pause. The agent stops within a minute'); await f.click(pause, p.getByRole('button', { name: 'Turn on' })); await f.hold(700);
  f.say('To take back access, open Access'); await f.cut(async () => { await p.goto('/access'); await p.getByRole('heading', { level: 1, name: 'Access' }).waitFor(); }); await f.hold(1300); f.say('Press Revoke next to the right you want back'); await f.click(p.getByRole('main').locator('button').filter({ hasText: /^Revoke$/ })); await f.hold(700); await f.click(p.getByRole('dialog').getByRole('button', { name: 'Revoke', exact: true })); await f.hold(900);
});
lesson('schedule', 'Let the agent start by itself', 'new', async (f, p) => {
  const id = await buy(p, 'inbox-brief'); await ready(p, id); await p.goto('/schedules'); const add = p.getByRole('main').getByRole('button', { name: 'New schedule' }); await add.first().waitFor(); await f.start(); f.say('Open Schedules and press New schedule'); await f.hold(900); await f.click(add); const d = p.getByRole('dialog'); f.say('Choose the agent'); await f.choose(d.getByLabel('Agent'), { label: 'Inbox Brief' }); await f.hold(400);
  f.say('Write the task'); await f.type(d.getByRole('textbox').first(), 'What is important today?'); f.poster(); f.say('Set the day and the time, then save'); await f.hold(900); await f.click(d.locator('button[type=submit]')); await f.hold(1500);
});
lesson('refund', 'Cancel a subscription', 'new', async (f, p) => {
  await buy(p, 'inbox-brief'); await p.goto('/subscriptions'); const end = p.getByRole('main').getByRole('button', { name: /^Cancel/ }); await end.first().waitFor(); await f.start(); f.say('Open Subscriptions'); f.poster(); await f.hold(1300); f.say('Press Cancel'); await f.click(end); f.say('See until when the agent works, and confirm'); await f.hold(1600); await f.click(p.getByRole('dialog').getByRole('button', { name: 'Cancel subscription' })); f.say('No more charges. You can change your mind here'); await f.hold(1500);
});
lesson('api', 'Connect your own program', 'new', async (f, p) => {
  const id = await buy(p, 'inbox-brief'); await ready(p, id); await p.goto(`/work/${id}?panel=apps`); const add = p.getByRole('button', { name: 'Connect an API' }); await add.waitFor(); await f.start(); f.say('In the apps of the agent find Any other app'); await f.move(add); await f.hold(500); f.say('Press Connect an API'); await f.click(add); const d = p.getByRole('dialog'); f.say('The hint tells where to take the address and the key'); f.poster(); await f.hold(2200);
  f.say('Paste the address of the API'); await f.type(d.getByLabel(/Address of the API/), 'https://api.example.com/v1'); f.say('Paste the key. We keep it encrypted'); await f.type(d.getByLabel(/^Key/), 'example-key-123'); f.say('Press Connect'); await f.move(d.getByRole('button', { name: 'Connect', exact: true })); await f.hold(700);
});
lesson('program', 'Call your agent from another program', 'maya', async (f, p) => {
  const { items } = await call(p, 'GET', '/v1/installations'); await p.goto(`/work/connections?agent=${items.find((x: any) => x.name === 'Inbox Brief').id}`); const make = p.getByRole('button', { name: 'Create a key' }); await make.first().waitFor(); await f.start(); f.say('In Connectors find Your agents in other programs'); await f.move(make); await f.hold(700); f.say('Press Create a key'); await f.click(make); const d = p.getByRole('dialog');
  f.say('Name the program and choose the agents'); await f.type(d.getByLabel('Program'), f.size === 'wide' ? 'Code editor' : 'My assistant'); f.poster(); await f.hold(700); await f.click(d.getByRole('button', { name: 'Create' }), p.getByRole('heading', { name: 'Copy it now' })); f.say('Copy the address and the key to that program. The key is shown once'); await f.hold(2200);
});
lesson('claude', 'Connect Claude Code to your supplier account', 'quiet', async (f, p) => {
  await p.goto('/supplier/claude'); const copy = p.getByRole('main').getByRole('button', { name: 'Copy' }); await copy.first().waitFor(); await f.start(); f.say('Open Claude Code in the menu and copy the first command into the terminal'); await f.click(copy); await f.hold(900); f.say('The second command opens the browser'); await f.click(copy.nth(1)); await f.hold(700);
  const ask = await programAsks(p, 'studio'); const yes = p.getByRole('button', { name: 'Allow', exact: true }); await f.cut(async () => { await p.goto(ask.url); await yes.waitFor(); }); f.say('Look at what it may and may not do'); f.poster(); await f.hold(2200); f.say('Press Allow and go back to the terminal'); await f.click(yes); await f.cut(async () => { await ask.finish(); await p.goto('/supplier/claude'); await p.getByText('Connected programs').waitFor(); });
  f.say('The program is in the list. You can disconnect it here'); await f.move(p.getByRole('button', { name: /^Disconnect/ })); await f.hold(1500);
});
lesson('claude-buyer', 'Use your agents in Claude Code', 'maya', async (f, p) => {
  await p.goto('/work/connections#programs'); const block = p.locator('#programs'); const copy = block.getByRole('button', { name: 'Copy' }); await copy.first().waitFor(); await f.start(); f.say('In Connectors copy the first command into the terminal'); await f.click(copy); await f.hold(900); f.say('The second command opens the browser'); await f.click(copy.nth(1)); await f.hold(700);
  const ask = await programAsks(p, 'agents'); const yes = p.getByRole('button', { name: 'Allow', exact: true }); await f.cut(async () => { await p.goto(ask.url); await yes.waitFor(); }); f.say('Choose the agents Claude Code may use'); f.poster(); const one = p.getByRole('checkbox').first(); await f.click(one); await f.click(one); await f.hold(700); f.say('Press Allow and go back to the terminal'); await f.click(yes); await f.cut(async () => { await ask.finish(); await p.goto('/work/connections#programs'); await p.getByRole('button', { name: /^Disconnect/ }).first().waitFor(); });
  f.say('Ask Claude Code to give your agent a task. Disconnect it here at any time'); await f.move(p.getByRole('button', { name: /^Disconnect/ })); await f.hold(1600);
});
lesson('sell', 'Make your first agent', 'quiet', async (f, p) => {
  await p.goto('/supplier/agents/new'); const name = p.getByRole('textbox', { name: /^Name/ }); await name.waitFor(); await f.start(); f.say('Name the agent and create a draft'); await f.type(name, `Label ${['Maker', 'Friend', 'Studio', 'Helper', 'Writer', 'Coach', 'Desk', 'Guide', 'Partner', 'Expert'][Math.floor(Math.random() * 10)]} ${fresh().replace(/\D/g, '').slice(-2)}`); await f.click(p.getByRole('button', { name: 'Create draft' }), p.getByText('Step 1 of 10')); f.say('Choose the area and go on'); await f.choose(p.getByLabel('Area'), { index: 1 }); const next = p.getByRole('button', { name: 'Continue', exact: true });
  await f.cut(() => expect(p.getByText('Draft saved')).toBeVisible()); await f.click(next, p.getByText('Step 2 of 10')); f.say('Write in plain words what it does'); await p.getByRole('textbox', { name: /Instructions/ }).fill(''); await f.type(p.getByRole('textbox', { name: /Instructions/ }), 'You help to choose short labels for boxes and folders. Answer with three options.'); f.poster(); await f.cut(() => expect(p.getByText('Draft saved')).toBeVisible());
  f.say('Next come access, tests and the price. Then send it to our check'); await f.click(next, p.getByText('Step 3 of 10')); await f.hold(1500);
});
lesson('limits', 'Set a limit of spending', 'company', async (f, p) => {
  await p.goto('/company/spend'); const set = p.getByRole('button', { name: 'Set limit' }); await set.first().waitFor(); await f.start(); f.say('Open Spending in the company'); f.poster(); await f.hold(1300); f.say('Press Set limit next to a department, an agent or a person'); await f.click(set); const d = p.getByRole('dialog'); f.say('Enter the sum for a month and save'); const sum = d.getByRole('textbox').or(d.getByRole('spinbutton')); await sum.first().fill(''); await f.type(sum, '500'); await f.click(d.getByRole('button', { name: 'Save limit' })); f.say('At the limit purchases and paid tasks stop'); await f.hold(1600);
});

