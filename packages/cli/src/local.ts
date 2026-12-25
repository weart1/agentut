import type { Manifest } from '@agentut/shared';
import { wasmProblem } from '@agentut/shared/pack';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';
import type { EmulatorOptions, Step } from './emulator.js';

/** Files that the app never shows to an agent, whatever folder the person opens. */
const SECRET = /^\.|\.(pem|key|p12|pfx|kdbx?|jks|keystore|ppk|ovpn)$|^(id_(rsa|dsa|ecdsa|ed25519)|wallet\.dat|credentials|desktop\.ini|thumbs\.db)$/i;
type Change = { op: 'move'; from: string; to: string; reason: string } | { op: 'trash'; path: string; reason: string } | { op: 'write'; path: string; text: string; reason: string };
type Call = (method: string, p: any) => Promise<{ ok: true; result: any } | { ok: false; error: string; code: string }>;

/** The thread of the agent. A module asks and waits, as in the app, so the thread sleeps until the answer comes. */
const WORKER = `
const { workerData: d, receiveMessageOnPort } = require('node:worker_threads'); const bell = new Int32Array(d.bell); let x;
const put = (b) => { const p = x.alloc(b.length) >>> 0; new Uint8Array(x.memory.buffer, p, b.length).set(b); return p; };
const get = (r) => { const at = Number(BigInt.asUintN(64, r) >> 32n), n = Number(BigInt.asUintN(64, r) & 0xffffffffn); return Buffer.from(new Uint8Array(x.memory.buffer, at, n)); };
const request = (at, n) => {
  const q = JSON.parse(Buffer.from(new Uint8Array(x.memory.buffer, at >>> 0, n >>> 0)).toString('utf8')); d.port.postMessage({ ask: q });
  Atomics.wait(bell, 0, 0); Atomics.store(bell, 0, 0); const b = Buffer.from(JSON.stringify(receiveMessageOnPort(d.port).message)); return (BigInt(put(b)) << 32n) | BigInt(b.length);
};
try { x = new WebAssembly.Instance(new WebAssembly.Module(d.module), { agentut: { request } }).exports; const b = Buffer.from(JSON.stringify(d.input)); d.port.postMessage({ done: JSON.parse(get(x.run(put(b), b.length)).toString('utf8')) }); }
catch (e) { d.port.postMessage({ failed: String(e && e.message || e) }); }
`;

