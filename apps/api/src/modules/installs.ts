import { toolView } from './mcp-tools.js';
import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Request, Response } from 'express';
import { accessSummary, asksHow, CONNECTOR_MAP, describeSchedule, nextRun, parseInterval, PLAN_MAP, runsBetween, SCOPE_MAP, settingDefaults, START_EVENTS, takesFiles, takesInstructions, type Manifest, type StartEvent, usd, validateSettings, validTimezone, withoutAccount } from '@agentut/shared';
import { z } from 'zod';
import { Api, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Bus } from '../core/bus.js';
import { Clock, DAY, HOUR, MIN } from '../core/clock.js';
import { config } from '../core/config.js';
import { ContentStore, ownerOf } from '../core/content.js';
import { C, In, Req, Res, type Ctx } from '../core/context.js';
import { sha256, token } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { ApiError, bad, conflict, forbidden, notFound, tooMany } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { assertPublicUrl } from '../core/safe-fetch.js';
import { sharedHost, siteCookie } from '../core/session.js';
import { Vault } from '../core/vault.js';
import { first, killReason, orgRight } from './common.js';
import { ServiceError, basic, Connectors, OAUTH, scopesOf, type Secret } from './connectors.js';
import { extractText } from './extract.js';
import { Runs } from './runs.js';

