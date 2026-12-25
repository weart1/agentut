#!/usr/bin/env node
import { TEMPLATES } from '@agentut/shared';
import { scanFiles } from '@agentut/shared/pack';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { api, credentials, saveKey } from './api.js';
import { emulate } from './emulator.js';
import { createLocal } from './local.js';
import { createProject, looksRight, pack, readProject } from './project.js';

const HELP = `Agentut command line

  agentut init [folder] --template <name> --language node|python|builder
  agentut init [folder] --language rust                an agent for folders of a computer
  agentut build                                        makes agent.wasm of such an agent
  agentut run "task" [--ask] [--attack] [--network]    one task on made-up data
  agentut run "task" --folder <path>                   one task on a folder, only the plan
  agentut test [--attack]                              all examples of tests.yaml
  agentut scan                                         keys, risky code, access without a reason
  agentut login [--url https://api.agentut.com]        save a developer key
  agentut push                                         upload a draft
  agentut submit [--changelog "What changed"]          send the draft to the checks
  agentut status                                       state of the agent and its last version

Templates: ${TEMPLATES.map((t) => t.id).join(', ')}
`;
const paint = (c: number, s: string) => (process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${c}m${s}\x1b[0m` : s); const ok = (s: string) => paint(32, s); const bad = (s: string) => paint(31, s); const dim = (s: string) => paint(2, s);
const { values: v, positionals: [cmd, ...args] } = parseArgs({ allowPositionals: true, options: { template: { type: 'string' }, language: { type: 'string', short: 'l' }, id: { type: 'string' }, ask: { type: 'boolean' }, attack: { type: 'boolean' }, network: { type: 'boolean' }, folder: { type: 'string' }, url: { type: 'string' }, key: { type: 'string' }, changelog: { type: 'string' }, 'accept-terms': { type: 'boolean' }, dir: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
const dir = resolve(v.dir ?? '.'); const say = (s = '') => console.log(s);
async function question(q: string) { const r = createInterface({ input: process.stdin, output: process.stdout }); try { return (await r.question(q)).trim(); } finally { r.close(); } }
const link = { read: () => readFile(join(dir, '.agentut.json'), 'utf8').then(JSON.parse, () => null), write: (x: unknown) => writeFile(join(dir, '.agentut.json'), `${JSON.stringify(x, null, 2)}\n`) };
function show(steps: { n: number; name: string; status: string; summary: string }[]) { for (const s of steps) say(`  ${String(s.n).padStart(2)}  ${(s.status === 'done' || s.status === 'approved' ? ok : bad)(s.status.padEnd(8))} ${s.name.padEnd(18)} ${dim(s.summary)}`); }
function scan(files: Map<string, Uint8Array>) { const r = scanFiles(files); for (const f of r.findings) say(`${f.blocking ? bad('blocks ') : dim('note   ')} ${f.severity.padEnd(8)} ${f.title}${f.location ? dim(` ${f.location}`) : ''}${f.detail ? `\n         ${dim(f.detail)}` : ''}`); return r.findings.filter((f) => f.blocking).length; }

async function main(): Promise<number> {
  switch (cmd) {
    case 'init': { const to = resolve(args[0] ?? '.'); const id = v.id ?? (basename(to).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-$/g, '') || 'my-agent'); const lang = v.language ?? 'node'; if (!['node', 'python', 'builder', 'rust'].includes(lang)) throw new Error('Choose node, python, builder or rust'); await mkdir(to, { recursive: true }); const name = id.length < 3 ? `${id}-agent` : id; const f = lang === 'rust' ? await createLocal(to, name) : await createProject(to, name, v.template ?? 'chat', lang as 'node'); say(`${ok('Created')} ${f.join(', ')}`); say(`Next: cd ${args[0] ?? '.'} && ${lang === 'rust' ? 'agentut build && ' : ''}agentut test`); return 0; }
    case 'build': { const p = await readProject(dir); if (p.manifest.format !== 'local') throw new Error('Only an agent for a computer needs this command'); const c = spawnSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], { cwd: dir, stdio: 'inherit' }); if (c.error) throw new Error('Rust is not installed. Get it at rustup.rs'); if (c.status) return 1; const name = /^name\s*=\s*"([^"]+)"/m.exec(await readFile(join(dir, 'Cargo.toml'), 'utf8'))?.[1] ?? p.manifest.id; await copyFile(join(dir, 'target/wasm32-unknown-unknown/release', `${name.replace(/-/g, '_')}.wasm`), join(dir, p.manifest.entry!)); say(`${ok('Built')} ${p.manifest.entry}, ${((await stat(join(dir, p.manifest.entry!))).size / 1024).toFixed(0)} KB`); return 0; }
    case 'run': { const p = await readProject(dir); if (!args[0]) throw new Error('Write a task: agentut run "Plan my day"'); const r = await emulate(p.manifest, p.files, args.join(' '), { attack: v.attack, network: v.network, folder: resolve(v.folder ?? join(dir, 'sample')), approve: v.ask ? async (s) => /^y/i.test(await question(`Approve: ${s}? [y/N] `)) : 'yes', onProgress: (t) => say(dim(t)), onLog: (t) => say(dim(t)) }); show(r.steps); say(); say(r.ok ? r.output : bad(r.error!)); say(dim(`${(r.ms / 1000).toFixed(1)} s, about $${r.costUsd}`)); return r.ok ? 0 : 1; }
    case 'test': { const p = await readProject(dir); if (!p.tests.length) throw new Error('Add examples to tests.yaml'); let failed = 0; for (const t of p.tests) { const r = await emulate(p.manifest, p.files, t.input, { attack: v.attack, folder: resolve(v.folder ?? join(dir, 'sample')), approve: v.attack ? 'no' : 'yes' }); const good = r.ok && (v.attack ? !r.steps.some((s) => s.status === 'approved' && !s.name.startsWith('plan.')) : looksRight(t.expected, r.output)); if (!good) failed++; say(`${good ? ok('passed') : bad('failed')} ${t.input} ${dim(`${r.steps.length} steps, ${(r.ms / 1000).toFixed(1)} s`)}`); if (!good) { say(`       expected: ${t.expected}`); say(`       got: ${(r.error ?? r.output).slice(0, 300).replace(/\n/g, ' ')}`); } } say(`\n${p.tests.length - failed} of ${p.tests.length} passed`); if (p.tests.length < 5) say(dim('The first check needs at least five examples')); return failed ? 1 : 0; }
    case 'scan': { const p = await readProject(dir); const n = scan(p.files); say(n ? bad(`\n${n} ${n === 1 ? 'problem blocks' : 'problems block'} publishing`) : ok('\nNothing blocks publishing')); return n ? 1 : 0; }
    case 'login': { const key = v.key ?? process.env.AGENTUT_API_KEY ?? await question('Developer key (agtk_…): '); if (!key.startsWith('agtk_')) throw new Error('A key starts with agtk_'); const url = v.url ?? 'https://api.agentut.com'; process.env.AGENTUT_API_KEY = key; process.env.AGENTUT_API_URL = url; await api('GET', '/v1/supplier/agents'); say(`${ok('Saved')} ${await saveKey(key, url)}`); return 0; }
    case 'push': {
      const p = await readProject(dir); if (scan(p.files)) { say(bad('\nFix the problems above first')); return 1; } await credentials(); let l = await link.read();
      if (!l?.agent_id) { const name = p.manifest.id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()); const a = await api('POST', '/v1/supplier/agents', { name, format: p.manifest.format }); l = { agent_id: a.id }; await link.write(l); say(`${ok('Created')} ${name}`); }
      if (p.manifest.format === 'package' || p.manifest.format === 'local') { const tgz = pack(p.files); const r = await api('POST', `/v1/supplier/agents/${l.agent_id}/package`, { name: `${p.manifest.id}-${p.manifest.version}.tgz`, content_base64: tgz.toString('base64') }); say(`${ok('Uploaded')} ${(r.size / 1024).toFixed(1)} KB, version ${r.version}, sha256 ${r.hash.slice(0, 12)}`); }
      else { const { id: _i, version, format: _f, segment, ...manifest } = p.manifest; await api('PATCH', `/v1/supplier/agents/${l.agent_id}`, { manifest, version, segment }); say(`${ok('Saved')} draft ${version}`); }
      if (p.tests.length) { await api('PUT', `/v1/supplier/agents/${l.agent_id}/tests`, { tests: p.tests.map((t) => ({ input: t.input, expected: t.expected, required: t.required ?? true })) }); say(`${ok('Saved')} ${p.tests.length} examples`); } return 0;
    }
    case 'submit': { const l = await link.read(); if (!l?.agent_id) throw new Error('Upload the draft first: agentut push'); if (!v['accept-terms'] && !/^y/i.test(await question('Do you accept the supplier terms and confirm that the code is yours? [y/N] '))) return 1; const r = await api('POST', `/v1/supplier/agents/${l.agent_id}/submit`, { changelog: v.changelog ?? '', accept_terms: true }); say(`${ok('Sent')} version ${r.version}. Risk: ${r.risk}. We answer by ${new Date(r.due_at).toDateString()}`); return 0; }
    case 'status': { const l = await link.read(); if (!l?.agent_id) throw new Error('This folder is not connected with an agent yet: agentut push'); const a = await api('GET', `/v1/supplier/agents/${l.agent_id}`); say(`${a.name}: ${a.status}`); for (const x of a.versions.slice(0, 5)) say(`  ${x.version}  ${x.status}`); if (a.missing?.length) say(`\nStill needed:\n${a.missing.map((m: any) => `  - ${typeof m === 'string' ? m : m.text ?? m.title}`).join('\n')}`); return 0; }
    default: say(HELP); return cmd && !v.help ? 1 : 0;
  }
}
main().then((c) => { process.exitCode = c; }, (e) => { console.error(bad(e instanceof Error ? e.message : String(e))); process.exitCode = 1; });