async function list(root: string) {
  const items: { path: string; folder: boolean; size: number; modified: number }[] = []; let closed = 0; const label = basename(root);
  const walk = async (d: string, rel: string) => { for (const e of (await readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) { if (SECRET.test(e.name) || (!e.isFile() && !e.isDirectory())) { closed++; continue; } const p = join(d, e.name); const s = await lstat(p); const path = `${rel}/${e.name}`; items.push({ path, folder: e.isDirectory(), size: e.isDirectory() ? 0 : s.size, modified: Math.round(s.mtimeMs) }); if (e.isDirectory()) await walk(p, path); } };
  await walk(root, label); return { items, closed, more: false };
}

/** Runs an agent for a computer on a folder. It reads this folder and shows the plan. Nothing in the folder is changed. */
export async function emulateLocal(man: Manifest, files: Map<string, Uint8Array>, task: string, folder: string, call: Call, o: EmulatorOptions, note: (name: string, status: Step['status'], summary: string) => void): Promise<string> {
  const module = files.get(man.entry!); if (!module) throw new Error(`There is no ${man.entry} yet. Build it first: agentut build`); const wrong = wasmProblem(module); if (wrong) throw new Error(wrong);
  if (!(await stat(folder).catch(() => null))?.isDirectory()) throw new Error(`There is no folder ${folder}. Name one with --folder`); const label = basename(folder); const all = await list(folder); const known = new Map(all.items.map((i) => [i.path, i])); const write = man.permissions.some((p) => p.scope === 'device.folder_write');
  const place = (p: unknown) => { const path = String(p ?? ''); const i = known.get(path); if (!i || i.folder) throw new Error('This file is not in the chosen folder'); return { i, at: join(dirname(folder), ...path.split('/')) }; };
  const answer: Call = async (method, p) => {
    try {
      if (method === 'files.list') { note('files.list', 'done', `${all.items.length} files and folders, ${all.closed} closed for the agent`); return { ok: true, result: all }; }
      if (method === 'files.read') { const { at, i } = place(p?.path); const max = Math.min(Number(p?.max ?? 1 << 20), 8 << 20); const b = (await readFile(at)).subarray(0, max); const text = b.toString('utf8'); const more = i.size > max; return { ok: true, result: Buffer.from(text).equals(b) ? { text, more } : { content_base64: b.toString('base64'), more } }; }
      if (method === 'files.hash') return { ok: true, result: { sha256: createHash('sha256').update(await readFile(place(p?.path).at)).digest('hex') } };
    } catch (e) { return { ok: false, code: 'no_file', error: (e as Error).message }; }
    if (method === 'progress') { o.onProgress?.(String(p?.text ?? '')); return { ok: true, result: null }; } if (method === 'log') { o.onLog?.(String(p?.message ?? '')); return { ok: true, result: null }; }
    return call(method, p);
  };
  const { port1, port2 } = new MessageChannel(); const bell = new SharedArrayBuffer(4); const ring = new Int32Array(bell);
  const w = new Worker(WORKER, { eval: true, workerData: { module, port: port2, bell, input: { task, settings: {}, folders: [{ name: label, write }], now: Date.now() } }, transferList: [port2], env: {}, stdin: false, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  let clock: NodeJS.Timeout; let asked = 0;
  try {
    const plan = await new Promise<{ answer?: string; changes?: Change[] }>((ok, no) => {
      const wait = () => { clock = setTimeout(() => no(new Error(`The agent ran out of time: ${man.limits.max_run_seconds} seconds`)), man.limits.max_run_seconds * 1000); }; wait(); w.on('error', no); w.on('exit', () => no(new Error('The agent stopped without an answer')));
      port1.on('message', (m: any) => { if ('done' in m) return ok(m.done ?? {}); if ('failed' in m) return no(new Error(`The agent stopped unexpectedly: ${m.failed}`)); clearTimeout(clock); if (++asked > 60_000) return no(new Error('The agent asked for too much')); void answer(m.ask.method, m.ask.params).then((a) => { port1.postMessage(a); Atomics.store(ring, 0, 1); Atomics.notify(ring, 0); wait(); }, no); });
    });
    return readPlan(plan, known, label, write, note);
  } finally { clearTimeout(clock!); port1.close(); await w.terminate(); }
}
/** The same rules as in the app: only the chosen folder, only files that the agent saw, no closed names. */
export function readPlan(plan: { answer?: string; changes?: Change[] }, known: Map<string, { folder: boolean }>, label: string, write: boolean, note: (name: string, status: Step['status'], summary: string) => void): string {
  const changes = plan.changes ?? []; if (changes.length && !write) throw new Error('The agent planned changes, but it may only read. Add device.folder_write to agent.yaml');
  const inside = (p: string) => { const parts = p.split('/'); if (parts[0] !== label || parts.length < 2 || parts.some((x) => !x || x === '.' || x === '..' || SECRET.test(x))) throw new Error(`The plan leaves the chosen folder: ${p.slice(0, 120)}`); return p; };
  const seen = (p: string) => { if (known.get(inside(p))?.folder !== false) throw new Error(`The plan touches a file that isn’t there: ${p}`); return p; };
  const lines = changes.map((c) => { if (!c.reason?.trim()) throw new Error('Every change needs a reason for the person'); const l = c.op === 'move' ? `move ${seen(c.from)} to ${inside(c.to)}` : c.op === 'trash' ? `trash ${seen(c.path)}` : `write ${inside(c.path)}`; note(`plan.${c.op}`, 'approved', l); return `- ${l}: ${c.reason}`; });
  return [plan.answer ?? 'The task is done', ...(lines.length ? ['', ...lines] : [])].join('\n');
}

const LIB = `//! The agent sees names of files, may read them, and returns a plan. The person checks the plan, and only the app
//! changes files. There is no other way out of the module: no network, no disk, no clock.
use agentut_local::{agent, Context, Fail, Plan};

fn work(ctx: &Context) -> Result<Plan, Fail> {
    let files = ctx.files()?;
    ctx.progress(&format!("Looking at {} files", files.len()));
    let mut plan = Plan::new("");
    for f in files.iter().filter(|f| !f.folder) {
        let Some((folder, name)) = f.path.split_once('/') else { continue };
        if name.contains('/') { continue; }
        if f.size == 0 { plan.trash(&f.path, "The file is empty"); continue; }
        let Some((_, end)) = name.rsplit_once('.') else { continue };
        let group = group(&end.to_lowercase());
        if let Some(g) = group { plan.move_file(&f.path, format!("{folder}/{g}/{name}"), format!("{g} live together")); }
    }
    plan.answer(match plan.len() { 0 => "Everything is in its place".into(), 1 => "I suggest 1 change".into(), n => format!("I suggest {n} changes") });
    Ok(plan)
}
fn group(end: &str) -> Option<&'static str> {
    match end { "pdf" | "doc" | "docx" | "txt" | "md" => Some("Documents"), "jpg" | "jpeg" | "png" | "heic" | "webp" => Some("Pictures"), "csv" | "xls" | "xlsx" => Some("Tables"), _ => None }
}
agent!(work);

#[cfg(test)]
mod tests {
    #[test]
    fn knows_groups() { assert_eq!(super::group("pdf"), Some("Documents")); assert_eq!(super::group("exe"), None); }
}
`;
/** A project of an agent for a computer. */
export async function createLocal(dir: string, id: string): Promise<string[]> {
  if (await stat(join(dir, 'agent.yaml')).catch(() => null)) throw new Error('There is an agent.yaml in this folder already');
  const out: Record<string, string> = {
    'agent.yaml': `# What this agent may do. People see these reasons before they allow access.
id: ${id}
version: 1.0.0
format: local
segment: [b2c]
platforms: [macos, windows]
entry: agent.wasm
languages: [English]
permissions:
  - scope: device.folder_read
    reason: Sees names, sizes and dates of files in the folder that you choose
  - scope: device.folder_write
    reason: Moves files after you check the plan
limits:
  max_run_seconds: 60
  max_steps: 5
  max_cost_per_run_usd: 0.01
data:
  retention_days: 0
`,
    'tests.yaml': `# At least five examples are needed before the first check. They run on the folder “sample”.
- input: Put my files in order
  expected: Moves notes.txt to Documents
- input: Sort the pictures
  expected: Moves photo.png to Pictures
- input: Find empty files
  expected: Trash for empty.log
- input: Sort the tables
  expected: Moves budget.csv to Tables
- input: What would you change?
  expected: Changes with Documents, Pictures and Tables
`,
    'Cargo.toml': `[package]
name = "${id}"
version = "1.0.0"
edition = "2021"
publish = false

[lib]
crate-type = ["cdylib", "rlib"]

[dependencies]
agentut-local = "1"

[profile.release]
codegen-units = 1
lto = true
opt-level = "s"
panic = "abort"
strip = true

[workspace]
`,
    'src/lib.rs': LIB, 'sample/notes.txt': 'Call the bank on Monday\n', 'sample/budget.csv': 'month,sum\nMay,1200\n', 'sample/photo.png': 'not a real picture\n', 'sample/empty.log': '', '.gitignore': 'target\n.env*\n',
    'README.md': `# ${id}

An agent that works in folders of a computer.

- \`agentut build\` makes agent.wasm. It needs Rust and \`rustup target add wasm32-unknown-unknown\`
- \`agentut run "Put my files in order" --folder ~/Downloads\` shows the plan and changes nothing
- \`agentut test\` runs the examples on the folder “sample”
- \`agentut push\` uploads a draft, \`agentut submit\` sends it to the checks
`,
  };
  for (const [n, d] of Object.entries(out)) { await mkdir(dirname(join(dir, n)), { recursive: true }); await writeFile(join(dir, n), d); } return Object.keys(out);
}
