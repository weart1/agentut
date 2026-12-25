import { Controller, Injectable } from '@nestjs/common';
import { REVIEW_DAYS, staffCan, type StaffRight } from '@agentut/shared';
import { z } from 'zod';
import { Api, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Clock, DAY } from '../core/clock.js';
import { C, In, type Ctx } from '../core/context.js';
import { Db, type Tx } from '../core/db.js';
import { conflict, forbidden, notFound } from '../core/errors.js';
import { Notify } from '../core/notify.js';
import { FourEyes, roles, why } from './admin-core.js';
import { Safety } from './admin-safety.js';
import { Cases, workingDays } from './cases.js';
import { Catalog } from './catalog.js';
import { first } from './common.js';
import { Review } from './review.js';

type About = 'review' | 'agent' | 'supplier' | 'content';
const ABOUT = z.enum(['review', 'agent', 'supplier', 'content']);
/** Who may answer. Content is appealed for half a year (Digital Services Act), the rest while the decision is in force. */
const RIGHT: Record<About, StaffRight> = { review: 'review', agent: 'kill', supplier: 'suppliers', content: 'content' };
const NAME: Record<About, string> = { review: 'Check of a version', agent: 'Stop of an agent', supplier: 'Block of an account', content: 'Removed content' };
interface Decision { title: string; reason: string | null; by: string | null; at: Date; supplier: string | null; agent: string | null; open: boolean }

/** An appeal of a decision of Agentut. Another employee answers it within five working days (SUP-9). */
@Injectable()
export class Appeals {
  constructor(private readonly db: Db, private readonly cases: Cases, private readonly clock: Clock, private readonly notify: Notify, private readonly audit: Audit, private readonly safety: Safety, private readonly catalog: Catalog, private readonly review: Review, private readonly four: FourEyes) {}

  /** The decision itself and whether it is still in force. */
  private async decision(t: Tx, about: About, id: string): Promise<Decision | null> {
    if (about === 'review') {
      const v = await t.one("select v.*, a.name, a.supplier_id, k.assignee, k.comment, k.decided_at from agent_versions v join agents a on a.id = v.agent_id join lateral (select * from review_tasks where version_id = v.id and decision in ('return','reject') order by decided_at desc limit 1) k on true where v.id = $1", [id]);
      return v && { title: `${v.name} ${v.version}`, reason: v.comment, by: v.assignee, at: v.decided_at, supplier: v.supplier_id, agent: v.agent_id, open: ['rejected', 'changes_needed'].includes(v.status) };
    }
    if (about === 'agent') {
      const a = await t.one("select a.*, k.created_by, k.reason as why, coalesce(k.created_at, a.updated_at) as since from agents a left join lateral (select * from kill_switches where active and ((target = 'agent' and target_id = a.id::text) or (target = 'version' and target_id = a.live_version_id::text) or (target = 'supplier' and target_id = a.supplier_id::text)) order by created_at desc limit 1) k on true where a.id = $1", [id]);
      return a && { title: a.name, reason: a.why ?? a.status_reason, by: a.created_by, at: a.since, supplier: a.supplier_id, agent: a.id, open: a.status === 'suspended' };
    }
    if (about === 'supplier') {
      const s = await t.one("select s.*, l.actor_id, l.at as since from suppliers s left join lateral (select actor_id, at from audit_log where action = 'supplier.suspend' and object_id = s.id::text order by id desc limit 1) l on true where s.id = $1", [id]);
      return s && { title: s.name, reason: s.status_reason, by: s.actor_id, at: s.since ?? s.created_at, supplier: s.id, agent: null, open: s.status === 'suspended' };
    }
    const r = await t.one('select * from content_reports where id = $1', [id]); if (!r) return null; const a = r.target_type === 'agent' ? await t.one('select id, name, supplier_id from agents where id::text = $1', [r.target_id]) : null;
    return { title: a?.name ?? `Decision ${r.number}`, reason: r.decision_reason, by: r.decided_by, at: r.decided_at, supplier: a?.supplier_id ?? (r.target_type === 'supplier' ? r.target_id : null), agent: a?.id ?? null, open: ['removed', 'warned', 'paused'].includes(r.status) && this.clock.ms() - r.decided_at.getTime() < 183 * DAY };
  }
  private async mine(t: Tx, ctx: Ctx, about: About, id: string, d: Decision) {
    if (d.supplier) return !!(await t.one("select 1 from supplier_members where supplier_id = $1 and user_id = $2 and role in ('owner','developer','support')", [d.supplier, ctx.userId]));
    if (about !== 'content') return false;
    return !!(await t.one("select 1 from content_reports c left join reviews r on c.target_type = 'review' and r.id::text = c.target_id left join messages m on c.target_type not in ('review','agent','supplier') and m.id::text = c.target_id left join conversations v on v.id = m.conversation_id where c.id = $1 and (r.user_id = $2 or (m.sender_type = 'buyer' and m.sender_id = $2) or (m.sender_type = 'supplier' and exists (select 1 from supplier_members x where x.supplier_id = v.supplier_id and x.user_id = $2)))", [id, ctx.userId]));
  }
  async state(ctx: Ctx, about: About, id: string, t: Tx) {
    const d = await this.decision(t, about, id); if (!d || !(await this.mine(t, ctx, about, id, d))) throw notFound('This decision');
    const c = await t.one('select * from cases where about = $1 and about_id = $2 and created_at >= $3 order by created_at desc limit 1', [about, id, d.at]);
    return { d, c, view: { about, id, title: d.title, what: NAME[about], reason: d.reason, decided_at: d.at, can_appeal: d.open && !c, appeal: c ? { id: c.id, number: c.number, step: c.step, decision: c.decision } : null } };
  }
  async open(ctx: Ctx, about: About, id: string, text: string) {
    return this.db.service(async (t) => {
      await t.q('select pg_advisory_xact_lock(hashtext($1))', [`appeal:${about}:${id}`]); const { d, c } = await this.state(ctx, about, id, t); if (c) throw conflict('already', `You already sent an appeal: ${c.number}`); if (!d.open) throw conflict('no_appeal', 'This decision is no longer in force');
      const x = await t.insert('cases', { number: await this.cases.number(t), kind: 'appeal', user_id: ctx.userId, supplier_id: d.supplier ?? undefined, agent_id: d.agent ?? undefined, subject: `Appeal: ${d.title}`.slice(0, 140), category: about === 'content' ? 'other' : 'access', step: 'platform_review', due_at: workingDays(this.clock.now(), 5), about, about_id: id, first_by: d.by ?? undefined });
      await this.cases.write(t, x, 'buyer', ctx.userId, text); await this.audit.log(ctx, { action: 'appeal.open', object: [about, id], supplier: d.supplier ?? undefined, caseId: x.number }, t); return this.cases.view(x);
    });
  }

