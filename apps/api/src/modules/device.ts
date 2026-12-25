import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import { SCOPE_MAP, type Manifest } from '@agentut/shared';
import { z } from 'zod';
import { Api } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { C, In, Req, type Ctx } from '../core/context.js';
import { sha256, token } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { ApiError, conflict, notFound } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { first, killReason, setting } from './common.js';
import type { Fault } from './gateway.js';
import { FINAL, Runs } from './runs.js';
import type { Request } from 'express';

const files = (n: number, what: string) => `${n} ${n === 1 ? 'file' : 'files'} ${what}`;
const count = z.number().int().min(0).max(1_000_000);
/** Who answers for a task that ended on the computer. The rest is the fault of the agent. */
const FAULT: Record<string, Fault> = { signature: 'platform', signature_missing: 'platform', needs_folder: 'buyer', folder_ended: 'buyer', folder_moved: 'buyer', company: 'buyer', offline: 'buyer', app: 'platform' };
const unmanaged = (text: string) => new ApiError(403, 'unmanaged_device', text);
const managedKey = (req: Request) => req.header('x-agentut-managed')?.slice(0, 200) ?? null;

@Injectable()
export class Devices implements OnModuleInit {
  constructor(readonly db: Db, readonly runs: Runs, private readonly jobs: Jobs, private readonly notify: Notify, private readonly audit: Audit) {}
  onModuleInit() { this.jobs.every('runs.device', 300, () => this.old()); }

  /** A company may allow only its own computers. They carry a key that an admin put there. */
  async managed(t: Tx, orgId: string, key: string | null) {
    const p = await t.one('select local_agents, managed_devices_only from org_policies where org_id = $1', [orgId]); if (!p?.managed_devices_only) return true;
    return !!key && (await t.exec('update org_device_keys set last_used_at = app_now() where org_id = $1 and key_hash = $2 and revoked_at is null', [orgId, sha256(key)])) > 0;
  }
  async run(ctx: Ctx, id: string, t: Tx, lock = false) { return first(await t.one(`select r.* from runs r where r.id = $1 and r.user_id = $2 and r.on_device${lock ? ' for no key update' : ''}`, [id, ctx.userId]), 'This task'); }
  /** Two computers of one person never do one task twice. */
  async claim(ctx: Ctx, id: string, key: string | null) {
    const mine = await this.db.service(async (t) => {
      const r = await this.run(ctx, id, t, true); if (FINAL.includes(r.status)) throw conflict('finished', 'This task is already finished');
      if (r.device_session) { if (r.device_session !== ctx.sessionId) throw conflict('taken', 'Another computer of yours does this task'); return true; }
      if (r.org_id && !(await this.managed(t, r.org_id, key))) throw unmanaged('Your company allows its agents only on computers that it manages');
      await t.q("update runs set device_session = $2, status = 'running', started_at = coalesce(started_at, app_now()), worker_beat = app_now() + interval '1 hour' where id = $1", [id, ctx.sessionId]);
    });
    if (!mine) await this.runs.check(id);
  }
  /** The person looks at the plan on the computer. The site shows only how many files it is about. */
  async plan(ctx: Ctx, id: string, n: { moved: number; trashed: number; written: number }, key: string | null) {
    await this.claim(ctx, id, key); const u = await this.db.s.one("update runs set status = 'waiting_approval', device_plan = $2, worker_beat = app_now() + interval '1 day' where id = $1 and status = 'running' returning installation_id", [id, JSON.stringify(n)]);
    if (u) this.runs.told(id, ctx.userId, u.installation_id, 'waiting_approval');
  }
  async finish(ctx: Ctx, id: string, b: { ok: boolean; output?: string; error?: string; code?: string; changes?: any }, key: string | null) {
    const r = await this.run(ctx, id, this.db.s); if (FINAL.includes(r.status)) return; await this.claim(ctx, id, key);
    const c = b.changes; if (c && c.moved + c.trashed + c.written > 0) await this.db.service(async (t) => {
      if (!(await t.exec('update runs set device_changes = $2 where id = $1 and device_changes is null', [id, JSON.stringify(c)]))) return; const v = (await t.one('select version from agent_versions where id = $1', [r.version_id]))!;
      const parts = [c.moved && files(c.moved, 'moved'), c.trashed && files(c.trashed, 'went to the Trash'), c.written && files(c.written, 'written')].filter(Boolean).join(', ');
      await t.insert('action_log', { user_id: r.user_id, org_id: r.org_id, run_id: id, installation_id: r.installation_id, agent_id: r.agent_id, version: v.version, tool: 'device.files', kind: 'modify_record', service: 'device', summary: `${parts} on your computer. You can take it back there for 30 days`, result: 'done', approved_by: ctx.userId }, '');
    });
    if (b.code === 'signature') await this.audit.security('signature_mismatch', 'high', { user: ctx.userId, agent: r.agent_id, version: r.version_id, run: id, details: { place: 'computer' }, action: 'start refused' });
    await this.runs.finish(id, b.ok ? { status: 'succeeded', output: b.output ?? '' } : { status: 'failed', code: b.code ?? 'agent_error', text: b.error ?? 'The agent didn’t finish the task', fault: FAULT[b.code ?? ''] ?? 'agent' });
  }
  async undone(ctx: Ctx, id: string, n: number) {
    await this.db.service(async (t) => {
      const r = await this.run(ctx, id, t, true); const c = r.device_changes; if (!c) throw notFound('These changes'); const all = c.moved + c.trashed + c.written; const back = Math.min(all, (c.undone ?? 0) + n); if (back === (c.undone ?? 0)) return;
      await t.q('update runs set device_changes = $2 where id = $1', [id, JSON.stringify({ ...c, undone: back })]); if (back === all) await t.q("update action_log set undone_at = app_now() where run_id = $1 and tool = 'device.files' and undone_at is null", [id]);
      await t.insert('action_log', { user_id: r.user_id, org_id: r.org_id, run_id: id, installation_id: r.installation_id, agent_id: r.agent_id, tool: 'device.undo', kind: 'modify_record', service: 'device', summary: `You took back ${files(back - (c.undone ?? 0), 'on your computer')}`, result: 'done', approved_by: ctx.userId }, '');
    });
  }
  /** A task waits for a computer that is off for a day, then it ends with an explanation. */
  private async old() {
    const end = async (id: string, code: string, title: string, text: string) => { const r = (await this.db.s.one('select r.user_id, r.agent_id, a.name from runs r join agents a on a.id = r.agent_id where r.id = $1', [id]))!; await this.runs.finish(id, { status: 'cancelled', code, text, fault: 'buyer' }); await this.notify.user(r.user_id, 'run.failed', { title: title.replace('{agent}', r.name), body: text, link: `/runs/${id}`, agentId: r.agent_id, dedupe: `device:${id}` }); };
    for (const r of await this.db.s.q("select id from runs where on_device and status = 'waiting_device' and queued_at <= app_now() - interval '24 hours' limit 200")) await end(r.id, 'device_off', '{agent} didn’t start', 'Your computer was off for 24 hours, so we cancelled this task. It isn’t counted');
    for (const r of await this.db.s.q("select id from runs where on_device and status = 'waiting_approval' and device_plan is not null and worker_beat <= app_now() limit 200")) await end(r.id, 'plan_expired', 'The plan of {agent} was cancelled', 'Nobody looked at the plan within 24 hours, so no file was changed');
    for (const r of await this.db.s.q("select id from runs where on_device and status = 'running' and worker_beat <= app_now() limit 200")) await this.runs.finish(r.id, { status: 'failed', code: 'device_lost', text: 'Your computer stopped answering while the agent worked', fault: 'buyer' });
  }

