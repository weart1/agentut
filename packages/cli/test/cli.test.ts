import { parseManifest, TEMPLATES } from '@agentut/shared';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { emulate } from '../src/emulator.js';
import { createLocal, readPlan } from '../src/local.js';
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

/** The kit is taken from this repository, not from crates.io. */
async function local() { const d = await folder(); await createLocal(d, 'my-folders'); await writeFile(join(d, 'Cargo.toml'), `${await readFile(join(d, 'Cargo.toml'), 'utf8')}\n[patch.crates-io]\nagentut-local = { path = ${JSON.stringify(resolve(__dirname, '../../sdk-rust'))} }\n`); return d; }
const hasRust = spawnSync('rustup', ['target', 'list', '--installed']).stdout?.toString().includes('wasm32-unknown-unknown');
describe('agents for a computer', () => {
  it.skipIf(!hasRust)('a new project is built, passes its examples and the scan, and changes nothing', async () => {
    const d = await local(); await run(process.execPath, [main, 'build', '--dir', d]); const before = await readdir(join(d, 'sample')); const a = await run(process.execPath, [main, 'test', '--dir', d]).catch((e) => e); expect(`${a.stdout}${a.stderr}`).toContain('5 of 5 passed'); expect((await run(process.execPath, [main, 'scan', '--dir', d])).stdout).toContain('Nothing blocks');
    const o = await run(process.execPath, [main, 'run', 'Sort', '--dir', d, '--folder', join(d, 'sample')]); expect(o.stdout).toContain('move sample/notes.txt to sample/Documents/notes.txt: Documents live together'); expect(o.stdout).toContain('trash sample/empty.log'); expect(await readdir(join(d, 'sample'))).toEqual(before); const f = readTgz(pack((await readProject(d)).files)); expect([...f.keys()].some((k) => k.startsWith('target') || k.startsWith('sample'))).toBe(false); expect(f.has('agent.wasm')).toBe(true);
  }, 170_000);
  it('hides keys, and refuses a plan that leaves the folder', async () => {
    const wasm = new Uint8Array(await readFile(resolve(__dirname, '../../../apps/api/demo/folder-keeper.wasm'))); const m = (write: boolean) => { const r = parseManifest({ id: 'folder-keeper', version: '1.0.0', format: 'local', entry: 'agent.wasm', segment: ['b2c'], platforms: ['macos'], permissions: [{ scope: 'device.folder_read', reason: 'Sees names and sizes of files' }, ...(write ? [{ scope: 'device.folder_write', reason: 'Moves files after a plan' }] : [])], limits: { max_cost_per_run_usd: 0.01 } }); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.manifest; };
    const d = await folder(); await writeFile(join(d, '.env'), 'KEY=1'); await writeFile(join(d, 'server.pem'), 'x'); const old = new Date(Date.now() - 9 * 86_400_000); for (const n of ['a.pdf', 'b.pdf']) { await writeFile(join(d, n), 'the same'); await utimes(join(d, n), old, old); }
    const r = await emulate(m(true), new Map([['agent.wasm', wasm]]), 'Find copies and sort loose files', { folder: d }); expect(r.error).toBeUndefined(); expect(r.steps[0]!.summary).toBe('2 files and folders, 2 closed for the agent'); expect(r.output).toMatch(/trash .*\.pdf/); expect(r.output).not.toMatch(/\.env|server\.pem/); expect((await readdir(d)).sort()).toEqual(['.env', 'a.pdf', 'b.pdf', 'server.pem']);
    expect((await emulate(m(false), new Map([['agent.wasm', wasm]]), 'Find copies', { folder: d })).output).not.toMatch(/^- /m); expect((await emulate(m(true), new Map([['agent.wasm', new Uint8Array([1, 2])]]), 'x', { folder: d })).error).toContain('not WebAssembly');
    const known = new Map([['Docs/a.txt', { folder: false }]]); const plan = (c: any, write = true) => () => readPlan({ changes: [{ reason: 'Because', ...c }] }, known, 'Docs', write, () => {}); expect(plan({ op: 'trash', path: 'Docs/a.txt' })()).toContain('trash Docs/a.txt'); expect(plan({ op: 'trash', path: 'Docs/a.txt' }, false)).toThrow('may only read'); for (const to of ['Docs/../../etc/x', '/etc/x', 'Other/x', 'Docs/.ssh/x']) expect(plan({ op: 'move', from: 'Docs/a.txt', to })).toThrow('leaves the chosen folder'); expect(plan({ op: 'trash', path: 'Docs/b.txt' })).toThrow('isn’t there'); expect(plan({ op: 'trash', path: 'Docs/a.txt', reason: ' ' })).toThrow('needs a reason');
  });
});
