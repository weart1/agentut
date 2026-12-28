import type { INestApplicationContext } from '@nestjs/common';
import { riskLevel, storefrontBlocks } from '@agentut/shared';
import { Db } from '../core/db.js';
import { Catalog } from '../modules/catalog.js';
import { Media } from '../modules/media.js';
import { Factory } from '../scripts/factory.js';
import { DEMO_AGENTS } from './catalog.js';
import { cover, WHY } from './seed.js';
import { BANNERS } from './storefront.js';

const FEATURED = ['Inbox Brief', 'First Draft', 'Meal Week', 'Exam Coach', 'Trip Outline', 'Subscription Watch', 'Side by Side'];
const BUSINESS = ['Shelf Forecast', 'Invoice Sorter', 'Meeting Brief', 'Route Sheet', 'Estimate Draft', 'Product Page Writer', 'Returns Desk', 'Kitchen Order'];
const PERSONAL = ['planning', 'email', 'files', 'money', 'learning', 'home', 'travel', 'shopping', 'creative'];
/** Free tasks a month for one person. The owner of the platform pays for them. */
export const FREE_RUNS = 10;

/**
 * The first catalog of a platform that is open to people: free agents that Agentut makes itself and says so.
 * No made-up people, suppliers, purchases, ratings or reviews. Agents about health and agents of high risk, which
 * send or change things, stay out: the rules of the platform ask two employees to check these first.
 */
export async function house(app: INestApplicationContext, o: { owner: string; contact: string; legal: string }) {
  const db = app.get(Db); const make = new Factory(app); const media = app.get(Media);
  const owner = await make.person(o.owner); const us = await make.supplier(owner.id, { name: 'Agentut', legal_name: o.legal, address: 'Wyoming, USA', contact_email: o.contact, about: 'Agents made by the team of Agentut. They are free, and we use them to show how the platform works.', verified: false });
  const ids = new Map<string, string>();
  for (const d of DEMO_AGENTS) {
    if ((d.format ?? 'builder') !== 'builder' || d.health || d.cat === 'health') continue;
    const personal = PERSONAL.includes(d.cat); const input = {
      name: d.name, category: d.cat, segment: (personal ? ['b2c'] : ['b2b', 'b2c']) as ('b2c' | 'b2b')[], tagline: d.tag, description: `${d.about}\n\nYou decide what it can open. Before it sends, publishes or changes anything it shows you the exact data and waits.`, examples: d.ask.map((text) => ({ text })), limitations: [d.limit, 'It can misread unclear requests, so check important results'],
      plans: [{ name: 'Free', model: 'free', price_month: 0, runs: FREE_RUNS }],
      manifest: { customization: 'advanced', models: ['claude-haiku-5-5'], instructions: `You are ${d.name}. ${d.about} Limits: ${d.limit}. Say plainly what you did and what you left out.`, permissions: [...d.scopes.map((scope) => ({ scope, reason: WHY[scope] })), ...(d.optional ?? []).map((scope) => ({ scope, reason: WHY[scope], required: false }))], schedule: { allowed: true, min_interval: '1h' }, triggers: d.scopes.includes('mail.read') ? ['mail.received'] : [], settings: d.settings ?? [], limits: { max_run_seconds: 120, max_steps: 30, max_cost_per_run_usd: 0.1 } },
    };
    if (riskLevel(make.manifest(d.name, input)) === 'high') continue;
    ids.set(d.name, (await make.agent(us.id, { ...input, cover_url: await media.save(cover(d.name)) })).id);
  }
  const pick = (names: string[]) => names.filter((n) => ids.has(n)); const lists = { featured: pick(FEATURED), business: pick(BUSINESS), new: [...ids.keys()].slice(-10).reverse() };
  for (const [list, names] of Object.entries(lists)) for (const [n, name] of names.entries()) await db.s.q('insert into storefront_picks (list, agent_id, position) values ($1,$2,$3)', [list, ids.get(name), n]);
  const blocks = storefrontBlocks.parse([
    { id: 'hero', type: 'hero', title: 'Hand off the routine. Keep the decisions.', text: 'AI agents for work and home. You choose what each one can open, and it asks before it acts.', chips: [{ label: 'Plan my day', link: '/search?q=plan%20my%20day' }, { label: 'Sort my inbox', link: '/search?q=sort%20my%20inbox' }, { label: 'Sort invoices', link: '/search?q=sort%20invoices' }], ...BANNERS.hero },
    { ...BANNERS.builders, title: 'Build an AI agent. Share it with people.', text: 'The builder needs no code. Free agents can be published now, paid plans open later.', button: 'Start building' },
    { id: 'categories', type: 'categories', title: 'What do you want to hand off?', segment: 'all', limit: 12 }, { id: 'featured', type: 'list', title: 'For your day', list: 'featured', limit: 10 }, { id: 'business', type: 'list', title: 'For your business', list: 'business', limit: 10 }, { id: 'new', type: 'list', title: 'New on Agentut', list: 'new', limit: 10 },
    { id: 'steps', type: 'steps', title: 'How it works', steps: [{ title: 'Choose', text: 'See what the agent does and what it opens.' }, { title: 'Allow', text: 'Connect only the services it needs. Reading and changing are separate choices.' }, { title: 'Try', text: 'Run a test on your own data. Nothing goes out.' }, { title: 'Approve', text: 'See the exact letter or change and say yes or no.' }] },
  ]);
  await db.s.insert('storefront', { version: 1, blocks: JSON.stringify(blocks), status: 'published', author: owner.id }); await app.get(Catalog).stats();
  return { agents: ids.size };
}