  log(ctx: Ctx, action: string, org: string, id: string) { return this.audit.log(ctx, { action, object: ['device_key', id], org }); }
  async agents(ctx: Ctx, key: string | null) {
    return this.db.service(async (t) => {
      const rows = await t.q("select i.id, i.agent_id, i.org_id, i.status, a.name, a.slug, a.icon, a.cover, a.supplier_id, a.status as agent_status, s.name as supplier, v.id as version_id, v.version, v.status as version_status, v.manifest, v.package_hash, v.signature_build, v.signature_release, pv.version as latest, l.status as lic, o.stopped_all, p.local_agents, op.state as org_state from installations i join agents a on a.id = i.agent_id join suppliers s on s.id = a.supplier_id join agent_versions v on v.id = i.version_id left join agent_versions pv on pv.id = i.pending_version_id left join licenses l on l.id = i.license_id left join orgs o on o.id = i.org_id left join org_policies p on p.org_id = i.org_id left join org_agent_policy op on op.org_id = i.org_id and op.agent_id = i.agent_id where i.user_id = $1 and i.removed_at is null and a.format = 'local' order by a.name", [ctx.userId]);
      const items = [];
      for (const x of rows) {
        const m = x.manifest as Manifest; const scopes = new Set((await t.q('select scope from grants where installation_id = $1 and revoked_at is null and (expires_at is null or expires_at > app_now())', [x.id])).map((g) => g.scope));
        const reason = x.org_id && !ctx.orgs.some((o) => o.id === x.org_id) ? 'You no longer work with this company' : x.agent_status === 'suspended' || !['released', 'rolled_back'].includes(x.version_status) || await killReason(t, { agent: x.agent_id, version: x.version_id, supplier: x.supplier_id }) ? 'We called this version back because of a security issue' : x.org_id && !x.local_agents ? 'Your company doesn’t allow agents on computers' : x.org_id && (x.stopped_all || x.org_state === 'blocked') ? 'Your company stopped this agent' : x.org_id && !(await this.managed(t, x.org_id, key)) ? 'Your company allows its agents only on computers that it manages' : !['active', 'trial', 'past_due'].includes(x.lic) ? 'The subscription has ended' : x.status === 'paused' ? 'You paused this agent' : null;
        items.push({ installation_id: x.id, agent_id: x.agent_id, name: x.name, slug: x.slug, icon: x.icon, cover: x.cover, supplier: x.supplier, version_id: x.version_id, version: x.version, manifest: m, package_hash: x.package_hash, signature_build: x.signature_build, signature_release: x.signature_release, allowed: !reason, reason, latest: x.latest, status: x.status, accesses: m.permissions.filter((p) => scopes.has(p.scope)).map((p) => SCOPE_MAP.get(p.scope)?.label ?? p.scope) });
      }
      return { items };
    });
  }
}

