// Every address of the site that the apps, the letters and the notifications open has a page. Run: node scripts/check-links.mjs
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'; import { join, relative, sep } from 'node:path'; import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)); const SKIP = ['node_modules', '.next', 'dist', 'dist-native', 'target', '.expo', 'test', 'demo'];
const files = (d, re) => (existsSync(d) ? readdirSync(d) : []).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? (SKIP.includes(n) ? [] : files(f, re)) : re.test(n) ? [f] : []; });
/** Addresses of a Next.js or Expo application as lists of parts: a word, `*` for one value and `**` for the rest. */
const routes = (d, page) => files(d, page).map((f) => relative(d, f).split(sep).slice(0, page.test('page.tsx') ? -1 : undefined).map((p) => p.replace(/\.tsx?$/, '')).filter((p) => !/^\(.*\)$/.test(p) && p !== 'index').map((p) => (p.startsWith('[...') || p.startsWith('[[') ? '**' : p.startsWith('[') ? '*' : p)));
const site = routes(join(root, 'apps/web/src/app'), /^(page|route)\.tsx?$/); const desk = routes(join(root, 'apps/admin/src/app'), /^page\.tsx$/);
const HOLE = '\u0000'; const parts = (p) => p.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, HOLE).replace(/\$\{.*$/, HOLE).split(/[?#]/)[0].split('/').filter(Boolean);
/** A value inserted into the text fits a word or a value, and may be a part of a word. */
const fits = (p, list) => list.some((r) => { const x = parts(p); if (r.at(-1) === '**') return x.length >= r.length - 1 && r.slice(0, -1).every((v, i) => v === '*' || v === x[i]); return r.length === x.length && r.every((v, i) => (x[i].includes(HOLE) ? v === '*' || x[i] === HOLE || (i === x.length - 1 && x[i] === v + HOLE) : v === '*' || v === x[i])); });
const P = String.raw`(?:'(\/[^'\n]*)'|"(\/[^"\n]*)"|\x60(\/[^\x60\n]*)\x60)`;
const LOOK = [
  ['apps/desktop/ui/src', /\.tsx?$/, [`openSite\\(\\s*${P}`], site], ['apps/desktop/ui/src', /\.tsx?$/, [`\\['[^']+', ${P}\\]`], [...site, ...['', 'new', 'approvals', 'local', 'folders', 'undo', 'activity', 'settings', 'settings/*', 'update'].map((x) => x.split('/').filter(Boolean))]], ['apps/mobile/src', /\.tsx?$/, [`\\bsite\\(\\s*${P}`, `\\bopen\\(\\s*${P}`], site],
  ['apps/desktop/core/src', /\.rs$/, [`"site_path":\\s*${P}`], site], ['apps/api/src', /\.ts$/, [`\\blink:\\s*${P}`, `\\bnext:\\s*${P}`, `WEB_URL\\}(\\/[^\\x60'"\\s?]*)`], site], ['apps/web/src', /\.tsx?$/, [`href=\\{?${P}`, `router\\.(?:push|replace)\\(\\s*${P}`, `redirect\\(\\s*${P}`], site], ['apps/admin/src', /\.tsx?$/, [`href=\\{?${P}`, `router\\.(?:push|replace)\\(\\s*${P}`], desk],
];
const NOT = /^\/(\.well-known|api|v1|deploy|scim|webhooks|downloads|icons?|brand)\//; const bad = []; let n = 0;
for (const [dir, ext, kinds, list] of LOOK) for (const f of files(join(root, dir), ext)) { const text = readFileSync(f, 'utf8'); for (const k of kinds) for (const m of text.matchAll(new RegExp(k, 'g'))) { const p = m.slice(1).find(Boolean); if (!p || NOT.test(p.replace(/\$\{.*/, "") + "/") || p.startsWith('//')) continue; n += 1; if (!fits(p, list) && !existsSync(join(root, 'apps/web/public', p.split(/[?#]/)[0]))) bad.push(`${relative(root, f)}:${text.slice(0, m.index).split('\n').length} opens ${p}, and there is no such page`); } }
if (bad.length) { console.error([...new Set(bad)].join('\n')); process.exit(1); } console.log(`${n} addresses lead to pages that exist`);
