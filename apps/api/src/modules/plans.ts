import { Injectable } from '@nestjs/common';
import { bps, fmtDate, PLAN_MAP, planPrice, prorate, usd, type PlanId } from '@agentut/shared';
import { Audit } from '../core/audit.js';
import { Clock, DAY } from '../core/clock.js';
import type { Ctx } from '../core/context.js';
import { Db, type Tx } from '../core/db.js';
import { conflict, forbidden, notFound } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { addMonths, orgRight } from './common.js';
import { Ledger } from './ledger.js';

export interface Payer { user_id: string; org_id?: string | null; supplier_id?: string | null }
export interface PlanChange { plan?: PlanId; seats?: number; period?: 'month' | 'year'; apply?: boolean }
const NEW = { next_plan: null, next_seats: null, next_period: null };

/** Paid plans of the platform: Pro of a person, Team and Business of a company, Supplier Pro. */
@Injectable()
export class Plans {
  constructor(private readonly db: Db, private readonly ledger: Ledger, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify, private readonly audit: Audit) {}

  live(t: Tx, p: Payer) { return t.one("select * from platform_subscriptions where coalesce(org_id, supplier_id, user_id) = $1 and status <> 'ended'", [p.org_id ?? p.supplier_id ?? p.user_id]); }
  view(s: any) {
    return s && { id: s.id, plan: s.plan, name: PLAN_MAP.get(s.plan as PlanId)!.name, period: s.period, seats: s.seats, price_cents: s.price_cents, tax_cents: s.tax_cents, status: s.status, period_end: s.period_end, auto_renew: s.auto_renew && !s.cancel_at_period_end, cancel_at_period_end: s.cancel_at_period_end, prepaid: !s.auto_renew && !s.cancel_at_period_end, channel: s.channel, org_id: s.org_id, supplier_id: s.supplier_id, last_order_id: s.last_order_id, past_due_since: s.past_due_since,
      next: s.next_plan || s.next_period || (s.next_seats && s.next_seats !== s.seats) ? { plan: s.next_plan ?? s.plan, name: PLAN_MAP.get((s.next_plan ?? s.plan) as PlanId)!.name, seats: s.next_seats ?? s.seats, period: s.next_period ?? s.period } : null };
  }
  async own(ctx: Ctx, id: string, t: Tx): Promise<any | null> {
    const s = await t.one('select * from platform_subscriptions where id = $1 for no key update', [id]); if (!s) return null;
    if (s.org_id) { if (!ctx.orgs.some((o) => o.id === s.org_id)) throw notFound('This subscription'); if (orgRight(ctx, s.org_id, 'invoices') !== 'all') throw forbidden('Your role in this company doesn’t allow this'); }
    else if (s.supplier_id ? !ctx.suppliers.some((x) => x.id === s.supplier_id && x.role === 'owner') : s.user_id !== ctx.userId) throw notFound('This subscription');
    return s;
  }
  private async discount(t: Tx, org: string | null) { return org ? (await t.one('select discount_bps from orgs where id = $1', [org]))!.discount_bps as number : 0; }
  async full(t: Tx, plan: PlanId, seats: number, period: 'month' | 'year', org: string | null) { const p = planPrice(plan, seats, period); if (p === null) throw notFound('This plan'); return p - bps(p, await this.discount(t, org)); }
  /** What the next period costs, with everything that was asked to start from it. */
  async next(t: Tx, s: any) {
    const plan = (s.next_plan ?? s.plan) as PlanId; const seats = s.next_seats ?? s.seats; const period = s.next_period ?? s.period; const start = (await t.one('select * from orders where id = $1', [s.first_order_id]))!;
    const base = s.next_plan || s.next_seats || s.next_period ? await this.full(t, plan, seats, period, s.org_id) : s.price_cents as number; const tax = start.tax_kind === 'reverse_charge' ? 0 : Math.round((base * start.tax_rate_bps) / 10_000);
    return { plan, seats, period, start, base, tax, cents: base + tax };
  }

