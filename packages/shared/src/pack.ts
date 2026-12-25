import { gunzipSync, gzipSync } from 'node:zlib';
import { parseManifest, type Manifest } from './manifest.js';
import { SECRET_PATTERNS } from './safety.js';

/** Reads a .tgz without running anything from it. Links, devices and paths that leave the folder are refused. */
export function readTgz(tgz: Buffer, max = { files: 2000, bytes: 60_000_000 }): Map<string, Buffer> {
  let tar: Buffer; try { tar = gunzipSync(tgz, { maxOutputLength: max.bytes + 10_000_000 }); } catch { throw new Error('The archive is damaged or too large'); }
  const files = new Map<string, Buffer>(); let total = 0; let longName: string | null = null;
  for (let at = 0; at + 512 <= tar.length;) {
    const h = tar.subarray(at, at + 512); if (h.every((b) => b === 0)) break;
    const str = (o: number, n: number) => { const s = h.subarray(o, o + n); const z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString('utf8'); };
    const sum = h.reduce((a, b, i) => a + (i >= 148 && i < 156 ? 32 : b), 0); if (sum !== parseInt(str(148, 8).trim() || '0', 8)) throw new Error('The archive is damaged');
    const size = parseInt(str(124, 12).trim() || '0', 8); const type = str(156, 1) || '0'; const magic = str(257, 5); if (!Number.isFinite(size) || size < 0 || at + 512 + size > tar.length) throw new Error('The archive is damaged');
    const data = tar.subarray(at + 512, at + 512 + size); at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = data.toString('utf8').replace(/\0+$/, ''); continue; }
    if (type === 'x' || type === 'g') { const p = /\d+ path=([^\n]+)\n/.exec(data.toString('utf8')); if (type === 'x' && p) longName = p[1]; continue; }
    let name = longName ?? (magic === 'ustar' && str(345, 155) ? `${str(345, 155)}/${str(0, 100)}` : str(0, 100)); longName = null;
    if (type === '5') continue;
    if (type !== '0') throw new Error(`The archive holds a link or a special file: ${name}`);
    name = name.replace(/^\.\//, '').replace(/^package\//, '');
    if (!name || name.startsWith('/') || name.includes('\\') || name.split('/').some((p) => p === '..' || p === '') || /[\0-\x1f]/.test(name)) throw new Error(`The archive holds a wrong path: ${name.slice(0, 80)}`);
    total += size; if (files.size >= max.files || total > max.bytes) throw new Error('The archive is too large');
    files.set(name, Buffer.from(data));
  }
  return files;
}

