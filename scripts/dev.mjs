#!/usr/bin/env node
// Everything on one computer: pnpm dev
//   the site on 3000, the status page on 3002, the console on 3003, the API on 4000 and 4001.
// Needs PostgreSQL 16 on 5432. When nothing answers there and Docker is installed, the script starts one in Docker.
import { spawn, spawnSync } from 'node:child_process';
import { connect } from 'node:net';

const root = new URL('..', import.meta.url).pathname; try { process.loadEnvFile(`${root}.env`); } catch { /* there is no file: the defaults are enough */ } const kids = []; const colour = { api: 34, console: 36, site: 32, admin: 35, status: 33 };
const step = (what, cmd, args, cwd = root) => { console.log(`• ${what}`); const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, DEV_LOGIN: 'true' } }); if (r.status !== 0) { console.error(`${what}: did not work`); process.exit(1); } };
const answers = (port) => new Promise((ok) => { const s = connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true); }); s.once('error', () => ok(false)); });
const until = async (port, what) => { for (let i = 0; i < 240; i++) { if (await answers(port)) return; await new Promise((r) => setTimeout(r, 500)); } console.error(`${what} does not answer on ${port}`); stop(1); };
function start(name, args, cwd, env = {}) {
  const c = spawn(process.execPath, args, { cwd: `${root}${cwd}`, env: { ...process.env, DEV_LOGIN: 'true', FORCE_COLOR: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); kids.push(c); const tag = `\x1b[${colour[name]}m${name.padEnd(8)}\x1b[0m`;
  for (const s of [c.stdout, c.stderr]) { let rest = ''; s.on('data', (x) => { const l = (rest + x).split('\n'); rest = l.pop(); for (const y of l) if (y.trim() && !/RouterExplorer|RoutesResolver|InstanceLoader/.test(y)) console.log(`${tag} ${y}`); }); } c.on('exit', (code) => { if (!stopping) { console.error(`${tag} ended with ${code}`); stop(1); } });
}
let stopping = false; function stop(code = 0) { if (stopping) return; stopping = true; for (const c of kids) c.kill(); setTimeout(() => process.exit(code), 800); } process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());

for (const p of [3000, 3002, 3003, 4000, 4001]) if (await answers(p)) { console.error(`Something already answers on ${p}. Stop it first`); process.exit(1); }
if (!(await answers(5432))) {
  if (spawnSync('docker', ['--version']).status !== 0) { console.error('Start PostgreSQL 16 on 5432 with the user postgres and the password postgres, or install Docker'); process.exit(1); }
  step('PostgreSQL in Docker', 'docker', ['run', '--detach', '--name', 'agentut-db', '--restart', 'unless-stopped', '--publish', '127.0.0.1:5432:5432', '--env', 'POSTGRES_PASSWORD=postgres', 'postgres:16-alpine']); await until(5432, 'PostgreSQL'); await new Promise((r) => setTimeout(r, 3000));
}
step('Shared packages', 'pnpm', ['run', 'build:packages']); step('API', 'pnpm', ['--filter', '@agentut/api', 'run', 'build']); step('Database', 'pnpm', ['--filter', '@agentut/api', 'run', 'db:migrate']);
start('api', ['--no-deprecation', '--watch-path=dist', 'dist/main.js'], 'apps/api'); await until(4000, 'The API'); start('console', ['--no-deprecation', '--watch-path=dist', 'dist/main-admin.js'], 'apps/api', { INLINE_WORKER: 'false' });
const agents = await fetch('http://127.0.0.1:4000/v1/agents').then((r) => r.json()).catch(() => null); if (!agents?.items?.length) step('Demo shop, it takes a minute or two', 'pnpm', ['--filter', '@agentut/api', 'run', 'db:seed']);
start('site', ['node_modules/next/dist/bin/next', 'dev', '-p', '3000'], 'apps/web'); start('admin', ['node_modules/next/dist/bin/next', 'dev', '-p', '3003'], 'apps/admin'); start('status', ['src/server.mjs'], 'apps/status'); await Promise.all([until(3000, 'The site'), until(3003, 'The console')]);
console.log('\nReady. The site: http://localhost:3000   the console: http://localhost:3003   the status page: http://localhost:3002\nSign in as maya@demo.agentut.example, the code is on the screen. More people: docs/guide/start.md. Ctrl+C stops everything.\nAfter a change in apps/api run: pnpm --filter @agentut/api run build\n');