  /** The money has come: a new plan, a higher one in the middle of a period, or the next period. */
  async paid(t: Tx, o: any, p: { channel: string; subscription?: string | null }) {
    const now = this.clock.now(); const plan = o.meta.platform_plan as PlanId; const up = o.meta.upgrade; let s: any;
    if (up?.type === 'platform') s = (await t.update('platform_subscriptions', { id: up.subscription }, { plan, seats: o.seats, price_cents: up.full, tax_cents: Math.round((up.full * o.tax_rate_bps) / 10_000), last_order_id: o.id, cancel_at_period_end: false, ...NEW }))!;
    else if (o.meta.subscription) {
      const c = (await t.one('select * from platform_subscriptions where id = $1 for no key update', [o.meta.subscription]))!; const from = c.period_end > new Date(now.getTime() - 40 * DAY) ? c.period_end : now;
      s = (await t.update('platform_subscriptions', { id: c.id }, { status: 'active', plan, seats: o.seats, period: o.period, price_cents: o.months > 1 ? Math.round(o.net_cents / o.months) : o.net_cents, tax_cents: o.tax_cents, period_start: from, period_end: addMonths(from, o.period === 'year' ? 12 : o.months), past_due_since: null, dunning_step: 0, last_order_id: o.id, ...NEW }))!;
    } else s = await t.insert('platform_subscriptions', { user_id: o.user_id, org_id: o.org_id, supplier_id: plan === 'supplier_pro' ? o.meta.supplier_id : null, plan, seats: o.seats, period: o.period, price_cents: o.months > 1 ? Math.round(o.net_cents / o.months) : o.net_cents, tax_cents: o.tax_cents, channel: p.channel, external_subscription_id: p.subscription ?? null, auto_renew: p.channel === 'card', period_start: now, period_end: addMonths(now, o.period === 'year' ? 12 : o.months), credits_at: PLAN_MAP.get(plan)!.credits ? now : null, first_order_id: o.id, last_order_id: o.id });
    await this.on(t, s); await this.credits(t, s); return s;
  }
  private async on(t: Tx, s: any) {
    if (s.org_id) await t.q('update orgs set plan = $2, plan_seats = $3, plan_period = $4, plan_renews_at = $5, trial_until = null where id = $1', [s.org_id, s.plan, s.seats, s.period, s.period_end]);
    else if (s.supplier_id) await t.q('update suppliers set plan = $2 where id = $1', [s.supplier_id, s.plan]);
    else await t.q('update users set plan = $2, plan_renews_at = $3 where id = $1', [s.user_id, s.plan, s.period_end]);
    if (s.org_id) await t.q("update schedules set status = 'active', pause_reason = null, next_run_at = greatest(next_run_at, app_now()) where org_id = $1 and status = 'paused' and pause_reason = 'company_plan'", [s.org_id]);
    if (!s.supplier_id) await this.fit(t, s.org_id ? { org: s.org_id } : { user: s.user_id });
  }
  /** A person goes back to the free plan. A company keeps its settings, people and sign-in, but starts no new tasks. */
  private async off(t: Tx, s: any) {
    if (s.org_id) await t.q('update orgs set plan_renews_at = null where id = $1', [s.org_id]);
    else if (s.supplier_id) await t.q("update suppliers set plan = 'supplier' where id = $1", [s.supplier_id]);
    else { await t.q("update users set plan = 'free', plan_renews_at = null where id = $1", [s.user_id]); await this.fit(t, { user: s.user_id }); }
  }
  /** Schedules above the plan wait, the oldest go on. They come back with a higher plan. */
  async fit(t: Tx, who: { user: string } | { org: string }) {
    const org = 'org' in who; const id = org ? who.org : who.user; const w = org ? 'org_id = $1' : 'user_id = $1 and org_id is null'; const plan = PLAN_MAP.get((await t.one(`select plan from ${org ? 'orgs' : 'users'} where id = $1 for no key update`, [id]))!.plan as PlanId)!;
    const off = await t.q(`update schedules set status = 'paused', pause_reason = 'plan' where id in (select id from schedules where ${w} and status = 'active' order by created_at, id offset $2) returning user_id`, [id, plan.schedules]);
    for (const u of new Set(off.map((x) => x.user_id as string))) { const n = off.filter((x) => x.user_id === u).length; await this.notify.user(u, 'limit.reached', { title: `${n} ${n === 1 ? 'schedule is' : 'schedules are'} paused`, body: `The plan ${plan.name} has ${plan.schedules} active schedules. The oldest ones go on`, link: '/schedules' }, t); }
    const room = plan.schedules - (await t.one(`select count(*)::int as n from schedules where ${w} and status = 'active'`, [id]))!.n;
    if (room > 0) await t.q(`update schedules set status = 'active', pause_reason = null, next_run_at = greatest(next_run_at, app_now()) where id in (select id from schedules where ${w} and status = 'paused' and pause_reason = 'plan' order by created_at, id limit $2)`, [id, room]);
  }
  /** Credits of Pro come every month, also when a year is paid at once. */
  private async credits(t: Tx, s: any) {
    const c = PLAN_MAP.get(s.plan as PlanId)!.credits; let at: Date | null = s.credits_at; if (!c || !at) return;
    while (at <= this.clock.now() && at < s.period_end) { await this.ledger.grantCredits(t, s.user_id, c, 'plan', `plan_credits:${s.id}:${at.toISOString()}`, `Monthly credits of the ${PLAN_MAP.get(s.plan as PlanId)!.name} plan`); at = addMonths(at, 1); }
    await t.q('update platform_subscriptions set credits_at = $2 where id = $1', [s.id, at]);
  }

