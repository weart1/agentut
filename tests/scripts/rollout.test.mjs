// node --test tests/scripts        A release from the signature to the way back, on a cloud made of a file.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, describe, test } from 'node:test';

const here = import.meta.dirname; const OLD = `sha256:${'a'.repeat(64)}`; const NEW = `sha256:${'b'.repeat(64)}`; const names = ['agentut-console-api', 'agentut-admin', 'agentut-api', 'agentut-web']; const kind = { 'agentut-console-api': 'api', 'agentut-admin': 'admin', 'agentut-api': 'api', 'agentut-web': 'web' };
let site; const down = new Set(); let port; before(async () => { site = createServer((q, r) => { r.statusCode = down.has(q.url.split('/')[1]) ? 503 : 200; r.end('ok'); }); await new Promise((r) => site.listen(0, '127.0.0.1', r)); port = site.address().port; }); after(() => site.close());

function cloud(change = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agentut-cloud-')); mkdirSync(join(dir, 'bin')); copyFileSync(join(here, 'cloud.fake.mjs'), join(dir, 'bin', 'aws')); chmodSync(join(dir, 'bin', 'aws'), 0o755); writeFileSync(join(dir, 'bin', 'package.json'), '{"type":"module"}');
  const tasks = Object.fromEntries([...names, 'agentut-migrate'].map((n) => [`${n}:1`, { family: n, taskDefinitionArn: `${n}:1`, cpu: '512', containerDefinitions: [{ name: 'main', image: `ecr/${kind[n] ?? 'api'}@${OLD}`, secrets: [{ name: 'A', valueFrom: 'b' }] }] }]));
  const group = (n, c, w) => ({ TargetGroupArn: `tg/${n}-${c}`, Weight: w }); const rules = Object.fromEntries(names.map((n) => [`rule/${n}`, { service: n, groups: [group(n, 'blue', 100), group(n, 'green', 0)] }])); rules['rule/inside'] = { service: 'agentut-api', groups: [group('agentut-api', 'blue', 100), group('agentut-api', 'green', 0)] };
  const services = Object.fromEntries(names.flatMap((n) => [[`${n}-blue`, { desiredCount: 3, min: 2, taskDefinition: `${n}:1` }], [`${n}-green`, { desiredCount: 0, min: 0, taskDefinition: `${n}:1` }]]));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ key: generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }), calls: [], history: [], refreshes: [], tasks, rules, services, release: JSON.stringify({ key: 'worker/old.tar.gz', sha256: 'c'.repeat(64) }), ...change }));
  const ROLLOUT = JSON.stringify({ region: 'us-east-1', cluster: 'agentut', images: { api: 'ecr/api', web: 'ecr/web', admin: 'ecr/admin', status: 'ecr/status' }, releases: 'rel', release_key: 'k', services: kind, migrate: { family: 'agentut-migrate', subnets: ['s'], group: 'g' }, workers: { group: 'w', parameter: '/w/release', alarms: ['agentut-worker-errors'] }, ...(change.own ? { own: Object.fromEntries(Object.keys(change.own).map((p) => [p.split('/')[1], { group: p.split('/')[1], parameter: p, alarms: [`${p.split('/')[1]}-errors`] }])) } : {}), site: `http://127.0.0.1:${port}/${basename(dir)}` });
  const run = (script, ...args) => new Promise((ok) => execFile(process.execPath, [join(here, '../../scripts', script), ...args], { env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_CLOUD: dir, ROLLOUT, ROLLOUT_HASTE: '30000' } }, (e, out, err) => ok({ code: e?.code ?? 0, out: out + err })));
  const state = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')); const alter = (f) => { const s = state(); f(s); writeFileSync(join(dir, 'state.json'), JSON.stringify(s)); }; writeFileSync(join(dir, 'worker.tar.gz'), 'worker');
  const release = async () => { const r = await run('release.mjs', '2027.3.14-abc', '--images', `api=${NEW},web=${NEW},admin=${NEW},status=${NEW}`, '--worker', join(dir, 'worker.tar.gz')); assert.equal(r.code, 0, r.out); };
  const live = (n) => { const s = state(); const c = s.rules[`rule/${n}`].groups.find((g) => g.Weight === 100)?.TargetGroupArn.split('-').at(-1); return { colour: c, image: s.tasks[s.services[`${n}-${c}`].taskDefinition].containerDefinitions[0].image }; };
  return { dir, run, state, alter, release, live };
}
const V = '2027.3.14-abc';