  // ---- employees ----
  private may(ctx: Ctx, about: About) { return staffCan(roles(ctx), RIGHT[about]); }
  async queue(ctx: Ctx, open: boolean) {
    const rows = await this.db.s.q("select c.*, s.name as supplier, u.name as person, f.name as first_name from cases c left join suppliers s on s.id = c.supplier_id left join users u on u.id = c.user_id left join users f on f.id = c.first_by where c.about is not null and (c.step <> 'resolved') = $1 order by case when $1 then c.due_at end nulls last, c.created_at desc limit 200", [open]);
    return { items: rows.filter((c) => this.may(ctx, c.about)).map((c) => ({ id: c.id, number: c.number, about: c.about, about_name: NAME[c.about as About], subject: c.subject, supplier: c.supplier, person: c.person ?? 'Deleted user', first: c.first_name, first_is_me: c.first_by === ctx.userId, step: c.step, decision: c.decision, decision_reason: c.decision_reason, due_at: c.due_at, created_at: c.created_at, late: c.due_at && c.due_at < this.clock.now() })) };
  }
  async one(ctx: Ctx, id: string) {
    const t = this.db.s; const c = first(await t.one('select c.*, s.name as supplier, u.name as person, f.name as first_name from cases c left join suppliers s on s.id = c.supplier_id left join users u on u.id = c.user_id left join users f on f.id = c.first_by where c.id = $1 and c.about is not null', [id]), 'This appeal'); if (!this.may(ctx, c.about)) throw notFound('This appeal'); const d = await this.decision(t, c.about, c.about_id);
    await this.audit.log(ctx, { action: 'case.open', object: ['case', c.id], caseId: c.number, supplier: c.supplier_id }); const link = c.about === 'review' ? await t.one('select id from review_tasks where version_id = $1 order by created_at desc limit 1', [c.about_id]) : null;
    return { ...this.cases.view(c), about: c.about, about_name: NAME[c.about as About], supplier: c.supplier, person: c.person ?? 'Deleted user', first: { by: c.first_name, me: c.first_by === ctx.userId, reason: d?.reason ?? null, at: d?.at ?? null, in_force: !!d?.open }, link: c.about === 'review' ? link && `/reviews/${link.id}` : c.about === 'content' ? '/content' : c.about === 'agent' ? '/agents' : '/suppliers', messages: await this.cases.thread(t, c, true) };
  }
  async decide(ctx: Ctx, id: string, accept: boolean, reason: string) {
    return this.db.service(async (t) => {
      const c = first(await t.one('select * from cases where id = $1 and about is not null for no key update', [id]), 'This appeal'); const about = c.about as About; if (!this.may(ctx, about)) throw notFound('This appeal'); if (c.step === 'resolved') throw conflict('closed', 'This appeal is answered');
      if (c.first_by === ctx.userId) throw forbidden('Another employee answers an appeal'); if (c.supplier_id && await this.review.related(t, ctx.userId, c.supplier_id)) throw forbidden('You are connected with this supplier');
      const d = await this.decision(t, about, c.about_id); let second = false; if (accept && d?.open) second = await this.undo(t, ctx, c, reason);
      await this.cases.write(t, c, 'platform', ctx.userId, reason); await this.audit.log(ctx, { action: accept ? 'appeal.accept' : 'appeal.decline', object: [about, c.about_id], caseId: c.number, supplier: c.supplier_id, reason }, t);
      return { ...this.cases.view(await this.cases.resolve(t, c, { decision: accept ? 'accepted' : 'declined', reason, by: ctx.userId })), second_person: second };
    });
  }
  /** The first decision is taken back. A stopped agent comes back only after two people agree, as always. */
  private async undo(t: Tx, ctx: Ctx, c: any, reason: string): Promise<boolean> {
    const id = c.about_id as string; const text = `${c.number}: ${reason}`.slice(0, 500);
    if (c.about === 'review') {
      const v = (await t.one('select risk, agent_id from agent_versions where id = $1 for no key update', [id]))!; await t.q("update agent_versions set status = 'manual_review', reviewed_at = null, due_at = $2 where id = $1", [id, workingDays(this.clock.now(), REVIEW_DAYS[v.risk as 'low'] ?? 3)]);
      await t.q("update agents set status = 'manual_review', status_reason = null where id = $1 and live_version_id is null", [v.agent_id]); await t.insert('review_tasks', { version_id: id, not_for: c.first_by ?? undefined, internal_note: `Opened again after ${c.number}` }); return false;
    }
    if (c.about === 'agent') { await this.four.ask(t, ctx, 'resume_agent', ['agent', id], {}, text); return true; }
    if (c.about === 'supplier') { await this.safety.openSupplier(t, id); return false; }
    const r = (await t.one("update content_reports set status = 'kept', decision_reason = $2, decided_by = $3, decided_at = app_now() where id = $1 returning *", [id, text, ctx.userId]))!; let two = false;
    if (r.target_type === 'review') { const x = await t.one('update reviews set hidden_at = null, hidden_reason = null where id::text = $1 returning agent_id', [r.target_id]); if (x) await this.catalog.rate(t, x.agent_id); }
    else if (r.target_type === 'agent') { const a = await t.one('select status from agents where id::text = $1', [r.target_id]); if (a?.status === 'suspended') { await this.four.ask(t, ctx, 'resume_agent', ['agent', r.target_id], {}, text); two = true; } else await t.q("update agents set status = case when live_version_id is null then 'approved' else 'selling' end, status_reason = null where id::text = $1 and status = 'sales_stopped'", [r.target_id]); }
    else if (r.target_type !== 'supplier') await t.q('update messages set hidden_at = null where id::text = $1', [r.target_id]);
    const to = r.reporter_email ?? (r.reporter_id ? (await t.one('select email from users where id = $1', [r.reporter_id]))?.email : null); if (to) await this.notify.mail(to, `Your report ${r.number}: the decision has changed`, `The author appealed, and another employee looked at it again. The content stays.\n\nReason: ${reason}`, t);
    return two;
  }
}

