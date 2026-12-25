#!/usr/bin/env node
// The documents tell the truth: links lead to files, named files exist, every screen and requirement has code and a test that names it.
// Run: node scripts/check-docs.mjs
import { execFileSync } from 'node:child_process'; import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'; import { dirname, join, relative } from 'node:path'; import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)); const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter((f) => f && existsSync(join(root, f)));
const dirs = new Set(tracked.flatMap((f) => { const all = []; for (let d = dirname(f); d !== '.'; d = dirname(d)) all.push(d); return all; })); const known = new Set([...tracked, ...dirs]); const bad = []; const say = (f, n, t) => bad.push(`${f}:${n}  ${t}`); const read = (f) => readFileSync(join(root, f), 'utf8');

const docs = tracked.filter((f) => /\.md$/.test(f) && (/^(docs|infra)\//.test(f) || /^(README|(apps|packages|tests)\/[^/]+\/README)\.md$/.test(f)));
const slug = (h) => h.trim().toLowerCase().replace(/[`*]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-'); const heads = (f) => new Set([...read(f).matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1])));
/** Named by the documents, but made by a build or by a person, never kept here. */
const MADE = /(^|\/)(dist|node_modules|\.data|\.next|target|report|results)(\/|$)|\.tfvars$|\.env$|report\.json$/;
const START = /^(apps|packages|infra|scripts|tests|docs|\.github)\//;
const outside = (text) => { let code = false; return text.split('\n').map((l) => { if (/^\s*```/.test(l)) { code = !code; return ''; } return code ? '' : l; }); };
for (const f of docs) outside(read(f)).forEach((line, i) => {
  for (const [, to] of line.replace(/`[^`]*`/g, '').matchAll(/\]\(([^)\s]+)\)/g)) { if (/^(https?:|mailto:)/.test(to)) continue; const [path, hash] = to.split('#'); const at = path ? relative(root, join(root, dirname(f), decodeURI(path))) : f; if (at && !known.has(at)) say(f, i + 1, `the link leads nowhere: ${to}`); else if (hash && /\.md$/.test(at) && !heads(at).has(decodeURI(hash).toLowerCase())) say(f, i + 1, `no such heading: ${to}`); }
  for (const [, code] of line.matchAll(/`([^`\s]+)`/g)) { const path = code.replace(/[/:]$/, '').replace(/:\d+$/, ''); if (!START.test(path) || MADE.test(path) || /[<>$]/.test(path)) continue; const base = path.includes('*') ? path.slice(0, path.indexOf('*')).replace(/\/?[^/]*$/, '') : path; if (!known.has(base) && !known.has(join(dirname(f), base))) say(f, i + 1, `no such file: ${code}`); }
});

// Names of the tests. A code in a name is its label: `SUP-1..4` means all four.
const tests = tracked.filter((f) => /(\/(test|tests|specs)\/.*\.(ts|mjs|rs)|\.spec\.ts)$/.test(f)); const names = new Map(tests.map((f) => [f, [...read(f).matchAll(/\b(?:it|test|describe)(?:\.(?!each\b)\w+)*(?:\.each\(.*?\))?\((['"`])((?:\\.|(?!\1).)*)\1/g), ...read(f).matchAll(/fn ()(\w+)\(/g)].map((m) => m[2])]));
const codes = (t) => [...t.matchAll(/\b([A-Z]+)-(\d+)(?:\.\.(\d+))?/g)].flatMap(([, k, a, b]) => Array.from({ length: (b ?? a) - a + 1 }, (_, i) => `${k}-${a.length > 1 && a[0] === '0' ? a : +a + i}`)); const labels = new Map(); for (const [f, list] of names) for (const n of list) for (const c of codes(n)) labels.set(c, [...(labels.get(c) ?? []), f]);
const all = new Set([...names.values()].flat().map((n) => n.replace(/\\(.)/g, '$1'))); const PLACES = ['', 'apps/api/src/modules/', 'apps/web/src/app/', 'apps/admin/src/app/(desk)/', 'apps/mobile/src/app/', 'apps/desktop/ui/src/screens/'];

const T = 'docs/traceability.md'; const rows = new Map(); read(T).split('\n').forEach((line, i) => {
  const cells = line.split('|').map((x) => x.trim()); const code = cells[1]; if (!/^[A-Z]+-\d+a?$/.test(code ?? '')) return; if (rows.has(code)) say(T, i + 1, `${code} is written twice`); rows.set(code, i + 1);
  for (const cell of cells.slice(2)) for (const [, x] of cell.matchAll(/`([^`]+)`/g)) { if (START.test(x) || /^[\w-]+\.(test|spec)\.(ts|mjs)$/.test(x)) continue; if (/^[\w()[\]./-]+$/.test(x) && !PLACES.some((p) => known.has(p + x))) say(T, i + 1, `${code}: no such place: ${x}`); }
  const last = cells.at(-2); for (const [, name] of last.matchAll(/«([^»]+)»/g)) if (!all.has(name)) say(T, i + 1, `${code}: no test is called «${name}»`);
  const files = [...last.matchAll(/`([\w-]+\.(?:test|spec)\.ts)`/g)].map((m) => m[1]); const others = codes(last); const mine = /^[A-Z]{3,}-/.test(code) && !code.startsWith('DES'); for (const f of files) if (!tests.some((t) => t.endsWith(`/${f}`))) say(T, i + 1, `${code}: no such test file: ${f}`); else if (mine && ![code, ...others].some((c) => (labels.get(c) ?? []).some((t) => t.endsWith(`/${f}`)))) say(T, i + 1, `${code}: ${f} has no test with this code`);
  for (const c of others) if (!labels.has(c)) say(T, i + 1, `${code}: no test is marked ${c}`); if (mine && !files.length && !/\]\(|—|Не сделано|[Уу]чебная/.test(last)) say(T, i + 1, `${code}: no test`);
});
const WANTED = { B: 35, C: 16, S: 22, A: 17, P: 8, D: 10, ACC: 8, CAT: 8, BUY: 8, INS: 7, RUN: 10, SUP: 10, ORG: 8, APP: 10, SEC: 14, PAY: 12, EU: 9, CHAT: 11, DES: 11 };
for (const [k, n] of Object.entries(WANTED)) for (let i = 1; i <= n; i++) { const c = `${k}-${k.length === 1 || k === 'DES' ? String(i).padStart(2, '0') : i}`; if (!rows.has(c)) say(T, 1, `${c} is missing`); }
const lost = [...labels].filter(([c]) => /^(ACC|CAT|BUY|INS|RUN|SUP|ORG|APP|SEC|PAY|EU|CHAT)-/.test(c)).flatMap(([c, fs]) => { const line = read(T).split('\n')[rows.get(c) - 1] ?? ''; return [...new Set(fs)].filter((f) => !line.includes(f.split('/').at(-1))).map((f) => `${c} is also tested in ${f.split('/').at(-1)}`); });

console.log(bad.join('\n') || `${docs.length} documents hold: ${rows.size} screens and requirements, ${all.size} names of tests`); if (process.argv.includes('--more')) console.log(lost.join('\n')); process.exit(bad.length ? 1 : 0);
