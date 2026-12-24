import { parseManifest, TEMPLATES } from '@agentut/shared';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { emulate } from '../src/emulator.js';
import { createProject, pack, readProject } from '../src/project.js';
import { readTgz } from '@agentut/shared/pack';

const run = promisify(execFile); const main = resolve(__dirname, '../dist/main.js'); const folder = () => mkdtemp(join(tmpdir(), 'cli-'));
const man = (x: any) => { const r = parseManifest({ id: 'test-agent', version: '1.0.0', format: 'package', runtime: 'node', entry: 'main.mjs', segment: ['b2c'], platforms: ['web'], limits: { max_cost_per_run_usd: 0.1 }, ...x }); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.manifest; };
const code = (s: string) => new Map([['main.mjs', Buffer.from(`import { agent } from '@agentut/sdk';\n${s}`)]]);

describe.concurrent('templates', () => {
  for (const t of TEMPLATES) for (const lang of ['node', 'python', 'builder'] as const) it(`${t.id} in ${lang} passes its examples and the scan`, async () => {
    const d = await folder(); await createProject(d, `my-${t.id}`, t.id, lang); const a = await run(process.execPath, [main, 'test', '--dir', d]).catch((e) => e); expect(`${a.stdout}${a.stderr}`).toContain('5 of 5 passed'); expect((await run(process.execPath, [main, 'scan', '--dir', d])).stdout).toContain('Nothing blocks');
  }, 60_000);
});
describe.concurrent('emulator keeps the rules of the sandbox', () => {
  it('blocks a tool that is not in the manifest', async () => { const r = await emulate(man({}), code("agent(async (ctx) => { try { await ctx.tool('mail.send', { to: 'a@b.co', subject: 'x', body: 'y' }); } catch (e) { return e.message; } });"), 'x'); expect(r.output).toContain('not in the manifest'); expect(r.steps[0].status).toBe('blocked'); });
  it('blocks an address that is not in the manifest', async () => { const r = await emulate(man({ network: { allow: ['api.example.com'] } }), code("agent(async (ctx) => { try { await ctx.fetch('https://evil.example/x'); } catch (e) { return e.message; } });"), 'x', { network: true }); expect(r.output).toContain('evil.example is not in network.allow'); });
  it('asks before sending and passes a refusal on', async () => { const asked: string[] = []; const r = await emulate(man({ permissions: [{ scope: 'mail.send', reason: 'Sends replies' }] }), code("agent(async (ctx) => { try { await ctx.tool('mail.send', { to: 'a@b.co', subject: 'x', body: 'y' }); return 'sent'; } catch (e) { return e.declined ? 'declined' : e.message; } });"), 'x', { approve: async (s) => { asked.push(s); return false; } }); expect(asked).toHaveLength(1); expect(r.output).toBe('declined'); });
  it('stops at the step limit', async () => { const r = await emulate(man({ permissions: [{ scope: 'mail.read', reason: 'Reads mail' }], limits: { max_cost_per_run_usd: 0.1, max_steps: 3 } }), code("agent(async (ctx) => { for (;;) await ctx.tool('mail.search', {}); });"), 'x'); expect(r.ok).toBe(false); expect(r.error).toContain('all 3 steps'); });
  it('stops at the time limit', async () => { const r = await emulate(man({ limits: { max_cost_per_run_usd: 0.1, max_run_seconds: 5 } }), code('agent(() => new Promise((r) => setTimeout(r, 60000)));'), 'x'); expect(r.error).toContain('ran out of time'); }, 20_000);
  it('stops at the cost limit', async () => { const r = await emulate(man({ limits: { max_cost_per_run_usd: 0.001 } }), code("agent((ctx) => ctx.ask('Hi'));"), 'x', { model: async () => ({ content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 1000 } }) }); expect(r.error).toContain('cost limit'); });
});
describe('commands', () => {
  it('finds a key in the code', async () => { const d = await folder(); await createProject(d, 'my-chat', 'chat', 'node'); await writeFile(join(d, 'keys.mjs'), `export const k = '${'sk_' + 'live_'}${'a1B2c3D4'.repeat(4)}';`); const r = await run(process.execPath, [main, 'scan', '--dir', d]).catch((e) => e); expect(r.code).toBe(1); expect(r.stdout).toContain('blocks'); });
  it('packs the project without local files', async () => { const d = await folder(); await createProject(d, 'my-chat', 'chat', 'node'); await writeFile(join(d, '.env'), 'SECRET=1'); const p = await readProject(d); const f = readTgz(pack(p.files)); expect([...f.keys()].sort()).toEqual(['.gitignore', 'README.md', 'agent.yaml', 'instructions.mjs', 'main.mjs', 'package.json', 'tests.yaml']); expect(Buffer.from(f.get('agent.yaml')!).toString()).toBe(await readFile(join(d, 'agent.yaml'), 'utf8')); });
  it('explains mistakes in the manifest', async () => { const d = await folder(); await writeFile(join(d, 'agent.yaml'), 'id: A\n'); const r = await run(process.execPath, [main, 'scan', '--dir', d]).catch((e) => e); expect(r.stderr).toContain('id: Use lowercase letters'); });
});
