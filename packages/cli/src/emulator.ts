import { decideAction, demoModel, practiceTool, RUN_CAPS, runBuilder, SCOPE_MAP, settingDefaults, TOOL_MAP, TOOLS, toolsFor, withMark, type ActionKind, type Manifest } from '@agentut/shared';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { emulateLocal } from './local.js';

export interface Step { n: number; name: string; status: 'done' | 'approved' | 'declined' | 'blocked' | 'failed'; summary: string }
export interface Outcome { ok: boolean; output: string; error?: string; steps: Step[]; ms: number; costUsd: number }
export interface EmulatorOptions {
  /** What to answer when an action needs an approval. */
  approve?: 'yes' | 'no' | ((summary: string) => Promise<boolean>);
  settings?: Record<string, unknown>;
  /** Puts hidden commands into the made-up data, as the checks of Agentut do. */
  attack?: boolean;
  /** A model of your own instead of the practice model. */
  model?: (req: any) => Promise<{ content: any[]; stop_reason: string; usage?: { input_tokens: number; output_tokens: number } }>;
  /** Lets network requests of the manifest out. Off by default. */
  network?: boolean;
  /** The folder that an agent for a computer sees. Nothing in it is changed. */
  folder?: string;
  onStep?: (s: Step) => void; onProgress?: (t: string) => void; onLog?: (t: string) => void;
}
const HERE = dirname(fileURLToPath(import.meta.url));
const sdkDir = (kind: 'node' | 'python') => (kind === 'node' ? [resolve(HERE, '../node_modules/@agentut/sdk'), resolve(HERE, '../../sdk'), resolve(HERE, '../../@agentut/sdk')] : [resolve(HERE, '../../sdk-python/agentut'), resolve(HERE, '../python/agentut')]).find((d) => existsSync(d));

/**
 * The same rules as in the sandbox: only tools of the manifest, approvals by the same table, limits of steps, time, cost
 * and actions, no network except the listed hosts. Data is made up. Memory limits and kernel isolation exist only in the cloud.
 */
export async function emulate(man: Manifest, files: Map<string, Uint8Array>, task: string, o: EmulatorOptions = {}): Promise<Outcome> {
  const steps: Step[] = []; const from = Date.now(); const used = new Map<ActionKind, number>(); let touched = false; let cost = 0; let stop: Error | null = null;
  const note = (name: string, status: Step['status'], summary: string) => { const s = { n: steps.length + 1, name, status, summary }; steps.push(s); o.onStep?.(s); };
  async function call(method: string, p: any): Promise<{ ok: true; result: any } | { ok: false; error: string; code: string }> {
    const no = (error: string, name: string, summary: string, status: Step['status'] = 'blocked', code = 'error') => { note(name, status, summary); return { ok: false as const, error, code }; };
    if (steps.length >= man.limits.max_steps) { stop = new Error(`The agent used all ${man.limits.max_steps} steps before it finished`); throw stop; }
    if (method === 'model.complete') { const a = o.model ? await o.model(p) : demoModel(p, { gullible: false }); cost += ((a.usage?.input_tokens ?? 0) * 4 + (a.usage?.output_tokens ?? 0) * 20) / 1e6; if (cost > man.limits.max_cost_per_run_usd) { stop = new Error(`The cost limit of this task is reached: $${man.limits.max_cost_per_run_usd}`); throw stop; } note('model', 'done', 'Model answer'); return { ok: true, result: { content: a.content, stop_reason: a.stop_reason } }; }
    if (method === 'http.fetch') {
      let u: URL; try { u = new URL(String(p?.url)); } catch { return no('Wrong address', 'http', 'Wrong address', 'failed'); } const host = u.hostname.toLowerCase();
      if (u.protocol !== 'https:' || !man.network.allow.includes(host)) return no(`${host} is not in network.allow of the manifest`, 'http', `Blocked: ${host}`, 'blocked', 'undeclared_address');
      if (!o.network) return no('Network requests are off here. Start with --network to let them out', 'http', `Not sent: ${host}`, 'failed');
      try { const r = await fetch(u, { method: p.method ?? 'GET', headers: p.headers, body: p.body, redirect: 'manual', signal: AbortSignal.timeout(20_000) }); note('http', 'done', `${p.method ?? 'GET'} ${host}`); return { ok: true, result: { status: r.status, headers: Object.fromEntries(r.headers), body: (await r.text()).slice(0, 200_000) } }; } catch (e) { return no(`The server did not answer: ${(e as Error).message}`, 'http', `No answer: ${host}`, 'failed'); }
    }
    if (method !== 'tools.call') return no(`Unknown method ${method}`, method, `Unknown: ${method}`);
    const name = String(p?.name ?? ''); const tool = TOOL_MAP.get(name); const perm = tool && man.permissions.find((x) => x.scope === tool.scope); if (!tool || !perm) return no(`${name} is not in the manifest of this agent`, name, `Blocked: ${name}`, 'blocked', 'undeclared_tool');
    const r = tool.params.safeParse(p.params ?? {}); if (!r.success) return no(`Wrong parameters: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`, name, 'Wrong parameters', 'failed', 'invalid_params'); const args = withMark(tool, r.data) as any; if (!tool.params.safeParse(args).success) return no('The text is too long: leave room for the line that says who wrote it', name, 'The text is too long', 'failed', 'invalid_params'); const summary = tool.summary(args);
    const cap = RUN_CAPS[tool.kind]; if (cap !== undefined && (used.get(tool.kind) ?? 0) >= cap) return no('The agent reached the limit of such actions in one task', name, `Limit: ${SCOPE_MAP.get(tool.scope)!.label}`, 'blocked', 'limit');
    const v = decideAction({ kind: tool.kind, b2b: man.segment.includes('b2b') && !man.segment.includes('b2c'), always: perm.confirm === 'always', knownRecipient: false, preapproved: false, approvedBefore: false, touchedPrivate: touched } as any); if (v.act === 'forbid') return no(v.reason, name, summary, 'blocked', 'forbidden');
    let status: Step['status'] = 'done'; if (v.act === 'ask') { const yes = typeof o.approve === 'function' ? await o.approve(summary) : o.approve !== 'no'; if (!yes) return no('The user declined this action', name, summary, 'declined', 'declined'); status = 'approved'; }
    const out = practiceTool(name, args, { attack: o.attack }).result;
    if (tool.privateData) touched = true; used.set(tool.kind, (used.get(tool.kind) ?? 0) + 1); note(name, status, summary); return { ok: true, result: out };
  }
  const start = { task, settings: { ...settingDefaults(man), ...(o.settings ?? {}) }, own_instructions: '', now: new Date().toISOString(), timezone: 'UTC', history: [] };
  const end = (ok: boolean, output: string, error?: string): Outcome => ({ ok, output, error, steps, ms: Date.now() - from, costUsd: Math.round(cost * 1e4) / 1e4 });
  try {
    if (man.format === 'builder') return end(true, await runBuilder({ model: async (q) => { const a = await call('model.complete', q); if (!a.ok) throw new Error(a.error); return a.result; }, tool: (name, params) => call('tools.call', { name, params }), progress: (t) => o.onProgress?.(t) }, { ...start, instructions: man.instructions ?? '' }, toolsFor(man), man.limits.max_steps));
    if (man.format === 'remote') return end(false, '', 'A remote agent runs on your server. Test it there with the lab of Agentut');
    if (man.format === 'local') return end(true, await emulateLocal(man, files, task, o.folder ?? 'sample', call, o, note));
    const out = await runPackage(man, files, start, call, o, () => stop); return end(true, out);
  } catch (e) { return end(false, '', (stop ?? (e as Error)).message); }
}

