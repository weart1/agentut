#!/usr/bin/env node
// Design rules that can be seen in the text of the code. How the screens look is checked by tests/e2e/specs/design.spec.ts.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname; const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').filter(Boolean);
const theme = readFileSync(`${root}packages/ui/src/theme.css`, 'utf8'); const known = new Set((theme.match(/#[0-9a-fA-F]{6}\b/g) ?? []).map((c) => c.toLowerCase()));
for (const c of ['#fff', '#000', '#ffffff', '#000000']) known.add(c);
const screen = (f) => /^(apps\/(web|admin|mobile|status|desktop)|packages\/ui)\//.test(f) && /\.(tsx?|css|mjs|html|js)$/.test(f) && !/(^|\/)(test|scripts|modules)\//.test(f);
const words = (f) => screen(f) || /^(apps\/api\/(src|documents)|packages\/(shared|cli|sdk|sdk-python)|docs\/api)\//.test(f) && /\.(tsx?|md|py|json|mjs)$/.test(f);
const rules = [
  // The product speaks English only (language of the specification of 2026).
  { of: (f) => words(f) && !/\/test\//.test(f), bad: /\p{Script=Cyrillic}/u, say: 'text in the product is English only' },
  // The filter of promises itself, the examples for its tests and the rules for suppliers name these words on purpose.
  { of: (f) => words(f) && !/shared\/src\/(safety|builder)|documents\/acceptable-use|\/test\//.test(f), bad: /^(?!.*Remove promises).*\b(guaranteed|100% safe|risk-free)\b/i, say: 'we do not promise what nobody can promise' },
  { of: (f) => words(f) && !/\/test\//.test(f), bad: /[€£₽]\s?\d/, say: 'all prices are in US dollars' },
  // The owner of the specification has another market, nothing of it is used here.
  { of: words, bad: /playerok/i, say: 'no material of other products' },
  { of: (f) => screen(f) && f !== 'packages/ui/src/theme.css', bad: /\btext-\[\d/, say: 'text has only the sizes of the design system' },
  { of: screen, bad: /fontSize: ?(\d|1[01])(\.\d+)?\b(?!\d)/, say: 'text is never smaller than 12' },
  { of: (f) => screen(f) && !/surface\.android/.test(f), bad: /(?<![\w-])dark:[a-z]/, say: 'the site has one white theme, see docs/adr' },
  { of: (f) => screen(f) && /\/(web|admin|ui)\//.test(f) && f !== 'packages/ui/src/theme.css', bad: /\b(bg|text|border)-(red|blue|green|yellow|gray|slate|zinc|purple|orange|amber|pink|indigo|emerald)-\d{2,3}\b/, say: 'colours come from the design system' },
];
let bad = 0; const tell = (f, n, say, line) => { bad++; console.log(`${f}:${n}  ${say}\n    ${line.trim().slice(0, 140)}`); };
for (const f of files) {
  const mine = rules.filter((r) => r.of(f)); if (!mine.length) continue; let text; try { text = readFileSync(root + f, 'utf8'); } catch { continue; }
  text.split('\n').forEach((line, i) => { for (const r of mine) if (r.bad.test(line)) tell(f, i + 1, r.say, line.slice(Math.max(0, line.search(r.bad) - 40))); if (screen(f) && !/theme|cover|icon|mobile\/src\/ui\/logos|status\/src\/page|device\.web|assets|web\/film\/launch/.test(f)) for (const c of line.match(/#[0-9a-fA-F]{6}\b/g) ?? []) if (!known.has(c.toLowerCase())) tell(f, i + 1, `the colour ${c} is not in the design system`, line.slice(Math.max(0, line.indexOf(c) - 40))); });
}
console.log(bad ? `${bad} places break the design rules` : 'The design rules hold'); process.exit(bad ? 1 : 0);
