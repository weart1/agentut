import { test as setup, type Browser } from '@playwright/test';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { ADMIN, demo, saved, signIn, stateFile, WEB } from '../lib';

/**
 * One sign-in for a demo account: the tests share it. A code of the second step works once in 30 seconds,
 * so a session of the last minutes is used again when the tests are started twice in a row.
 */
async function enter(browser: Browser, who: string, staff: boolean) {
  mkdirSync('.auth', { recursive: true }); const file = stateFile(who); const base = staff ? ADMIN : WEB;
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < 5 * 60_000) { const c = await saved(browser, who, { base }); const r = await c.request.get(`${base}/api/v1${staff ? '/staff' : ''}/me`); await c.close(); if (r.ok()) return; }
  const c = await saved(browser, null, { base }); try { await signIn(c, demo(who), { base, audience: staff ? 'staff' : 'app' }); } catch (e) { if (!String(e).includes('already used')) throw e; await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 500)); await signIn(c, demo(who), { base, audience: staff ? 'staff' : 'app' }); }
  await c.storageState({ path: file }); await c.close();
}
for (const who of ['maya', 'company', 'quiet']) setup(who, ({ browser }) => enter(browser, who, false));
for (const who of ['admin', 'moderator', 'moderator2', 'finance', 'admin2', 'support', 'auditor', 'editor']) setup(`staff ${who}`, ({ browser }) => enter(browser, who, true));
