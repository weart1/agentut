#!/usr/bin/env node
// Starts everything that is already built, runs one command and stops everything again. The pipeline and people use it for browser tests:
//   pnpm build && DEMO_DAYS=40 pnpm db:seed && node scripts/stand.mjs -- pnpm --filter @agentut/e2e exec playwright test --trace off
// Logs of the parts go to .data/stand.
import { spawn } from 'node:child_process';
import { mkdirSync, openSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { feed, pair } from '../apps/desktop/scripts/sign.mjs';

const root = new URL('..', import.meta.url).pathname; const at = process.argv.indexOf('--'); const command = at < 0 ? [] : process.argv.slice(at + 1); if (!command.length) { console.error('Usage: stand.mjs [--phone] -- command'); process.exit(2); }
const logs = join(root, '.data/stand'); mkdirSync(logs, { recursive: true }); const kids = []; const answers = (url) => fetch(url, { redirect: 'manual' }).then((r) => r.status < 500, () => false);
for (const p of [3000, 3003, 4000, 4001, ...(process.argv.slice(0, at).includes('--phone') ? [3010] : [])]) if (await answers(`http://localhost:${p}/`)) { console.error(`Something already answers on ${p}. Stop it first`); process.exit(1); }
const start = (name, args, cwd, env = {}) => { const out = openSync(join(logs, `${name}.log`), 'w'); const c = spawn(process.execPath, args, { cwd: join(root, cwd), env: { ...process.env, DEV_LOGIN: 'true', DEV_ACCESS_MINUTES: '60', ...env }, stdio: ['ignore', out, out] }); c.on('exit', (code) => { if (!done) { console.error(`${name} ended with ${code}, see .data/stand/${name}.log`); finish(1); } }); kids.push(c); };
let done = false; const finish = (code) => { if (done) return; done = true; for (const c of kids) c.kill(); downloads.close(); setTimeout(() => process.exit(code), 500); }; for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => finish(130));

// A signed list of versions for the page with downloads.
const url = 'http://localhost:4700/desktop/1.0.0'; const file = (os, arch, kind, size) => ({ os, arch, kind, url: `${url}/agentut-${os}-${arch}.${kind}`, size, sha256: 'a3f1'.repeat(16) });
const list = feed({ version: '1.0.0', notes: ['First version.'], builds: { 'macos-aarch64': { data: Buffer.from('x'), url } }, downloads: [file('macos', 'aarch64', 'dmg', 9.4e6), file('macos', 'x86_64', 'dmg', 9.9e6), file('windows', 'x86_64', 'exe', 3.05e6), file('windows', 'aarch64', 'exe', 2.9e6), file('windows', 'x86_64', 'msi', 4.1e6)] }, pair().secret);
const downloads = createServer((q, r) => r.end(list.json)).listen(4700, 'localhost');

const next = 'node_modules/next/dist/bin/next'; start('api', ['--no-deprecation', 'dist/main.js'], 'apps/api'); start('console', ['--no-deprecation', 'dist/main-admin.js'], 'apps/api');
start('site', [next, 'start', '-p', '3000'], 'apps/web', { DESKTOP_FEED_URL: 'http://localhost:4700/desktop/feed.json' }); start('admin', [next, 'start', '-p', '3003'], 'apps/admin', { ADMIN_API_URL: 'http://localhost:4001' });
const wanted = ['http://localhost:4000/readyz', 'http://localhost:4001/readyz', 'http://localhost:3000/robots.txt', 'http://localhost:3003/sign-in']; if (process.argv.slice(0, at).includes('--phone')) { start('phone', ['scripts/preview.mjs'], 'apps/mobile'); wanted.push('http://localhost:3010/'); }
for (let i = 0; !done && !(await Promise.all(wanted.map(answers))).every(Boolean); i++) { if (i > 240) { console.error('Not everything has started in 2 minutes, see .data/stand'); finish(1); } await new Promise((r) => setTimeout(r, 500)); }
if (!done) { console.log('Everything answers'); spawn(command[0], command.slice(1), { cwd: root, stdio: 'inherit' }).on('exit', (code) => finish(code ?? 1)).on('error', (e) => { console.error(e.message); finish(1); }); }
