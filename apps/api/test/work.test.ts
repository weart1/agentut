import { describe, expect, it } from 'vitest';
import { DAY } from '../src/core/clock.js';
import { useKit } from './kit.js';

const k = useKit(); let n = 0;
async function agent() { const s = await k.supplier(); const a = await k.make.agent(s.supplier.id, { name: `Memory ${++n}`, format: 'package', files: { 'main.mjs': "import { agent } from '@agentut/sdk';\nagent(async (ctx) => { if (ctx.task === 'fail') throw new Error('no'); return JSON.stringify(ctx.history.map((h) => h.content)); });" }, plans: [{ model: 'free', price_month: 0, runs: 100 }] }); const p = await k.person(); const { order } = await k.buy(p, a.plans[0].id); await k.ready(p, order.installation.id); return { a, p, id: order.installation.id as string }; }

describe('workspace', () => {
  it('B-21: each chat remembers its own words, a failed task leaves nothing, and another person sees none of it', async () => {
    const { a, p, id } = await agent(); const say = async (task: string, chat_id?: string) => { const r = await p.post('/v1/runs', { installation_id: id, task, ...(chat_id ? { chat_id } : {}) }); await k.work(['run.execute']); return p.get(`/v1/runs/${r.id}`); };
    const one = await say('My shop opens at nine', 'new'); expect(one.output).toBe('[]'); await say('fail', one.chat_id); const two = await say('When do I open?', one.chat_id); expect(JSON.parse(two.output)).toEqual(['My shop opens at nine', '[]']); const other = await say('Another matter', 'new'); expect(other.output).toBe('[]'); expect(other.chat_id).not.toBe(one.chat_id);
    // Apps that know nothing about chats go on with the last one of the day; after a day they begin a new one. A chosen chat is remembered longer.
    expect((await say('And then?')).chat_id).toBe(other.chat_id); await k.travel(2 * DAY); await k.renew(p); const later = await say('Hello again'); expect([one.chat_id, other.chat_id]).not.toContain(later.chat_id); expect(JSON.parse((await say('Still nine?', one.chat_id)).output)[0]).toBe('My shop opens at nine');
    const l = await p.get(`/v1/installations/${id}/chats`); expect(l.items.map((c: any) => c.title)).toEqual(['My shop opens at nine', 'Hello again', 'Another matter']); expect(l.items[0]).toMatchObject({ status: 'succeeded', tasks: 4 }); expect((await p.get(`/v1/runs?chat_id=${one.chat_id}&text=1`)).items).toHaveLength(4); expect((await p.get(`/v1/runs?installation_id=${id}&chat_id=none`)).items).toHaveLength(0);
    const q = await k.person(); expect((await q.no('GET', `/v1/installations/${id}/chats`)).status).toBe(404); expect((await q.no('DELETE', `/v1/chats/${one.chat_id}`)).status).toBe(404); const { order } = await k.buy(q, a.plans[0].id); await k.ready(q, order.installation.id); expect((await q.no('POST', '/v1/runs', { installation_id: order.installation.id, task: 'x', chat_id: one.chat_id })).status).toBe(404);
    await p.call('DELETE', `/v1/chats/${one.chat_id}`); expect((await p.get(`/v1/installations/${id}/chats`)).items).toHaveLength(2); expect(await p.get(`/v1/runs/${one.id}`)).toMatchObject({ task: null, output: null, content_removed: true });
  });
  it('the list of agents tells which one works and which one waits for a person', async () => {
    const { p, id } = await agent(); const r = await p.post('/v1/runs', { installation_id: id, task: 'x', chat_id: 'new' }); const see = async () => (({ working, waiting }) => ({ working, waiting }))((await p.get('/v1/installations')).items[0]); expect(await see()).toEqual({ working: 1, waiting: 0 }); expect((await p.no('DELETE', `/v1/chats/${r.chat_id}`)).status).toBe(409); await k.work(['run.execute']); expect(await see()).toEqual({ working: 0, waiting: 0 });
  });
});