/** Writes a .tgz that is the same byte for byte for the same files, so the hash of a package can be repeated. */
export function makeTgz(files: Map<string, Uint8Array>): Buffer {
  const out: Buffer[] = [];
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const h = Buffer.alloc(512); let base = name; let prefix = '';
    if (Buffer.byteLength(name) > 100) { const cut = [...name.matchAll(/\//g)].map((m) => m.index).find((i) => i <= 155 && Buffer.byteLength(name.slice(i + 1)) <= 100); if (cut === undefined) throw new Error(`The path is too long: ${name}`); prefix = name.slice(0, cut); base = name.slice(cut + 1); }
    h.write(base, 0, 100); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116); h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\0' + '00', 257); h.write(prefix, 345, 155);
    h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 148); out.push(h, Buffer.from(data), Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  out.push(Buffer.alloc(1024)); const z = gzipSync(Buffer.concat(out), { level: 9 }); z[9] = 255; return z;
}

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export interface Finding { step: 'archive' | 'manifest' | 'secrets' | 'dependencies' | 'code' | 'access' | 'listing' | 'sandbox' | 'attack' | 'cost'; severity: Severity; blocking: boolean; title: string; detail?: string; location?: string; fix?: string }

/** Things that have no place in an agent package. The sandbox stops them anyway; the check explains it to the supplier. */
const CODE_RULES: { re: RegExp; title: string; fix: string; severity: Severity; blocking: boolean; lang?: 'js' | 'py' }[] = [
  { re: /\b(?:eval|new Function)\s*\(/, title: 'Code is built from text and executed', fix: 'Remove eval and new Function', severity: 'high', blocking: true, lang: 'js' },
  { re: /\b(?:eval|exec)\s*\(|\b__import__\s*\(|\bmarshal\.loads/, title: 'Code is built from text and executed', fix: 'Remove eval, exec and __import__', severity: 'high', blocking: true, lang: 'py' },
  { re: /child_process|\bprocess\.binding\b|\bworker_threads\b/, title: 'The package starts other programs', fix: 'Agents run in one process. Remove child_process', severity: 'high', blocking: true, lang: 'js' },
  { re: /\bimport\s+(?:subprocess|ctypes|socket|pty)\b|\bfrom\s+(?:subprocess|ctypes|socket|pty)\b|\bos\.(?:system|popen|exec|fork)/, title: 'The package starts other programs or opens sockets', fix: 'Use agent.http for network requests', severity: 'high', blocking: true, lang: 'py' },
  { re: /\b(?:require|import)\s*\(?\s*['"](?:node:)?(?:net|tls|dgram|dns|http2?|https)['"]/, title: 'The package opens network connections by itself', fix: 'Use agent.http.fetch, which follows the manifest', severity: 'medium', blocking: false, lang: 'js' },
  { re: /\/etc\/(?:passwd|shadow)|\/proc\/self|169\.254\.169\.254|metadata\.google\.internal/, title: 'The package looks for system or cloud data', fix: 'Remove these addresses', severity: 'critical', blocking: true },
  { re: /\b(?:stratum\+tcp|xmrig|coinhive|cryptonight)\b/i, title: 'The package looks like a miner', fix: 'Remove it', severity: 'critical', blocking: true },
  { re: /(?:[A-Za-z0-9+/]{2000,}={0,2})/, title: 'A long block of encoded data is hidden in the code', fix: 'Keep data in a readable file', severity: 'medium', blocking: false },
  { re: /(?:\\x[0-9a-f]{2}){60,}/i, title: 'The code is obfuscated', fix: 'Send readable code. We do not show it to buyers', severity: 'high', blocking: true },
];
/** Known bad versions that we keep locally, so the check also works without a network. */
const ADVISORIES: { eco: 'npm' | 'pypi'; name: string; bad: (v: number[]) => boolean; severity: Severity; note: string }[] = [
  { eco: 'npm', name: 'event-stream', bad: (v) => v.join('.') === '3.3.6', severity: 'critical', note: 'Contains stolen-wallet code' }, { eco: 'npm', name: 'ua-parser-js', bad: (v) => ['0.7.29', '0.8.0', '1.0.0'].includes(v.join('.')), severity: 'critical', note: 'Contains a miner' },
  { eco: 'npm', name: 'lodash', bad: (v) => lt(v, [4, 17, 21]), severity: 'high', note: 'Command injection, fixed in 4.17.21' }, { eco: 'npm', name: 'minimist', bad: (v) => lt(v, [1, 2, 6]), severity: 'critical', note: 'Prototype pollution, fixed in 1.2.6' }, { eco: 'npm', name: 'node-fetch', bad: (v) => lt(v, [2, 6, 7]), severity: 'high', note: 'Leaks headers on redirect, fixed in 2.6.7' }, { eco: 'npm', name: 'axios', bad: (v) => lt(v, [1, 7, 4]), severity: 'high', note: 'Server-side request forgery, fixed in 1.7.4' },
  { eco: 'pypi', name: 'pyyaml', bad: (v) => lt(v, [5, 4]), severity: 'critical', note: 'Runs code from a file, fixed in 5.4' }, { eco: 'pypi', name: 'requests', bad: (v) => lt(v, [2, 32, 0]), severity: 'medium', note: 'Fixed in 2.32.0' }, { eco: 'pypi', name: 'urllib3', bad: (v) => lt(v, [1, 26, 17]), severity: 'high', note: 'Leaks cookies on redirect, fixed in 1.26.17' }, { eco: 'pypi', name: 'jinja2', bad: (v) => lt(v, [3, 1, 6]), severity: 'high', note: 'Sandbox escape, fixed in 3.1.6' }, { eco: 'pypi', name: 'pillow', bad: (v) => lt(v, [10, 3, 0]), severity: 'high', note: 'Buffer overflow, fixed in 10.3.0' },
];
function lt(a: number[], b: number[]) { for (let i = 0; i < b.length; i++) { if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) < b[i]; } return false; }
export interface Dependency { ecosystem: 'npm' | 'pypi'; name: string; version: string | null }
export function dependencies(files: Map<string, Uint8Array>): Dependency[] {
  const text = (n: string) => { const f = files.get(n); return f ? Buffer.from(f).toString('utf8') : null; }; const out = new Map<string, Dependency>(); const add = (d: Dependency) => out.set(`${d.ecosystem}:${d.name}@${d.version}`, d);
  try { const l = JSON.parse(text('package-lock.json') ?? 'null'); for (const [k, v] of Object.entries<any>(l?.packages ?? {})) if (k) add({ ecosystem: 'npm', name: k.split('node_modules/').pop()!, version: v.version ?? null }); } catch { /* reported by the archive step */ }
  if (![...out.values()].some((d) => d.ecosystem === 'npm')) try { const p = JSON.parse(text('package.json') ?? 'null'); for (const [n, v] of Object.entries<string>(p?.dependencies ?? {})) add({ ecosystem: 'npm', name: n, version: /^\d+\.\d+\.\d+/.test(v) ? v : null }); } catch { /* same */ }
  for (const line of (text('requirements.txt') ?? '').split('\n')) { const m = /^\s*([A-Za-z0-9_.-]+)\s*(?:==\s*([\w.]+))?/.exec(line.replace(/#.*/, '')); if (m && m[1]) add({ ecosystem: 'pypi', name: m[1].toLowerCase().replace(/_/g, '-'), version: m[2] ?? null }); }
  return [...out.values()];
}
const CODE_EXT = /\.(?:js|mjs|cjs|ts|py|json|ya?ml|txt|md|toml|cfg|ini|env|sh)$/i;
const TEXT_NAMES = /(?:^|\/)(?:\.env[\w.]*|Dockerfile|Makefile)$/;

/** Static checks of a package. The command line runs the same ones before anything is uploaded. */
/** A module of a local agent may ask only the app. Any other import would be a way out of its walls. */
export function wasmProblem(b: Uint8Array): string | null {
  if (b.length < 8 || b[0] !== 0 || b[1] !== 0x61 || b[2] !== 0x73 || b[3] !== 0x6d || b[4] !== 1) return 'The module of the agent is not WebAssembly';
  if (b.length > 20 << 20) return 'The module of the agent is larger than 20 MB';
  let at = 8; const num = () => { let r = 0; for (let i = 0; i < 5; i++) { const x = b[at++] ?? 0; r += (x & 0x7f) * 2 ** (7 * i); if (!(x & 0x80)) break; } return r; };
  const text = () => { const n = num(); const s = Buffer.from(b.subarray(at, at + n)).toString('utf8'); at += n; return s; }; const names = new Set<string>();
  while (at < b.length) {
    const id = b[at++]; const size = num(); const end = at + size; if (end > b.length) return 'The module of the agent is damaged';
    if (id === 2) for (let n = num(); n > 0 && at < end; n--) { const from = text(); const name = text(); const kind = b[at++]; if (from !== 'agentut' || name !== 'request' || kind !== 0) return `The module asks for ${`${from}.${name}`.slice(0, 60)}, which no agent can have`; num(); }
    if (id === 7) for (let n = num(); n > 0 && at < end; n--) { names.add(text()); at++; num(); }
    at = end;
  }
  const lost = ['memory', 'alloc', 'run'].find((n) => !names.has(n)); return lost ? `The module has no “${lost}”` : null;
}

export function scanFiles(files: Map<string, Uint8Array>, given?: Manifest): { findings: Finding[]; manifest: Manifest | null } {
  const f: Finding[] = []; let manifest = given ?? null; const yaml = files.get('agent.yaml') ?? files.get('agent.yml');
  if (yaml) { const r = parseManifest(Buffer.from(yaml).toString('utf8')); if (r.ok) manifest = r.manifest; else for (const e of r.errors) f.push({ step: 'manifest', severity: 'high', blocking: true, title: e.message, location: `agent.yaml: ${e.path}` }); }
  else if (!given) f.push({ step: 'manifest', severity: 'high', blocking: true, title: 'The package has no agent.yaml', fix: 'Put agent.yaml in the root folder of the package' });
  if (manifest?.entry && !files.has(manifest.entry)) f.push({ step: 'archive', severity: 'high', blocking: true, title: `The entry file ${manifest.entry} is missing`, location: 'agent.yaml: entry', fix: 'Build the code before you pack it' });
  const vendored = (n: string) => /(?:^|\/)(?:node_modules|site-packages|vendor)\//.test(n);
  for (const [name, data] of files) {
    if (manifest?.format === 'local' && name === manifest.entry) { const w = wasmProblem(data); if (w) f.push({ step: 'code', severity: 'critical', blocking: true, title: w, location: name, fix: 'Build the agent with the kit for local agents' }); continue; }
    if (/\.(?:exe|dll|so|dylib|node|bin|jar|class|pyc|wasm)$/i.test(name) || (data.length > 4 && data[0] === 0x7f && data[1] === 0x45 && data[2] === 0x4c)) { f.push({ step: 'archive', severity: 'high', blocking: true, title: 'The package holds a compiled program', location: name, fix: 'Send source code only' }); continue; }
    if (!CODE_EXT.test(name) && !TEXT_NAMES.test(name)) continue; const text = Buffer.from(data).toString('utf8');
    if (!vendored(name)) for (const p of SECRET_PATTERNS) { const m = p.re.exec(text); if (m) f.push({ step: 'secrets', severity: 'critical', blocking: true, title: `The package holds ${p.label}`, location: `${name}:${text.slice(0, m.index).split('\n').length}`, fix: 'Remove it from the package and replace it at the service, because it may be known already' }); }
    const lang = /\.(?:m?js|cjs|ts)$/.test(name) ? 'js' : /\.py$/.test(name) ? 'py' : null; if (!lang) continue;
    for (const r of CODE_RULES) { if (r.lang && r.lang !== lang) continue; const m = r.re.exec(text); if (m) f.push({ step: 'code', severity: vendored(name) ? 'low' : r.severity, blocking: r.blocking && !vendored(name), title: r.title, location: `${name}:${text.slice(0, m.index).split('\n').length}`, fix: r.fix }); }
    if (manifest && !vendored(name)) for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) { const h = m[1].toLowerCase(); if (!manifest.network.allow.includes(h) && !/(?:^|\.)example\.(?:com|org|net)$/.test(h) && !['www.w3.org', 'schemas.microsoft.com', 'json-schema.org'].includes(h)) { f.push({ step: 'access', severity: 'low', blocking: false, title: `The code mentions ${h}, which is not in the manifest`, location: name, fix: 'Add the address to network.allow with a reason, or remove it' }); break; } }
  }
  for (const d of dependencies(files)) { if (!d.version) { f.push({ step: 'dependencies', severity: 'low', blocking: false, title: `The version of ${d.name} is not fixed`, fix: 'Add a lock file or write an exact version' }); continue; } const v = d.version.split(/[.-]/).map(Number); for (const a of ADVISORIES) if (a.eco === d.ecosystem && a.name === d.name && a.bad(v)) f.push({ step: 'dependencies', severity: a.severity, blocking: ['high', 'critical'].includes(a.severity), title: `${d.name} ${d.version} has a known problem`, detail: a.note, fix: `Update ${d.name}` }); }
  return { findings: f, manifest };
}
