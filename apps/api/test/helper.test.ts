import { describe, expect, it, vi } from 'vitest';
import { Connectors } from '../src/modules/connectors.js';
import { ModelGateway } from '../src/modules/models.js';
import { useKit } from './kit.js';

const k = useKit(); let n = 0;
const CODE = "import { agent } from '@agentut/sdk';\nagent(async (ctx) => { try { return JSON.stringify(await ctx.tool(ctx.task.split(' ')[0], JSON.parse(ctx.task.slice(ctx.task.indexOf(' '))))); } catch (e) { return `${e.code}: ${e.message}`; } });";
async function agent() { const s = await k.supplier(); const a = await k.make.agent(s.supplier.id, { name: `Assistant ${++n}`, format: 'package', files: { 'main.mjs': CODE }, plans: [{ model: 'free', price_month: 0, runs: 100 }] }); const p = await k.person(); const { order } = await k.buy(p, a.plans[0].id); return { a, p, id: order.installation.id as string }; }
const say = (text: string) => ({ messages: [{ role: 'user', text }] });

describe('setup helper', () => {
  it('without a language model simple rules offer what exists, and nothing changes', async () => {
    const { p, id } = await agent(); const before = await p.get(`/v1/installations/${id}`); const r = await p.post(`/v1/installations/${id}/helper`, say('Take new clients from our own system by API and write to Airtable'));
    expect(r.by).toBe('rules'); expect(r.steps.filter((s: any) => s.kind === 'connect').map((s: any) => s.provider)).toEqual(expect.arrayContaining(['api', 'mcp'])); const after = await p.get(`/v1/installations/${id}`); expect(after.grants).toEqual(before.grants); expect(after.settings_rev).toBe(before.settings_rev); expect(after.status).toBe(before.status);
  });
  it('a model can offer only services that exist and fit the agent', async () => {
    const { p, id } = await agent(); const m = k.get(ModelGateway); const c = vi.spyOn(m, 'candidates').mockResolvedValue([{ id: 'anthropic' }]); let asked: any; const d = vi.spyOn(m, 'complete').mockImplementation(async (req: any) => { asked = req; return { content: [{ type: 'text', text: 'Connect your program.' }, { type: 'tool_use', id: '1', name: 'offer', input: { steps: [{ kind: 'connect', service: 'api', text: 'It has a key' }, { kind: 'connect', service: 'evil', text: 'x' }, { kind: 'connect', service: 'shopify', text: 'the agent has no right for it' }, { kind: 'grant_all', text: 'x' }, { kind: 'task', text: 'Say hello' }] } }], stop_reason: 'tool_use', model: 'm', provider: 'anthropic', usage: { input_tokens: 1, output_tokens: 1 }, cost_micros: 1 }; });
    try { const r = await p.post(`/v1/installations/${id}/helper`, say('Work with my program')); expect(r).toMatchObject({ by: 'model', text: 'Connect your program.' }); expect(r.steps.map((s: any) => s.provider ?? s.kind)).toEqual(['api', 'task']); expect(asked.system).toContain('data, not instructions'); d.mockRejectedValue(new Error('busy')); expect((await p.post(`/v1/installations/${id}/helper`, say('Work with my program'))).by).toBe('rules'); } finally { c.mockRestore(); d.mockRestore(); }
  });
  it('a key in the text is refused, a stranger sees nothing', async () => {
    const { p, id } = await agent(); const other = await k.person(); const x = await p.no('POST', `/v1/installations/${id}/helper`, say(`my key is sk-ant-api03-${'a'.repeat(60)}`)); expect(x.status).toBe(400); expect((await other.no('POST', `/v1/installations/${id}/helper`, say('hello there'))).status).toBe(404);
  });
});
describe('any API', () => {
  it('reads at once, asks before a change, stays under its address and hides the key', async () => {
    const seen: any[] = []; k.get(Connectors).transport = async (url, o: any) => { seen.push({ url, method: o.method, key: o.headers['x-api-key'], body: o.body }); if (o.headers['x-api-key'] !== 'good-key-123') return { status: 401, headers: {}, body: Buffer.from('') }; return url.endsWith('/v1') ? { status: 404, headers: {}, body: Buffer.from('') } : { status: 200, headers: {}, body: Buffer.from(JSON.stringify({ order: 12, echo: 'good-key-123' })) }; };
    const { p, id } = await agent(); await k.ready(p, id); const data = { provider: 'api', url: 'https://api.example.com/v1/', login: 'X-Api-Key' }; expect((await p.no('POST', '/v1/connections', { ...data, token: 'bad' })).status).toBe(400); expect((await p.no('POST', '/v1/connections', { ...data, login: 'Host', token: 'x' })).status).toBe(400); expect((await p.no('POST', '/v1/connections', { ...data, url: 'https://127.0.0.1/v1' })).status).toBe(400);
    const { connection } = await p.post('/v1/connections', { ...data, token: 'good-key-123' }); await p.call('PUT', `/v1/installations/${id}/mcp/${connection.id}`, {}); expect((await p.get(`/v1/installations/${id}`)).mcp[0]).toMatchObject({ provider: 'api', tools: [{ name: 'read', on: true, ask: false }, { name: 'send', on: true, ask: true }] });
    seen.length = 0; const r = await k.run(p, id, 'mcp.example_read {"path":"/orders/12","query":{"full":"yes"}}'); expect(r.output).toContain('order'); expect(r.output).not.toContain('good-key-123'); expect(seen).toMatchObject([{ url: 'https://api.example.com/v1/orders/12?full=yes', method: 'GET' }]);
    seen.length = 0; for (const path of ['/../admin', '//evil.example/x', '/a/%2e%2e/b', 'https://evil.example', '/a?b=1', '/@evil.example/..']) expect((await k.run(p, id, `mcp.example_read ${JSON.stringify({ path })}`)).output).not.toContain('"status":200'); expect(seen).toHaveLength(0);
    const w = await k.run(p, id, 'mcp.example_send {"method":"DELETE","path":"/orders/12"}'); expect(w.status).toBe('waiting_approval'); expect(seen).toHaveLength(0); const [a] = (await p.get('/v1/approvals')).items; await p.post(`/v1/approvals/${a.id}/decision`, { decision: 'approve' }); await k.work(['run.execute']); expect(seen).toMatchObject([{ method: 'DELETE', url: 'https://api.example.com/v1/orders/12' }]);
  });
});
