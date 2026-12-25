import { readFileSync } from 'node:fs';
import { manifestSchema } from '@agentut/shared';
import { makeTgz, scanFiles, wasmProblem } from '@agentut/shared/pack';
import { describe, expect, it } from 'vitest';
import { HOUR } from '../src/core/clock.js';
import { buildSigner, releaseSigner, signedPart } from '../src/modules/runs.js';
import { useKit, type Person } from './kit.js';

const k = useKit(); let n = 0;
const yaml = readFileSync(new URL('../../desktop/agents/folder-keeper/agent.yaml', import.meta.url)); const wasm = readFileSync(new URL('../demo/folder-keeper.wasm', import.meta.url));
const rights = [{ scope: 'device.folder_read', reason: 'Sees your files' }, { scope: 'device.folder_write', reason: 'Moves files after you agree' }];
async function local(org?: string, p?: Person) {
  const s = await k.supplier(); const a = await k.make.agent(s.supplier.id, { name: `Keeper ${++n}`, format: 'local', segment: ['b2c', 'b2b'], files: { 'agent.wasm': wasm }, manifest: { permissions: rights }, plans: [{ model: 'subscription', price_month: 700, runs: 40 }] });
  const who = p ?? await k.person(); const { order } = await k.buy(who, a.plans[0].id, org ? { org_id: org } : {}); await k.ready(who, order.installation.id); return { a, p: who, id: order.installation.id as string, start: (task = 'Sort my files') => who.post('/v1/runs', { installation_id: order.installation.id, task }) };
}
/** The same person on another computer. */
const again = async (p: Person) => k.sign(p.user);