describe('rollout', { concurrency: 4 }, () => {
test('a release reaches everybody in steps, and the way back needs no build', async () => {
  const c = cloud(); await c.release(); const r = await c.run('rollout.mjs', 'all', V); assert.equal(r.code, 0, r.out); const s = c.state();
  assert.match(s.tasks[s.ran].containerDefinitions[0].image, new RegExp(NEW)); assert.deepEqual(s.tasks[s.ran].containerDefinitions[0].secrets, [{ name: 'A', valueFrom: 'b' }]);
  for (const n of names) { assert.deepEqual(c.live(n), { colour: 'green', image: `ecr/${kind[n]}@${NEW}` }); assert.equal(s.services[`${n}-blue`].desiredCount, 0); assert.equal(s.services[`${n}-green`].desiredCount, 3); assert.equal(s.services[`${n}-green`].min, 2); }
  assert.deepEqual(s.history.filter((x) => x.startsWith('agentut-web')), ['agentut-web green=5 blue=95', 'agentut-web green=25 blue=75', 'agentut-web green=100 blue=0']);
  assert.ok(s.history.findIndex((x) => x.startsWith('agentut-web')) > s.history.findLastIndex((x) => x.startsWith('agentut-api')), 'pages come after the API'); assert.equal(s.rules['rule/inside'].groups[0].Weight, 100); assert.equal(s.rules['rule/agentut-web'].sticky, false);
  assert.deepEqual(s.refreshes.map((x) => [x.release, x.steps]), [[`worker/${V}.tar.gz`, [5, 25, 100]]]);
  const b = await c.run('rollout.mjs', 'back', 'all'); assert.equal(b.code, 0, b.out); for (const n of names) assert.deepEqual(c.live(n), { colour: 'blue', image: `ecr/${kind[n]}@${OLD}` }); assert.equal(JSON.parse(c.state().release).key, 'worker/old.tar.gz');
});
test('a setting changed by Terraform arrives with the next release, also when the version is the same', async () => {
  const c = cloud(); await c.release(); let r = await c.run('rollout.mjs', 'all', V); assert.equal(r.code, 0, r.out); const set = (n) => { const s = c.state(); return s.tasks[s.services[`${n}-${c.live(n).colour}`].taskDefinition].containerDefinitions[0].environment; }; assert.equal(set('agentut-api'), undefined);
  c.alter((s) => { s.tasks['agentut-api:from-terraform'] = { ...s.tasks['agentut-api:1'], taskDefinitionArn: 'agentut-api:from-terraform', containerDefinitions: [{ ...s.tasks['agentut-api:1'].containerDefinitions[0], environment: [{ name: 'SIGNING_RELEASE_KEY', value: 'new' }] }] }; });
  r = await c.run('rollout.mjs', 'all', V); assert.equal(r.code, 0, r.out); assert.deepEqual(set('agentut-api'), [{ name: 'SIGNING_RELEASE_KEY', value: 'new' }]); assert.deepEqual(c.live('agentut-api'), { colour: 'blue', image: `ecr/api@${NEW}` }); assert.equal(set('agentut-web'), undefined);
  assert.equal(JSON.parse(c.state().release).before.key, 'worker/old.tar.gz', 'the way back of the workers still leads to the version before');
});
test('an alarm at 25% returns everybody to the previous version', async () => {
  const c = cloud({ alarm: { name: 'agentut-api-green-errors', percent: 25 } }); await c.release(); const r = await c.run('rollout.mjs', 'api', V); assert.equal(r.code, 1); assert.match(r.out, /Alarm at 25%.*Going back[\s\S]*previous version again/);
  for (const n of ['agentut-api', 'agentut-console-api']) { assert.deepEqual(c.live(n), { colour: 'blue', image: `ecr/api@${OLD}` }); assert.equal(c.state().services[`${n}-green`].desiredCount, 0); } assert.ok(!c.state().history.some((x) => x.includes('green=100')));
});
test('pages that answer with errors return the previous version', async () => { const c = cloud(); await c.release(); down.add(basename(c.dir)); const r = await c.run('rollout.mjs', 'sites', V); assert.equal(r.code, 1); assert.match(r.out, /answers 503/); assert.equal(c.live('agentut-web').colour, 'blue'); });
test('a version that does not start is never shown', async () => { const c = cloud({ broken_image: NEW }); await c.release(); const r = await c.run('rollout.mjs', 'sites', V); assert.equal(r.code, 1); assert.match(r.out, /does not start/); assert.ok(!c.state().history.some((x) => /green=(5|25)/.test(x))); });
test('a list with another signature or another name is refused', async () => {
  const c = cloud(); await c.release(); const f = join(c.dir, 's3/rel/releases', `${V}.json`); const good = readFileSync(f, 'utf8'); writeFileSync(f, good.replace(NEW, OLD)); let r = await c.run('rollout.mjs', 'all', V); assert.equal(r.code, 1); assert.ok(!c.state().ran);
  writeFileSync(f, good); for (const e of ['json', 'sig']) copyFileSync(join(c.dir, 's3/rel/releases', `${V}.${e}`), join(c.dir, 's3/rel/releases', `2027.9.9-new.${e}`)); r = await c.run('rollout.mjs', 'all', '2027.9.9-new'); assert.equal(r.code, 1); assert.match(r.out, /The list is for/);
});
test('when the database is not changed, nothing else moves', async () => { const c = cloud({ migrate_exit: 1 }); await c.release(); const r = await c.run('rollout.mjs', 'all', V); assert.equal(r.code, 1); assert.match(r.out, /database was not changed/); assert.equal(c.state().history.length, 0); assert.equal(c.state().refreshes.length, 0); });
test('workers that break tasks get the old build again', async () => { const c = cloud({ alarm: { name: 'agentut-worker-errors', after: 25 } }); await c.release(); const r = await c.run('rollout.mjs', 'workers', V); assert.equal(r.code, 1); const s = c.state(); assert.equal(JSON.parse(s.release).key, 'worker/old.tar.gz'); assert.deepEqual(s.refreshes.map((x) => x.Status), ['Cancelled', 'Successful']); });
test('machines of a company follow the common ones, alone when they are new, and go back alone', async () => {
  const none = JSON.stringify({ key: 'none', sha256: 'none' }); const had = JSON.stringify({ key: 'worker/old.tar.gz', sha256: 'c'.repeat(64) }); const c = cloud({ own: { '/acme/release': none, '/bolt/release': had } }); await c.release(); let r = await c.run('rollout.mjs', 'workers', V, '--only', 'acme'); assert.equal(r.code, 0, r.out); assert.deepEqual(c.state().refreshes.map((x) => x.group), ['acme']); assert.match(c.state().release, /old/);
  c.alter((s) => { s.alarm = { name: 'bolt-errors', after: 25 }; }); r = await c.run('rollout.mjs', 'workers', V); assert.equal(r.code, 1); const s = c.state(); assert.match(s.release, new RegExp(V)); assert.match(s.own['/acme/release'], new RegExp(V)); assert.match(s.own['/bolt/release'], /old/); r = await c.run('rollout.mjs', 'workers', V, '--only', 'nobody'); assert.equal(r.code, 1); assert.match(r.out, /no machines of its own/);
});
test('a rollout does not start while alarms sound, unless it is the cure', async () => { const c = cloud({ alarm: { name: 'agentut-api-blue-errors' } }); await c.release(); let r = await c.run('rollout.mjs', 'api', V); assert.equal(r.code, 1); assert.match(r.out, /sound already/); assert.equal(c.state().history.length, 0); r = await c.run('rollout.mjs', 'api', V, '--anyway'); assert.equal(r.code, 0, r.out); });
});