const INST = "select i.*, a.resale, a.name as agent_name, a.slug, a.icon, a.cover, a.status as agent_status, a.format, a.examples, a.supplier_id, a.risk, s.name as supplier, v.version, v.manifest, v.status as version_status, l.status as lic_status, l.model, l.runs_limit, l.runs_used, l.extra_runs, l.period_end, l.runs_reset_at, l.export_until, pv.version as pending_version, pv.new_access as pending_access, pv.changelog as pending_changelog, (select min(next_run_at) from schedules x where x.installation_id = i.id and x.status = 'active' and x.event is null) as next_run_at from installations i join agents a on a.id = i.agent_id join suppliers s on s.id = a.supplier_id join agent_versions v on v.id = i.version_id join licenses l on l.id = i.license_id left join agent_versions pv on pv.id = i.pending_version_id";
const scheduleBody = z.strictObject({ task: z.string().trim().min(1).max(5000), frequency: z.enum(['hourly', 'daily', 'weekdays', 'weekly', 'monthly', 'event']), event: z.enum(['mail.received', 'order.created', 'webhook.received']).optional(), at_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 08:00').default('09:00'), weekday: z.number().int().min(0).max(6).optional(), monthday: z.number().int().min(1).max(31).optional(), every_hours: z.number().int().min(1).max(24).optional(), timezone: z.string().max(60).refine(validTimezone, 'Unknown time zone').optional(), condition: z.enum(['always', 'new_mail', 'new_orders']).default('always') }).refine((b) => (b.frequency === 'event') === !!b.event, { path: ['event'], message: 'Choose the event' });
const EVENT_PAUSE = 2 * MIN;
export const rule = (s: any) => ({ frequency: s.frequency, at_time: s.at_time, weekday: s.weekday, monthday: s.monthday, every_hours: s.every_hours, timezone: s.timezone });

@Injectable()
export class Installs implements OnModuleInit {
  constructor(private readonly db: Db, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify, private readonly audit: Audit, private readonly content: ContentStore, private readonly runs: Runs, private readonly connectors: Connectors, private readonly bus: Bus) {}
  onModuleInit() {
    this.jobs.every('schedules.tick', 30, () => this.tick());
    this.jobs.handle('installation.first', (p) => this.first(p.license, p.user));
    this.jobs.every('installations.updates', 900, () => this.updates());
  }
  /** The owner of an installation. In a company only people with the right level may change it. */
  async own(ctx: Ctx, id: string, t: Tx, write = true): Promise<any> {
    const i = await t.one(`${INST} where i.id = $1 and i.removed_at is null`, [id]); if (!i) throw notFound('This agent');
    if (i.org_id) { if (!ctx.orgs.some((o) => o.id === i.org_id)) throw notFound('This agent'); const l = orgRight(ctx, i.org_id, 'assign'); const mine = i.user_id === ctx.userId || i.internal_owner === ctx.userId; if (!mine && (write ? l !== 'all' : l === 'none')) { if (write || !(await t.one('select 1 from license_seats where license_id = $1 and user_id = $2', [i.license_id, ctx.userId]))) throw notFound('This agent'); } } else if (i.user_id !== ctx.userId) throw notFound('This agent');
    return i;
  }
  view(i: any) {
    const free = i.model === 'usage' || i.model === 'per_result'; const left = free ? null : Math.max(0, i.runs_limit + i.extra_runs - i.runs_used);
    return { id: i.id, agent_id: i.agent_id, name: i.name ?? i.agent_name, agent: i.agent_name, slug: i.slug, icon: i.icon, cover: i.cover, supplier: i.supplier, supplier_id: i.supplier_id, format: i.format, risk: i.risk, status: i.status, status_reason: i.status_reason, agent_status: i.agent_status, version: i.version, pending: i.pending_version_id ? { version: i.pending_version, new_access: (i.pending_access ?? []).map((s: string) => SCOPE_MAP.get(s)?.label ?? s), changelog: i.pending_changelog } : null, org_id: i.org_id, license_id: i.license_id, license_status: i.lic_status, runs_left: left, runs_limit: free ? null : i.runs_limit + i.extra_runs, renews_at: i.runs_reset_at ?? i.period_end, export_until: i.export_until, last_run_at: i.last_run_at, last_result: i.last_result, next_run_at: i.next_run_at, can_schedule: !!i.manifest?.schedule?.allowed, events: i.manifest?.triggers ?? [], first_success_at: i.first_success_at, created_at: i.created_at };
  }
  async create(ctx: Ctx, licenseId: string): Promise<any> {
    return this.db.service(async (t) => {
      const l = first(await t.one('select l.*, a.live_version_id, a.status as agent_status, a.supplier_id as sup, a.name as agent from licenses l join agents a on a.id = l.agent_id where l.id = $1 for no key update of l', [licenseId]), 'This subscription');
      const seat = l.org_id && await t.one('select 1 from license_seats where license_id = $1 and user_id = $2', [l.id, ctx.userId]); if (l.org_id ? !ctx.orgs.some((o) => o.id === l.org_id) || (l.user_id !== ctx.userId && !seat) : l.user_id !== ctx.userId) throw notFound('This subscription');
      if (!['active', 'trial'].includes(l.status)) throw conflict('subscription_ended', 'This subscription is not active');
      const old = await t.one('select id from installations where license_id = $1 and user_id = $2 and removed_at is null', [l.id, ctx.userId]); if (old) return old;
      if (!l.live_version_id) throw conflict('no_version', 'This agent has no released version'); if (await killReason(t, { agent: l.agent_id, version: l.live_version_id, supplier: l.sup })) throw conflict('stopped', 'We paused this agent because of a security issue');
      const v = (await t.one('select id, manifest from agent_versions where id = $1', [l.live_version_id]))!; const pol = l.org_id ? await t.one('select * from org_policies where org_id = $1', [l.org_id]) : null; const tpl = l.org_id ? await t.one('select settings from org_templates where org_id = $1 and agent_id = $2 order by created_at desc limit 1', [l.org_id, l.agent_id]) : null; const region = pol?.region ?? ctx.region; const u = (await t.one('select history_days from users where id = $1', [ctx.userId]))!;
      const pin = l.org_id ? await t.one('select version from org_agent_policy where org_id = $1 and agent_id = $2 and version is not null', [l.org_id, l.agent_id]) : null; const pv = pin ? await t.one("select id from agent_versions where agent_id = $1 and version = $2 and status = 'released'", [l.agent_id, pin.version]) : null;
      return t.insert('installations', { user_id: ctx.userId, org_id: l.org_id, license_id: l.id, agent_id: l.agent_id, version_id: pv?.id ?? v.id, settings: { ...settingDefaults(v.manifest), ...(tpl?.settings ?? {}) }, region, retention_days: pol?.retention_days ?? u.history_days ?? null, department_id: l.org_id ? (await t.one('select department_id from org_members where org_id = $1 and user_id = $2', [l.org_id, ctx.userId]))?.department_id : null });
    });
  }
  /** Runs right after a payment. A buyer who was faster gets the same installation. */
  private async first(license: string, user: string) {
    const ctx = await this.db.s.one('select u.id, u.region, m.org_id from licenses l join users u on u.id = $2 left join org_members m on m.org_id = l.org_id and m.user_id = u.id where l.id = $1', [license, user]); if (!ctx) return;
    try { await this.create({ userId: ctx.id, region: ctx.region, orgs: ctx.org_id ? [{ id: ctx.org_id }] : [] } as unknown as Ctx, license); } catch (e) { if (!(e instanceof ApiError)) throw e; }
    this.bus.publish(`user:${user}`, { kind: 'order', id: license });
  }
  async history(t: Tx, i: any, by: string | null, before: unknown, after: unknown) { await t.insert('installation_history', { installation_id: i.id, user_id: i.user_id, org_id: i.org_id, changed_by: by, before, after }, ''); }

  // ---- grants ----
  async setGrants(ctx: Ctx, id: string, list: { scope: string; allow: boolean; connection_id?: string; days?: number }[]) {
    return this.db.service(async (t) => {
      const i = await this.own(ctx, id, t); const m = i.manifest as Manifest; const pol = i.org_id ? await t.one('select * from org_policies where org_id = $1', [i.org_id]) : null; const stopped: string[] = [];
      for (const g of list) {
        const perm = m.permissions.find((p) => p.scope === g.scope); if (!perm) throw bad('unknown_scope', 'This agent did not ask for this access'); const s = SCOPE_MAP.get(g.scope)!;
        if (!g.allow) { await this.revoke(t, i, g.scope); if (perm.required) stopped.push(s.label); continue; }
        if (pol?.blocked_data?.includes(s.service)) throw forbidden(`Your company does not allow agents to use ${s.service}`);
        let conn: string | null = null;
        if (!withoutAccount(s.service)) {
          const c = g.connection_id ? await t.one("select * from connections where id = $1 and user_id = $2 and status = 'active'", [g.connection_id, ctx.userId]) : await t.one("select * from connections where user_id = $1 and status = 'active' and $2 = any(scopes) and org_id is not distinct from $3 order by last_used_at desc nulls last, created_at desc limit 1", [ctx.userId, g.scope, i.org_id]);
          if (!c) throw conflict('connect_first', `Connect a service for: ${s.label}`, { scope: g.scope, service: s.service }); if (!c.scopes.includes(g.scope)) throw conflict('missing_scope', `This account did not allow: ${s.label}. Connect it again and leave this access on`, { scope: g.scope, connection_id: c.id }); conn = c.id;
        }
        await t.q('update grants set revoked_at = app_now() where installation_id = $1 and scope = $2 and revoked_at is null', [i.id, g.scope]);
        await t.insert('grants', { installation_id: i.id, user_id: i.user_id, org_id: i.org_id, scope: g.scope, connection_id: conn, expires_at: g.days ? this.clock.in(g.days * DAY) : null }, '');
      }
      await this.audit.log(ctx, { action: 'grants.change', object: ['installation', i.id], org: i.org_id, after: list.map((x) => `${x.scope}:${x.allow ? 'on' : 'off'}`) }, t); await this.refresh(t, i.id);
      if (list.some((x) => x.allow)) await t.insert('analytics_events', { event: 'grant_accept', user_id: ctx.userId, agent_id: i.agent_id }, '');
      return { grants: await this.grants(t, i), will_not_work: stopped };
    });
  }
  async revoke(t: Tx, i: any, scope: string) { await t.q('update grants set revoked_at = app_now() where installation_id = $1 and scope = $2 and revoked_at is null', [i.id, scope]); }
  /** An agent without a required access waits; its schedules stop and start again together with it. */
  async refresh(t: Tx, id: string) {
    const i = await t.one(`${INST} where i.id = $1`, [id]); if (!i || !['active', 'needs_attention'].includes(i.status)) return; const have = await t.q("select g.scope, c.status from grants g left join connections c on c.id = g.connection_id where g.installation_id = $1 and g.revoked_at is null and (g.expires_at is null or g.expires_at > app_now())", [id]);
    const ok = (i.manifest as Manifest).permissions.filter((p) => p.required).every((p) => have.some((g) => g.scope === p.scope && (withoutAccount(SCOPE_MAP.get(p.scope)!.service) || g.status === 'active')));
    if (ok && i.status === 'needs_attention' && ['access', 'connection'].includes(i.status_reason)) { await t.q("update installations set status = 'active', status_reason = null where id = $1", [id]); await t.q("update schedules set status = 'active', pause_reason = null where installation_id = $1 and pause_reason = 'access'", [id]); }
    if (!ok && i.status === 'active') { await t.q("update installations set status = 'needs_attention', status_reason = 'access' where id = $1", [id]); await t.q("update schedules set status = 'paused', pause_reason = 'access' where installation_id = $1 and status = 'active'", [id]); }
  }
  async grants(t: Tx, i: any) {
    const rows = await t.q('select g.*, c.provider, c.account, c.status as c_status from grants g left join connections c on c.id = g.connection_id where g.installation_id = $1 and g.revoked_at is null', [i.id]);
    return (i.manifest as Manifest).permissions.map((p) => { const s = SCOPE_MAP.get(p.scope)!; const g = rows.find((r) => r.scope === p.scope); return { scope: p.scope, service: s.service, kind: s.kind, label: s.label, reason: p.reason, required: p.required, asks: asksHow(s.kind, p.confirm === 'always'), allowed: !!g && (!g.expires_at || g.expires_at > this.clock.now()), connection: g?.connection_id ? { id: g.connection_id, provider: g.provider, name: CONNECTOR_MAP.get(g.provider)?.name, account: g.account, status: g.c_status } : null, expires_at: g?.expires_at ?? null, last_used_at: g?.last_used_at ?? null, granted_at: g?.granted_at ?? null }; });
  }

  // ---- versions ----
  /** New versions reach installations by themselves unless they ask for more access or the company pinned one. */
  private async updates() {
    const rows = await this.db.s.q("select i.id, i.user_id, i.auto_update, i.pinned_until, i.version_id, a.live_version_id, a.name, a.id as agent_id, v.new_access, v.version, v.rollout from installations i join agents a on a.id = i.agent_id join agent_versions v on v.id = a.live_version_id where i.removed_at is null and i.status not in ('stopped','removed') and a.live_version_id <> i.version_id and i.pending_version_id is distinct from a.live_version_id and (i.pinned_until is null or i.pinned_until < app_now()) and v.status = 'released' limit 2000");
    for (const i of rows) {
      if (parseInt(sha256(`${i.live_version_id}:${i.id}`).slice(0, 4), 16) % 100 >= i.rollout) continue; // staged release: 5, 25, 100%
      await this.offer(i);
    }
  }
  async offer(i: any) {
    await this.db.service(async (t) => {
      const cur = await t.one('select version_id, manifest from installations i join agent_versions v on v.id = i.version_id where i.id = $1 for no key update of i', [i.id]); if (!cur || cur.version_id === i.live_version_id) return; const next = (await t.one('select manifest, version from agent_versions where id = $1', [i.live_version_id]))!; const had = new Set((cur.manifest as Manifest).permissions.map((p) => p.scope)); const more = (next.manifest as Manifest).permissions.filter((p) => !had.has(p.scope)); const net = (next.manifest as Manifest).network.allow.some((h) => !(cur.manifest as Manifest).network.allow.includes(h));
      if (more.length || net || !i.auto_update) { await t.q('update installations set pending_version_id = $2 where id = $1', [i.id, i.live_version_id]); if (more.length || net) await this.notify.user(i.user_id, 'update.new_access', { title: `${i.name} asks for new access`, body: more.length ? more.map((p) => SCOPE_MAP.get(p.scope)!.label).join(', ') : 'It wants to send data to a new address', link: `/agents/my/${i.id}/settings`, agentId: i.agent_id, dedupe: `access:${i.id}:${i.live_version_id}` }, t); return; }
      await this.apply(t, i.id, i.live_version_id, null);
    });
  }
  async apply(t: Tx, id: string, versionId: string, by: string | null) {
    const i = (await t.one('select * from installations where id = $1 for no key update', [id]))!; const v = (await t.one('select id, manifest, version from agent_versions where id = $1', [versionId]))!; const m = v.manifest as Manifest; const known = new Set(m.settings.map((s) => s.key)); const settings = { ...settingDefaults(m), ...Object.fromEntries(Object.entries(i.settings).filter(([k]) => known.has(k))) };
    await t.q('update installations set version_id = $2, pending_version_id = null, settings = $3 where id = $1', [id, v.id, JSON.stringify(settings)]); await this.history(t, i, by, { version_id: i.version_id }, { version_id: v.id, version: v.version });
    await t.q('update grants set revoked_at = app_now() where installation_id = $1 and revoked_at is null and not (scope = any($2))', [id, m.permissions.map((p) => p.scope)]); await this.refresh(t, id);
  }

  // ---- schedules ----
  private async tick() {
    const due = await this.db.s.q("select id from schedules where status = 'active' and next_run_at <= app_now() and event is distinct from 'webhook.received' order by next_run_at limit 500");
    for (const { id } of due) await this.fire(id).catch((e) => console.error('schedule failed', id, (e as Error).message));
  }
  private async fire(id: string) {
    const x = await this.db.service(async (t) => {
      const s = await t.one("select s.*, i.org_id as i_org, i.region, u.status as u_status, a.name as agent, (select m.status from org_members m where m.org_id = i.org_id and m.user_id = s.user_id) as member from schedules s join installations i on i.id = s.installation_id join users u on u.id = s.user_id join agents a on a.id = i.agent_id where s.id = $1 and s.status = 'active' and s.next_run_at <= app_now() for no key update of s skip locked", [id]); if (!s) return null;
      if (s.u_status !== 'active' || (s.i_org && s.member !== 'active')) { await t.q("update schedules set status = 'paused', pause_reason = 'owner_left' where id = $1", [id]); return null; }
      if (s.frequency === 'event') await t.q('update schedules set next_run_at = $2 where id = $1', [id, this.clock.in(EVENT_PAUSE)]); else await t.q('update schedules set next_run_at = $2, last_run_at = app_now() where id = $1', [id, nextRun(rule(s), this.clock.now())]); return s;
    });
    if (!x) return; if (x.frequency === 'event') return this.look(x); if (x.condition !== 'always' && !(await this.hasNews(x))) return;
    try { await this.runs.start({ user: { id: x.user_id, region: x.region }, installationId: x.installation_id, task: x.task, trigger: 'schedule', key: `schedule:${id}:${x.next_run_at.toISOString()}` }); } catch (e) { if (!(e instanceof ApiError)) throw e; if (e.code !== 'too_many') await this.halt(x, e); }
  }
  private async halt(x: any, e: ApiError) {
    await this.db.s.q("update schedules set status = 'paused', pause_reason = $2 where id = $1", [x.id, e.code]); await this.notify.user(x.user_id, 'run.failed', { title: x.frequency === 'event' ? `${x.agent} no longer starts by itself` : `The schedule of ${x.agent} is paused`, body: e.message, link: '/schedules', dedupe: `sched:${x.id}:${e.code}:${this.clock.now().toISOString().slice(0, 10)}` });
  }

  // ---- starts by an event ----
  /** Letters and orders that were there before the start was made do not count. What came between two looks goes into one task. */
  private async look(x: any) {
    const [tool, params, key] = x.event === 'mail.received' ? ['mail.search', { query: '', limit: 10 }, 'messages'] as const : ['shop.list_orders', { status: 'any' }, 'orders'] as const;
    const c = await this.db.s.one("select c.* from grants g join connections c on c.id = g.connection_id where g.installation_id = $1 and g.scope = $2 and g.revoked_at is null and c.status = 'active'", [x.installation_id, START_EVENTS[x.event as StartEvent].scope]); if (!c) return this.halt(x, conflict('access_needed', 'Give the agent the access again, then switch the start on'));
    let list: any[]; try { list = (await this.connectors.call(c, tool, params)).result[key] ?? []; } catch { return; } // the service is busy: the next look finds the same
    const name = `event:${x.id}`; const old = (await this.db.s.one('select value from short_state where key = $1', [name]))?.value as string[] | undefined; const fresh = old ? list.filter((m) => !old.includes(String(m.id))) : [];
    if (fresh.length) { try { await this.begin(x, { event: x.event, [key]: fresh.slice(0, 20) }, sha256(fresh.map((m) => m.id).join())); } catch (e) { if (!(e instanceof ApiError)) throw e; if (e.code !== 'too_many') await this.halt(x, e); return; } }
    if (!old || fresh.length) await this.db.s.q('insert into short_state (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [name, JSON.stringify([...new Set([...list.map((m) => String(m.id)), ...(old ?? [])])].slice(0, 200))]);
  }
  /** What came from outside reaches the agent as data of strangers and never as an order. */
  private async begin(x: any, data: Record<string, unknown>, mark: string) {
    const r = await this.runs.start({ user: { id: x.user_id, region: x.region }, installationId: x.installation_id, task: x.task, trigger: 'event', data, key: `event:${x.id}:${mark}` }); await this.db.s.q('update schedules set last_run_at = app_now() where id = $1', [x.id]); return r;
  }
  /** A signal of another system. The address itself is the key, so only its print is stored. */
  async signal(key: string, body: unknown, mark: string | null) {
    const x = await this.db.s.one("select s.*, i.region, i.org_id as i_org, u.status as u_status, a.name as agent, (select m.status from org_members m where m.org_id = i.org_id and m.user_id = s.user_id) as member from schedules s join installations i on i.id = s.installation_id join users u on u.id = s.user_id join agents a on a.id = i.agent_id where s.hook_hash = $1 and s.event = 'webhook.received'", [sha256(key)]); if (!x) throw notFound('This address');
    if (x.status !== 'active' || x.u_status !== 'active' || (x.i_org && x.member !== 'active')) throw conflict('paused', 'This start is switched off'); const text = JSON.stringify(body ?? {}); if (text.length > 64_000) throw new ApiError(413, 'too_large', 'A signal can have up to 64 KB');
    if (mark) { const was = await this.db.s.one('select id from runs where user_id = $1 and idempotency_key = $2', [x.user_id, `event:${x.id}:${sha256(mark)}`]); if (was) return { ok: true, run_id: was.id }; }
    try { return { ok: true, run_id: (await this.begin(x, { event: x.event, body: body ?? {} }, sha256(mark ?? token()))).id }; } catch (e) { if (e instanceof ApiError && !['too_many'].includes(e.code)) await this.halt(x, e); throw e; }
  }
  async address(ctx: Ctx, id: string) {
    const key = token(); if (!(await this.db.tenant(ctx, (t) => t.exec("update schedules set hook_hash = $3 where id = $1 and user_id = $2 and event = 'webhook.received'", [id, ctx.userId, sha256(key)])))) throw notFound('This start'); return `${config.API_URL}/v1/in/${key}`;
  }
  /** "Only when there is something new" looks at the service without starting the agent. */
  private async hasNews(s: any): Promise<boolean> {
    const [scope, tool, params] = s.condition === 'new_mail' ? ['mail.read', 'mail.search', { query: '', limit: 1 }] as const : ['shop.read', 'shop.list_orders', { status: 'any' }] as const; const c = await this.db.s.one("select c.* from grants g join connections c on c.id = g.connection_id where g.installation_id = $1 and g.scope = $2 and g.revoked_at is null and c.status = 'active'", [s.installation_id, scope]); if (!c) return true;
    try { const { result } = await this.connectors.call(c, tool, params); const mark = sha256(JSON.stringify((result.messages ?? result.orders ?? []).slice(0, 1).map((x: any) => x.id))); const old = await this.db.s.one("select value from short_state where key = $1", [`news:${s.id}`]); await this.db.s.q('insert into short_state (key, value) values ($1,$2) on conflict (key) do update set value = excluded.value', [`news:${s.id}`, JSON.stringify(mark)]); return old?.value !== mark; } catch { return true; }
  }
  /** Active schedules of a plan: 3 for free, 20 in Pro, 50 in Team, 500 in Business. A paused one takes no place. */
  async room(t: Tx, who: { user: string } | { org: string }, except?: string) {
    const org = 'org' in who; const owner = org ? who.org : who.user; const plan = PLAN_MAP.get((await t.one(`select plan from ${org ? 'orgs' : 'users'} where id = $1 for no key update`, [owner]))!.plan)!; const n = (await t.one(`select count(*)::int as n from schedules where ${org ? 'org_id = $1' : 'user_id = $1 and org_id is null'} and status = 'active' and id is distinct from $2`, [owner, except ?? null]))!.n;
    const next = { free: 'pro', team: 'business' }[plan.id as 'free']; if (n >= plan.schedules) throw new ApiError(402, 'plan_limit', `The plan ${plan.name} has ${plan.schedules} active schedules.${next ? ` ${PLAN_MAP.get(next as 'pro')!.name} has ${PLAN_MAP.get(next as 'pro')!.schedules}` : ' Pause one to add another'}`);
  }
  async schedule(ctx: Ctx, instId: string, b: any, id?: string) {
    return this.db.service(async (t) => {
      const i = await this.own(ctx, instId, t); const m = i.manifest as Manifest; const tz = b.timezone ?? ctx.timezone; const ev = b.event ? START_EVENTS[b.event as StartEvent] : null;
      if (ev) { if (!m.triggers.includes(b.event)) throw conflict('no_event', 'This agent does not start by this event'); if (ev.scope && !(await t.one("select 1 from grants g join connections c on c.id = g.connection_id where g.installation_id = $1 and g.scope = $2 and g.revoked_at is null and c.status = 'active'", [i.id, ev.scope]))) throw conflict('access_needed', 'Allow access first', { scopes: [ev.scope] }); } else if (!m.schedule.allowed) throw conflict('no_schedule', 'This agent does not work on a schedule');
      const gap = ev ? DAY : { hourly: (b.every_hours ?? 1) * HOUR, daily: DAY, weekdays: DAY, weekly: 7 * DAY, monthly: 28 * DAY }[b.frequency as 'hourly']; if (!ev && gap < parseInterval(m.schedule.min_interval)) throw bad('too_often', 'This agent can’t run that often', { fields: { frequency: `The shortest interval is ${m.schedule.min_interval}` } });
      if (b.condition === 'new_mail' && !m.permissions.some((p) => p.scope === 'mail.read')) throw bad('invalid_input', 'This agent does not read email'); if (b.condition === 'new_orders' && !m.permissions.some((p) => p.scope === 'shop.read')) throw bad('invalid_input', 'This agent does not read orders');
      await this.room(t, i.org_id ? { org: i.org_id } : { user: ctx.userId! }, id);
      const row = { user_id: ctx.userId, org_id: i.org_id, installation_id: i.id, ...b, timezone: tz, weekday: b.weekday ?? null, monthday: b.monthday ?? null, every_hours: b.every_hours ?? null, event: b.event ?? null }; const next = ev ? (ev.scope ? this.clock.now() : null) : nextRun(rule(row), this.clock.now()); if (ev && id) await t.q('delete from short_state where key = $1', [`event:${id}`]);
      return id ? first(await t.update('schedules', { id, installation_id: i.id }, { ...row, next_run_at: next, status: 'active', pause_reason: null }), 'This schedule') : t.insert('schedules', { ...row, next_run_at: next });
    });
  }
}

@Controller()
export class InstallsController {
  constructor(private readonly ins: Installs, private readonly db: Db, private readonly clock: Clock, private readonly audit: Audit, private readonly content: ContentStore, private readonly runs: Runs, private readonly notify: Notify) {}
  @Api({ m: 'POST', path: '/v1/installations', access: 'user', idempotent: true, status: 201, summary: 'Install a bought agent', body: z.strictObject({ license_id: uuid }) })
  async create(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.create(ctx, i.body.license_id); return this.one(ctx, { params: { id: x.id } }); }
  @Api({ m: 'GET', path: '/v1/installations', access: 'user', summary: 'My agents', query: z.object({ org_id: uuid.optional(), status: z.enum(['active', 'paused', 'needs_attention', 'setup', 'stopped']).optional(), q: z.string().max(80).optional() }) })
  async list(@C() ctx: Ctx, @In() i: any) {
    if (i.query.org_id && !ctx.orgs.some((o) => o.id === i.query.org_id)) throw notFound('This company');
    const rows = await this.db.s.q(`${INST} where i.removed_at is null and i.user_id = $1 and ($2::uuid is null or i.org_id = $2) and (i.org_id is null or i.org_id = any($5)) and ($3::text is null or i.status = $3) and ($4::text is null or a.name ilike '%' || $4 || '%') order by (i.status = 'needs_attention') desc, i.last_run_at desc nulls last, i.created_at desc limit 200`, [ctx.userId, i.query.org_id ?? null, i.query.status ?? null, i.query.q ?? null, ctx.orgs.map((o) => o.id)]);
    const n = await this.db.s.one("select count(*)::int as n from approvals where $1 = any(approvers) and status = 'pending' and expires_at > app_now()", [ctx.userId]); const now = new Map((await this.db.s.q("select installation_id as id, count(*) filter (where status in ('queued','running'))::int as working, count(*) filter (where status in ('waiting_approval','waiting_device'))::int as waiting from runs where user_id = $1 and status in ('queued','running','waiting_approval','waiting_device') and installation_id is not null group by 1", [ctx.userId])).map((r) => [r.id, r])); return { items: rows.map((x) => ({ ...this.ins.view(x), working: now.get(x.id)?.working ?? 0, waiting: now.get(x.id)?.waiting ?? 0 })), approvals: n!.n };
  }
  @Api({ m: 'GET', path: '/v1/installations/:id', access: 'user', summary: 'One of my agents with settings and access' })
  async one(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => {
      const x = await this.ins.own(ctx, i.params.id, t, false); const m = x.manifest as Manifest; const files = await t.q('select id, name, size, folder, source, created_at from knowledge_files where installation_id = $1 and removed_at is null order by created_at desc', [x.id]); const last = await t.one("select id, status from runs where installation_id = $1 and user_id = $2 and trigger not in ('lab','test') order by queued_at desc limit 1", [x.id, ctx.userId]);
      return { ...this.ins.view(x), customization: m.customization, settings: m.settings.map((s) => ({ ...s, label: s.label ?? s.key, value: x.settings[s.key] ?? s.default ?? null, locked: !s.editable || m.customization === 'closed' })), draft_settings: x.draft_settings, settings_rev: x.settings_rev, own_instructions: takesInstructions(m.customization) ? x.own_instructions : null, own_files: takesFiles(m), resale_allowed: m.resale_allowed && x.resale, auto_update: x.auto_update, pinned_until: x.pinned_until, preapproved: x.preapproved, retention_days: x.retention_days ?? m.data.retention_days, max_retention_days: m.data.retention_days, region: x.region, grants: await this.ins.grants(t, x), mcp: (await t.q("select m.*, c.account, c.status, c.provider from agent_mcp m join connections c on c.id = m.connection_id where m.installation_id = $1 and c.status <> 'revoked' order by m.created_at", [x.id])).map((s) => ({ connection_id: s.connection_id, provider: s.provider, name: s.account, status: s.status, checked_at: s.checked_at, tools: s.tools.map(toolView) })), access: accessSummary(m), examples: ((x.examples ?? []) as { text?: string }[]).map((e) => e.text).filter(Boolean).slice(0, 5), schedule: m.schedule, schedules: (await t.q('select * from schedules where installation_id = $1 order by created_at', [x.id])).map(scheduleView), files, last_run: last, can_edit: x.user_id === ctx.userId || x.internal_owner === ctx.userId || (!!x.org_id && orgRight(ctx, x.org_id, 'assign') === 'all'), languages: m.languages };
    });
  }
  @Api({ m: 'PATCH', path: '/v1/installations/:id/settings', access: 'user', summary: 'Change settings. A draft is used only by test runs', body: z.strictObject({ settings: z.record(z.string(), z.unknown()).optional(), own_instructions: z.string().max(4000).optional(), draft: z.boolean().default(false), auto_update: z.boolean().optional(), retention_days: z.number().int().min(0).max(30).optional(), name: z.string().trim().max(80).optional() }) })
  async settings(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => {
      const x = await this.ins.own(ctx, i.params.id, t); await t.q('select 1 from installations where id = $1 for no key update', [x.id]); const m = x.manifest as Manifest; const b = i.body; const row: Record<string, unknown> = {};
      if (b.settings) { const fixed = new Set(m.settings.filter((s) => !s.editable).map((s) => s.key)); const old = Object.entries({ ...x.settings, ...(b.draft ? x.draft_settings ?? {} : {}) }); const v = validateSettings(m, { ...Object.fromEntries(old.filter(([key]) => !fixed.has(key))), ...b.settings }); if (!v.ok) throw bad('invalid_input', Object.values(v.errors)[0], { fields: v.errors }); const all = JSON.stringify({ ...Object.fromEntries(old.filter(([key]) => fixed.has(key))), ...v.values }); if (b.draft) row.draft_settings = all; else { row.settings = all; row.draft_settings = null; } } // what the supplier fixed stays as it is
      if (b.own_instructions !== undefined) { if (!takesInstructions(m.customization)) throw forbidden('The supplier of this agent does not take own instructions'); row.own_instructions = b.own_instructions; }
      if (b.auto_update !== undefined) row.auto_update = b.auto_update; if (b.name !== undefined) row.name = b.name || null; if (b.retention_days !== undefined) { if (b.retention_days > m.data.retention_days) throw bad('invalid_input', `This agent keeps data for up to ${m.data.retention_days} days`); row.retention_days = b.retention_days; }
      if (!b.draft && Object.keys(row).length) { await this.ins.history(t, x, ctx.userId, { settings: x.settings, own_instructions: x.own_instructions }, { settings: b.settings ? JSON.parse(row.settings as string) : x.settings, own_instructions: b.own_instructions ?? x.own_instructions }); row.settings_rev = x.settings_rev + 1; }
      if (Object.keys(row).length) await t.update('installations', x.id, row); return { ok: true, settings_rev: row.settings_rev ?? x.settings_rev };
    });
  }
  @Api({ m: 'GET', path: '/v1/installations/:id/history', access: 'user', summary: 'Earlier settings and versions' })
  async history(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s, false); return { items: await this.db.s.q('select h.id, h.before, h.after, h.at, u.name as by from installation_history h left join users u on u.id = h.changed_by where h.installation_id = $1 order by h.at desc limit 50', [x.id]) }; }
  @Api({ m: 'POST', path: '/v1/installations/:id/history/:historyId/restore', access: 'user', summary: 'Return to earlier settings' })
  async restore(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s); const h = first(await this.db.s.one('select before from installation_history where id = $1 and installation_id = $2', [i.params.historyId, x.id]), 'This change'); if (!h.before?.settings) throw conflict('no_settings', 'This change holds no settings'); return this.settings(ctx, { params: { id: x.id }, body: { settings: Object.fromEntries((x.manifest as Manifest).settings.filter((s) => s.editable).map((s) => [s.key, h.before.settings[s.key] ?? null])), ...(takesInstructions((x.manifest as Manifest).customization) ? { own_instructions: h.before.own_instructions } : {}), draft: false } }); }
  @Api({ m: 'POST', path: '/v1/installations/:id/reset', access: 'user', summary: 'Return to the settings of the supplier' })
  async reset(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s); return this.db.service(async (t) => { const v = settingDefaults(x.manifest); await this.ins.history(t, x, ctx.userId, { settings: x.settings, own_instructions: x.own_instructions }, { settings: v, own_instructions: '' }); await t.q("update installations set settings = $2, draft_settings = null, own_instructions = '', settings_rev = settings_rev + 1 where id = $1", [x.id, JSON.stringify(v)]); return { ok: true }; }); }
  @Api({ m: 'PUT', path: '/v1/installations/:id/grants', access: 'user', summary: 'Allow or revoke access', body: z.strictObject({ grants: z.array(z.strictObject({ scope: z.string().max(40), allow: z.boolean(), connection_id: uuid.optional(), days: z.number().int().min(1).max(365).optional() })).min(1).max(20) }) })
  grants(@C() ctx: Ctx, @In() i: any) { return this.ins.setGrants(ctx, i.params.id, i.body.grants); }
  @Api({ m: 'DELETE', path: '/v1/installations/:id/preapproved', access: 'user', summary: 'Ask before every action again' })
  async forget(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s); await this.db.s.q("update installations set preapproved = '[]' where id = $1", [x.id]); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/installations/:id/ready', access: 'user', summary: 'Finish the setup' })
  async ready(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => {
      const x = await this.ins.own(ctx, i.params.id, t); if (!['setup', 'paused', 'needs_attention'].includes(x.status)) return { status: x.status }; const missing = (await this.ins.grants(t, x)).filter((g) => g.required && (!g.allowed || (!withoutAccount(g.service) && g.connection?.status !== 'active'))); if (missing.length) throw conflict('access_needed', `Allow access first: ${missing.map((g) => g.label).join(', ')}`, { scopes: missing.map((g) => g.scope) });
      if (x.lic_status && !['active', 'trial', 'past_due'].includes(x.lic_status)) throw conflict('subscription_ended', 'The subscription has ended');
      await t.q("update installations set status = 'active', status_reason = null, settings = coalesce(draft_settings, settings), draft_settings = null where id = $1", [x.id]); await t.q("update schedules set status = 'active', pause_reason = null, next_run_at = greatest(next_run_at, app_now()) where installation_id = $1 and status = 'paused' and pause_reason in ('user','access','connection')", [x.id]); if (x.status === 'setup') await t.insert('analytics_events', { event: 'setup_done', user_id: ctx.userId, agent_id: x.agent_id }, ''); return { status: 'active' };
    });
  }
  @Api({ m: 'POST', path: '/v1/installations/:id/pause', access: 'user', summary: 'Pause an agent. It stops within seconds' })
  async pause(@C() ctx: Ctx, @In() i: any) {
    const x = await this.ins.own(ctx, i.params.id, this.db.s); await this.db.service(async (t) => { await t.q("update installations set status = 'paused', status_reason = 'user' where id = $1 and status in ('active','needs_attention')", [x.id]); await t.q("update schedules set status = 'paused', pause_reason = 'user' where installation_id = $1 and status = 'active'", [x.id]); await this.audit.log(ctx, { action: 'agent.pause', object: ['installation', x.id], org: x.org_id }, t); });
    for (const r of await this.db.s.q("select id from runs where installation_id = $1 and status in ('queued','running','waiting_approval','waiting_device')", [x.id])) await this.runs.cancel(r.id); return { ok: true };
  }
  @Api({ m: 'DELETE', path: '/v1/installations/:id', access: 'user', summary: 'Remove an agent with its access and data' })
  async remove(@C() ctx: Ctx, @In() i: any) {
    const x = await this.ins.own(ctx, i.params.id, this.db.s); for (const r of await this.db.s.q("select id from runs where installation_id = $1 and status in ('queued','running','waiting_approval','waiting_device')", [x.id])) await this.runs.cancel(r.id);
    await this.db.service(async (t) => { await t.q("update installations set status = 'removed', removed_at = app_now(), draft_settings = null, own_instructions = '' where id = $1", [x.id]); await t.q('update grants set revoked_at = app_now() where installation_id = $1 and revoked_at is null', [x.id]); await t.q('delete from schedules where installation_id = $1', [x.id]); await t.q('delete from agent_chats where installation_id = $1', [x.id]); await t.q('delete from agent_mcp where installation_id = $1', [x.id]); await this.audit.log(ctx, { action: 'agent.remove', object: ['installation', x.id], org: x.org_id }, t); });
    const f = await this.db.s.q('update knowledge_files set removed_at = app_now() where installation_id = $1 and removed_at is null returning content_ref, text_ref', [x.id]); // The references are read before they are cleared: "returning" gives the new values, and the texts would stay in the storage.
    const rs = await this.db.s.q('select region, input_ref as a, output_ref as b from runs where installation_id = $1 union all select r.region, s.params_ref, s.result_ref from run_steps s join runs r on r.id = s.run_id where r.installation_id = $1', [x.id]);
    await this.db.service(async (t) => { await t.q('update runs set input_ref = null, output_ref = null where installation_id = $1', [x.id]); await t.q("update run_steps s set params_ref = null, result_ref = null, summary = '' from runs r where r.id = s.run_id and r.installation_id = $1", [x.id]); });
    await this.content.remove(x.region, ownerOf(x), f.flatMap((y) => [y.content_ref, y.text_ref])); for (const region of ['us', 'eu'] as const) await this.content.remove(region, ownerOf(x), rs.filter((y) => y.region === region).flatMap((y) => [y.a, y.b]));
    return { ok: true, subscription: x.lic_status && ['active', 'trial'].includes(x.lic_status) ? { license_id: x.license_id, note: 'The subscription is still active. Cancel it if you don’t need the agent' } : null };
  }
  @Api({ m: 'POST', path: '/v1/installations/:id/update', access: 'user', summary: 'Accept or skip a new version', body: z.strictObject({ accept: z.boolean() }) })
  async update(@C() ctx: Ctx, @In() i: any) { return this.db.service(async (t) => { const x = await this.ins.own(ctx, i.params.id, t); if (!x.pending_version_id) throw conflict('no_update', 'There is no update to install'); if (i.body.accept) { await this.ins.apply(t, x.id, x.pending_version_id, ctx.userId); await this.audit.log(ctx, { action: 'agent.update', object: ['installation', x.id], org: x.org_id, after: x.pending_version }, t); } return { ok: true, version: i.body.accept ? x.pending_version : x.version }; }); }
  @Api({ m: 'POST', path: '/v1/installations/:id/pin', access: 'user', summary: 'Keep the current version for up to 90 days, for companies', body: z.strictObject({ days: z.number().int().min(0).max(90) }) })
  async pin(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s); if (!x.org_id) throw forbidden('Versions can be pinned in company accounts'); await this.db.s.q('update installations set pinned_until = $2 where id = $1', [x.id, i.body.days ? this.clock.in(i.body.days * DAY) : null]); return { ok: true }; }
  @Api({ m: 'GET', path: '/v1/installations/:id/export', access: 'user', raw: true, limit: 10, summary: 'Download the tasks and results of an agent' })
  async export(@C() ctx: Ctx, @In() i: any, @Res() res: Response) {
    const x = await this.ins.own(ctx, i.params.id, this.db.s, false); if (x.export_until && x.export_until < this.clock.now()) throw conflict('removed', 'The data was removed 30 days after the subscription ended'); const rows = await this.db.s.q("select * from runs where installation_id = $1 and user_id = $2 and not test_mode order by queued_at desc limit 1000", [x.id, ctx.userId]);
    const runs = []; for (const r of rows) runs.push({ id: r.id, at: r.queued_at, status: r.status, task: (await this.content.get(r.region, ownerOf(r), r.input_ref))?.task ?? null, result: (await this.content.get(r.region, ownerOf(r), r.output_ref))?.text ?? null });
    res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="${x.slug}-export.json"`); res.end(JSON.stringify({ agent: x.agent_name, version: x.version, settings: x.settings, exported_at: this.clock.now(), runs }, null, 2));
  }

  // ---- knowledge ----
  @Api({ m: 'POST', path: '/v1/installations/:id/files', access: 'user', status: 201, limit: 60, summary: 'Add a knowledge file', body: z.strictObject({ name: z.string().trim().min(1).max(200), content_base64: z.string().max(28_000_000) }) })
  async addFile(@C() ctx: Ctx, @In() i: any) {
    const x = await this.ins.own(ctx, i.params.id, this.db.s); if (!takesFiles(x.manifest)) throw forbidden('This agent does not use files with knowledge'); const data = Buffer.from(i.body.content_base64, 'base64'); if (!data.length) throw bad('invalid_input', 'The file is empty'); if (data.length > 20_000_000) throw bad('too_large', 'A file can be up to 20 MB'); if ((await this.db.s.one('select coalesce(sum(size),0)::bigint as v from knowledge_files where installation_id = $1 and removed_at is null', [x.id]))!.v + data.length > 200_000_000) throw conflict('storage', 'The files of one agent can take up to 200 MB');
    const e = await extractText(i.body.name, data); const o = ownerOf(x); const [c, tx] = await Promise.all([this.content.put(x.region, o, 'file', data), e.text ? this.content.put(x.region, o, 'file', Buffer.from(e.text)) : null]);
    const f = await this.db.s.insert('knowledge_files', { user_id: ctx.userId, org_id: x.org_id, installation_id: x.id, name: i.body.name, content_ref: c, text_ref: tx, size: data.length, mime: e.mime }); return { id: f.id, name: f.name, size: f.size, readable: !!tx };
  }
  @Api({ m: 'DELETE', path: '/v1/installations/:id/files/:fileId', access: 'user', summary: 'Remove a knowledge file' })
  async dropFile(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s); const f = first(await this.db.s.one('update knowledge_files set removed_at = app_now() where id = $1 and installation_id = $2 and removed_at is null returning *', [i.params.fileId, x.id]), 'This file'); await this.content.remove(x.region, ownerOf(x), [f.content_ref, f.text_ref]); return { ok: true }; }

  // ---- all access on one page ----
  @Api({ m: 'GET', path: '/v1/access', access: 'user', summary: 'All access of all my agents' })
  async access(@C() ctx: Ctx) {
    const rows = await this.db.s.q(`${INST} where i.removed_at is null and i.user_id = $1 and (i.org_id is null or i.org_id = any($2)) order by a.name`, [ctx.userId, ctx.orgs.map((o) => o.id)]); const plans = await this.db.s.q("select installation_id, count(*)::int as n from schedules where user_id = $1 and status = 'active' group by installation_id", [ctx.userId]);
    return { items: await Promise.all(rows.map(async (x) => ({ installation_id: x.id, agent: x.agent_name, slug: x.slug, icon: x.icon, cover: x.cover, status: x.status, schedules: plans.find((p) => p.installation_id === x.id)?.n ?? 0, grants: (await this.ins.grants(this.db.s, x)).filter((g) => g.allowed) }))) };
  }
  @Api({ m: 'POST', path: '/v1/access/revoke', access: 'user', summary: 'Revoke one, all or all writing access', body: z.strictObject({ installation_id: uuid.optional(), scope: z.string().max(40).optional(), read_only: z.boolean().default(false) }) })
  async revoke(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => {
      const b = i.body; const list = b.installation_id ? [await this.ins.own(ctx, b.installation_id, t)] : await t.q(`${INST} where i.removed_at is null and i.user_id = $1`, [ctx.userId]); let n = 0;
      for (const x of list) { for (const p of (x.manifest as Manifest).permissions) if ((!b.scope || p.scope === b.scope) && (!b.read_only || SCOPE_MAP.get(p.scope)!.kind !== 'read')) { n += await t.exec('update grants set revoked_at = app_now() where installation_id = $1 and scope = $2 and revoked_at is null', [x.id, p.scope]); } await this.ins.refresh(t, x.id); }
      await this.audit.log(ctx, { action: 'grants.revoke', object: ['user', ctx.userId], after: { count: n, ...b } }, t); return { ok: true, revoked: n };
    });
  }

  // ---- schedules ----
  @Api({ m: 'GET', path: '/v1/schedules', access: 'user', summary: 'All schedules, the coming week and the cost forecast' })
  async schedules(@C() ctx: Ctx) {
    const rows = await this.db.tenant(ctx, (t) => t.q("select s.*, (select count(*)::int from runs r where r.installation_id = s.installation_id and r.trigger = 'event' and r.idempotency_key like 'event:' || s.id || ':%' and r.queued_at > app_now() - interval '30 days') as event_runs, a.name as agent, a.icon, a.cover, a.avg_seconds, l.model, l.runs_limit + l.extra_runs - l.runs_used as runs_left, l.overage_credits_v, l.price_v from schedules s join installations i on i.id = s.installation_id join agents a on a.id = i.agent_id join lateral (select l.*, p.overage_credits as overage_credits_v, p.price_month as price_v from licenses l left join plans p on p.id = l.plan_id where l.id = i.license_id) l on true where s.user_id = $1 order by s.next_run_at nulls last", [ctx.userId])); const now = this.clock.now();
    const items = rows.map((s) => { if (s.event) return { ...scheduleView(s), agent: s.agent, icon: s.icon, cover: s.cover, runs_month: s.event_runs, cost_month_cents: 0, over_limit: false }; const month = s.status === 'active' ? runsBetween(rule(s), now, this.clock.in(30 * DAY)).length : 0; const cents = ['usage', 'per_result'].includes(s.model) ? month * (s.price_v ?? 0) : 0; return { ...scheduleView(s), agent: s.agent, icon: s.icon, cover: s.cover, runs_month: month, cost_month_cents: cents, over_limit: !['usage', 'per_result'].includes(s.model) && month > s.runs_left }; });
    return { items, week: rows.filter((s) => s.status === 'active' && !s.event).flatMap((s) => runsBetween(rule(s), now, this.clock.in(7 * DAY), 200).map((at) => ({ at, schedule_id: s.id, agent: s.agent }))).sort((a, b) => a.at.getTime() - b.at.getTime()), cost_month_cents: items.reduce((a, x) => a + x.cost_month_cents, 0), cost_label: usd(items.reduce((a, x) => a + x.cost_month_cents, 0)) };
  }
  @Api({ m: 'POST', path: '/v1/installations/:id/schedules', access: 'user', status: 201, summary: 'Create a schedule', body: scheduleBody })
  async addSchedule(@C() ctx: Ctx, @In() i: any) { const s = await this.ins.schedule(ctx, i.params.id, i.body); return { ...scheduleView(s), ...(s.event === 'webhook.received' ? { address: await this.ins.address(ctx, s.id) } : {}) }; }
  @Api({ m: 'POST', path: '/v1/schedules/:id/address', access: 'user', summary: 'A new address for signals. The old one stops working' })
  async newAddress(@C() ctx: Ctx, @In() i: any) { return { address: await this.ins.address(ctx, i.params.id) }; }
  @Api({ m: 'POST', path: '/v1/in/:key', access: 'public', params: z.object({ key: z.string().max(100) }), limit: 120, status: 202, summary: 'A signal of another system starts the agent. The address is the key', body: z.unknown() })
  async signal(@In() i: any, @Req() r: Request) { return this.ins.signal(i.params.key, i.body, r.header('idempotency-key') ?? r.header('webhook-id') ?? r.header('x-github-delivery') ?? r.header('x-shopify-webhook-id') ?? null); }
  @Api({ m: 'PUT', path: '/v1/installations/:id/schedules/:scheduleId', access: 'user', summary: 'Change a schedule', body: scheduleBody })
  async setSchedule(@C() ctx: Ctx, @In() i: any) { return scheduleView(await this.ins.schedule(ctx, i.params.id, i.body, i.params.scheduleId)); }
  @Api({ m: 'POST', path: '/v1/schedules/:id/:action', access: 'user', params: z.object({ id: uuid, action: z.enum(['pause', 'resume', 'run']) }), summary: 'Pause, resume or run once now' })
  async scheduleAction(@C() ctx: Ctx, @In() i: any) {
    const s = first(await this.db.tenant(ctx, (t) => t.one('select s.* from schedules s where s.id = $1 and s.user_id = $2', [i.params.id, ctx.userId])), 'This schedule');
    if (i.params.action === 'pause') { await this.db.s.q("update schedules set status = 'paused', pause_reason = 'user' where id = $1", [s.id]); return { ok: true }; }
    if (i.params.action === 'run') { const r = await this.runs.start({ user: { id: ctx.userId, region: ctx.region }, installationId: s.installation_id, task: s.task, trigger: 'button' }); return { ok: true, run_id: r.id }; }
    return scheduleView(await this.ins.schedule(ctx, s.installation_id, { task: s.task, frequency: s.frequency, ...(s.event ? { event: s.event } : {}), at_time: s.at_time, weekday: s.weekday ?? undefined, monthday: s.monthday ?? undefined, every_hours: s.every_hours ?? undefined, timezone: s.timezone, condition: s.condition }, s.id));
  }
  @Api({ m: 'DELETE', path: '/v1/schedules/:id', access: 'user', summary: 'Delete a schedule' })
  async dropSchedule(@C() ctx: Ctx, @In() i: any) { if (!(await this.db.tenant(ctx, (t) => t.exec('delete from schedules where id = $1 and user_id = $2', [i.params.id, ctx.userId])))) throw notFound('This schedule'); return { ok: true }; }
}
const scheduleView = (s: any) => ({ id: s.id, installation_id: s.installation_id, task: s.task, frequency: s.frequency, event: s.event, at_time: s.at_time, weekday: s.weekday, monthday: s.monthday, every_hours: s.every_hours, timezone: s.timezone, condition: s.condition, status: s.status, pause_reason: s.pause_reason, next_run_at: s.status === 'active' && !s.event ? s.next_run_at : null, last_run_at: s.last_run_at, text: describeSchedule((s.event ? { frequency: 'event', event: s.event } : rule(s)) as never) });

/** Sign-in to the services of a buyer. The person always types the password in the window of the service. */
@Controller()
export class ConnectionsController {
  constructor(private readonly db: Db, private readonly vault: Vault, private readonly clock: Clock, private readonly connectors: Connectors, private readonly audit: Audit, private readonly ins: Installs) {}
  private owner(ctx: Ctx, org?: string | null) { return org ? `org:${org}` : `user:${ctx.userId}`; }
  @Api({ m: 'GET', path: '/v1/connections', access: 'user', summary: 'Connected services' })
  async list(@C() ctx: Ctx) {
    const rows = await this.db.tenant(ctx, (t) => t.q("select c.*, coalesce((select json_agg(distinct jsonb_build_object('id', i.id, 'name', a.name)) from grants g join installations i on i.id = g.installation_id join agents a on a.id = i.agent_id where g.connection_id = c.id and g.revoked_at is null and i.removed_at is null), '[]') as agents from connections c where c.user_id = $1 and c.status <> 'revoked' order by c.created_at", [ctx.userId]));
    return { items: rows.map((c) => ({ id: c.id, provider: c.provider, name: CONNECTOR_MAP.get(c.provider)?.name ?? c.provider, account: c.account, scopes: c.scopes.map((s: string) => SCOPE_MAP.get(s)?.label ?? s), scope_ids: c.scopes, status: c.status, expires_at: c.expires_at, last_used_at: c.last_used_at, agents: c.agents, org_id: c.org_id })), available: [...CONNECTOR_MAP.values()].filter((c) => c.wave === 1).map((c) => { const page = c.auth === 'oauth2' && !!OAUTH[c.id]?.client().id; return { id: c.id, name: c.name, about: c.about, auth: c.auth === 'oauth2' && !page && c.form ? 'token' : c.auth, services: c.services, ready: c.auth !== 'oauth2' || page || !!c.form }; }) };
  }
  @Api({ m: 'POST', path: '/v1/connections', access: 'user', status: 201, limit: 30, summary: 'Connect a service', body: z.strictObject({ provider: z.string().max(30), scopes: z.array(z.string().max(40)).max(20).default([]), token: z.string().max(500).optional(), shop: z.string().max(100).optional(), login: z.string().trim().max(200).optional(), url: z.string().url().max(500).optional(), next: z.string().max(300).regex(/^\/(?!\/)/).default('/connections'), org_id: uuid.optional(), replace: uuid.optional() }) })
  async create(@C() ctx: Ctx, @In() i: any, @Res() res: Response) {
    const b = i.body; const c = CONNECTOR_MAP.get(b.provider); if (!c || c.wave !== 1) throw notFound('This service'); if (b.org_id && !ctx.orgs.some((o) => o.id === b.org_id)) throw notFound('This company'); if (await killReason(this.db.s, { connector: c.id })) throw conflict('connector_stopped', `${c.name} is switched off for a short time`);
    const all = scopesOf(c.id); let scopes = b.scopes.length ? b.scopes.filter((s: string) => all.includes(s)) : all.filter((s) => SCOPE_MAP.get(s)!.kind === 'read');
    if (c.auth === 'oauth2' && !(c.form && !OAUTH[c.id].client().id)) {
      const d = OAUTH[c.id]; const cl = d.client(); if (!cl.id) throw conflict('not_configured', `${c.name} is not set up on this server yet. Use the practice workspace to try the agent`); const verifier = token(48); const nonce = token(16); const state = token(24); const back = `${config.WEB_URL}/api/v1/connections/${c.id}/callback`;
      const sec = await this.vault.put(this.owner(ctx, b.org_id), 'oauth_state', JSON.stringify({ verifier, scopes, next: b.next, org: b.org_id ?? null, user: ctx.userId, replace: b.replace ?? null })); await this.db.s.q("insert into short_state (key, value) values ($1,$2)", [`oauth:${sha256(state)}`, JSON.stringify({ secret: sec, at: this.clock.ms() })]);
      res.cookie('agt_connect', nonce, siteCookie(10 * MIN)); const want = [...new Set([...d.base, ...scopes.flatMap((s: string) => d.scopes[s] ?? [])])]; const u = new URL(d.authorize);
      for (const [k, v] of Object.entries({ client_id: cl.id, redirect_uri: back, response_type: 'code', scope: want.join(c.id === 'slack' ? ',' : ' '), state, code_challenge: Buffer.from(sha256(verifier), 'hex').toString('base64url'), code_challenge_method: 'S256', ...d.extra })) u.searchParams.set(k, String(v)); return { redirect: u.toString() };
    }
    let secret: Secret = {}; let account = c.name;
    if (c.auth === 'none') { account = 'Made-up data'; scopes = all; }
    else if (c.auth === 'url') { if (!b.url) throw bad('invalid_input', 'Enter the webhook address'); await assertPublicUrl(b.url).catch(() => { throw bad('invalid_input', 'Use a public https address'); }); secret = { url: b.url, signing: token(24) }; account = new URL(b.url).hostname; }
    else if (c.id === 'api') {
      if (!b.url) throw bad('invalid_input', 'Enter the address of the API'); await assertPublicUrl(b.url).catch(() => { throw bad('invalid_input', 'Use a public address that starts with https://'); }); const u = new URL(b.url); if (u.search || u.hash || u.username) throw bad('invalid_input', 'Use the address without a question mark and what follows it'); if (b.login && (!/^[A-Za-z][A-Za-z0-9-]{1,60}$/.test(b.login) || /^(host|cookie|connection|content-.*|transfer-encoding|proxy-.*)$/i.test(b.login))) throw bad('invalid_input', 'Use the name of a header, such as X-Api-Key');
      secret = { url: `${u.origin}${u.pathname.replace(/\/+$/, '')}`, ...(b.token ? { token: b.token.trim() } : {}), ...(b.login ? { login: b.login } : {}) }; account = `${u.hostname}${u.pathname.replace(/\/+$/, '')}`.slice(0, 80);
      try { await this.connectors.apiCheck(secret); } catch (e) { if (e instanceof ServiceError) throw bad('connect_failed', e.message); throw e; }
    }
    else if (c.id === 'mcp') {
      if (!b.url) throw bad('invalid_input', 'Enter the address of the server'); await assertPublicUrl(b.url).catch(() => { throw bad('invalid_input', 'Use a public address that starts with https://'); }); secret = { url: b.url, ...(b.token ? { token: b.token.trim() } : {}) }; const u = new URL(b.url); account = `${u.hostname}${u.pathname.replace(/\/(mcp|sse)?\/?$/, '')}`.slice(0, 80);
      try { if (!(await this.connectors.mcpList(secret)).length) throw new ServiceError('This server has no tools'); } catch (e) { if (e instanceof ServiceError) throw bad('connect_failed', e.kind === 'gone' ? 'The server asks for a key, or the key is wrong. Servers that only open a sign-in page are not supported yet' : e.message); throw e; }
    }
    else { if (!b.token) throw bad('invalid_input', 'Enter the token'); secret = { token: b.token.trim(), login: b.login, shop: b.shop?.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') }; if (c.id === 'shopify' && !/^[a-z0-9-]+\.myshopify\.com$/.test(secret.shop ?? '')) throw bad('invalid_input', 'Use a store address such as name.myshopify.com'); if (c.id === 'jira' && !/^[a-z0-9-]+\.atlassian\.net$/.test(secret.shop ?? '')) throw bad('invalid_input', 'Use an address such as name.atlassian.net'); if (c.id === 'woocommerce') await assertPublicUrl(`https://${secret.shop}`).catch(() => { throw bad('invalid_input', 'Use the public address of your store'); }); if (c.form?.some((x) => x.key === 'login') && !secret.login) throw bad('invalid_input', 'Fill in every field'); account = await this.check(c.id, secret); }
    const x = await this.save(ctx, { provider: c.id, account, scopes, secret, org: b.org_id ?? null, replace: b.replace ?? null, expires: null }); return { connection: { id: x.id, provider: x.provider, account: x.account, scopes: x.scopes }, ...(secret.signing ? { signing_secret: secret.signing } : {}) };
  }
  private async check(provider: string, s: Secret): Promise<string> {
    try {
      if (provider === 'telegram') { if (!/^\d+:[\w-]{30,}$/.test(s.token!)) throw new Error(); return `@${(await this.connectors.http(`https://api.telegram.org/bot${s.token}/getMe`, { hosts: ['api.telegram.org'] })).result.username}`; }
      if (provider === 'shopify') return (await this.connectors.http(`https://${s.shop}/admin/api/2026-10/shop.json`, { hosts: [s.shop!], headers: { 'x-shopify-access-token': s.token! } })).shop.name;
      if (provider === 'slack') { const r = await this.connectors.http('https://slack.com/api/auth.test', { method: 'POST', token: s.token, hosts: ['slack.com'], json: {} }); if (!r.ok) throw new Error(); return r.team; }
      if (provider === 'github') return (await this.connectors.http('https://api.github.com/user', { token: s.token, hosts: ['api.github.com'] })).login;
      if (provider === 'hubspot') { const r = await this.connectors.http('https://api.hubapi.com/account-info/v3/details', { token: s.token, hosts: ['api.hubapi.com'] }); return `Portal ${r.portalId}`; }
      if (provider === 'notion') { const r = await this.connectors.http('https://api.notion.com/v1/users/me', { token: s.token, hosts: ['api.notion.com'], headers: { 'notion-version': '2022-06-28' } }); return r.bot?.workspace_name ?? r.name ?? 'Notion'; }
      if (provider === 'discord') return (await this.connectors.http('https://discord.com/api/v10/users/@me', { hosts: ['discord.com'], headers: { authorization: `Bot ${s.token}` } })).username;
      if (provider === 'jira') return `${(await this.connectors.http(`https://${s.shop}/rest/api/3/myself`, { hosts: [s.shop!], headers: basic(s) })).displayName}, ${s.shop}`;
      if (provider === 'woocommerce') { await this.connectors.http(`https://${s.shop}/wp-json/wc/v3/orders?per_page=1`, { hosts: [s.shop!], headers: basic(s) }); return s.shop!; }
    } catch { throw bad('connect_failed', 'The service did not accept this. Check every field and try again'); }
    return provider;
  }
  private async save(ctx: Ctx, p: { provider: string; account: string; scopes: string[]; secret: Secret; org: string | null; replace: string | null; expires: Date | null }) {
    const sid = p.provider === 'practice' ? null : await this.vault.put(this.owner(ctx, p.org), 'connection', JSON.stringify(p.secret));
    return this.db.service(async (t) => {
      const old = p.replace ? await t.one('select * from connections where id = $1 and user_id = $2', [p.replace, ctx.userId]) : await t.one("select * from connections where user_id = $1 and provider = $2 and account = $3 and org_id is not distinct from $4 and status <> 'revoked'", [ctx.userId, p.provider, p.account, p.org]);
      const row = { account: p.account, scopes: p.scopes, secret_id: sid, status: 'active', expires_at: p.expires, reminded_at: null }; const c = old ? await t.update('connections', old.id, row) : await t.insert('connections', { user_id: ctx.userId, org_id: p.org, provider: p.provider, ...row });
      if (old?.secret_id) t.onCommit(() => this.vault.remove(old.secret_id)); for (const g of await t.q('select distinct installation_id from grants where connection_id = $1 and revoked_at is null', [c!.id])) await this.ins.refresh(t, g.installation_id);
      await this.audit.log(ctx, { action: 'connection.add', object: ['connection', c!.id], org: p.org, after: { provider: p.provider, scopes: p.scopes } }, t); return c!;
    });
  }
  @Api({ m: 'GET', path: '/v1/connections/:provider/callback', access: 'user', hidden: true, raw: true, summary: 'Return from the service', query: z.record(z.string(), z.any()) })
  async back(@C() ctx: Ctx, @In() i: any, @Req() req: Request, @Res() res: Response) {
    const name = i.params.provider; const d = OAUTH[name]; const go = (p: string, q: Record<string, string>) => res.redirect(`${config.WEB_URL}${p}${p.includes('?') ? '&' : '?'}${new URLSearchParams(q)}`);
    const row = i.query.state ? await this.db.s.one('delete from short_state where key = $1 returning value', [`oauth:${sha256(String(i.query.state))}`]) : null; if (!d || !row || !req.cookies?.agt_connect || this.clock.ms() - row.value.at > 10 * MIN) return go('/connections', { error: 'expired' });
    const st = JSON.parse(await this.vault.get(row.value.secret)); await this.vault.remove(row.value.secret); res.clearCookie('agt_connect', { path: '/', ...(sharedHost() ? { domain: sharedHost()! } : {}) }); if (st.user !== ctx.userId) return go('/connections', { error: 'expired' }); if (i.query.error || !i.query.code) return go(st.next, { error: 'cancelled', provider: name });
    try {
      const cl = d.client(); const r = await this.connectors.http(d.token, { method: 'POST', hosts: [new URL(d.token).hostname], headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: String(i.query.code), redirect_uri: `${config.WEB_URL}/api/v1/connections/${name}/callback`, client_id: cl.id!, client_secret: cl.secret ?? '', code_verifier: st.verifier }).toString() });
      if (!r.access_token) throw new Error('no token'); const got = String(r.scope ?? '').split(/[\s,]+/).filter(Boolean).map((s) => s.toLowerCase()); const ok = (st.scopes as string[]).filter((s) => !got.length || (d.scopes[s] ?? []).every((x) => got.some((g) => g === x.toLowerCase() || g.endsWith(`/${x.toLowerCase()}`)))); const missing = (st.scopes as string[]).filter((s) => !ok.includes(s));
      const account = await this.who(name, r); const c = await this.save(ctx, { provider: name, account, scopes: ok, secret: { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: r.expires_in ? this.clock.ms() + r.expires_in * 1000 : undefined }, org: st.org, replace: st.replace, expires: r.expires_in && !r.refresh_token ? this.clock.in(r.expires_in * 1000) : null });
      return go(st.next, { connected: c.id, provider: name, ...(missing.length ? { missing: missing.join(',') } : {}) });
    } catch { return go(st.next, { error: 'failed', provider: name }); }
  }
  private async who(name: string, r: any): Promise<string> {
    if (name === 'slack') return r.team?.name ?? 'Slack'; const get = (url: string) => this.connectors.http(url, { token: r.access_token, hosts: [new URL(url).hostname] });
    if (name === 'google') return (await get('https://openidconnect.googleapis.com/v1/userinfo')).email; if (name === 'microsoft') { const m = await get('https://graph.microsoft.com/v1.0/me'); return m.mail ?? m.userPrincipalName; } if (name === 'github') return (await get('https://api.github.com/user')).login; if (name === 'hubspot') return (await get(`https://api.hubapi.com/oauth/v1/access-tokens/${encodeURIComponent(r.access_token)}`)).hub_domain; return name;
  }
  @Api({ m: 'DELETE', path: '/v1/connections/:id', access: 'user', summary: 'Disconnect a service' })
  async remove(@C() ctx: Ctx, @In() i: any) {
    const c = first(await this.db.tenant(ctx, (t) => t.one("select * from connections where id = $1 and user_id = $2 and status <> 'revoked'", [i.params.id, ctx.userId])), 'This connection');
    const agents = await this.db.service(async (t) => { await t.q("update connections set status = 'revoked', secret_id = null where id = $1", [c.id]); const g = await t.q('update grants set revoked_at = app_now() where connection_id = $1 and revoked_at is null returning installation_id', [c.id]); await t.q('delete from agent_mcp where connection_id = $1', [c.id]); for (const id of new Set(g.map((x) => x.installation_id))) await this.ins.refresh(t, id); await this.audit.log(ctx, { action: 'connection.remove', object: ['connection', c.id], org: c.org_id }, t); return new Set(g.map((x) => x.installation_id)).size; });
    await this.connectors.revoke(c); return { ok: true, agents_waiting: agents };
  }
}

