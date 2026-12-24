import { test as setup } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { ADMIN, demo, open, stateFile } from '../lib';

/** One sign-in for a demo account: the tests that only look at pages share it. */
for (const who of ['maya', 'company', 'quiet']) setup(who, async ({ browser }) => { mkdirSync('.auth', { recursive: true }); const p = await open(browser, demo(who)); await p.context().storageState({ path: stateFile(who) }); });
for (const who of ['admin', 'moderator', 'finance', 'admin2', 'support', 'auditor', 'editor']) setup(`staff ${who}`, async ({ browser }) => { mkdirSync('.auth', { recursive: true }); const p = await open(browser, demo(who), { base: ADMIN, audience: 'staff' }); await p.context().storageState({ path: stateFile(who) }); });