@Controller()
export class DeviceController {
  constructor(private readonly d: Devices) {}
  @Api({ m: 'GET', path: '/v1/device/state', access: 'user', summary: 'May the desktop app work on this computer, and which version is the oldest one that works' })
  async state(@C() ctx: Ctx, @Req() req: Request) {
    return this.d.db.service(async (t) => {
      for (const o of ctx.orgs) if (!(await this.d.managed(t, o.id, managedKey(req)))) throw unmanaged(`${o.name} allows Agentut only on computers that it manages. Ask your admin`);
      return { ok: true, minimum: await setting(t, 'desktop_minimum', '1.0.0') };
    });
  }
  @Api({ m: 'GET', path: '/v1/device/agents', access: 'user', summary: 'My agents that work on a computer, with their signatures' })
  agents(@C() ctx: Ctx, @Req() req: Request) { return this.d.agents(ctx, managedKey(req)); }
  @Api({ m: 'POST', path: '/v1/runs/:id/claim', access: 'user', summary: 'This computer takes a task. Others leave it' })
  async claim(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { await this.d.claim(ctx, i.params.id, managedKey(req)); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/runs/:id/calls', access: 'user', limit: 600, summary: 'A request of a local agent, sent by the desktop app', body: z.strictObject({ seq: z.number().int().min(1).max(50), method: z.string().max(40), params: z.unknown() }) })
  async call(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { await this.d.claim(ctx, i.params.id, managedKey(req)); return this.d.runs.device(ctx, i.params.id, i.body.seq, i.body.method, i.body.params); }
  @Api({ m: 'POST', path: '/v1/runs/:id/plan', access: 'user', summary: 'A local agent made a plan, and the person looks at it on the computer', body: z.strictObject({ moved: count, trashed: count, written: count }) })
  async plan(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { await this.d.plan(ctx, i.params.id, i.body, managedKey(req)); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/runs/:id/finish', access: 'user', summary: 'The desktop app reports the end of a local task', body: z.strictObject({ ok: z.boolean(), output: z.string().max(200_000).nullish(), error: z.string().max(300).nullish(), code: z.string().max(40).nullish(), changes: z.strictObject({ moved: count, trashed: count, written: count, skipped: count }).nullish() }) })
  async finish(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { await this.d.finish(ctx, i.params.id, i.body, managedKey(req)); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/runs/:id/undone', access: 'user', summary: 'The person took changes of files back on the computer', body: z.strictObject({ files: count.min(1) }) })
  async undone(@C() ctx: Ctx, @In() i: any) { await this.d.undone(ctx, i.params.id, i.body.files); return { ok: true }; }

  // ---- keys of the company ----
  @Api({ m: 'GET', path: '/v1/orgs/:orgId/device-keys', access: 'org:security', summary: 'Keys that mark computers of the company' })
  async keys(@In() i: any) { return { items: await this.d.db.s.q('select k.id, k.name, k.created_at, k.last_used_at, u.name as author from org_device_keys k left join users u on u.id = k.created_by where k.org_id = $1 and k.revoked_at is null order by k.created_at desc', [i.params.orgId]) }; }
  @Api({ m: 'POST', path: '/v1/orgs/:orgId/device-keys', access: 'org:security', reauth: true, status: 201, summary: 'A new key for the management profile. It is shown once', body: z.strictObject({ name: z.string().trim().min(1).max(60) }) })
  async addKey(@C() ctx: Ctx, @In() i: any) {
    const key = `agtd_${token()}`; const k = await this.d.db.service(async (t) => { if ((await t.one('select count(*)::int as n from org_device_keys where org_id = $1 and revoked_at is null', [i.params.orgId]))!.n >= 5) throw conflict('too_many', 'A company can have up to 5 keys. Remove an old one first'); return t.insert('org_device_keys', { org_id: i.params.orgId, name: i.body.name, key_hash: sha256(key), created_by: ctx.userId }); });
    await this.d.log(ctx, 'device_key.create', i.params.orgId, k.id); return { id: k.id, name: k.name, key };
  }
  @Api({ m: 'DELETE', path: '/v1/orgs/:orgId/device-keys/:id', access: 'org:security', reauth: true, summary: 'Remove a key. Computers with it stop being computers of the company' })
  async removeKey(@C() ctx: Ctx, @In() i: any) { if (!(await this.d.db.s.exec('update org_device_keys set revoked_at = app_now() where id = $1 and org_id = $2 and revoked_at is null', [i.params.id, i.params.orgId]))) throw notFound('This key'); await this.d.log(ctx, 'device_key.remove', i.params.orgId, i.params.id); return { ok: true }; }
}
