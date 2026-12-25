#!/usr/bin/env node
// Looks for keys and passwords in the files that git knows, and with --history in everything that was ever committed.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname; const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 30 });
const KINDS = [
  ['AWS key', /\b(AKIA|ASIA)[A-Z0-9]{16}\b/], ['Stripe key', /\b(sk|rk)_(live|test)_[A-Za-z0-9]{20,}/], ['Stripe webhook secret', /\bwhsec_[A-Za-z0-9]{24,}/], ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/], ['key of a model provider', /\bsk-(proj-)?[A-Za-z0-9]{32,}/],
  ['GitHub token', /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{30,}/], ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{20,}/], ['Google key', /\bAIza[A-Za-z0-9_-]{35}\b/], ['npm token', /\bnpm_[A-Za-z0-9]{36}\b/], ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----(?!\s*(\.{3}|…))/],
  ['password in an address', /\b(?:postgres(?:ql)?|mysql|redis|amqp|mongodb(?:\+srv)?|https?):\/\/[^\s:/@'"`$]+:(?!(?:[a-z]+_)?dev@|postgres@|\$|<|\*|password@|not-|…)[^\s@/'"`$]{6,}@/],
];
// Values that are public on purpose. Each one has a reason, and a new one needs a second person in the review.
const FINE = [
  [/^apps\/api\/src\/core\/(config|keys|crypto|session)\.ts$/, 'keys for development; production refuses to start with them'],
  [/(^|\/)(test|tests)\//, 'made-up values of tests'], [/^docs\/api\//, 'examples in the description of the API'],
];
const NAMES = /(^|\/)(\.env(\.(?!example)[^/]+)?|credentials(\.json)?|id_(rsa|ed25519|ecdsa)|[^/]+\.(p12|pfx|jks|keystore|p8|key))$/;
let bad = 0; const look = (where, text) => { for (const [kind, re] of KINDS) { const m = re.exec(text); if (m) { bad++; console.log(`${where}  ${kind}: ${m[0].slice(0, 12)}…`); } } };
if (process.argv.includes('--history')) {
  let at = ''; let file = ''; for (const l of git('log', '-p', '--all', '--no-color', '--unified=0', '--format=commit %h').split('\n')) { if (l.startsWith('commit ')) at = l.slice(7); else if (l.startsWith('+++ b/')) file = l.slice(6); else if (l.startsWith('+') && !FINE.some(([re]) => re.test(file))) look(`${at} ${file}`, l.slice(1, 20_000)); }
} else for (const f of git('ls-files', '-co', '--exclude-standard').split('\n').filter(Boolean)) {
  if (NAMES.test(f)) { bad++; console.log(`${f}  a file with this name must not be in the repository`); } if (FINE.some(([re]) => re.test(f))) continue;
  try { if (statSync(root + f).size > 5e6) continue; const t = readFileSync(root + f); if (t.subarray(0, 8000).includes(0)) continue; t.toString('utf8').split('\n').forEach((l, i) => look(`${f}:${i + 1}`, l)); } catch { /* removed, but not committed yet */ }
}
console.log(bad ? `${bad} possible secrets. A real one has to be replaced at its owner, removing it from the code is not enough` : 'No secrets found'); process.exit(bad ? 1 : 0);
