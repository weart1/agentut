/** Adds new agents made by Agentut to a platform that was filled earlier: node dist/scripts/studio.js. Safe to repeat. */
import { TestModule } from '../app.module.js';
import { createApp } from '../bootstrap.js';
import { config } from '../core/config.js';
import { Db } from '../core/db.js';
import { studio } from '../demo/house.js';
import { Catalog } from '../modules/catalog.js';
import { Factory } from './factory.js';

const app = await createApp(TestModule, { quiet: true }); const db = app.get(Db);
try {
  if (!(await db.s.one('select 1 from agents limit 1'))) console.log('The catalog is empty, nothing to add to');
  else {
    const demo = !!(await db.s.one("select 1 from settings where key = 'demo' and value = 'true'::jsonb")); let us = await db.s.one("select id from suppliers where slug = 'agentut'");
    if (!us && demo) { const make = new Factory(app); const p = await make.person('studio@demo.agentut.example'); us = await make.supplier(p.id, { name: 'Agentut', legal_name: 'Digital Demons LLC', address: 'Wyoming, USA', contact_email: `support@${new URL(config.WEB_URL).hostname}`, about: 'Agents made by the team of Agentut. They are free, and we use them to show how the platform works.', verified: false }); }
    if (!us) console.log('Agentut is not a supplier here, nothing to add to');
    else {
      const made = await studio(app, us.id, { checked: !demo }); let n = 0;
      for (const [list, names] of [['new', [...made.keys()]], ['featured', ['Family Inbox', 'Refund Helper', 'Bill Explainer']], ['business', ['Debt Reminder', 'Proposal Builder', 'Monday Report']]] as const) for (const name of names) if (made.has(name)) await db.s.q('insert into storefront_picks (list, agent_id, position) values ($1, $2, $3) on conflict do nothing', [list, made.get(name), n++ - 100]);
      if (made.size) await app.get(Catalog).stats(); console.log(made.size ? `${made.size} new agents are in the catalog` : 'The agents of Agentut are all there');
    }
  }
} finally { await app.close(); }
process.exit();
