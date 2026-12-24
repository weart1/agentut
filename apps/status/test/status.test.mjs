import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { page } from '../src/page.mjs';
import { monitor, site } from '../src/server.mjs';

const good = { state: 'operational', components: [{ id: 'web', name: 'Website', state: 'operational', days: [{ day: new Date().toISOString().slice(0, 10), uptime: 100 }] }, { id: 'runs', name: 'Agent runs', state: 'operational', days: [] }], incidents: [{ id: 'x', title: '<b>Slow</b> codes', state: 'resolved', updates: [{ at: new Date().toISOString(), text: 'Works again' }], starts_at: new Date(Date.now() - 600_000).toISOString(), ends_at: new Date().toISOString() }], updated_at: new Date().toISOString() };
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test('shows the last known data when the platform is silent, and calls it down after two checks', async () => {
  let alive = true; const file = join(mkdtempSync(join(tmpdir(), 'status-')), 's.json'); const w = monitor({ api: 'http://api', file, ask: async () => { if (!alive) throw new Error('no connection'); return answer(good); } });
  assert.equal((await w.check()).state, 'operational'); alive = false;
  const first = await w.check(); assert.equal(first.stale, true); assert.equal(first.state, 'operational'); const second = await w.check(); assert.equal(second.state, 'major'); assert.equal(second.components.length, 2);
  const restarted = monitor({ api: 'http://api', file, ask: async () => { throw new Error('no connection'); } }); await restarted.check(); assert.equal((await restarted.check()).components[0].name, 'Website');
  alive = true; assert.equal((await w.check()).state, 'operational');
});
test('one part that does not answer is down, the others are not', async () => {
  const w = monitor({ api: 'http://api', probes: { web: 'http://web/' }, ask: async (u) => (u.startsWith('http://web') ? answer({}, 502) : answer(good)) }); await w.check(); const s = await w.check();
  assert.deepEqual(s.components.map((c) => c.state), ['major', 'operational']);
});
test('the page escapes text, has no scripts and serves the feed', async () => {
  const s = { ...good, stale: false }; const html = page(s, { site: 'https://agentut.example' }); assert.ok(!html.includes('<b>Slow</b> codes')); assert.ok(html.includes('&lt;b&gt;Slow')); assert.ok(!/<script/i.test(html));
  const sent = []; const server = site({ watch: { now: () => s }, api: 'http://api', home: 'https://agentut.example', base: 'http://localhost', ask: async (u, o) => { sent.push([u, JSON.parse(o.body)]); return answer({}); } }); await new Promise((r) => server.listen(0, r)); const at = `http://localhost:${server.address().port}`;
  try {
    const r = await fetch(at); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy'), /default-src 'none'/); assert.match(await (await fetch(`${at}/feed.xml`)).text(), /<feed/); assert.equal((await fetch(`${at}/nothing`)).status, 404);
    const sub = await fetch(`${at}/subscribe`, { method: 'POST', body: new URLSearchParams({ email: 'a@b.example' }) }); assert.match(await sub.text(), /We sent you a link/); assert.deepEqual(sent[0], ['http://api/v1/status/subscribe', { email: 'a@b.example' }]); await fetch(`${at}/?stop=abc`); assert.deepEqual(sent[1], ['http://api/v1/status/confirm', { token: 'abc', stop: true }]);
  } finally { server.close(); server.closeAllConnections(); }
});