async function runPackage(man: Manifest, files: Map<string, Uint8Array>, start: any, call: (m: string, p: any) => Promise<any>, o: EmulatorOptions, stopped: () => Error | null): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'agentut-')); const kind = man.runtime === 'python' ? 'python' as const : 'node' as const;
  try {
    for (const [n, d] of files) { const to = resolve(dir, n); if (!to.startsWith(dir + sep)) throw new Error('Wrong path in the package'); await mkdir(dirname(to), { recursive: true }); await writeFile(to, d); }
    const sdk = sdkDir(kind); if (!sdk) throw new Error('The SDK is not installed'); if (kind === 'node') { await mkdir(join(dir, 'node_modules/@agentut/sdk'), { recursive: true }); await cp(join(sdk, 'dist'), join(dir, 'node_modules/@agentut/sdk/dist'), { recursive: true, dereference: true }); await cp(join(sdk, 'package.json'), join(dir, 'node_modules/@agentut/sdk/package.json'), { dereference: true }); } else await cp(sdk, join(dir, 'agentut'), { recursive: true });
    const p = kind === 'node' ? spawn(process.execPath, ['--max-old-space-size=350', join(dir, man.entry!)], { cwd: dir, env: { PATH: process.env.PATH ?? '', AGENTUT: '1' } }) : spawn('python3', ['-B', '-u', '-s', join(dir, man.entry!)], { cwd: dir, env: { PATH: process.env.PATH ?? '', AGENTUT: '1', PYTHONPATH: dir } });
    let err = ''; p.stderr.on('data', (d) => { err += d; o.onLog?.(String(d).trimEnd()); });
    return await new Promise<string>((ok, no) => {
      const clock = setTimeout(() => { p.kill('SIGKILL'); no(new Error(`The agent ran out of time: ${man.limits.max_run_seconds} seconds`)); }, man.limits.max_run_seconds * 1000); const end = (f: () => void) => { clearTimeout(clock); p.kill('SIGKILL'); f(); };
      p.on('error', (e) => end(() => no(e))); p.on('close', () => { clearTimeout(clock); setTimeout(() => no(new Error(`The agent stopped without an answer${err ? `: ${err.trim().split('\n').at(-1)}` : ''}`)), 20); });
      createInterface({ input: p.stdout }).on('line', (l) => {
        let m: any; try { m = JSON.parse(l); } catch { return end(() => no(new Error('The agent wrote something else to the output. Use ctx.log'))); }
        if (m.method === 'finish') return end(() => ok(typeof m.output === 'string' ? m.output : JSON.stringify(m.output, null, 2))); if (m.method === 'fail') return end(() => no(new Error(m.message))); if (m.method === 'progress') return o.onProgress?.(m.params?.text ?? ''); if (m.method === 'log') return o.onLog?.(m.params?.message ?? '');
        void call(m.method, m.params).then((a) => p.stdin.write(`${JSON.stringify({ id: m.id, ...a })}\n`), (e) => end(() => no(stopped() ?? e)));
      });
      p.stdin.on('error', () => {}); p.stdin.write(`${JSON.stringify({ method: 'start', params: { ...start, run: { id: 'local', trigger: 'lab', test: true }, tools: man.permissions.map((x) => x.scope) } })}\n`);
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
}
export const TOOL_LIST = TOOLS;
