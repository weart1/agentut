/** Fills an empty platform that is open to people: node dist/scripts/live.js. The owner is OWNER_EMAIL. Runs once. */
import { TestModule } from '../app.module.js';
import { createApp } from '../bootstrap.js';
import { config } from '../core/config.js';
import { Db } from '../core/db.js';
import { house } from '../demo/house.js';

const owner = process.env.OWNER_EMAIL?.trim().toLowerCase(); if (!owner || !/^\S+@\S+\.\S+$/.test(owner)) { console.error('OWNER_EMAIL is needed'); process.exit(1); }
const app = await createApp(TestModule, { quiet: true }); const db = app.get(Db);
try {
  if (await db.s.one('select 1 from agents limit 1')) console.log('The catalog is there already');
  else {
    const r = await house(app, { owner, contact: process.env.CONTACT_EMAIL || `support@${new URL(config.WEB_URL).hostname}`, legal: 'Digital Demons LLC' });
    // One provider of models can't spend more than this in a month. Agents of the house use the cheapest one.
    const cents = Number(process.env.MODEL_MONTH_CENTS) || 3000; await db.s.q("update model_providers set month_limit_cents = case when id = 'anthropic-haiku' then $1::int else $2::int end where id like 'anthropic%'", [Math.round(cents * 0.6), Math.round(cents * 0.2)]);
    console.log(`${r.agents} free agents are in the catalog`);
  }
} finally { await app.close(); }
process.exit();