describe('agents on a computer', () => {
  it('the list shows what the computer has to check itself', async () => {
    const x = await local(); const [i] = (await x.p.get('/v1/device/agents')).items; expect(i).toMatchObject({ installation_id: x.id, allowed: true, reason: null, version: '1.0.0', status: 'active' }); expect(i.accesses).toHaveLength(2);
    const part = signedPart(i); expect(buildSigner.verify(part, i.signature_build) && releaseSigner.verify(part, i.signature_release)).toBe(true); expect(signedPart({ ...i, manifest: { ...i.manifest, permissions: [] } })).not.toBe(part);
    await k.db.s.q("insert into kill_switches (target, target_id, reason) values ('agent', $1, 'test')", [x.a.id]); expect((await x.p.get('/v1/device/agents')).items[0]).toMatchObject({ allowed: false }); await k.db.s.q("update kill_switches set active = false where target_id = $1", [x.a.id]);
    await x.p.post(`/v1/installations/${x.id}/pause`, {}); expect((await x.p.get('/v1/device/agents')).items[0].reason).toMatch(/paused/); await x.p.post(`/v1/installations/${x.id}/ready`, {}); expect((await x.p.get('/v1/device/agents')).items[0].allowed).toBe(true);
  });
  it('one task goes to one computer, a stranger sees nothing', async () => {
    const x = await local(); const r = await x.start(); const two = await again(x.p); expect((await two.get('/v1/device/runs')).items.map((y: any) => y.id)).toContain(r.id);
    await x.p.post(`/v1/runs/${r.id}/claim`, {}); await x.p.post(`/v1/runs/${r.id}/claim`, {}); expect((await two.no('POST', `/v1/runs/${r.id}/claim`, {})).code).toBe('taken'); expect((await two.no('POST', `/v1/runs/${r.id}/finish`, { ok: true })).status).toBe(409); expect((await two.get('/v1/device/runs')).items).toHaveLength(0);
    const s = await k.person(); for (const [path, b] of [['claim', {}], ['plan', { moved: 1, trashed: 0, written: 0 }], ['finish', { ok: true }], ['undone', { files: 1 }], ['calls', { seq: 1, method: 'model.complete', params: {} }]] as const) expect((await s.no('POST', `/v1/runs/${r.id}/${path}`, b)).status, path).toBe(404);
  });
  it('the plan, the result and the undo are seen on the site without names of files', async () => {
    const x = await local(); const r = await x.start(); await x.p.post(`/v1/runs/${r.id}/plan`, { moved: 42, trashed: 3, written: 0 }); expect(await x.p.get(`/v1/runs/${r.id}`)).toMatchObject({ status: 'waiting_approval', on_device: true, device_plan: { moved: 42, trashed: 3 } });
    const done = { ok: true, output: 'Sorted', changes: { moved: 40, trashed: 3, written: 0, skipped: 2 } }; await x.p.post(`/v1/runs/${r.id}/finish`, done); await x.p.post(`/v1/runs/${r.id}/finish`, done); const log = (await x.p.get('/v1/activity')).items.filter((e: any) => e.run_id === r.id); expect(log).toHaveLength(1); expect(log[0].summary).toContain('40 files moved, 3 files went to the Trash');
    await x.p.post(`/v1/runs/${r.id}/undone`, { files: 1 }); await x.p.post(`/v1/runs/${r.id}/undone`, { files: 42 }); await x.p.post(`/v1/runs/${r.id}/undone`, { files: 5 }); const after = (await x.p.get('/v1/activity')).items.filter((e: any) => e.run_id === r.id); expect(after).toHaveLength(3); expect(after.some((e: any) => e.undone_at)).toBe(true); expect((await x.p.get(`/v1/runs/${r.id}`)).device_changes).toMatchObject({ undone: 43 });
  });
  it('a computer that is off gets a day, then the task is cancelled and isn’t counted', async () => {
    const x = await local(); const r = await x.start(); const used = async () => (await k.db.s.one('select l.runs_used from licenses l join installations i on i.license_id = l.id where i.id = $1', [x.id]))!.runs_used; expect(await used()).toBe(1);
    await k.travel(23 * HOUR); await k.jobs.runNow('runs.device'); await k.renew(x.p); expect((await x.p.get(`/v1/runs/${r.id}`)).status).toBe('waiting_device');
    await k.travel(2 * HOUR); await k.jobs.runNow('runs.device'); await k.jobs.runNow('runs.stuck'); await k.work(); await k.renew(x.p); const e = await x.p.get(`/v1/runs/${r.id}`); expect(e).toMatchObject({ status: 'cancelled', error_code: 'device_off' }); expect(e.error_text).toMatch(/24 hours/); expect(await used()).toBe(0); expect((await x.p.get('/v1/notifications')).items.some((y: any) => /didn’t start/.test(y.title))).toBe(true);
    const w = await x.start(); await x.p.post(`/v1/runs/${w.id}/plan`, { moved: 1, trashed: 0, written: 0 }); await k.travel(25 * HOUR); await k.jobs.runNow('runs.device'); await k.renew(x.p); expect(await x.p.get(`/v1/runs/${w.id}`)).toMatchObject({ status: 'cancelled', error_code: 'plan_expired' });
    const l = await x.start(); await x.p.post(`/v1/runs/${l.id}/claim`, {}); await k.travel(2 * HOUR); await k.jobs.runNow('runs.stuck'); await k.work(); await k.jobs.runNow('runs.device'); await k.renew(x.p); expect(await x.p.get(`/v1/runs/${l.id}`)).toMatchObject({ status: 'failed', error_code: 'device_lost', charged: false });
  });
  it('stop works at once, and a wrong signature is told to the security team', async () => {
    const x = await local(); const r = await x.start(); await x.p.post(`/v1/runs/${r.id}/claim`, {}); await x.p.post(`/v1/runs/${r.id}/cancel`, {}); expect((await x.p.get(`/v1/runs/${r.id}`)).status).toBe('cancelled');
    const w = await x.start(); await x.p.post(`/v1/runs/${w.id}/finish`, { ok: false, error: 'The agent didn’t pass the signature check', code: 'signature' }); expect((await x.p.get(`/v1/runs/${w.id}`)).charged).toBe(false); expect(await k.db.s.one("select 1 from security_events where run_id = $1 and kind = 'signature_mismatch'", [w.id])).toBeTruthy();
  });
  it('a company closes agents on computers or allows only its own computers', async () => {
    const b = await k.person({ mfa: true }); const org = await b.post('/v1/orgs', { name: `Dock ${++n}`, country: 'US', state: 'TX', size: 'small', industry: 'retail' }); await k.renew(b); await k.db.s.q('update org_policies set local_agents = true where org_id = $1', [org.id]); const x = await local(org.id, b); expect((await b.get('/v1/device/agents')).items[0].allowed).toBe(true);
    await k.db.s.q('update org_policies set local_agents = false where org_id = $1', [org.id]); expect((await b.no('POST', '/v1/runs', { installation_id: x.id, task: 'x' })).status).toBe(409); expect((await b.get('/v1/device/agents')).items[0].reason).toMatch(/doesn’t allow/);
    await k.db.s.q('update org_policies set local_agents = true, managed_devices_only = true where org_id = $1', [org.id]); expect((await b.no('GET', '/v1/device/state')).code).toBe('unmanaged_device'); const r = await x.start(); expect((await b.no('POST', `/v1/runs/${r.id}/claim`, {})).status).toBe(403);
    const key = await b.post(`/v1/orgs/${org.id}/device-keys`, { name: 'Office computers' }); const own = (m: string, path: string, h: string) => fetch(`${k.url}${path}`, { method: m, headers: { authorization: `Bearer ${b.token}`, 'content-type': 'application/json', 'x-agentut-managed': h }, ...(m === 'GET' ? {} : { body: '{}' }) });
    expect((await own('GET', '/v1/device/state', key.key)).status).toBe(200); expect((await own('GET', '/v1/device/state', `${key.key}x`)).status).toBe(403); expect((await own('POST', `/v1/runs/${r.id}/claim`, key.key)).status).toBeLessThan(300); expect(JSON.stringify(await b.get(`/v1/orgs/${org.id}/device-keys`))).not.toContain(key.key);
    await b.call('DELETE', `/v1/orgs/${org.id}/device-keys/${key.id}`); expect((await own('GET', '/v1/device/state', key.key)).status).toBe(403);
  });
});
describe('packages of agents for computers', () => {
  const m = (x: object = {}) => ({ id: 'keeper', version: '1.0.0', format: 'local', segment: ['b2c'], platforms: ['macos', 'windows'], entry: 'agent.wasm', permissions: rights, limits: { max_run_seconds: 60, max_steps: 5, max_cost_per_run_usd: 0.1 }, ...x });
  it('the manifest names a module and only systems of computers', () => {
    expect(manifestSchema.safeParse(m()).success).toBe(true); for (const bad of [{ entry: 'main.mjs' }, { platforms: ['macos', 'web'] }, { permissions: [] }]) expect(manifestSchema.safeParse(m(bad)).success, JSON.stringify(bad)).toBe(false);
    expect(manifestSchema.safeParse({ ...m(), format: 'package', runtime: 'node', entry: 'main.mjs', platforms: ['web'] }).success).toBe(false);
  });
  it('a module may ask only the app', () => {
    expect(wasmProblem(wasm)).toBeNull(); const text = (s: string) => [s.length, ...Buffer.from(s)]; const mod = (from: string, name: string, kind = 0) => { const body = [1, ...text(from), ...text(name), kind, 0]; return Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 2, body.length, ...body]); };
    expect(wasmProblem(mod('wasi_snapshot_preview1', 'path_open'))).toMatch(/path_open/); expect(wasmProblem(mod('agentut', 'other'))).toMatch(/other/); expect(wasmProblem(mod('agentut', 'request'))).toMatch(/memory/); expect(wasmProblem(Buffer.from('#!/bin/sh'))).toMatch(/not WebAssembly/); expect(wasmProblem(wasm.subarray(0, 900))).toMatch(/damaged/);
    const files = (name: string, b: Uint8Array) => scanFiles(new Map([['agent.yaml', yaml], [name, b]])).findings; expect(files('agent.wasm', wasm).filter((f) => f.blocking)).toEqual([]); expect(files('agent.wasm', mod('env', 'exec')).some((f) => f.blocking)).toBe(true); expect(files('other.wasm', wasm).some((f) => f.blocking)).toBe(true); expect(makeTgz(new Map([['agent.wasm', wasm]])).length).toBeGreaterThan(1000);
  });
});