  // ---- the person ----
  async cancel(t: Tx, ctx: Ctx, s: any, reason?: string) {
    if (s.status === 'ended') throw conflict('closed', 'This subscription has already ended'); const now = s.status !== 'active';
    await t.q('update platform_subscriptions set cancel_at_period_end = true, next_plan = null, next_seats = null, next_period = null where id = $1', [s.id]); if (now) await this.end(t, s.id);
    await this.audit.log(ctx, { action: 'plan.cancel', object: ['plan', s.id], org: s.org_id, supplier: s.supplier_id, reason }, t); await this.follow(t, s); return { ok: true, access_until: now ? null : s.period_end };
  }
  async resume(t: Tx, ctx: Ctx, s: any) {
    if (!s.cancel_at_period_end || s.status !== 'active') throw conflict('closed', 'This subscription can’t be resumed');
    await t.q('update platform_subscriptions set cancel_at_period_end = false where id = $1', [s.id]); await this.audit.log(ctx, { action: 'plan.resume', object: ['plan', s.id], org: s.org_id, supplier: s.supplier_id }, t); await this.follow(t, s); return { ok: true };
  }
  /** More starts at once and is paid for the rest of the period. Less, and another period, starts from the next charge. */
  async change(t: Tx, s: any, b: PlanChange) {
    if (s.status !== 'active') throw conflict('closed', 'This subscription is not active'); const plan = b.plan ?? s.plan as PlanId; const seats = b.seats ?? s.seats as number; const period = b.period ?? s.period as 'month';
    if (PLAN_MAP.get(plan)?.audience !== PLAN_MAP.get(s.plan as PlanId)!.audience) throw notFound('This plan');
    const then = await this.full(t, plan, seats, period, s.org_id); const same = plan === s.plan && seats === s.seats && period === s.period;
    if (period === s.period && then > s.price_cents) return { when: 'now' as const, pay_now_cents: Math.max(50, prorate(then - s.price_cents, s.period_start, s.period_end, this.clock.now())), then_cents: then, order: { kind: 'platform_plan', platform_plan: plan, seats, period, ...(s.org_id ? { org_id: s.org_id } : {}), ...(s.supplier_id ? { supplier_id: s.supplier_id } : {}) } };
    if (s.org_id) { const used = (await t.one("select count(*)::int as n from org_members where org_id = $1 and status = 'active'", [s.org_id]))!.n; if (Math.max(seats, PLAN_MAP.get(plan)!.includedSeats) < used) throw conflict('seats_in_use', `${used} people work in the company. Remove ${used - Math.max(seats, PLAN_MAP.get(plan)!.includedSeats)} first`); }
    if (b.apply) { await t.update('platform_subscriptions', { id: s.id }, same ? NEW : { next_plan: plan === s.plan ? null : plan, next_seats: seats === s.seats ? null : seats, next_period: period === s.period ? null : period, cancel_at_period_end: false }); await this.follow(t, s); }
    return { when: 'next_period' as const, from: s.period_end as Date, pay_now_cents: 0, then_cents: then, applied: !!b.apply };
  }
  /** Our record leads, the payment system follows it: price, period and the end of charges. */
  follow(t: Tx, s: { external_subscription_id: string | null }) { return s.external_subscription_id ? this.jobs.add('payments.follow', { id: s.external_subscription_id }, { tx: t, max: 12 }) : Promise.resolve(); }

  /** A contract takes the place of a plan paid by card, so the card is not charged any more. */
  async byContract(t: Tx, org: string) { const s = await t.one("update platform_subscriptions set status = 'ended', ended_at = app_now(), auto_renew = false where org_id = $1 and status <> 'ended' returning *", [org]); if (s) { await t.q('update orgs set plan_renews_at = null where id = $1', [org]); await this.follow(t, s); } }
  /** A new discount counts from the next charge. */
  async newDiscount(t: Tx, org: string) { const s = await t.one("update platform_subscriptions set next_seats = coalesce(next_seats, seats) where org_id = $1 and status <> 'ended' returning *", [org]); if (s) await this.follow(t, s); }