const which = z.object({ about: ABOUT, id: uuid });
@Controller()
export class AppealsController {
  constructor(private readonly db: Db, private readonly appeals: Appeals) {}
  @Api({ m: 'GET', path: '/v1/appeals', access: 'user', summary: 'A decision of Agentut and whether it can be appealed', query: which })
  async state(@C() ctx: Ctx, @In() i: any) { return (await this.db.service((t) => this.appeals.state(ctx, i.query.about, i.query.id, t))).view; }
  @Api({ m: 'POST', path: '/v1/appeals', access: 'user', status: 201, limit: 20, idempotent: true, summary: 'Appeal a decision about a version, an agent, the account or content', body: z.strictObject({ about: ABOUT, id: uuid, text: z.string().trim().min(10, 'Explain why the decision is wrong').max(4000) }) })
  async open(@C() ctx: Ctx, @In() i: any) { return this.appeals.open(ctx, i.body.about, i.body.id, i.body.text); }
}
@Controller()
export class StaffAppealsController {
  constructor(private readonly appeals: Appeals) {}
  @Api({ m: 'GET', path: '/v1/staff/appeals', access: 'staff:any', summary: 'Appeals, the nearest deadline first', query: z.object({ state: z.enum(['open', 'done']).default('open') }) })
  async list(@C() ctx: Ctx, @In() i: any) { return this.appeals.queue(ctx, i.query.state === 'open'); }
  @Api({ m: 'GET', path: '/v1/staff/appeals/:id', access: 'staff:any', summary: 'One appeal with the first decision' })
  async one(@C() ctx: Ctx, @In() i: any) { return this.appeals.one(ctx, i.params.id); }
  @Api({ m: 'POST', path: '/v1/staff/appeals/:id', access: 'staff:any', idempotent: true, reauth: true, summary: 'Answer: take the first decision back or keep it. Not by the person who made it', body: z.strictObject({ accept: z.boolean(), reason: why }) })
  async decide(@C() ctx: Ctx, @In() i: any) { return this.appeals.decide(ctx, i.params.id, i.body.accept, i.body.reason); }
}
