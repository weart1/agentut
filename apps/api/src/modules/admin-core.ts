import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import { FOUR_EYES, STAFF_MATRIX, STAFF_ROLES, staffCan, type FourEyesAction, type StaffRight, type StaffRole } from '@agentut/shared';
import { z } from 'zod';
import { Api, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { putObject } from '../core/aws.js';
import { config } from '../core/config.js';
import { C, In, Res, type Ctx } from '../core/context.js';
import { Db, type Tx } from '../core/db.js';
import { bad, conflict, forbidden } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { first } from './common.js';

export const why = z.string().trim().min(5, 'Write the reason').max(1000);
export const caseNo = z.string().trim().regex(/^(CASE|REP|INC|APL)-\d+$|^[A-Z]{2,5}-\d{1,10}$/, 'Enter the number of the request, for example CASE-1024');
/** Which right the second person needs to agree. */
const RIGHT: Record<FourEyesAction, StaffRight> = { approve_high_risk_agent: 'review', resume_agent: 'agents', stop_platform: 'kill', payout_batch: 'payouts', large_refund: 'refund_approve', org_discount: 'orgs', staff_role: 'staff', platform_setting: 'settings', emergency_access: 'incidents' };
type Handler = (t: Tx, r: any, by: Ctx) => Promise<unknown>;
export const roles = (c: Ctx): StaffRole[] => c.staff!.roles;

/** Dangerous staff actions wait for another employee. The database itself refuses the same person twice. */
@Injectable()
export class FourEyes implements OnModuleInit {
  private readonly handlers = new Map<string, Handler>();
  constructor(private readonly db: Db, private readonly audit: Audit, private readonly notify: Notify, private readonly jobs: Jobs) {}
  onModuleInit() { this.jobs.every('staff.requests', 600, async () => { await this.db.s.q("update staff_requests set status = 'expired' where status = 'pending' and created_at < app_now() - interval '24 hours'"); }); }
  on(action: FourEyesAction, fn: Handler) { this.handlers.set(action, fn); }
  async ask(t: Tx, ctx: Ctx, action: FourEyesAction, target: [string, string], payload: Record<string, unknown>, reason: string) {
    if (await t.one("select 1 from staff_requests where action = $1 and target_id = $2 and status = 'pending'", [action, target[1]])) throw conflict('waiting', 'This already waits for a second person');
    const r = await t.insert('staff_requests', { action, target_type: target[0], target_id: target[1], payload: JSON.stringify(payload), reason, requested_by: ctx.userId }); await this.audit.log(ctx, { action: `${action}.ask`, object: target, reason, after: payload }, t);
    const right = RIGHT[action]; const able = STAFF_ROLES.filter((x) => STAFF_MATRIX[x].includes(right)); for (const s of await t.q('select u.id, u.email from staff s join users u on u.id = s.user_id where s.active and s.roles && $1 and s.user_id <> $2', [able, ctx.userId])) await this.notify.mail(s.email, 'A decision needs a second person', `${ctx.name || 'A colleague'} asks to confirm: ${action.replaceAll('_', ' ')}.\nReason: ${reason}`, t); return { status: 'second_person' as const, request_id: r.id };
  }
  async decide(ctx: Ctx, id: string, approve: boolean, note: string) {
    return this.db.service(async (t) => {
      const r = first(await t.one("select * from staff_requests where id = $1 for no key update", [id]), 'This request'); if (r.status !== 'pending') throw conflict('decided', 'This request is already decided'); if (r.requested_by === ctx.userId) throw forbidden('Another person has to decide'); if (!staffCan(roles(ctx), RIGHT[r.action as FourEyesAction])) throw forbidden('Your role can’t decide this');
      await t.q('update staff_requests set status = $2, decided_by = $3, decided_at = app_now() where id = $1', [id, approve ? 'approved' : 'declined', ctx.userId]); await this.audit.log(ctx, { action: `${r.action}.${approve ? 'agree' : 'refuse'}`, object: [r.target_type, r.target_id], reason: note || r.reason, after: r.payload }, t); if (!approve) return { status: 'declined' };
      const h = this.handlers.get(r.action); if (!h) throw new Error(`No handler for ${r.action}`); return { status: 'approved', result: await h(t, r, ctx) ?? null };
    });
  }
}

const csv = (rows: any[], cols: string[]) => [cols.join(','), ...rows.map((r) => cols.map((c) => { const v = r[c] instanceof Date ? r[c].toISOString() : typeof r[c] === 'object' && r[c] ? JSON.stringify(r[c]) : String(r[c] ?? ''); const s = /^[=+\-@\t]/.test(v) ? `'${v}` : v; return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; }).join(','))].join('\n');
const auditQuery = z.object({ actor: z.string().max(100).optional(), action: z.string().max(60).optional(), object: z.string().max(100).optional(), org_id: uuid.optional(), supplier_id: uuid.optional(), case_id: z.string().max(40).optional(), staff_only: z.coerce.boolean().default(false), from: z.string().date().optional(), to: z.string().date().optional(), before_id: z.coerce.number().int().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
const AUDIT_WHERE = "($1::text is null or l.actor_id = $1 or lower(u.email) = lower($1)) and ($2::text is null or l.action ilike $2 || '%') and ($3::text is null or l.object_id = $3) and ($4::uuid is null or l.org_id = $4) and ($5::uuid is null or l.supplier_id = $5) and ($6::text is null or l.case_id = $6) and (not $7 or l.actor_type = 'staff') and ($8::date is null or l.at >= $8) and ($9::date is null or l.at < $9::date + 1)";
const auditArgs = (q: any) => [q.actor ?? null, q.action ?? null, q.object ?? null, q.org_id ?? null, q.supplier_id ?? null, q.case_id ?? null, q.staff_only ?? false, q.from ?? null, q.to ?? null];
const AUDIT_FROM = "from audit_log l left join users u on u.id::text = l.actor_id and l.actor_type in ('user','staff')";

/** Regular work of the console. It runs in the worker, not in the console itself. */
@Injectable()
export class StaffJobs implements OnModuleInit {
  constructor(private readonly db: Db, private readonly audit: Audit, private readonly jobs: Jobs, private readonly notify: Notify) {}
  onModuleInit() {
    this.jobs.every('audit.alerts', 300, async () => { for (const a of await this.db.s.q('select * from alerts')) { const q = auditArgs(a.query); const n = await this.db.s.one(`select count(*)::int as n, max(l.id) as last ${AUDIT_FROM} where ${AUDIT_WHERE} and l.at > app_now() - interval '5 minutes'`, q); if (n!.n) await this.notify.mail(a.email, `Alert “${a.name}”: ${n!.n} ${n!.n === 1 ? 'event' : 'events'}`, `The audit log has new events for your alert “${a.name}”. Open the audit log to see them.`); } });
    if (config.AUDIT_BUCKET) this.jobs.every('audit.copy', 60, () => this.audit.copy((key, body) => putObject(config.AUDIT_BUCKET!, config.AUDIT_REGION, key, body)));
    this.jobs.every('staff.unusual', 3600, async () => { for (const s of await this.db.s.q("select actor_id, count(distinct object_id)::int as n from audit_log where actor_type = 'staff' and action in ('user.open','conversation.open','run.open') and at > app_now() - interval '1 day' group by 1 having count(distinct object_id) > 10")) if (!(await this.db.s.one("select 1 from security_events where kind = 'staff_many_clients' and user_id = $1 and at > app_now() - interval '1 day'", [s.actor_id]))) await this.audit.security('staff_many_clients', 'high', { user: s.actor_id, details: { clients: s.n }, action: 'sent to security review' }); });
    this.jobs.every('status.days', 3600, async () => { await this.db.s.q("insert into status_days (component, day, uptime) select c.id, app_now()::date, case c.state when 'major' then 0 else 100 end from status_components c on conflict (component, day) do nothing"); await this.db.s.q("update status_days d set uptime = greatest(0, d.uptime - case c.state when 'major' then 4.17 when 'partial' then 2 else 0 end) from status_components c where c.id = d.component and d.day = app_now()::date and c.state in ('major','partial')"); });
  }
}

/** A-01 overview, second-person requests, employees, A-16 audit and reports. */
@Controller()
export class StaffController implements OnModuleInit {
  constructor(private readonly db: Db, private readonly four: FourEyes, private readonly audit: Audit) {}
  onModuleInit() {
    this.four.on('staff_role', async (t, r) => { const was = await t.one('select roles, active from staff where user_id = $1', [r.target_id]); await t.q('insert into staff (user_id, roles) values ($1, $2) on conflict (user_id) do update set roles = $2, active = true, last_right_review = app_now()', [r.target_id, r.payload.roles]); t.onCommit(() => void this.db.s.q("update sessions set revoked_at = app_now(), revoke_reason = 'staff role changed' where user_id = $1 and audience = 'staff' and revoked_at is null", [r.target_id])); return { was: was?.roles ?? [] }; });
  }
  @Api({ m: 'GET', path: '/v1/staff/me', access: 'staff:any', summary: 'Who I am and what I can do' })
  async me(@C() ctx: Ctx) { const u = await this.db.s.one('select totp_enabled, (select count(*)::int from passkeys k where k.user_id = u.id) as passkeys, (select count(*)::int from staff_requests r where r.status = \'pending\' and r.requested_by <> u.id and r.action = any($2)) as waiting from users u where u.id = $1', [ctx.userId, FOUR_EYES.filter((a) => staffCan(roles(ctx), RIGHT[a]))]); return { id: ctx.userId, name: ctx.name, email: ctx.email, roles: roles(ctx), rights: [...new Set(roles(ctx).flatMap((r) => STAFF_MATRIX[r] ?? []))], ...u }; }
  @Api({ m: 'GET', path: '/v1/staff/colleagues', access: 'staff:any', summary: 'Names of employees who can do a kind of work', query: z.object({ right: z.string().max(30).optional() }) })
  async colleagues(@In() i: any) { const able = STAFF_ROLES.filter((r) => !i.query.right || STAFF_MATRIX[r].includes(i.query.right)); return { items: await this.db.s.q('select u.id, u.name, s.roles from staff s join users u on u.id = s.user_id where s.active and s.roles && $1 order by u.name', [able]) }; }
  @Api({ m: 'GET', path: '/v1/staff/overview', access: 'staff:overview', summary: 'Urgent matters, market, runs and queues', query: z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }) })
  async overview(@In() i: any) {
    const t = this.db.s; const d = i.query.days; const [urgent, market, before, runs, queues, days, lines] = await Promise.all([
      t.q("select 'incident' as kind, id, number || ': ' || title as title, case when status = 'open' then respond_by end as due_at, lead as assignee from incidents where status in ('open','contained') union all select 'review', k.id, a.name || ' ' || v.version || ' waits for a check', v.due_at, k.assignee from review_tasks k join agent_versions v on v.id = k.version_id join agents a on a.id = v.agent_id where k.decision is null and v.due_at < app_now() union all select 'mismatch', m.id, 'Books and ' || r.provider || ' differ: ' || m.kind, m_r.created_at, m.assignee from recon_mismatches m join recon_runs r on r.id = m.run_id join recon_runs m_r on m_r.id = m.run_id where m.resolved_at is null union all select 'report', id, number || ': ' || reason, due_at, null from content_reports where status = 'open' and threat order by due_at nulls last limit 50"),
      t.one("select coalesce(sum(total_cents - tax_cents),0)::bigint as sales_cents, count(*)::int as orders, count(distinct user_id)::int as buyers from orders where paid_at > app_now() - make_interval(days => $1)", [d]), t.one("select coalesce(sum(total_cents - tax_cents),0)::bigint as sales_cents, count(distinct user_id)::int as buyers from orders where paid_at > app_now() - make_interval(days => $1 * 2) and paid_at <= app_now() - make_interval(days => $1)", [d]),
      t.one("select count(*)::int as total, count(*) filter (where status = 'succeeded')::int as ok, count(*) filter (where status = 'failed')::int as failed, coalesce(avg(seconds_used) filter (where status = 'succeeded'),0)::float as avg_seconds, coalesce(percentile_cont(0.95) within group (order by extract(epoch from started_at - queued_at)),0)::float as wait_p95, coalesce(sum(cost_micros),0)::bigint as cost_micros, count(*) filter (where status = 'queued')::int as queued from runs where queued_at > app_now() - make_interval(days => $1) and not test_mode", [d]),
      t.one("select (select count(*)::int from review_tasks where decision is null) as review, (select count(*)::int from cases where step = 'platform_review' and kind = 'dispute') as disputes, (select count(*)::int from cases where step = 'platform_review' and kind <> 'dispute') as requests, (select count(*)::int from content_reports where status = 'open') as reports, (select count(*)::int from chat_flags where status = 'open') as chat, (select count(*)::int from payouts where status in ('queued','held')) as payouts, (select count(*)::int from refunds where status in ('platform_review','second_approval')) as refunds, (select count(*)::int from fraud_cases where status in ('open','held')) as fraud, (select count(*)::int from staff_requests where status = 'pending') as second_person, (select min(due_at) from cases where step = 'platform_review') as nearest_case, (select min(v.due_at) from review_tasks k join agent_versions v on v.id = k.version_id where k.decision is null) as nearest_review"),
      t.q("select g::date as day, coalesce((select sum(total_cents - tax_cents) from orders where paid_at::date = g::date),0)::bigint as sales_cents, (select count(*)::int from runs where queued_at::date = g::date and not test_mode) as runs from generate_series(app_now() - make_interval(days => $1 - 1), app_now(), interval '1 day') g order by 1", [Math.min(d, 90)]),
      t.q("select account, sum(credit - debit)::bigint as micros from ledger_lines l join ledger_tx x on x.id = l.tx_id where account like 'income.%' and x.at > app_now() - make_interval(days => $1) group by 1", [d]),
    ]); const suppliers = await t.one("select count(*)::int as active, count(*) filter (where created_at > app_now() - make_interval(days => $1))::int as fresh from suppliers where status = 'active'", [d]); const keep = await t.one("select count(*) filter (where status in ('active','trial','past_due'))::float / greatest(1, count(*)) as share from licenses where created_at < app_now() - make_interval(days => $1) and (ended_at is null or ended_at > app_now() - make_interval(days => $1))", [d]);
    return { urgent, market: { ...market, previous: before, income: lines, suppliers, retention: keep!.share }, runs, queues, days };
  }
  @Api({ m: 'GET', path: '/v1/staff/requests', access: 'staff:any', summary: 'Decisions that need a second person', query: z.object({ status: z.enum(['pending', 'approved', 'declined', 'expired']).default('pending') }) })
  async requests(@C() ctx: Ctx, @In() i: any) { const rows = await this.db.s.q('select r.*, u.name as asked_by, d.name as decided_name from staff_requests r join users u on u.id = r.requested_by left join users d on d.id = r.decided_by where r.status = $1 order by r.created_at desc limit 100', [i.query.status]); return { items: rows.map((r) => ({ ...r, can_decide: r.status === 'pending' && r.requested_by !== ctx.userId && staffCan(roles(ctx), RIGHT[r.action as FourEyesAction]) })) }; }
  @Api({ m: 'POST', path: '/v1/staff/requests/:id', access: 'staff:any', reauth: true, summary: 'Agree or refuse as the second person', body: z.strictObject({ approve: z.boolean(), note: z.string().trim().max(1000).default('') }) })
  decide(@C() ctx: Ctx, @In() i: any) { return this.four.decide(ctx, i.params.id, i.body.approve, i.body.note); }

  // ---- employees ----
  @Api({ m: 'GET', path: '/v1/staff/people', access: 'staff:staff', summary: 'Employees and their roles' })
  async people() { return { items: await this.db.s.q("select s.*, u.name, u.email, u.totp_enabled or exists (select 1 from passkeys k where k.user_id = u.id) as mfa, (select max(last_seen_at) from sessions x where x.user_id = u.id and x.audience = 'staff') as last_seen_at, s.last_right_review is null or s.last_right_review < app_now() - interval '90 days' as review_due from staff s join users u on u.id = s.user_id order by s.active desc, u.name"), matrix: STAFF_MATRIX, four_eyes: FOUR_EYES }; }
  @Api({ m: 'POST', path: '/v1/staff/people', access: 'staff:staff', reauth: true, summary: 'Give or change roles. A second person confirms', body: z.strictObject({ email: z.email().toLowerCase(), roles: z.array(z.enum(STAFF_ROLES as [StaffRole, ...StaffRole[]])).min(1).max(4), reason: why }) })
  async setRoles(@C() ctx: Ctx, @In() i: any) { const u = first(await this.db.s.one("select id from users where lower(email) = $1 and status = 'active'", [i.body.email]), 'This user'); if (u.id === ctx.userId) throw forbidden('You can’t change your own roles'); if (i.body.roles.includes('auditor') && i.body.roles.length > 1) throw bad('invalid_input', 'An auditor has no other roles'); if (i.body.roles.includes('finance') && i.body.roles.includes('moderator')) throw bad('invalid_input', 'Finance can’t approve agents'); return this.db.service((t) => this.four.ask(t, ctx, 'staff_role', ['user', u.id], { roles: i.body.roles, email: i.body.email }, i.body.reason)); }
  @Api({ m: 'POST', path: '/v1/staff/people/:id/off', access: 'staff:staff', reauth: true, summary: 'Close staff access at once', body: z.strictObject({ reason: why }) })
  async off(@C() ctx: Ctx, @In() i: any) { if (i.params.id === ctx.userId) throw forbidden('You can’t change your own roles'); first(await this.db.s.one('update staff set active = false where user_id = $1 returning user_id', [i.params.id]), 'This employee'); await this.db.s.q("update sessions set revoked_at = app_now(), revoke_reason = 'staff access closed' where user_id = $1 and audience = 'staff' and revoked_at is null", [i.params.id]); await this.db.s.q("update data_access set status = 'closed' where staff_id = $1 and status in ('requested','granted')", [i.params.id]); await this.audit.log(ctx, { action: 'staff.off', object: ['user', i.params.id], reason: i.body.reason }); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/staff/people/:id/reviewed', access: 'staff:staff', summary: 'Quarterly check of rights is done', body: z.strictObject({}) })
  async reviewed(@C() ctx: Ctx, @In() i: any) { await this.db.s.q('update staff set last_right_review = app_now() where user_id = $1', [i.params.id]); await this.audit.log(ctx, { action: 'staff.rights_checked', object: ['user', i.params.id] }); return { ok: true }; }

  // ---- A-16 ----
  @Api({ m: 'GET', path: '/v1/staff/audit', access: 'staff:audit', summary: 'Search the audit log', query: auditQuery })
  async log(@In() i: any) { const q = i.query; const rows = await this.db.s.q(`select l.id, l.at, l.actor_type, coalesce(nullif(u.name, ''), l.actor_id) as actor, l.org_id, l.supplier_id, l.action, l.object_type, l.object_id, l.result, l.ip, l.reason, l.case_id, l.before, l.after ${AUDIT_FROM} where ${AUDIT_WHERE} and ($10::bigint is null or l.id < $10) order by l.id desc limit $11`, [...auditArgs(q), q.before_id ?? null, q.limit]); return { items: rows, next_before_id: rows.length === q.limit ? rows.at(-1)!.id : null }; }
  @Api({ m: 'GET', path: '/v1/staff/audit/export', access: 'staff:audit', raw: true, summary: 'Export the search as CSV', query: auditQuery })
  async exportLog(@C() ctx: Ctx, @In() i: any, @Res() res: Response) { const rows = await this.db.s.q(`select l.*, u.name as actor ${AUDIT_FROM} where ${AUDIT_WHERE} order by l.id desc limit 50000`, auditArgs(i.query)); await this.audit.log(ctx, { action: 'audit.export', object: ['audit', 'log'], after: { rows: rows.length, ...i.query } }); res.setHeader('content-type', 'text/csv; charset=utf-8'); res.setHeader('content-disposition', 'attachment; filename="audit.csv"'); res.end(csv(rows, ['at', 'actor_type', 'actor', 'action', 'object_type', 'object_id', 'result', 'reason', 'case_id', 'before', 'after', 'hash'])); }
  @Api({ m: 'GET', path: '/v1/staff/audit/verify', access: 'staff:audit', summary: 'Check that nobody changed the log' })
  verify() { return this.audit.verify(); }
  @Api({ m: 'GET', path: '/v1/staff/alerts', access: 'staff:audit', summary: 'Alerts for the audit log' })
  async alerts() { return { items: await this.db.s.q('select * from alerts order by created_at desc') }; }
  @Api({ m: 'POST', path: '/v1/staff/alerts', access: 'staff:audit', status: 201, summary: 'Create an alert', body: z.strictObject({ name: z.string().trim().min(2).max(80), email: z.email(), query: auditQuery.omit({ before_id: true, limit: true }).partial() }) })
  async alert(@C() ctx: Ctx, @In() i: any) { const a = await this.db.s.insert('alerts', { ...i.body, query: JSON.stringify(i.body.query), created_by: ctx.userId }); await this.audit.log(ctx, { action: 'alert.create', object: ['alert', a.id] }); return a; }
  @Api({ m: 'DELETE', path: '/v1/staff/alerts/:id', access: 'staff:audit', summary: 'Delete an alert' })
  async dropAlert(@C() ctx: Ctx, @In() i: any) { await this.db.s.q('delete from alerts where id = $1', [i.params.id]); await this.audit.log(ctx, { action: 'alert.delete', object: ['alert', i.params.id] }); return { ok: true }; }
  @Api({ m: 'GET', path: '/v1/staff/reports/:kind', access: 'staff:audit', params: z.object({ kind: z.enum(['money', 'quality', 'security']) }), raw: true, summary: 'Reports about money, quality and security', query: z.object({ from: z.string().date(), to: z.string().date(), format: z.enum(['json', 'csv']).default('json') }) })
  async report(@C() ctx: Ctx, @In() i: any, @Res() res: Response) {
    const { from, to } = i.query; const sql = { money: "select x.at::date as day, l.account, sum(l.debit)::bigint as debit_micros, sum(l.credit)::bigint as credit_micros from ledger_lines l join ledger_tx x on x.id = l.tx_id where x.at >= $1::date and x.at < $2::date + 1 group by 1, 2 order by 1, 2", quality: "select a.name as agent, s.name as supplier, count(*)::int as runs, count(*) filter (where r.status = 'failed')::int as failed, round(avg(r.rating), 2) as rating, coalesce(avg(r.cost_micros),0)::bigint as avg_cost_micros, coalesce(avg(r.seconds_used),0)::int as avg_seconds from runs r join agents a on a.id = r.agent_id join suppliers s on s.id = a.supplier_id where r.queued_at >= $1::date and r.queued_at < $2::date + 1 and not r.test_mode group by 1, 2 order by failed desc, runs desc limit 1000", security: 'select at, kind, severity, action_taken, status, resolved_at from security_events where at >= $1::date and at < $2::date + 1 order by at desc limit 5000' }[i.params.kind as 'money']; const rows = await this.db.s.q(sql, [from, to]); await this.audit.log(ctx, { action: 'report.open', object: ['report', i.params.kind], after: { from, to } });
    if (i.query.format === 'json') return res.json({ items: rows }); res.setHeader('content-type', 'text/csv; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="${i.params.kind}.csv"`); res.end(csv(rows, Object.keys(rows[0] ?? { empty: 1 })));
  }
}