  // ---- time ----
  async failed(t: Tx, s: any): Promise<number> {
    const step = Math.min(4, s.dunning_step + 1); await t.q("update platform_subscriptions set status = case when status = 'paused' then status else 'past_due' end, past_due_since = coalesce(past_due_since, app_now()), dunning_step = $2 where id = $1", [s.id, step]);
    return step;
  }
  link(s: any) { return s.org_id ? '/company/billing' : s.supplier_id ? '/supplier/settings' : '/subscriptions'; }
  async cycle() {
    const each = async (ids: any[], fn: (t: Tx, s: any) => Promise<unknown>) => { for (const { id } of ids) await this.db.service(async (t) => { const s = await t.one('select * from platform_subscriptions where id = $1 for no key update', [id]); if (s) await fn(t, s); }); };
    await each(await this.db.s.q("select id from platform_subscriptions where status = 'active' and credits_at <= app_now() and credits_at < period_end"), (t, s) => this.credits(t, s));
    await each(await this.db.s.q("select id from platform_subscriptions where status = 'past_due' and past_due_since < app_now() - interval '7 days'"), async (t, s) => {
      if (s.status !== 'past_due') return; await t.q("update platform_subscriptions set status = 'paused' where id = $1", [s.id]); await this.off(t, s); const name = PLAN_MAP.get(s.plan as PlanId)!.name;
      await this.notify.user(s.user_id, 'payment.failed', { title: `Your ${name} plan is paused`, body: `It is 7 days without a payment. ${s.org_id ? 'Agents of the company start no new tasks. ' : ''}Your settings and data are kept. Change the card to go on`, link: this.link(s), dedupe: `plan-paused:${s.id}:${s.past_due_since.toISOString()}` }, t);
    });
    await each(await this.db.s.q("select id from platform_subscriptions where (status = 'paused' and past_due_since < app_now() - interval '30 days') or (status = 'active' and period_end <= app_now() and (cancel_at_period_end or not auto_renew)) or (status = 'active' and period_end < app_now() - interval '3 days' and external_subscription_id is null)"), (t, s) => this.end(t, s.id));
    // Plans that were given by hand end on their day too.
    for (const u of await this.db.s.q("update users set plan = 'free', plan_renews_at = null where plan <> 'free' and plan_renews_at < app_now() - interval '3 days' and not exists (select 1 from platform_subscriptions s where s.user_id = users.id and s.org_id is null and s.supplier_id is null and s.status <> 'ended') returning id")) { await this.db.service((t) => this.fit(t, { user: u.id })); await this.notify.user(u.id, 'renewal.soon', { title: 'Your Pro plan has ended', link: '/subscriptions' }); }
  }
  /** The money for a plan went back: the plan and its unused credits go too. */
  async refunded(t: Tx, o: any) {
    const s = await t.one("select * from platform_subscriptions where last_order_id = $1 and status <> 'ended'", [o.id]); if (!s) return; const c = PLAN_MAP.get(s.plan as PlanId)!.credits; if (c) await this.ledger.takeBackCredits(t, s.user_id, c, `plan_back:${o.id}`); await this.end(t, s.id);
  }
  async end(t: Tx, id: string) {
    const s = await t.one("update platform_subscriptions set status = 'ended', ended_at = app_now(), auto_renew = false where id = $1 and status <> 'ended' returning *", [id]); if (!s) return;
    await this.off(t, s); await this.follow(t, s);
    await this.notify.user(s.user_id, 'renewal.soon', { title: `Your ${PLAN_MAP.get(s.plan as PlanId)!.name} plan has ended`, body: s.org_id ? 'Agents of the company start no new tasks. Choose a plan to go on' : 'Everything you bought stays with you', link: this.link(s), dedupe: `plan-ended:${s.id}` }, t);
  }
  async notices() {
    for (const s of await this.db.s.q("select * from platform_subscriptions where status = 'active' and not cancel_at_period_end and period_end between app_now() and app_now() + case when auto_renew and period = 'year' then interval '30 days' when auto_renew then interval '3 days' else interval '7 days' end")) {
      const name = PLAN_MAP.get(s.plan as PlanId)!.name; const { cents } = await this.next(this.db.s, s);
      await this.notify.user(s.user_id, 'renewal.soon', s.auto_renew ? { title: `Your ${name} plan renews on ${fmtDate(s.period_end)}`, body: `${usd(cents)} will be charged. You can cancel any time`, link: this.link(s), dedupe: `plan-renew:${s.id}:${s.period_end.toISOString()}` } : { title: `Your ${name} plan ends on ${fmtDate(s.period_end)}`, body: 'Pay for the next period to keep it working', link: this.link(s), dedupe: `plan-prepaid:${s.id}:${s.period_end.toISOString()}` });
    }
  }
}
