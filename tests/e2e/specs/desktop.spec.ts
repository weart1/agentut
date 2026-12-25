import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer as http, request as ask } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demo, fresh, totp } from '../lib';

/** The window of the desktop app on top of its real core. Before: `pnpm --filter @agentut/desktop build && cargo build -p agentut-preview`. */
const API = process.env.API_URL ?? 'http://localhost:4000'; const DESKTOP = fileURLToPath(new URL('../../../apps/desktop', import.meta.url)); const BIN = process.env.PREVIEW_BIN ?? join(DESKTOP, 'target/debug/agentut-preview');
type Computer = { url: string; dir: string; home: string; told: (v?: object) => Promise<{ what: string; v: any }[]>; stop: () => void };
const port = () => new Promise<number>((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
async function computer(env: Record<string, string> = {}, at?: string): Promise<Computer> {
  const dir = at ?? mkdtempSync(join(tmpdir(), 'agentut-desktop-')); const home = join(dir, 'home'); mkdirSync(home, { recursive: true }); const p = await port(); const url = `http://localhost:${p}`; const c: ChildProcess = spawn(BIN, [], { stdio: 'ignore', env: { PATH: process.env.PATH, PREVIEW_PORT: String(p), PREVIEW_DATA: dir, PREVIEW_HOME: home, PREVIEW_API: API, PREVIEW_UI: join(DESKTOP, 'ui/dist'), ...env } });
  await expect.poll(async () => (await fetch(url).catch(() => null))?.status, { timeout: 15_000 }).toBe(200);
  return { url, dir, home, told: async (v = {}) => (await fetch(`${url}/host/test`, { method: 'POST', headers: { 'x-agentut-preview': '1' }, body: JSON.stringify(v) })).json(), stop: () => { c.kill(); if (!at) rmSync(dir, { recursive: true, force: true }); } };
}
const test = base.extend<{ pc: Computer }>({ pc: async ({}, use) => { const c = await computer(); await use(c); c.stop(); } }); // eslint-disable-line no-empty-pattern

type Person = { email: string; req: (method: string, path: string, body?: unknown) => Promise<any> };
/** The browser of the same person, where they allow the app to come in. */
async function person(email: string): Promise<Person> {
  let token = ''; const req = async (method: string, path: string, body?: unknown, tries = 3): Promise<any> => { const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID(), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const b: any = await r.json().catch(() => null); if (r.status === 429 && tries) { await new Promise((ok) => setTimeout(ok, (b?.error?.details?.retry_after ?? 5) * 1000)); return req(method, path, body, tries - 1); } if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(b)}`); return b; };
  const s = await req('POST', '/v1/auth/email/start', { email, audience: 'app' }); let r = await req('POST', '/v1/auth/email/verify', { email, code: s.dev_code, audience: 'app', device: { id: randomUUID(), name: 'Browser test', platform: 'ios' }, country: 'US', timezone: 'America/New_York', adult: true }); if (r.mfa_required) r = await req('POST', '/v1/auth/mfa', { ticket: r.ticket, code: totp() }); token = r.access_token; return { email, req };
}
async function buy(who: Person, slug: string, connection?: string) {
  const a = await who.req('GET', `/v1/agents/${slug}`); const o = await who.req('POST', '/v1/orders', { kind: 'agent', plan_id: a.plans[0].id, country: 'US', state: 'NY' }); if (o.status !== 'paid') { const c = await who.req('POST', '/v1/checkout/card', { order_id: o.id }); await who.req('POST', `/v1/sandbox-pay/${new URL(c.checkout_url).pathname.split('/').pop()}`, { action: 'pay' }); }
  await expect.poll(async () => { const l = await who.req('GET', '/v1/installations'); return l.items.find((i: any) => i.slug === slug)?.id ?? ''; }, { timeout: 20_000 }).not.toBe(''); const { items } = await who.req('GET', '/v1/installations'); const i = items.find((x: any) => x.slug === slug); if (i.status === 'setup') { const x = await who.req('GET', `/v1/installations/${i.id}`); if (x.grants.length) await who.req('PUT', `/v1/installations/${i.id}/grants`, { grants: x.grants.map((g: any) => ({ scope: g.scope, allow: true, ...(connection && !g.scope.startsWith('device.') ? { connection_id: connection } : {}) })) }); await who.req('POST', `/v1/installations/${i.id}/ready`); } return i.id as string;
}
async function enter(p: Page, c: Computer, who: Person) {
  await p.goto(c.url); await p.getByRole('button', { name: 'Sign in with browser' }).click(); const code = (await p.locator('[aria-label^="Code "]').textContent())!; const told = await c.told(); expect(told.some((x) => x.what === 'browser' && String(x.v).includes(code))).toBeTruthy();
  await who.req('POST', '/v1/auth/device/decision', { code, allow: true }); await expect(p.getByText('You’re signed in')).toBeVisible({ timeout: 15_000 }); await p.getByRole('button', { name: 'Continue', exact: true }).click(); await expect(p.getByRole('navigation', { name: 'Agents and tools' })).toBeVisible();
}
/** Loose files, a copy and a file with a key that no agent may see. */
function loose(c: Computer) { const d = join(c.home, 'Downloads'); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'invoice.pdf'), 'one'); writeFileSync(join(d, 'photo.jpg'), 'a picture'); writeFileSync(join(d, 'photo copy.jpg'), 'a picture'); writeFileSync(join(d, 'table.csv'), 'a,b'); writeFileSync(join(d, '.env'), 'KEY=1'); const old = new Date(Date.now() - 9 * 86_400_000); for (const f of ['invoice.pdf', 'photo.jpg', 'photo copy.jpg', 'table.csv']) utimesSync(join(d, f), old, old); return d; }
async function openFolder(p: Page, c: Computer, d: string) { await c.told({ folder: d }); await p.getByRole('button', { name: 'Add folder' }).first().click(); const w = p.getByRole('dialog'); await expect(w.getByRole('radio', { name: /Read and write/ })).toBeChecked(); await w.getByRole('button', { name: 'Choose a folder' }).click(); await expect(w).toBeHidden(); }
const axe = async (p: Page) => { const r = await new AxeBuilder({ page: p }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([]); };

test('sign-in goes through the browser, and a code helps when the browser doesn’t open (D-01)', async ({ page: p, pc }) => {
  const who = await person(fresh()); await pc.told({ no_browser: true }); await p.goto(pc.url); await expect(p.getByRole('heading', { name: 'Agentut' })).toBeVisible(); await expect(p.getByText(/Version 1\.0\.0\. Digital Demons LLC/)).toBeVisible(); await expect(p.getByRole('switch', { name: 'Open at login' })).toBeVisible(); await expect(p.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled(); await axe(p);
  await p.getByRole('button', { name: 'Sign in with browser' }).click(); await expect(p.getByText('The browser didn’t open')).toBeVisible(); await expect(p.getByText(/\/device on any device/)).toBeVisible(); await axe(p); const code = (await p.locator('[aria-label^="Code "]').textContent())!;
  await who.req('POST', '/v1/auth/device/decision', { code, allow: false }); await expect(p.getByRole('button', { name: 'Sign in with browser' })).toBeVisible({ timeout: 15_000 }); await pc.told({ no_browser: false }); await enter(p, pc, who);
  // No key of the session is ever in the window.
  expect(await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie)).not.toMatch(/eyJ|agt_|refresh/);
});

test('an agent on the computer makes a plan, changes only what is chosen, and everything returns (D-05, D-06, D-08, APP-5, APP-7)', async ({ page: p, pc }) => {
  test.setTimeout(120_000); const who = await person(fresh()); await buy(who, 'folder-keeper'); const d = loose(pc); const before = readdirSync(d).sort(); await enter(p, pc, who);
  await p.getByRole('link', { name: 'Folder Keeper' }).first().click(); await expect(p.getByRole('complementary', { name: 'Access and usage' }).getByText('Closed for this agent', { exact: false })).toBeVisible();
  // Without a folder the task waits and asks for it.
  await p.getByLabel('Task for Folder Keeper').fill('Find copies and sort loose files'); await p.getByRole('button', { name: 'Send' }).click(); await expect(p.getByText('Choose a folder for this agent')).toBeVisible({ timeout: 15_000 }); await p.getByRole('button', { name: 'Choose a folder' }).first().click();
  await pc.told({ folder: '/etc' }); const w = p.getByRole('dialog'); await w.getByRole('button', { name: 'Choose a folder' }).click(); await expect(w.getByText(/system/i)).toBeVisible(); await pc.told({ folder: d }); await w.getByRole('button', { name: 'Choose a folder' }).click(); await expect(w).toBeHidden(); await expect(p.getByRole('row').filter({ hasText: 'Folder Keeper' })).toContainText('Read and write'); await axe(p);
  // The task goes on by itself and stops at the plan.
  await p.getByRole('link', { name: /Waiting for you/ }).click(); await p.getByRole('link', { name: /Folder Keeper/ }).filter({ hasText: 'On this computer' }).click({ timeout: 30_000 }); await expect(p.getByRole('heading', { level: 1 })).toHaveText(/3 files will move, 1 will go to Trash/); expect(readdirSync(d).sort()).toEqual(before); await axe(p);
  await expect(p.getByText('.env')).toHaveCount(0); const box = p.getByRole('checkbox', { name: 'Change table.csv' }); await box.uncheck(); await expect(p.getByRole('button', { name: 'Apply 3 changes' })).toBeVisible(); writeFileSync(join(d, 'invoice.pdf'), 'changed after the plan'); await p.getByRole('button', { name: 'Apply 3 changes' }).click();
  // The changed file is skipped, the unchosen one is where it was.
  await expect(p).toHaveURL(/#\/undo\//); await expect(p.getByText(/1 file skipped/)).toBeVisible(); expect(existsSync(join(d, 'table.csv'))).toBeTruthy(); expect(readFileSync(join(d, 'invoice.pdf'), 'utf8')).toBe('changed after the plan'); expect(existsSync(join(d, 'photo copy.jpg'))).toBeFalsy(); await axe(p);
  await p.getByRole('row').filter({ hasText: 'photo copy.jpg' }).getByRole('button', { name: 'Restore file' }).click(); await expect.poll(() => existsSync(join(d, 'photo copy.jpg'))).toBeTruthy(); await p.getByRole('button', { name: 'Undo entire run' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Undo entire run' }).click(); await expect.poll(() => readdirSync(d).filter((f) => statSync(join(d, f)).isFile()).sort()).toEqual(before);
  // The platform knows only numbers.
  const { items } = await who.req('GET', '/v1/runs?text=1'); expect(items[0].status).toBe('succeeded'); expect(JSON.stringify(await who.req('GET', `/v1/runs/${items[0].id}`))).not.toMatch(/photo|invoice/);
  // A revoked folder is closed at once.
  await p.getByRole('link', { name: 'Folders' }).click(); await p.getByRole('button', { name: 'Make read-only' }).click(); await expect(p.getByRole('row').filter({ hasText: 'Folder Keeper' }).getByText('Read', { exact: true })).toBeVisible(); await p.getByRole('button', { name: 'Revoke' }).click(); await expect(p.getByText('No agent sees your folders')).toBeVisible();
});

test('agents on this computer show the signature and can be removed and paused (D-07, D-04)', async ({ page: p, pc }) => {
  const who = await person(fresh()); const id = await buy(who, 'folder-keeper'); await enter(p, pc, who); await p.getByRole('link', { name: 'On this computer' }).click(); await expect(p.getByText('Signature is checked at the first start')).toBeVisible(); const d = loose(pc); await p.getByRole('link', { name: 'Folders' }).click(); await openFolder(p, pc, d);
  await p.goto(`${pc.url}/#/agent/${id}`); await p.getByLabel('Task for Folder Keeper').fill('Find copies'); await p.keyboard.press('Enter'); await expect(p.getByText('The agent made a plan. Nothing is changed yet')).toBeVisible({ timeout: 30_000 }); await axe(p); await p.goto(`${pc.url}/#/local`); await expect(p.getByText('Signature is right')).toBeVisible(); await expect(p.getByText('Waits for your decision')).toBeVisible(); await axe(p);
  await p.getByRole('button', { name: 'Stop' }).click(); await expect(p.getByText('Ready')).toBeVisible(); const tray = await p.evaluate(async () => (await fetch('/host/call', { method: 'POST', headers: { 'x-agentut-preview': '1' }, body: JSON.stringify({ name: 'tray', args: {} }) })).json()); expect(tray.ok).toMatchObject({ signed_in: true, waiting: 0 });
  await p.getByRole('combobox', { name: 'Find an agent or a command' }).fill('pause all'); await p.keyboard.press('Enter'); await expect(p.getByText('All your agents are paused')).toBeVisible(); expect((await who.req('GET', `/v1/installations/${id}`)).status).toBe('paused');
});

test('a decision asks for the confirmation of the computer, and a refusal stops the agent (APP-2)', async ({ page: p, pc }) => {
  const who = await person(fresh()); await enter(p, pc, who); const c = await who.req('POST', '/v1/connections', { provider: 'practice', scopes: ['calendar.read', 'calendar.write', 'mail.read', 'mail.send'] }); const id = await buy(who, 'table-keeper', c.id ?? c.connection?.id); const task = (await who.req('GET', `/v1/installations/${id}`)).examples[0]; const text = typeof task === 'string' ? task : task.text;
  // The purchase appears in the window by itself (APP-1).
  await p.getByRole('link', { name: 'Table Keeper' }).first().click({ timeout: 15_000 }); await expect(p.getByRole('heading', { name: 'Access of the agent' })).toBeVisible(); await p.getByLabel('Task for Table Keeper').fill(text); await p.keyboard.press('Enter'); await p.getByRole('button', { name: 'Look at the action' }).click({ timeout: 30_000 });
  const yes = p.getByRole('button', { name: 'Approve', exact: true }); const no = p.getByRole('button', { name: 'Decline', exact: true }); const [x, y] = [await yes.boundingBox(), await no.boundingBox()]; expect(Math.round(x!.width)).toBe(Math.round(y!.width)); expect(await yes.getAttribute('class')).toBe(await no.getAttribute('class')); await axe(p);
  // Without Touch ID or Windows Hello nothing happens.
  await pc.told({ confirm: 'no' }); await yes.click(); await expect(p.getByText('You didn’t confirm this action')).toBeVisible(); await expect(yes).toBeVisible(); expect((await who.req('GET', '/v1/approvals?status=pending')).items).toHaveLength(1);
  // A computer without them asks for a code from the email.
  await pc.told({ confirm: 'none' }); await yes.click(); const w = p.getByRole('dialog'); await w.getByRole('button', { name: /^Send a code/ }).click(); const code = (await w.getByText(/Development code: \d{6}/).textContent())!.match(/\d{6}/)![0]; await axe(p); await w.getByLabel('Code from the email').fill(code); await w.getByRole('button', { name: 'Confirm' }).click(); await expect(p.getByText('Approved. The agent goes on')).toBeVisible();
  await expect.poll(async () => (await who.req('GET', '/v1/runs')).items[0].status, { timeout: 20_000 }).toBe('succeeded'); await p.goto(`${pc.url}/#/agent/${id}`); await expect(p.getByRole('button', { name: 'Run again' })).toBeVisible(); await axe(p);
});

test('without a network the saved results stay, and sign-out leaves nothing (APP-4)', async ({ page: p }) => {
  const c = await computer({ PREVIEW_API: API }); try {
    const who = await person(demo('buyer3')); await enter(p, c, who); await p.getByRole('link', { name: 'Activity' }).click(); await p.getByRole('link', { name: 'Today', exact: true }).click(); await expect(p.getByRole('heading', { name: 'Results' })).toBeVisible(); await axe(p); const files = () => readdirSync(join(c.dir, 'app'), { recursive: true }).map(String); expect(files().some((f) => f.includes('saved'))).toBeTruthy();
    // Nothing readable is on the disk: neither the address of the person nor a task.
    for (const f of files().map((x) => join(c.dir, 'app', x)).filter((x) => statSync(x).isFile())) expect(readFileSync(f).includes(Buffer.from(who.email)), f).toBeFalsy();
    await p.getByRole('link', { name: 'Settings' }).click(); await p.getByRole('button', { name: 'Sign out' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click(); await expect(p.getByRole('button', { name: 'Sign in with browser' })).toBeVisible(); expect(files().filter((f) => /saved|runs|packages|session/.test(f) && statSync(join(c.dir, 'app', f)).isFile())).toEqual([]);
  } finally { c.stop(); }
});

test('the quick window shows the selected text before it is sent (D-03)', async ({ page: p, pc }) => {
  const who = await person(fresh()); const free = (await who.req('GET', '/v1/agents?max_price=0&limit=1')).items[0]; await buy(who, free.slug); await enter(p, pc, who); await pc.told({ selection: 'A long letter about the delivery' }); await p.setViewportSize({ width: 640, height: 320 }); await p.goto(`${pc.url}/#/quick`); await p.reload();
  await expect(p.getByText('A long letter about the delivery')).toBeVisible(); await axe(p); await p.getByRole('button', { name: 'Remove the selected text' }).click(); await expect(p.getByText('A long letter about the delivery')).toHaveCount(0); await p.getByLabel('What do you want to hand off?').fill('Explain how a loan works'); await p.keyboard.press('Enter'); await expect(p.getByRole('button', { name: 'Sent' })).toBeVisible();
  await expect.poll(async () => (await pc.told()).some((x) => x.what === 'close' && x.v === 'quick')).toBeTruthy(); const { items } = await who.req('GET', '/v1/runs?text=1'); expect(items[0].task).toBe('Explain how a loan works'); await p.keyboard.press('Escape');
});

test('settings are kept, a taken shortcut offers others, and a company locks its own (D-10)', async ({ page: p }) => {
  const c = await computer({ PREVIEW_POLICY: JSON.stringify({ Company: 'Brightwell Supply', OpenAtLogin: true, Proxy: 'system' }) }); try {
    const who = await person(fresh()); await c.told({ taken: 'Ctrl+Shift+K' }); await enter(p, c, who); await p.getByRole('link', { name: 'Settings' }).click(); await expect(p.getByText('This computer is managed by Brightwell Supply')).toBeVisible(); await expect(p.getByRole('switch', { name: 'Open at login' })).toBeDisabled(); await expect(p.getByText('Managed by your company')).toBeVisible(); await axe(p);
    await p.getByRole('tab', { name: 'Shortcuts' }).click(); await p.getByRole('button', { name: 'Change shortcut' }).click(); await p.keyboard.press('Control+Shift+KeyK'); await expect(p.getByText('Another program already uses this shortcut')).toBeVisible(); await p.getByRole('alert').getByRole('button').first().click(); await expect(p.getByText('Another program already uses this shortcut')).toHaveCount(0); await axe(p);
    for (const t of ['Notifications', 'Network', 'Storage', 'Diagnostics']) { await p.getByRole('tab', { name: t }).click(); await axe(p); } await p.getByRole('button', { name: 'Send report' }).click(); const w = p.getByRole('dialog', { name: 'This will be sent' }); await expect(w.getByLabel('Contents of the report')).toContainText('1.0.0'); expect(await w.getByLabel('Contents of the report').textContent()).not.toContain(who.email); await axe(p); await w.getByRole('button', { name: 'Send' }).click(); await expect(p.getByText(/The report is sent/)).toBeVisible();
  } finally { c.stop(); }
});

test('a locked window shows and gives nothing until the person confirms, and a computer without protection says so', async ({ page: p }) => {
  const c = await computer({ PREVIEW_WEAK: '1', PREVIEW_POLICY: JSON.stringify({ Company: 'Brightwell Supply', LockMinutes: 10 }) }); try {
    const who = await person(fresh()); await enter(p, c, who); await expect(p.getByText('Payouts are closed on this computer')).toBeVisible(); await p.getByRole('link', { name: 'Settings' }).click(); await expect(p.getByLabel('Lock the window')).toBeDisabled(); await expect(p.getByLabel('Lock the window')).toHaveValue('10'); await axe(p);
    const ask = (name: string, args: object = {}) => p.evaluate(async ([n, a]) => (await fetch('/host/call', { method: 'POST', headers: { 'x-agentut-preview': '1' }, body: JSON.stringify({ name: n, args: a }) })).json(), [name, args] as const); const api = () => ask('api', { method: 'GET', path: '/v1/me' }); expect((await api()).ok.body.email).toBe(who.email);
    const lock = async () => { await p.getByRole('combobox', { name: 'Find an agent or a command' }).fill('Lock'); await p.keyboard.press('Enter'); await expect(p.getByRole('heading', { name: 'Agentut is locked' })).toBeVisible(); }; await lock(); await expect(p.getByText(who.email)).toHaveCount(0); await axe(p);
    for (const [n, a] of [['api', { method: 'GET', path: '/v1/me' }], ['folders.list', {}], ['undo.list', {}], ['site', { path: '/supplier' }], ['settings.set', { lock_minutes: 0 }]] as const) expect((await ask(n, a)).fail.code).toBe('locked'); await p.reload(); await expect(p.getByRole('heading', { name: 'Agentut is locked' })).toBeVisible();
    await c.told({ confirm: 'no' }); const open = p.getByRole('button', { name: /^Open with/ }); await open.click(); await expect(p.getByText('You didn’t confirm this action')).toBeVisible(); await c.told({ confirm: 'yes' }); await open.click(); await expect(p.getByRole('navigation', { name: 'Agents and tools' })).toBeVisible(); expect((await api()).ok.body.email).toBe(who.email);
    // A computer without a sensor and a password: the code from the email opens the window.
    await lock(); await c.told({ confirm: 'none' }); await open.click(); await p.getByRole('button', { name: /^Send a code/ }).click(); const code = (await p.getByText(/Development code: \d{6}/).textContent())!.match(/\d{6}/)![0]; await p.getByLabel('Code from the email').fill(code); await p.getByRole('button', { name: 'Confirm', exact: true }).click(); await expect(p.getByRole('navigation', { name: 'Agents and tools' })).toBeVisible();
  } finally { c.stop(); }
});

test('large text and the keyboard work in every part of the window (APP-8)', async ({ page: p, pc }) => {
  const who = await person(demo('buyer4')); await enter(p, pc, who); await p.setViewportSize({ width: 960, height: 600 }); await p.addStyleTag({ content: 'html{font-size:200%}' }).catch(() => {});
  for (const to of ['/', '/new', '/approvals', '/folders', '/local', '/undo', '/activity', '/update', '/settings']) { await p.goto(`${pc.url}/#${to}`); await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); expect(await p.evaluate(() => { const m = document.querySelector('main')!; return m.clientWidth > 200; }), to).toBeTruthy(); }
  await p.setViewportSize({ width: 1280, height: 800 }); await p.reload(); for (const to of ['/new', '/approvals', '/undo', '/activity', '/update']) { await p.goto(`${pc.url}/#${to}`); await expect(p.getByRole('heading', { level: 1 })).toBeVisible(); await axe(p); }
  await p.keyboard.press('Control+K'); await expect(p.getByRole('combobox', { name: 'Find an agent or a command' })).toBeFocused(); await p.keyboard.type('folder acc'); await p.keyboard.press('Enter'); await expect(p.getByRole('heading', { name: 'Folders' })).toBeVisible();
});

/** A server of releases with its own key. */
async function releases(make: (s: typeof import('../../../apps/desktop/scripts/sign.mjs'), secret: string, url: string) => { json: string; signature: string; file: Buffer }) {
  const s = await import('../../../apps/desktop/scripts/sign.mjs'); const k = s.pair(); const p = await port(); const url = `http://localhost:${p}`; const r = make(s, k.secret, url); const files: Record<string, string | Buffer> = { '/feed.json': r.json, '/feed.json.minisig': r.signature, '/new.bin': r.file };
  const server = http((q, a) => { const f = files[q.url!]; a.statusCode = f ? 200 : 404; a.end(f); }); await new Promise<void>((ok) => server.listen(p, 'localhost', ok)); return { env: { PREVIEW_UPDATES: `${url}/feed.json`, PREVIEW_UPDATE_KEY: k.key }, stop: () => server.close() };
}
const HERE = `${process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux'}-${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}`; const NEW = Buffer.from('a new version of the app');

test('a signed update shows what is new and is installed only after its signature is checked (D-09)', async ({ page: p }) => {
  const r = await releases((s, k, url) => ({ ...s.feed({ version: '1.1.0', notes: ['Agents open twice as fast.', 'Undo shows the time of each change.'], security: true, reason: 'The previous version could show a file name on the lock screen.', builds: { [HERE]: { data: NEW, url: `${url}/new.bin` } } }, k), file: NEW })); const pc = await computer(r.env);
  try {
    await enter(p, pc, await person(fresh())); await p.goto(`${pc.url}/#/update`); await expect(p.getByText('Agents open twice as fast.')).toBeVisible({ timeout: 15_000 }); await expect(p.getByText('1.1.0')).toBeVisible(); await expect(p.getByText(/could show a file name on the lock screen/)).toBeVisible(); await expect(p.getByText('Right. The file is from Digital Demons LLC')).toBeVisible(); await axe(p);
    await p.getByRole('button', { name: 'Update on quit' }).click(); await expect(p.getByText('The update is installed when you quit the app')).toBeVisible(); expect((await pc.told()).some((x) => x.what === 'install')).toBeFalsy();
    await p.getByRole('button', { name: 'Update now' }).click(); await expect.poll(async () => (await pc.told()).filter((x) => x.what === 'install').length).toBe(1);
  } finally { pc.stop(); r.stop(); }
});

for (const [name, version, spoil] of [['a file with a wrong signature', '1.1.0', 'file'], ['a feed that somebody changed', '1.1.0', 'feed'], ['an older version', '0.9.0', '']] as const) test(`${name} is never installed (APP-6)`, async ({ page: p }) => {
  const r = await releases((s, k, url) => { const f = s.feed({ version, notes: ['Something new.'], builds: { [HERE]: { data: NEW, url: `${url}/new.bin` } } }, k); return { json: spoil === 'feed' ? f.json.replace('Something new.', 'Something bad.') : f.json, signature: f.signature, file: spoil === 'file' ? Buffer.from('a bad version of the app') : NEW }; }); const pc = await computer(r.env);
  try {
    await enter(p, pc, await person(fresh())); await p.goto(`${pc.url}/#/update`); const again = p.getByRole('button', { name: 'Check now' }); await again.click(); await expect(again).toBeEnabled(); if (spoil) await expect(p.getByText('The signature of this update is wrong, so it was not installed')).toBeVisible(); await expect(p.getByText(/Something/)).toHaveCount(0);
    const c = await fetch(`${pc.url}/host/call`, { method: 'POST', headers: { 'x-agentut-preview': '1' }, body: JSON.stringify({ name: 'update.install', args: { now: true } }) }); expect((await c.json()).fail).toBeTruthy(); expect((await pc.told()).some((x) => x.what === 'install')).toBeFalsy();
  } finally { pc.stop(); r.stop(); }
});

test('without the network the app shows what it saved, and one task never becomes two (APP-9)', async ({ page: p }) => {
  // A road to the platform that can break before the request, or after it and before the answer.
  let mode: 'open' | 'cut' | 'deaf' = 'open'; const at = new URL(API); const made: string[] = []; const road = http((q, a) => { if (mode === 'cut') return void q.socket.destroy(); const one = q.method === 'POST' && q.url === '/v1/runs'; if (one) made.push(String(q.headers['idempotency-key'])); const f = ask({ host: at.hostname, port: at.port, method: q.method, path: q.url, headers: q.headers }, (b) => { if (mode === 'deaf' && one) { b.resume(); mode = 'open'; return void q.socket.destroy(); } a.writeHead(b.statusCode!, b.headers); b.pipe(a); }); f.on('error', () => a.destroy()); q.pipe(f); });
  const rp = await port(); await new Promise<void>((ok) => road.listen(rp, 'localhost', ok)); const pc = await computer({ PREVIEW_API: `http://localhost:${rp}` });
  try {
    const who = await person(fresh()); await buy(who, 'folder-keeper'); const d = loose(pc); await enter(p, pc, who); await p.getByRole('link', { name: 'Folders', exact: true }).click(); await openFolder(p, pc, d); await p.getByRole('link', { name: 'Folder Keeper' }).first().click();
    // The answer is lost on the way: the same request goes again, and the platform sees one task.
    mode = 'deaf'; await p.getByLabel('Task for Folder Keeper').fill('Find copies and sort loose files'); await p.getByRole('button', { name: 'Send' }).click(); await expect.poll(async () => (await who.req('GET', '/v1/runs')).items.length, { timeout: 30_000 }).toBe(1); await expect.poll(async () => (await who.req('GET', '/v1/runs')).items[0].status, { timeout: 30_000 }).toBe('waiting_approval'); expect(new Set(made).size).toBe(1); expect((await who.req('GET', '/v1/runs')).items).toHaveLength(1);
    mode = 'cut'; await p.getByRole('link', { name: 'Today', exact: true }).click(); await expect(p.getByText(/No connection\. You see what was saved at/)).toBeVisible({ timeout: 20_000 }); await expect(p.getByRole('link', { name: 'Folder Keeper' }).first()).toBeVisible(); await axe(p);
    mode = 'open'; await expect(p.getByText(/No connection/)).toBeHidden({ timeout: 30_000 });
  } finally { pc.stop(); road.closeAllConnections(); road.close(); }
});
