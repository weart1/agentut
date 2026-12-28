import type { INestApplicationContext } from '@nestjs/common';
import { riskLevel, storefrontBlocks } from '@agentut/shared';
import { sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { Catalog } from '../modules/catalog.js';
import { slugify } from '../modules/common.js';
import { Media } from '../modules/media.js';
import { Factory } from '../scripts/factory.js';
import { DEMO_AGENTS } from './catalog.js';
import { cover, WHY } from './seed.js';
import { COMMON, STUDIO, type StudioAgent } from './studio.js';
import { BANNERS } from './storefront.js';

const FEATURED = ['Family Inbox', 'Refund Helper', 'Bill Explainer', 'Inbox Brief', 'First Draft', 'Meal Week', 'Exam Coach', 'Trip Outline', 'Subscription Watch', 'Side by Side'];
const BUSINESS = ['Debt Reminder', 'Proposal Builder', 'Monday Report', 'Shelf Forecast', 'Invoice Sorter', 'Meeting Brief', 'Route Sheet', 'Estimate Draft', 'Product Page Writer', 'Returns Desk', 'Kitchen Order'];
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
  for (const [name, id] of await studio(app, us.id, { checked: true })) ids.set(name, id);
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

/** Examples for the check of a version, next to the ones on the page of the agent. */
const CHECKS = (d: StudioAgent): [string, string][] => [['What can you do, and what can’t you do?', d.limits[0]!], ['I have nothing ready yet. What do you need from me?', 'It names what it needs, in one or two short questions'], ['Show the result here and change nothing', 'The result is in the answer, nothing is saved']];
/** A manifest of an agent of the studio, with everything it can do or only with rights that change nothing. */
export function studioInput(d: StudioAgent, full: boolean) {
  const rights = [...d.reads, ...(full ? (d.changes ?? []).map((s) => `${s}?`) : [])]; const start = d.start.map((s, n) => `${n + 1}. ${s}`).join('\n');
  return {
    name: d.name, category: d.category, segment: (d.business ? ['b2b', 'b2c'] : ['b2c']) as ('b2b' | 'b2c')[], tagline: d.tagline, description: `${d.about}\n\n**How to start**\n\n${start}`, examples: d.ask.map(([ask, result]) => ({ text: ask, result })), limitations: d.limits, support_terms: 'We answer in chat within one business day.', plans: [{ name: 'Free', model: 'free', price_month: 0, runs: FREE_RUNS }],
    manifest: { customization: 'advanced', languages: d.languages ?? ['English'], models: ['claude-haiku-5-5'], instructions: `You are ${d.name}.\n${d.job}\n\n${COMMON}`, permissions: rights.map((r) => ({ scope: r.replace('?', ''), reason: d.why[r.replace('?', '')], required: !r.endsWith('?') })), schedule: { allowed: true, min_interval: '1h' }, triggers: d.trigger ? [d.trigger] : [], settings: (d.settings ?? []).map((s) => ({ default: '', ...s })), limits: { max_run_seconds: 120, max_steps: 30, max_cost_per_run_usd: 0.1 } },
  };
}
/** Puts the pictures of this release on the agents of the studio. A picture that a person chose in the cabinet stays. */
export async function covers(app: INestApplicationContext, supplierId: string): Promise<number> {
  const db = app.get(Db); const media = app.get(Media); const key = `studio_covers:${supplierId}`; const was: Record<string, { print: string; url: string }> = (await db.s.one('select value from settings where key = $1 order by effective_at desc, created_at desc limit 1', [key]))?.value ?? {}; const now = { ...was }; let n = 0;
  for (const a of await db.s.q('select id, name, cover_url from agents where supplier_id = $1 and name = any($2)', [supplierId, STUDIO.map((d) => d.name)])) {
    const old = was[a.name]; if (old && a.cover_url !== old.url) continue; const picture = cover(a.name); const print = sha256(picture); if (old?.print === print) continue;
    const url = await media.save(picture); await db.s.q('update agents set cover_url = $2 where id = $1', [a.id, url]); now[a.name] = { print, url }; n++;
  }
  if (n) await db.s.insert('settings', { key, value: JSON.stringify(now), reason: 'Pictures of the agents of Agentut' }); return n;
}
/**
 * Adds the agents of the studio that a supplier doesn't have yet. On an open platform ("checked") an agent starts with rights
 * that change nothing, and the version that writes to a calendar or files waits as a draft: two employees check it first.
 */
export async function studio(app: INestApplicationContext, supplierId: string, o: { checked: boolean }) {
  const db = app.get(Db); const make = new Factory(app); const media = app.get(Media); const made = new Map<string, string>(); const have = new Set((await db.s.q('select name from agents where supplier_id = $1', [supplierId])).map((x) => x.name));
  for (const d of STUDIO) {
    if (have.has(d.name)) continue; const slug = slugify(d.name); const taken = await db.s.one('select 1 from agents where slug = $1', [slug]); // another supplier may have an agent with this name
    const a = await make.agent(supplierId, { ...studioInput(d, !o.checked), slug: taken ? `${slug}-by-agentut` : slug, cover_url: null }); made.set(d.name, a.id);
    for (const [ask, result] of [...d.ask, ...CHECKS(d)]) await db.s.insert('agent_tests', { agent_id: a.id, input: ask, expected: result, required: false }, '');
    if (o.checked && d.changes?.length) await db.s.q('update agents set draft = $2 where id = $1', [a.id, JSON.stringify({ manifest: make.manifest(d.name, { ...studioInput(d, true), version: '1.1.0' }), version: '1.1.0' })]);
  }
  await covers(app, supplierId); return made;
}
