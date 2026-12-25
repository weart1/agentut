import { randomBytes } from 'node:crypto';
import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import { channelFee, DUAL_APPROVAL_REFUND, fmtDate, hasWithdrawalRight, PLAN_MAP, prorate, usd, type PlanId } from '@agentut/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Api, idParams, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Bus } from '../core/bus.js';
import { Clock, DAY, HOUR } from '../core/clock.js';
import { config } from '../core/config.js';
import { C, In, Req, Res, type Ctx } from '../core/context.js';
import { sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { measure } from '../core/telemetry.js';
import { bad, conflict, forbidden, notFound } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { pdf, type PdfLine } from '../core/pdf.js';
import { addMonths, first, needOrg, orgRight } from './common.js';
import { Hooks } from './hooks.js';
import { Ledger } from './ledger.js';
import { Orders } from './orders.js';
import { Plans } from './plans.js';
import { Providers, verifyAppleTransaction, verifyGooglePurchase, type StorePurchase } from './providers.js';

@Injectable()
export class Billing implements OnModuleInit {
  constructor(private readonly db: Db, private readonly ledger: Ledger, private readonly orders: Orders, private readonly providers: Providers, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify, private readonly hooks: Hooks, private readonly audit: Audit, private readonly bus: Bus, private readonly plans: Plans) {}
  onModuleInit() {
    this.jobs.handle('payments.follow', (p) => this.follow(p.id));
    this.jobs.handle('payments.event', (p) => this.process(p.id));
    this.jobs.handle('refund.run', (p) => this.runRefund(p.id));
    this.jobs.handle('payment.duplicate', async (p) => { const x = await this.db.s.one('select * from payments where id = $1', [p.id]); if (x && !x.refunded_cents) { await this.providers.byId(x.provider).refund({ chargeId: x.charge_id, externalId: x.external_id, amountCents: x.amount_cents, key: `dup:${x.id}` }); await this.db.s.q("update payments set status = 'refunded', refunded_cents = amount_cents where id = $1", [x.id]); } });
    this.jobs.every('billing.cycle', 900, () => this.cycle());
    this.jobs.every('billing.notices', 3600, () => this.notices());
    if (config.PAYMENT_MODE === 'sandbox') this.jobs.every('sandbox.billing', 900, () => this.sandboxBilling());
  }

  // ---- provider events ----
  /** The event is stored first and answered at once; the work happens in the queue. */
  async ingest(provider: string, e: { id: string; type: string; object: any }, raw: Buffer) {
    await this.db.service(async (t) => {
      const row = await t.one('insert into payment_events (provider, external_id, type, body, fingerprint) values ($1,$2,$3,$4,$5) on conflict do nothing returning id', [provider, e.id, e.type, JSON.stringify(e.object), sha256(raw)]);
      if (row) await this.jobs.add('payments.event', { id: row.id }, { tx: t });
    });
  }
  private async process(id: number) {
    const e = await this.db.s.one('select * from payment_events where id = $1 and processed_at is null', [id]); if (!e) return;
    const o = e.body; let result = 'ok'; if (e.type.startsWith('invoice.')) { const x = o.subscription ?? o.parent?.subscription_details?.subscription; o.subscription = typeof x === 'object' ? x?.id : x; }
    await this.db.s.q('update payment_events set attempts = attempts + 1 where id = $1', [id]);
    switch (e.type) {
      case 'checkout.session.completed': case 'checkout.session.async_payment_succeeded': case 'checkout.session.async_payment_failed': case 'checkout.session.expired': result = await this.orders.settle(e.provider, o.id); break;
      case 'invoice.paid': result = await this.renewalPaid(e.provider, o); break;
      case 'invoice.payment_failed': result = await this.renewalFailed(o); break;
      case 'customer.subscription.updated': break; // our record leads; Stripe follows it
      case 'customer.subscription.deleted': for (const x of ['licenses', 'platform_subscriptions']) await this.db.s.q(`update ${x} set auto_renew = false, cancel_at_period_end = true where external_subscription_id = $1 and status in ('active','past_due')`, [o.id]); break;
      case 'charge.refunded': result = await this.refundSeen(e.provider, o); break;
      case 'charge.dispute.created': result = await this.disputeOpened(o); break;
      case 'charge.dispute.closed': result = await this.disputeClosed(o); break;
      case 'account.updated': result = await this.accountUpdated(o); break;
      case 'transfer.reversed': case 'payout.paid': case 'payout.failed': case 'transfer.paid': case 'transfer.failed': await this.jobs.add('payout.event', { type: e.type, object: o }, { dedupe: `${e.external_id}` }); break;
      default: result = 'ignored';
    }
    await this.db.s.q('update payment_events set processed_at = app_now(), result = $2 where id = $1', [id, String(result ?? 'ok')]); measure.payment(e.provider, e.type, String(result).split(':')[0].slice(0, 40));
  }
  /** Everything that one subscription of the bank pays for: an agent, the agents of a set, or a plan of the platform. */
  private async due(t: Tx, sub: string): Promise<{ items: { l: any; plan: any; seats: number; start: any; base: number; tax: number; cents: number }[]; plan: any | null; alive: boolean; cents: number; period: 'month' | 'year'; end: Date | null; user: string; org: string | null } | null> {
    const all = await t.q('select l.*, a.name from licenses l join agents a on a.id = l.agent_id where l.external_subscription_id = $1 order by l.created_at, l.id for no key update of l', [sub]);
    if (all.length) {
      const open = (l: any) => ['active', 'past_due'].includes(l.status) || (l.status === 'paused' && l.past_due_since); const items = []; for (const l of all) if (open(l) && l.auto_renew && !l.cancel_at_period_end) items.push({ l, ...(await this.renewalPrice(t, l)) });
      return { items, plan: null, alive: all.some((l) => ['active', 'past_due', 'paused'].includes(l.status)), cents: items.reduce((x, y) => x + y.cents, 0), period: all[0].period ?? 'month', end: all[0].period_end, user: all[0].user_id, org: all[0].org_id };
    }
    const s = await t.one('select * from platform_subscriptions where external_subscription_id = $1 order by created_at desc limit 1 for no key update', [sub]); if (!s) return null;
    const goes = s.status !== 'ended' && s.auto_renew && !s.cancel_at_period_end; const n = await this.plans.next(t, s); return { items: [], plan: goes ? s : null, alive: s.status !== 'ended', cents: goes ? n.cents : 0, period: n.period, end: s.period_end, user: s.user_id, org: s.org_id };
  }
  private async renewalPaid(provider: string, inv: { id: string; subscription: string; amount_paid: number; charge?: string; fee?: number; billing_reason?: string }): Promise<string> {
    if (['subscription_create', 'subscription_update'].includes(inv.billing_reason ?? '') || !inv.amount_paid) return 'first payment is handled by checkout';
    let charge = inv.charge; let fee = inv.fee; if (!charge && provider === 'stripe') { const c = await this.providers.stripe.invoiceCharge(inv.id); charge = c?.id; fee = (c?.balance_transaction as { fee?: number } | null)?.fee; }
    return this.db.service(async (t) => {
      const d = await this.due(t, inv.subscription); if (!d) throw new Error('Subscription is not known yet');
      if (await t.one('select 1 from payments where provider = $1 and external_id = $2', [provider, inv.id])) return 'repeat';
      if (!d.cents) { await this.audit.security('payment_unexpected', 'high', { user: d.user, details: { subscription: inv.subscription, got: inv.amount_paid }, action: 'finance notified' }, t); await this.plans.follow(t, { external_subscription_id: inv.subscription }); return 'nothing to renew'; }
      if (d.cents !== inv.amount_paid) { await this.audit.security('payment_amount_mismatch', 'high', { user: d.user, details: { subscription: inv.subscription, expected: d.cents, got: inv.amount_paid }, action: 'finance notified' }, t); return 'amount mismatch'; }
      const order = await this.renewalOrder(t, d);
      const p = await t.insert('payments', { order_id: order.id, user_id: d.user, org_id: d.org, provider, method: 'card', external_id: inv.id, charge_id: charge, amount_cents: d.cents, fee_cents: fee ?? channelFee('card', d.cents), status: 'succeeded', idempotency_key: inv.id, succeeded_at: this.clock.now() });
      await this.orders.markPaid(t, order, { channel: 'card', feeCents: p.fee_cents, payment: null });
      return 'renewed';
    });
  }
  private async renewalPrice(t: Tx, l: any) {
    const plan = (await t.one('select * from plans where id = $1', [l.next_plan_id ?? l.plan_id]))!; const seats = l.next_seats ?? l.seats; const start = (await t.one('select * from orders where id = $1', [l.first_order_id]))!;
    const base: number = l.next_plan_id || l.next_seats ? (l.period === 'year' ? plan.price_year : plan.price_month) * (plan.model === 'per_seat' ? seats : 1) : l.price_cents;
    const tax = start.tax_kind === 'reverse_charge' ? 0 : Math.round((base * start.tax_rate_bps) / 10_000);
    return { plan, seats, start, base, tax, cents: base + tax };
  }
  private async renewalOrder(t: Tx, d: NonNullable<Awaited<ReturnType<Billing['due']>>>): Promise<any> {
    const number = `AG-${(await t.one("select nextval('order_numbers') as n"))!.n}`; const like = (o: any) => ({ tax_kind: o.tax_kind, tax_rate_bps: o.tax_rate_bps, country: o.country, state: o.state, evidence: o.evidence, vat_number: o.vat_number, start_now_consent: o.start_now_consent }); const who = { number, user_id: d.user, org_id: d.org };
    if (d.plan) { const n = await this.plans.next(t, d.plan); return t.insert('orders', { ...who, kind: 'platform_plan', title: `Agentut ${PLAN_MAP.get(n.plan)!.name}`, period: n.period, seats: n.seats, list_cents: n.base, net_cents: n.base, tax_cents: n.tax, total_cents: n.cents, ...like(n.start), meta: { renewal: true, platform_plan: n.plan, subscription: d.plan.id, supplier_id: d.plan.supplier_id ?? undefined, tax_label: n.start.meta?.tax_label, renew_cents: n.cents } }); }
    const [x] = d.items; const meta = { renewal: true, tax_label: x.start.meta?.tax_label, renew_cents: d.cents }; const sum = (k: 'base' | 'tax') => d.items.reduce((a, y) => a + y[k], 0);
    if (d.items.length === 1) return t.insert('orders', { ...who, supplier_id: x.l.supplier_id, agent_id: x.l.agent_id, plan_id: x.plan.id, kind: 'agent', title: x.l.name, period: x.l.period, seats: x.seats, list_cents: x.base, net_cents: x.base, tax_cents: x.tax, total_cents: x.cents, ...like(x.start), license_id: x.l.id, meta });
    const set = x.start.parent_id ? await t.one('select title from orders where id = $1', [x.start.parent_id]) : null;
    return t.insert('orders', { ...who, kind: 'bundle', title: set?.title ?? `${d.items.length} agents`, period: x.l.period, seats: 1, list_cents: sum('base'), net_cents: sum('base'), tax_cents: sum('tax'), total_cents: d.cents, ...like(x.start), meta: { ...meta, items: d.items.map((y) => ({ plan: y.plan.id, agent: y.l.agent_id, supplier: y.l.supplier_id, list: y.base, net: y.base, license: y.l.id, seats: y.seats })) } });
  }
  private async renewalFailed(inv: { subscription: string }): Promise<string> {
    return this.db.service(async (t) => {
      const d = await this.due(t, inv.subscription); if (!d || (!d.plan && !d.items.length)) return 'no licence';
      const text = (step: number, what: string, where: string) => (step < 4 ? `${what} keeps working. We will try again in two days. Change your card in ${where}` : `This was the last try. Change your card to keep ${what === 'Everything' ? 'it' : 'the agent'} working`); const until = d.end?.toISOString();
      if (d.plan) { const step = await this.plans.failed(t, d.plan); await this.notify.user(d.user, 'payment.failed', { title: `We could not charge your card for Agentut ${PLAN_MAP.get(d.plan.plan as PlanId)!.name}`, body: text(step, 'Everything', d.plan.org_id ? 'Billing' : d.plan.supplier_id ? 'Settings' : 'Subscriptions'), link: this.plans.link(d.plan), dedupe: `dunning:${d.plan.id}:${step}:${until}` }, t); return `step ${step}`; }
      let step = 0; for (const { l } of d.items) { step = Math.min(4, l.dunning_step + 1); await t.q("update licenses set status = case when status = 'paused' then status else 'past_due' end, past_due_since = coalesce(past_due_since, app_now()), dunning_step = $2 where id = $1", [l.id, step]); }
      const l = d.items[0].l; await this.notify.user(d.user, 'payment.failed', { title: `We could not charge your card for ${d.items.map((x) => x.l.name).join(', ')}`, body: text(step, 'The agent', 'Subscriptions'), link: d.org ? '/company/billing' : '/subscriptions', dedupe: `dunning:${l.id}:${step}:${until}` }, t);
      return `step ${step}`;
    });
  }
  /** Our record leads: the bank learns the next sum, the period, a cancellation and the end from here. */
  private async follow(sub: string) {
    if (!sub.startsWith('sub_') || sub.startsWith('sub_test_')) return; const d = await this.db.service((t) => this.due(t, sub)); if (!d) return;
    if (!d.alive) await this.providers.stripe.subscriptionEnd(sub); else await this.providers.stripe.subscriptionSet(sub, { cents: d.cents || null, period: d.period, end: d.end, cancel: !d.cents });
  }
  /** The test bank plays the part of Stripe Billing: charges on the due day, then on days 1, 3, 5 and 7. */
  private async sandboxBilling() {
    await this.applyPrices();
    const rows = await this.db.s.q("select sub, max(step)::int as step, min(since) as since from (select external_subscription_id as sub, dunning_step as step, past_due_since as since, period_end from licenses where auto_renew and not cancel_at_period_end and status in ('active','past_due') union all select external_subscription_id, dunning_step, past_due_since, period_end from platform_subscriptions where auto_renew and not cancel_at_period_end and status in ('active','past_due')) x where sub like 'sub_test_%' and period_end <= app_now() group by sub");
    for (const r of rows) { const past = r.since ? this.clock.ms() - r.since.getTime() : 0; if (r.since && (past > 7.5 * DAY || past < [0, 1, 3, 5, 7][r.step] * DAY)) continue; await this.sandboxCharge(r.sub, r.step); }
  }
  private async sandboxCharge(sub: string, step: number | string) {
    const d = await this.db.service((t) => this.due(t, sub)); if (!d?.cents) return; const card = (await this.db.s.one('select card from sandbox_cards where subscription = $1', [sub]))?.card ?? '4242424242424242';
    const n = `${sub}:${d.end?.toISOString()}`; const id = `in_test_${sha256(n).slice(0, 24)}`; const charge = `ch_test_${sha256(n).slice(0, 20)}`; const fails = /(0341|0002)$/.test(card); const bank = this.providers.sandbox;
    const ev = fails ? bank.event('invoice.payment_failed', { id: `in_test_${sha256(`${n}:${step}`).slice(0, 24)}`, subscription: sub }, `evt_test_${sha256(`fail:${n}:${step}`).slice(0, 24)}`) : bank.event('invoice.paid', { id, subscription: sub, amount_paid: d.cents, charge, billing_reason: 'subscription_cycle' }, `evt_test_${sha256(`paid:${n}`).slice(0, 24)}`);
    if (!fails) await this.db.s.q("insert into sandbox_charges (session_id, subscription, method, amount_cents, state, charge_id, card, paid_at) values ($1,$2,'card',$3,'paid',$4,$5,app_now()) on conflict do nothing", [id, sub, d.cents, charge, card]);
    await this.ingest('sandbox', bank.verifyWebhook(ev.raw, { 'stripe-signature': ev.signature }), ev.raw);
  }
  /** One thing a person pays for regularly: an agent or a plan of the platform. */
  private async payer(ctx: Ctx, id: string, t: Tx): Promise<{ sub: string; name: string; back: string; late: boolean }> {
    const s = await this.plans.own(ctx, id, t); const l = s ? null : await this.license(ctx, id, t); const x = s ?? l; if (!x.external_subscription_id?.startsWith('sub_') || ['ended', 'cancelled', 'refunded'].includes(x.status)) throw conflict('no_card', 'No card is charged for this');
    return { sub: x.external_subscription_id, name: s ? `Agentut ${PLAN_MAP.get(s.plan as PlanId)!.name}` : l.name, back: `${s ? this.plans.link(s) : l.org_id ? '/company/billing' : '/subscriptions'}?card=${id}`, late: !!x.past_due_since };
  }
  /** Another card for the next charges. It is typed on the page of the payment system. */
  async cardPage(ctx: Ctx, id: string) {
    const x = await this.db.service((t) => this.payer(ctx, id, t)); if (!x.sub.startsWith('sub_test_')) return { url: await this.providers.stripe.cardPage(x.sub, `${config.WEB_URL}${x.back}`) };
    const sid = `cs_test_${randomBytes(16).toString('hex')}`; await this.db.s.insert('sandbox_charges', { session_id: sid, method: 'setup', amount_cents: 0, subscription: x.sub, back: x.back }, ''); return { url: `${config.WEB_URL}/pay/${sid}` };
  }
  /** After the card is changed: what is still open is charged now, not in two days. */
  async payNow(ctx: Ctx, id: string) {
    const x = await this.db.service((t) => this.payer(ctx, id, t)); if (!x.sub.startsWith('sub_test_')) await this.providers.stripe.payOpen(x.sub).catch(() => { throw conflict('declined', 'The bank declined this card. Try another one'); });
    else if (x.late) { const c = (await this.db.s.one('select card from sandbox_cards where subscription = $1', [x.sub]))?.card ?? ''; if (/(0341|0002)$/.test(c)) throw conflict('declined', 'The bank declined this card. Try another one'); await this.sandboxCharge(x.sub, `now:${this.clock.ms()}`); }
    return { ok: true, charged: x.late };
  }

  // ---- subscription life ----
  async cycle() {
    await this.applyPrices();
    // Yearly and prepaid plans get a fresh monthly run limit.
    await this.db.s.q("update licenses set runs_used = 0, runs_reset_at = runs_reset_at + interval '1 month' where runs_reset_at <= app_now() and status in ('active','trial','past_due') and (period_end is null or period_end > app_now())");
    for (const { id } of await this.db.s.q("select id from licenses where status = 'past_due' and past_due_since < app_now() - interval '7 days'")) await this.db.service(async (t) => {
      const l = (await t.one("update licenses set status = 'paused' where id = $1 and status = 'past_due' returning *", [id])); if (!l) return;
      await t.q("update installations set status = 'paused', status_reason = 'payment' where license_id = $1 and status in ('active','needs_attention')", [id]);
      await t.q("update schedules set status = 'paused', pause_reason = 'payment' where installation_id in (select id from installations where license_id = $1) and status = 'active'", [id]);
      await this.notify.user(l.user_id, 'payment.failed', { title: 'An agent is paused', body: 'The subscription is 7 days without a payment. Your settings and data are kept', link: '/subscriptions', dedupe: `paused:${id}:${l.past_due_since.toISOString()}` }, t);
    });
    for (const { id } of await this.db.s.q("select id from licenses where (status = 'paused' and past_due_since < app_now() - interval '30 days') or (status in ('active','trial') and period_end <= app_now() and (cancel_at_period_end or not auto_renew)) or (status = 'active' and period_end < app_now() - interval '3 days' and external_subscription_id is null and period_end is not null)")) await this.db.service((t) => this.end(t, id, 'ended'));
    await this.plans.cycle();
  }
  /** New runs close, data stays available for download for 30 days. */
  async end(t: Tx, id: string, status: 'ended' | 'cancelled' | 'refunded') {
    const l = await t.one("update licenses set status = $2, ended_at = app_now(), export_until = app_now() + interval '30 days', auto_renew = false where id = $1 and status not in ('ended','cancelled','refunded') returning *", [id, status]); if (!l) return;
    await t.q("update installations set status = 'stopped', status_reason = 'subscription' where license_id = $1 and removed_at is null", [id]);
    await t.q("update schedules set status = 'paused', pause_reason = 'subscription' where installation_id in (select id from installations where license_id = $1) and status = 'active'", [id]);
    await t.q('update agents set installs = greatest(0, installs - 1) where id = $1', [l.agent_id]);
    if (!l.cancel_at_period_end) await t.insert('analytics_events', { event: 'cancel', user_id: l.user_id, agent_id: l.agent_id, props: { reason: 'not said' } }, '');
    const a = (await t.one('select name from agents where id = $1', [l.agent_id]))!;
    await this.notify.user(l.user_id, 'renewal.soon', { title: `${a.name} has ended`, body: 'You can download your data for 30 days', link: '/subscriptions', dedupe: `ended:${id}` }, t);
    await this.plans.follow(t, l);
  }
  async notices() {
    const soon = await this.db.s.q("select l.*, a.name, o.meta->>'renew_cents' as renew from licenses l join agents a on a.id = l.agent_id join orders o on o.id = l.last_order_id where l.status = 'active' and l.auto_renew and not l.cancel_at_period_end and l.period_end between app_now() and app_now() + case when l.period = 'year' then interval '30 days' else interval '3 days' end");
    for (const l of soon) await this.notify.user(l.user_id, 'renewal.soon', { title: `${l.name} renews on ${fmtDate(l.period_end)}`, body: `${l.renew ? usd(Number(l.renew)) : usd(l.price_cents + l.tax_cents)} will be charged. You can cancel any time in Subscriptions`, link: '/subscriptions', dedupe: `renew:${l.id}:${l.period_end.toISOString()}` });
    // Prepaid with stablecoins: there is no automatic charge, so we remind 7, 3 and 1 days before the end.
    for (const l of await this.db.s.q("select l.*, a.name, ceil(extract(epoch from l.period_end - app_now()) / 86400)::int as days from licenses l join agents a on a.id = l.agent_id where l.status = 'active' and l.channel in ('stablecoin', 'invoice') and not l.cancel_at_period_end and l.period_end between app_now() and app_now() + interval '7 days'")) { const d = l.days <= 1 ? 1 : l.days <= 3 ? 3 : 7; await this.notify.user(l.user_id, 'renewal.soon', { title: `${l.name} ends in ${d} ${d === 1 ? 'day' : 'days'}`, body: 'Pay for the next period to keep it working', link: l.org_id ? '/company/billing' : '/subscriptions', dedupe: `prepaid:${l.id}:${l.period_end.toISOString()}:${d}` }); }
    await this.plans.notices(); await this.applyPrices();
  }
  /** Announced price rises reach existing subscriptions only after 30 days, and always before the renewal is counted. */
  private async applyPrices() {
    for (const c of await this.db.s.q('select * from price_changes where applied_at is null and effective_at <= app_now()')) await this.db.service(async (t) => {
      const ok = await t.one('update price_changes set applied_at = app_now() where id = $1 and applied_at is null returning *', [c.id]); if (!ok) return;
      await t.q('update plans set price_month = coalesce($2, price_month), price_year = coalesce($3, price_year) where id = $1', [c.plan_id, c.price_month, c.price_year]);
      if (c.applies_to_existing) await t.q("update licenses l set price_cents = case when l.period = 'year' then coalesce($2, l.price_cents) else coalesce($3, l.price_cents) end * case when l.model = 'per_seat' then l.seats else 1 end where l.plan_id = $1 and l.status in ('active','past_due')", [c.plan_id, c.price_year, c.price_month]);
      if (c.applies_to_existing) for (const x of await t.q("select distinct external_subscription_id from licenses where plan_id = $1 and status in ('active','past_due') and auto_renew and external_subscription_id like 'sub_%'", [c.plan_id])) await this.plans.follow(t, x);
    });
  }
  async license(ctx: Ctx, id: string, t: Tx, write = true): Promise<any> {
    const l = await t.one('select l.*, a.name, a.slug, a.icon, a.cover, a.status as agent_status, s.name as supplier, p.name as plan_name, p.runs as plan_runs, p.model as plan_model from licenses l join agents a on a.id = l.agent_id join suppliers s on s.id = l.supplier_id left join plans p on p.id = l.plan_id where l.id = $1', [id]);
    if (!l || (l.org_id ? !ctx.orgs.some((o) => o.id === l.org_id) : l.user_id !== ctx.userId)) throw notFound('This subscription');
    if (l.org_id && write && orgRight(ctx, l.org_id, 'buy') !== 'all' && orgRight(ctx, l.org_id, 'limits') !== 'all') throw forbidden('Your role in this company doesn’t allow this');
    return l;
  }
  licenseView(l: any) { return { id: l.id, agent_id: l.agent_id, agent: l.name, slug: l.slug, icon: l.icon, cover: l.cover, supplier: l.supplier, plan_id: l.plan_id, plan: l.plan_name, model: l.model, period: l.period, price_cents: l.price_cents, tax_cents: l.tax_cents, seats: l.seats, status: l.status, runs_limit: l.runs_limit + l.extra_runs, runs_used: l.runs_used, period_start: l.period_start, period_end: l.period_end, auto_renew: l.auto_renew && !l.cancel_at_period_end, cancel_at_period_end: l.cancel_at_period_end, channel: l.channel, org_id: l.org_id, first_order_id: l.first_order_id, last_order_id: l.last_order_id, next_plan_id: l.next_plan_id, next_seats: l.next_seats, export_until: l.export_until, past_due_since: l.past_due_since, card: !!l.external_subscription_id?.startsWith('sub_') && ['active', 'past_due', 'paused'].includes(l.status), prepaid: l.status === 'active' && !l.auto_renew && !l.cancel_at_period_end && ['stablecoin', 'invoice'].includes(l.channel) && ['subscription', 'per_seat'].includes(l.model), withdrawal: l.withdrawal ?? false }; }
  /** One button, access until the end of the period, no hidden steps (BUY-5). */
  async cancel(ctx: Ctx, id: string, reason?: string) {
    return this.db.service(async (t) => {
      const l = await this.license(ctx, id, t); if (!['active', 'past_due', 'trial', 'paused'].includes(l.status)) throw conflict('closed', 'This subscription has already ended');
      if (['app_store', 'google_play'].includes(l.channel)) throw conflict('store_subscription', `Cancel this subscription in ${l.channel === 'app_store' ? 'the App Store' : 'Google Play'}. The store manages the payment`);
      const now = !l.period_end || ['past_due', 'paused'].includes(l.status);
      await t.q('update licenses set cancel_at_period_end = true, auto_renew = false where id = $1', [l.id]);
      await t.insert('analytics_events', { event: 'cancel', user_id: l.user_id, agent_id: l.agent_id, props: { reason: reason ?? 'not said' } }, '');
      if (now) await this.end(t, l.id, 'cancelled');
      await this.audit.log(ctx, { action: 'subscription.cancel', object: ['license', l.id], org: l.org_id, reason }, t);
      if (!now) await this.plans.follow(t, l);
      return { ok: true, access_until: now ? null : l.period_end };
    });
  }

  // ---- refunds ----
  async requestRefund(ctx: Ctx, paymentId: string, b: { reason: string; detail: string; run_id?: string; order_id?: string }) {
    return this.db.service(async (t) => {
      const p = first(await t.one('select * from payments where id = $1', [paymentId]), 'This payment'); const o = await this.orders.own(ctx, b.order_id ?? p.order_id, t);
      if (o.id !== p.order_id && o.parent_id !== p.order_id) throw notFound('This order');
      if (['app_store', 'google_play'].includes(o.channel)) throw conflict('store_refund', 'The store returns money for this purchase. Open its refund page');
      const left = await this.refundable(t, o); if (left <= 0 || o.status !== 'paid' && o.status !== 'partially_refunded') throw conflict('nothing_to_refund', 'This order is already refunded');
      if (await t.one("select 1 from refunds where order_id = $1 and status in ('supplier_review','platform_review','second_approval','processing')", [o.id])) throw conflict('already_requested', 'You already asked for a refund of this order');
      if (b.run_id && !(await t.one('select 1 from runs where id = $1 and user_id = $2', [b.run_id, o.user_id]))) throw bad('invalid_input', 'This run was not found', { fields: { run_id: 'This run was not found' } });
      let give = left; let used = false; // credits that are already spent stay paid
      if (o.kind === 'credits') { const b = Math.min(o.net_cents, (await this.ledger.creditBalance(o.org_id ?? o.user_id, t)).bought); if (b <= 0) throw conflict('nothing_to_refund', 'These credits are already spent'); give = Math.min(left, Math.round((o.total_cents * b) / o.net_cents)); used = b < o.net_cents; }
      if (o.meta?.platform_plan === 'pro') used = (await this.ledger.creditBalance(o.user_id, t)).plan < 1000;
      const runs = (await t.one("select count(*)::int as n from runs r where r.license_id = $1 and r.status = 'succeeded'", [o.license_id]))!.n; const firstBuy = (await t.one("select count(*)::int as n from orders where user_id = $1 and status in ('paid','refunded','partially_refunded') and total_cents > 0 and parent_id is null", [o.user_id]))!.n === 1;
      const auto = firstBuy && !o.org_id && o.total_cents < 5000 && runs === 0 && !used;
      const r = await t.insert('refunds', { payment_id: p.id, order_id: o.id, user_id: o.user_id, org_id: o.org_id, supplier_id: o.supplier_id, reason: b.reason, detail: b.detail, run_id: b.run_id, kind: auto ? 'automatic' : 'request', amount_cents: give, status: auto ? 'processing' : o.supplier_id ? 'supplier_review' : 'platform_review', fault: auto ? 'none' : null, decided_by: auto ? 'automatic rule' : null, due_at: this.clock.in(3 * DAY) });
      if (auto) await this.jobs.add('refund.run', { id: r.id }, { tx: t });
      else if (o.supplier_id) for (const m of await t.q("select user_id from supplier_members where supplier_id = $1 and role in ('owner','support')", [o.supplier_id])) await this.notify.user(m.user_id, 'case.update', { title: 'A buyer asks for a refund', body: `Order ${o.number}. Please answer within 3 days`, link: '/supplier/refunds' }, t);
      return { id: r.id, status: r.status, amount_cents: r.amount_cents, automatic: auto };
    });
  }
  async refundable(t: Tx, o: any): Promise<number> { return o.total_cents - (await t.one("select coalesce(sum(amount_cents),0)::int as v from refunds where order_id = $1 and status in ('done','processing')", [o.id]))!.v; }
  /** Two steps, no reason, an email at once (EU-3). The whole amount is returned until the lawyer decides otherwise. */
  async withdraw(ctx: Ctx, orderId: string, confirm: boolean) {
    const out = await this.db.service(async (t) => {
      const o = await this.orders.own(ctx, orderId, t); const until = o.paid_at && new Date(o.paid_at.getTime() + 14 * DAY);
      if (['app_store', 'google_play'].includes(o.channel)) throw conflict('store_refund', 'The store returns money for this purchase. Open its refund page');
      if (!hasWithdrawalRight(o.country) || o.org_id || o.vat_number) throw conflict('no_withdrawal', 'This order has no right of withdrawal. You can still ask for a refund');
      if (o.status !== 'paid' || !o.total_cents || until < this.clock.now()) throw conflict('withdrawal_closed', 'The 14 days have passed or the order is already closed');
      if (!confirm) return { step: 'confirm' as const, name: ctx.name, email: ctx.email, order_number: o.number, amount_cents: await this.refundable(t, o), until };
      const orders = o.kind === 'bundle' ? await t.q('select * from orders where parent_id = $1', [o.id]) : [o]; const p = await t.one("select * from payments where order_id = $1 and status in ('succeeded','partially_refunded')", [o.parent_id ?? o.id]);
      if (!p) throw conflict('withdrawal_closed', 'This order has no payment to return'); const at = this.clock.now();
      for (const x of orders) { const left = await this.refundable(t, x); if (left <= 0) continue; const r = await t.insert('refunds', { payment_id: p.id, order_id: x.id, user_id: o.user_id, supplier_id: x.supplier_id, reason: 'Withdrawal from the contract', kind: 'withdrawal', amount_cents: left, status: 'processing', fault: 'none', decided_by: 'right of withdrawal' }); await this.jobs.add('refund.run', { id: r.id }, { tx: t }); if (x.license_id) await this.end(t, x.license_id, 'refunded'); else if (x.kind === 'platform_plan') await this.plans.refunded(t, x); }
      await t.q("update orders set status = 'withdrawn' where id = $1", [o.id]);
      await this.notify.user(o.user_id, 'withdrawal.received', { title: 'We received your withdrawal', body: `Order ${o.number}, received ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC. Access is closed, future charges are cancelled and ${usd(o.total_cents)} goes back the way you paid`, link: `/orders/${o.id}` }, t);
      await this.audit.log(ctx, { action: 'order.withdraw', object: ['order', o.id] }, t);
      return { step: 'done' as const, received_at: at, order_number: o.number, amount_cents: o.total_cents };
    });
    return out;
  }
  async decideRefund(t: Tx, id: string, d: { approve: boolean; by: string; reason?: string; fault: 'supplier' | 'platform' | 'none'; amount?: number }) {
    const r = await t.one("select * from refunds where id = $1 and status in ('supplier_review','platform_review','second_approval') for no key update", [id]); if (!r) throw conflict('closed', 'This request is already decided');
    if (!d.approve) { await t.q("update refunds set status = 'declined', decided_by = $2, decision_reason = $3 where id = $1", [id, d.by, d.reason]); await this.notify.user(r.user_id, 'refund', { title: 'Your refund request was declined', body: d.reason ?? '', link: `/orders/${r.order_id}` }, t); return; }
    await t.q("update refunds set status = 'processing', decided_by = $2, decision_reason = $3, fault = $4, amount_cents = coalesce($5, amount_cents) where id = $1", [id, d.by, d.reason ?? null, d.fault, d.amount ?? null]);
    await this.jobs.add('refund.run', { id }, { tx: t });
  }
  /** Refund started by the platform: supplier's fault, a removed agent, a decision in a dispute. */
  async refundOrder(t: Tx, o: any, amount: number, p: { fault: 'supplier' | 'platform' | 'none'; reason: string; kind?: string; by: string }): Promise<string | null> {
    const left = await this.refundable(t, o); const cents = Math.min(left, amount); if (cents <= 0) return null;
    const pay = await t.one("select * from payments where order_id = $1 and status in ('succeeded','partially_refunded','disputed')", [o.parent_id ?? o.id]); if (!pay) return null;
    const r = await t.insert('refunds', { payment_id: pay.id, order_id: o.id, user_id: o.user_id, org_id: o.org_id, supplier_id: o.supplier_id, reason: p.reason, kind: p.kind ?? 'platform', amount_cents: cents, status: 'processing', fault: p.fault, decided_by: p.by });
    await this.jobs.add('refund.run', { id: r.id }, { tx: t }); return r.id;
  }
  private async runRefund(id: string) {
    const r = await this.db.s.one("select r.*, p.provider, p.charge_id, p.external_id as pay_external from refunds r join payments p on p.id = r.payment_id where r.id = $1 and r.status = 'processing'", [id]); if (!r) return;
    const ext = r.external_id ?? (r.provider === 'crypto' ? (await this.providers.crypto.refund({ invoiceId: r.pay_external, usdCents: r.amount_cents, key: r.id })).id : (await this.providers.byId(r.provider).refund({ chargeId: r.charge_id, externalId: r.pay_external, amountCents: r.amount_cents, key: `refund:${r.id}` })).externalId);
    if (!r.external_id) await this.db.s.q('update refunds set external_id = $2 where id = $1', [id, ext]);
    await this.db.service((t) => this.finishRefund(t, id));
  }
  private async finishRefund(t: Tx, id: string, opts: { fromFrozen?: boolean } = {}) {
    const r = await t.one("select * from refunds where id = $1 and status = 'processing' for no key update", [id]); if (!r) return;
    const o = (await t.one('select * from orders where id = $1 for no key update', [r.order_id]))!;
    await this.ledger.postRefund(t, { order: o, refundId: r.id, amount: r.amount_cents, fault: r.fault ?? 'none', fromFrozen: opts.fromFrozen });
    await t.q("update refunds set status = 'done', done_at = app_now() where id = $1", [id]);
    const done = (await t.one("select coalesce(sum(amount_cents),0)::int as v from refunds where order_id = $1 and status = 'done'", [o.id]))!.v; const full = done >= o.total_cents;
    await t.q("update orders set status = case when status = 'withdrawn' then status when $2 then 'refunded' else 'partially_refunded' end where id = $1", [o.id, full]);
    await t.q("update payments set refunded_cents = refunded_cents + $2, status = case when refunded_cents + $2 >= amount_cents then 'refunded' else 'partially_refunded' end where id = $1", [r.payment_id, r.amount_cents]);
    if (full && o.license_id && o.kind === 'agent') await this.end(t, o.license_id, 'refunded');
    if (full && o.kind === 'platform_plan') await this.plans.refunded(t, o);
    const inv = await t.one("select id, number from invoices where order_id = $1 and kind in ('receipt','invoice') order by issued_at limit 1", [o.id]);
    if (inv) await t.insert('invoices', { number: `AGT-${(await t.one("select nextval('invoice_numbers') as n"))!.n}`, kind: 'credit_note', order_id: o.id, org_id: o.org_id, user_id: o.user_id, supplier_id: o.supplier_id, lines: JSON.stringify([{ title: `Refund for ${o.title}, corrects ${inv.number}`, net_cents: -(r.amount_cents - Math.round((o.tax_cents * r.amount_cents) / o.total_cents)) }]), net_cents: -(r.amount_cents - Math.round((o.tax_cents * r.amount_cents) / o.total_cents)), tax_cents: -Math.round((o.tax_cents * r.amount_cents) / o.total_cents), total_cents: -r.amount_cents, status: 'paid', paid_at: this.clock.now(), corrects: inv.id });
    if (r.kind !== 'withdrawal') await this.notify.user(o.user_id, 'refund', { title: 'Your refund is on its way', body: `${usd(r.amount_cents)} for order ${o.number}. Banks usually need 5 to 10 days`, link: `/orders/${o.id}`, dedupe: `refund:${r.id}` }, t);
    if (o.supplier_id) await this.hooks.emit({ supplier: o.supplier_id }, 'order.refunded', { order: o.number, agent_id: o.agent_id, amount_cents: r.amount_cents, currency: 'USD' }, t);
    t.onCommit(() => this.bus.publish(`user:${o.user_id}`, { kind: 'order', id: o.id }));
  }
  /** Refund made in the Stripe dashboard: we only repeat it in our books. */
  private async refundSeen(provider: string, ch: { id: string; amount_refunded: number }): Promise<string> {
    return this.db.service(async (t) => {
      const p = await t.one('select * from payments where provider = $1 and charge_id = $2 for no key update', [provider, ch.id]); if (!p) return 'unknown charge';
      const known = (await t.one("select coalesce(sum(amount_cents),0)::int as v from refunds where payment_id = $1 and status in ('done','processing')", [p.id]))!.v; const extra = ch.amount_refunded - known; if (extra <= 0) return 'known';
      const o = (await t.one('select * from orders where id = $1', [p.order_id]))!;
      const r = await t.insert('refunds', { payment_id: p.id, order_id: o.id, user_id: o.user_id, org_id: o.org_id, supplier_id: o.supplier_id, reason: 'Refund made at the payment partner', kind: 'platform', amount_cents: extra, status: 'processing', fault: 'platform', external_id: ch.id, decided_by: 'payment partner' });
      await this.finishRefund(t, r.id); return 'posted';
    });
  }

  // ---- bank disputes ----
  private async disputeOpened(d: { id: string; charge: string; amount: number; fee?: number }): Promise<string> {
    return this.db.service(async (t) => {
      const p = await t.one('select * from payments where charge_id = $1 for no key update', [d.charge]); if (!p) throw new Error('Charge is not known yet');
      const o = (await t.one('select * from orders where id = $1', [p.order_id]))!; const orders = o.kind === 'bundle' ? await t.q('select * from orders where parent_id = $1', [o.id]) : [o];
      const chat = await t.one('select count(*)::int as n from messages m join conversations c on c.id = m.conversation_id where c.order_id = $1', [o.id]); const runs = await t.q('select queued_at, status from runs where license_id = $1 order by queued_at limit 50', [o.license_id]);
      const row = await t.one('insert into bank_disputes (payment_id, order_id, supplier_id, external_id, amount_cents, fee_cents, evidence) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning id', [p.id, o.id, o.supplier_id, d.id, d.amount, d.fee ?? 1500, JSON.stringify({ receipt: o.number, terms_accepted_at: o.evidence?.terms_accepted_at, start_now_consent: o.start_now_consent, run_dates: runs.map((r) => r.queued_at), runs_ok: runs.filter((r) => r.status === 'succeeded').length, messages: chat?.n ?? 0 })]);
      if (!row) return 'repeat';
      for (const x of orders) { if (x.supplier_id) await this.ledger.freeze(t, x.id, `${d.id}:${x.id}`); await t.q("update licenses set status = 'paused' where id = $1 and status = 'active'", [x.license_id]); }
      await t.q("update payments set status = 'disputed' where id = $1", [p.id]);
      if (o.supplier_id) { await this.disputeRate(t, o.supplier_id); const w = await t.one("select user_id from supplier_members where supplier_id = $1 and role = 'owner'", [o.supplier_id]); if (w) await this.notify.user(w.user_id, 'case.update', { title: 'A bank disputes a payment', body: `Order ${o.number}. ${usd(d.amount)} is on hold until the bank decides`, link: '/supplier/wallet' }, t); }
      return 'frozen';
    });
  }
  private async disputeClosed(d: { id: string; status: string }): Promise<string> {
    return this.db.service(async (t) => {
      const b = await t.one("select * from bank_disputes where external_id = $1 for no key update", [d.id]); if (!b) throw new Error('Dispute is not known yet'); if (b.status !== 'open') return 'repeat';
      const won = d.status === 'won'; await t.q('update bank_disputes set status = $2, closed_at = app_now() where id = $1', [b.id, won ? 'won' : 'lost']);
      const o = (await t.one('select * from orders where id = $1', [b.order_id]))!; const orders = o.kind === 'bundle' ? await t.q('select * from orders where parent_id = $1', [o.id]) : [o];
      if (won) { for (const x of orders) { await this.ledger.unfreeze(t, x.id, `${d.id}:${x.id}`); await t.q("update licenses set status = 'active' where id = $1 and status = 'paused' and past_due_since is null", [x.license_id]); } await t.q("update payments set status = 'succeeded' where id = $1", [b.payment_id]); return 'won'; }
      for (const [n, x] of orders.entries()) {
        const r = await t.insert('refunds', { payment_id: b.payment_id, order_id: x.id, user_id: x.user_id, org_id: x.org_id, supplier_id: x.supplier_id, reason: 'The bank returned the money to the buyer', kind: 'platform', amount_cents: x.total_cents, status: 'done', fault: 'supplier', external_id: d.id, decided_by: 'bank', done_at: this.clock.now() });
        await this.ledger.postRefund(t, { order: x, refundId: r.id, amount: x.total_cents, fault: 'supplier', kind: 'dispute_lost', extraFee: n ? 0 : b.fee_cents, fromFrozen: true });
        if (x.license_id) await this.end(t, x.license_id, 'refunded'); else if (x.kind === 'platform_plan') await this.plans.refunded(t, x); await t.q("update orders set status = 'refunded' where id = $1", [x.id]);
      }
      await t.q("update payments set status = 'refunded', refunded_cents = amount_cents where id = $1", [b.payment_id]); return 'lost';
    });
  }
  /** Over 0.5% of payments: new sales are checked by hand. Over 0.75%: they stop. */
  async disputeRate(t: Tx, supplierId: string) {
    const r = (await t.one("select (select count(*) from bank_disputes where supplier_id = $1 and created_at > app_now() - interval '90 days')::int as d, (select count(*) from sale_holds where supplier_id = $1 and created_at > app_now() - interval '90 days')::int as n", [supplierId]))!;
    const rate = r.n ? r.d / r.n : 0; const state = r.n < 100 ? (r.d >= 3 ? 'manual_review' : 'ok') : rate > 0.0075 ? 'stopped' : rate > 0.005 ? 'manual_review' : 'ok';
    await t.q('update suppliers set dispute_state = $2 where id = $1', [supplierId, state]);
  }
  private async accountUpdated(a: { id: string; payouts_enabled?: boolean; requirements?: { currently_due?: string[]; past_due?: string[] }; external_accounts?: { data?: { last4?: string }[] } }): Promise<string> {
    return this.db.service(async (t) => {
      const s = await t.one('select * from suppliers where connect_account_id = $1 for no key update', [a.id]); if (!s) return 'unknown account';
      const due = [...(a.requirements?.past_due ?? []), ...(a.requirements?.currently_due ?? [])]; const state = due.length ? 'action_needed' : a.payouts_enabled ? 'verified' : 'in_review'; const last4 = a.external_accounts?.data?.[0]?.last4 ?? null;
      const changed = last4 && s.bank_last4 && last4 !== s.bank_last4;
      await t.q('update suppliers set verification = $2, verification_due = $3, bank_last4 = coalesce($4, bank_last4), payout_paused_until = case when $5 then app_now() + interval $$72 hours$$ else payout_paused_until end where id = $1', [s.id, state, JSON.stringify(due), last4, !!changed]);
      const w = await t.one("select user_id from supplier_members where supplier_id = $1 and role = 'owner'", [s.id]);
      if (w && state !== s.verification) await this.notify.user(w.user_id, 'review.decision', { title: state === 'verified' ? 'Your payout details are confirmed' : state === 'action_needed' ? 'We need a bit more information for payouts' : 'Your documents are being checked', link: '/supplier/onboarding' }, t);
      if (w && changed) await this.notify.user(w.user_id, 'payout.details_changed', { body: 'Payouts are paused for 72 hours. If this was not you, contact support right away', link: '/supplier/settings' }, t);
      return state;
    });
  }

  // ---- stores ----
  /** The app sends only the store receipt; the store decides what was bought (BUY-3). */
  async storePurchase(ctx: Ctx, s: StorePurchase, planId?: string) {
    return this.db.service(async (t) => {
      if (s.accountToken && s.accountToken !== ctx.userId) throw conflict('store_other_account', 'This purchase belongs to another Agentut account');
      if (s.revoked) throw conflict('store_revoked', 'The store has returned the money for this purchase');
      const known = await t.one('select o.* from payments p join orders o on o.id = p.order_id where p.provider = $1 and p.external_id = $2', [s.store, s.externalId]);
      if (known) { if (known.user_id !== ctx.userId) throw conflict('store_other_account', 'This purchase belongs to another Agentut account'); return this.orders.view(known); }
      const plan = first(await t.one("select p.*, a.name, a.supplier_id from plans p join agents a on a.id = p.agent_id where p.id = $1 or ($1::uuid is null and replace(p.id::text, '-', '') like $2 || '%')", [planId ?? null, /^agentut\.sub\.([0-9a-f]{16})$/.exec(s.productId ?? '')?.[1] ?? 'none']), 'This plan');
      if (s.productId !== storeProduct(plan)) throw bad('store_product', 'This purchase is for another agent');
      const l = await t.one('select * from licenses where external_subscription_id = $1', [`${s.store}:${s.originalId}`]);
      const cents = s.currency === 'USD' && s.priceCents !== null ? s.priceCents : plan.price_month; const channel = s.store === 'apple' ? 'app_store' as const : 'google_play' as const; const u = (await t.one('select country, state from users where id = $1', [ctx.userId]))!;
      const o = await t.insert('orders', { number: `AG-${(await t.one("select nextval('order_numbers') as n"))!.n}`, user_id: ctx.userId, supplier_id: plan.supplier_id, agent_id: plan.agent_id, plan_id: plan.id, title: plan.name, period: 'month', list_cents: cents, net_cents: cents, total_cents: cents, country: u.country, state: u.state, license_id: l?.id, meta: { tax_label: 'Tax is handled by the store', store_currency: s.currency } });
      const fee = channelFee(channel, cents); const p = await t.insert('payments', { order_id: o.id, user_id: ctx.userId, provider: s.store, method: channel, external_id: s.externalId, charge_id: s.externalId, amount_cents: cents, fee_cents: fee, status: 'succeeded', idempotency_key: s.externalId, succeeded_at: this.clock.now() });
      await this.orders.markPaid(t, o, { channel, feeCents: fee, payment: { ...p, subscription: `${s.store}:${s.originalId}` }, storePaid: false });
      await t.q('update licenses set auto_renew = true where external_subscription_id = $1', [`${s.store}:${s.originalId}`]);
      return this.orders.view((await t.one('select * from orders where id = $1', [o.id]))!);
    });
  }
  async storeNotice(s: StorePurchase) {
    await this.db.service(async (t) => {
      const l = await t.one('select l.*, u.email, a.name from licenses l join users u on u.id = l.user_id join agents a on a.id = l.agent_id where l.external_subscription_id = $1', [`${s.store}:${s.originalId}`]); if (!l) return;
      if (s.revoked) { const o = await t.one('select o.* from orders o join payments p on p.order_id = o.id where p.provider = $1 and p.external_id = $2', [s.store, s.externalId]); if (o && o.status === 'paid') { const pay = (await t.one('select id from payments where order_id = $1', [o.id]))!; const r = await t.insert('refunds', { payment_id: pay.id, order_id: o.id, user_id: o.user_id, supplier_id: o.supplier_id, reason: 'The store returned the money', kind: 'platform', amount_cents: o.total_cents, status: 'processing', fault: 'none', external_id: s.externalId, decided_by: s.store }); await this.finishRefund(t, r.id); } return; }
      if (await t.one('select 1 from payments where provider = $1 and external_id = $2', [s.store, s.externalId])) return;
      const n = await this.renewalPrice(t, l); const cents = n.cents; const order = await this.renewalOrder(t, { items: [{ l, ...n }], plan: null, alive: true, cents, period: l.period, end: l.period_end, user: l.user_id, org: l.org_id }); const channel = s.store === 'apple' ? 'app_store' as const : 'google_play' as const; const fee = channelFee(channel, cents);
      const p = await t.insert('payments', { order_id: order.id, user_id: l.user_id, provider: s.store, method: channel, external_id: s.externalId, charge_id: s.externalId, amount_cents: cents, fee_cents: fee, status: 'succeeded', idempotency_key: s.externalId, succeeded_at: this.clock.now() });
      await this.orders.markPaid(t, order, { channel, feeCents: fee, payment: { ...p, subscription: null }, storePaid: false });
    });
  }

  // ---- stablecoins with the backup partner ----
  async cryptoEvent(e: { id: string; type: string; invoice_id: string; received?: number; tx?: string; sender?: string; coin?: string; network?: string; rate?: number }) {
    await this.db.service(async (t) => {
      const fresh = await t.one("insert into payment_events (provider, external_id, type, body, fingerprint, processed_at, result) values ('crypto', $1, $2, $3, $4, app_now(), 'ok') on conflict do nothing returning id", [e.id, e.type, JSON.stringify(e), sha256(JSON.stringify(e))]); if (!fresh) return;
      const p = await t.one("select * from payments where provider = 'crypto' and external_id = $1 for no key update", [e.invoice_id]); if (!p) throw new Error('Unknown crypto invoice'); const c = (await t.one('select * from crypto_payments where payment_id = $1 for no key update', [p.id]))!;
      const set = (state: string, extra: Record<string, unknown> = {}) => t.update('crypto_payments', { payment_id: p.id }, { state, ...extra });
      if (e.type === 'payment.detected') { await set('found', { tx_hash: e.tx }); await t.q("update payments set status = 'checking' where id = $1 and status = 'pending'", [p.id]); return; }
      if (e.type === 'payment.confirming') { await set('confirming'); return; }
      if (e.type === 'payment.frozen') { await set('partner_check', { screening: 'held' }); return; }
      if (e.type === 'invoice.expired') { await set('expired'); await t.q("update payments set status = 'expired' where id = $1 and status in ('pending','checking')", [p.id]); return; }
      if (e.type !== 'payment.confirmed') return;
      if (e.coin && (e.coin !== c.coin || (e.network && e.network !== c.network))) { await set('wrong_network'); await t.insert('cases', { number: `CS-${(await t.one("select nextval('case_numbers') as n"))!.n}`, kind: 'support', user_id: p.user_id, order_id: p.order_id, subject: 'Transfer in a wrong coin or network', category: 'payment', due_at: this.clock.in(3 * DAY) }); return; }
      const got = Number(c.received_coin) + (e.received ?? 0); const need = Number(c.amount_coin); await set('confirmed', { received_coin: got, tx_hash: e.tx, sender: e.sender, screening: 'passed' });
      if (got < need) { await set('underpaid', { expires_at: this.clock.in(15 * 60_000) }); return; }
      if (c.expires_at < this.clock.now() && Math.abs((e.rate ?? 1) - Number(c.rate)) / Number(c.rate) > 0.01) { await set('late_returned'); t.onCommit(() => this.providers.crypto.refund({ invoiceId: e.invoice_id, usdCents: p.amount_cents, key: `late:${p.id}` }).then(() => {}).catch(() => {})); return; }
      if (got - need > need * 0.015) { await set('paid_over'); t.onCommit(() => this.providers.crypto.refund({ invoiceId: e.invoice_id, usdCents: Math.round((got - need) * 100), key: `over:${p.id}` }).then(() => {}).catch(() => {})); } else await set('paid');
      if (p.status === 'expired') await t.q("update payments set status = 'checking' where id = $1", [p.id]);
      const again = (await t.one('select * from payments where id = $1', [p.id]))!;
      await this.orders.succeed(t, again, { state: 'paid', amountCents: p.amount_cents, currency: 'usd', feeCents: channelFee('stablecoin', p.amount_cents), chargeId: e.tx ?? e.id, subscriptionId: null, payer: {} });
    });
  }

  document(inv: any, o: any): Buffer {
    const L: PdfLine[] = [{ text: 'Agentut', size: 20, bold: true, gap: 10 }, { text: inv.kind === 'credit_note' ? 'Credit note' : inv.kind === 'invoice' ? 'Invoice' : 'Receipt', size: 14, bold: true, gap: 28, right: inv.number }, { text: `Date: ${fmtDate(inv.issued_at)}`, right: o ? `Order ${o.number}` : undefined }, { text: 'Seller: Digital Demons LLC, Wyoming, USA', gap: 24 }, ...(inv.buyer ? [{ text: `Buyer: ${inv.buyer}` }] : []), ...(o?.vat_number ? [{ text: `Buyer VAT number: ${o.vat_number}` }] : []), ...(inv.purchase_order ? [{ text: `Purchase order: ${inv.purchase_order}` }] : []), { text: '', rule: true, gap: 20 }];
    for (const x of inv.lines) { L.push({ text: x.title, bold: true, right: usd(x.net_cents) }); if (x.supplier) L.push({ text: `Supplier: ${x.supplier}${x.period ? `, for one ${x.period}` : ''}${x.seats > 1 ? `, ${x.seats} seats` : ''}`, size: 9 }); if (x.discount_cents) L.push({ text: `Price ${usd(x.list_cents)}, discount ${usd(x.discount_cents)}`, size: 9 }); }
    L.push({ text: '', rule: true, gap: 20 }, { text: 'Subtotal', right: usd(inv.net_cents) }, { text: inv.tax_label ?? 'Tax', right: usd(inv.tax_cents) }, { text: 'Total, USD', right: usd(inv.total_cents), bold: true, size: 12 }, { text: inv.status === 'paid' ? `Paid ${fmtDate(inv.paid_at ?? inv.issued_at)}` : `Due ${fmtDate(inv.due_at)}`, gap: 24 }); if (o?.tax_kind === 'reverse_charge') L.push({ text: 'Reverse charge: VAT to be accounted for by the recipient' });
    L.push({ text: 'Questions: support@agentut.example', size: 9, gap: 40 }); return pdf(`${inv.number}`, L);
  }
}
export const storeProduct = (plan: { id: string }) => `agentut.sub.${plan.id.replace(/-/g, '').slice(0, 16)}`;

const rawBody = (r: Request): Buffer => (r as any).rawBody ?? Buffer.from(JSON.stringify(r.body ?? {}));
@Controller()
export class BillingController {
  constructor(private readonly billing: Billing, private readonly orders: Orders, private readonly providers: Providers, private readonly ledger: Ledger, private readonly db: Db, private readonly clock: Clock, private readonly plans: Plans) {}
  @Api({ m: 'POST', path: '/webhooks/stripe', access: 'webhook', raw: true, hidden: true, summary: 'Events from Stripe' })
  async stripe(@Req() r: Request) { const p = this.providers.main; const raw = rawBody(r); const e = p.verifyWebhook(raw, r.headers as any); await this.billing.ingest(p.id, e, raw); return { received: true }; }
  @Api({ m: 'POST', path: '/webhooks/crypto', access: 'webhook', raw: true, hidden: true, summary: 'Events from the stablecoin partner' })
  async crypto(@Req() r: Request) { await this.billing.cryptoEvent(this.providers.crypto.verify(rawBody(r), r.header('x-signature'))); return { received: true }; }
  @Api({ m: 'POST', path: '/webhooks/apple', access: 'webhook', hidden: true, summary: 'App Store server notifications', body: z.object({ signedPayload: z.string() }) })
  async apple(@In() i: any) { const inner = JSON.parse(Buffer.from(i.body.signedPayload.split('.')[1] ?? '', 'base64url').toString() || '{}')?.data?.signedTransactionInfo; if (!inner) throw bad('store_signature', 'The notification is not valid'); await this.billing.storeNotice(await verifyAppleTransaction(inner)); return { received: true }; }
  @Api({ m: 'POST', path: '/webhooks/google', access: 'webhook', hidden: true, summary: 'Google Play notifications', body: z.object({ message: z.object({ data: z.string() }) }) })
  async google(@In() i: any) { const d = JSON.parse(Buffer.from(i.body.message.data, 'base64').toString()); const n = d.subscriptionNotification; if (n) await this.billing.storeNotice(await verifyGooglePurchase(config.APPLE_BUNDLE_ID, n.purchaseToken)); return { received: true }; }
  @Api({ m: 'POST', path: '/v1/store/apple/verify', access: 'user', limit: 20, summary: 'Check an App Store purchase', body: z.strictObject({ signed_transaction: z.string().max(20_000), plan_id: uuid.optional() }) })
  async appleVerify(@C() ctx: Ctx, @In() i: any) { return this.billing.storePurchase(ctx, await verifyAppleTransaction(i.body.signed_transaction), i.body.plan_id); }
  @Api({ m: 'POST', path: '/v1/store/google/verify', access: 'user', limit: 20, summary: 'Check a Google Play purchase', body: z.strictObject({ purchase_token: z.string().max(2000), plan_id: uuid.optional() }) })
  async googleVerify(@C() ctx: Ctx, @In() i: any) { return this.billing.storePurchase(ctx, await verifyGooglePurchase(config.APPLE_BUNDLE_ID, i.body.purchase_token), i.body.plan_id); }

  @Api({ m: 'POST', path: '/v1/payments/:id/refund-requests', access: 'user', idempotent: true, summary: 'Ask for a refund', body: z.strictObject({ reason: z.enum(['did_not_work', 'not_as_described', 'bought_by_mistake', 'charged_twice', 'other']), detail: z.string().trim().max(2000).default(''), run_id: uuid.optional(), order_id: uuid.optional() }) })
  refund(@C() ctx: Ctx, @In() i: any) { return this.billing.requestRefund(ctx, i.params.id, i.body); }
  @Api({ m: 'POST', path: '/v1/orders/:id/withdraw', access: 'user', summary: 'Withdraw from the contract within 14 days, EU and UK', body: z.strictObject({ confirm: z.boolean().default(false) }) })
  withdraw(@C() ctx: Ctx, @In() i: any) { return this.billing.withdraw(ctx, i.params.id, i.body.confirm); }

  @Api({ m: 'GET', path: '/v1/subscriptions', access: 'user', summary: 'Subscriptions, prepaid runs and credits', query: z.object({ org_id: uuid.optional() }) })
  async subs(@C() ctx: Ctx, @In() i: any) {
    const org = i.query.org_id ?? null; if (org) needOrg(ctx, org, 'invoices', ['all', 'read']);
    return this.db.service(async (t) => {
      const rows = await t.q("select l.*, a.name, a.slug, a.icon, a.cover, s.name as supplier, p.name as plan_name, (o.country <> 'US' and o.status = 'paid' and o.org_id is null and o.vat_number is null and o.total_cents > 0 and o.paid_at > app_now() - interval '14 days') as withdrawal from licenses l join agents a on a.id = l.agent_id join suppliers s on s.id = l.supplier_id left join plans p on p.id = l.plan_id left join orders o on o.id = l.first_order_id where (($2::uuid is null and l.user_id = $1 and l.org_id is null) or l.org_id = $2) order by (l.status in ('active','trial','past_due','paused')) desc, l.created_at desc limit 200", [ctx.userId, org]);
      const u = (await t.one('select plan, plan_renews_at, month_limit_cents from users where id = $1', [ctx.userId]))!; const spent = (await t.one("select coalesce(sum(total_cents),0)::int as v from orders where user_id = $1 and org_id is null and status = 'paid' and paid_at >= date_trunc('month', app_now())", [ctx.userId]))!.v;
      const own = await this.plans.live(t, { user_id: ctx.userId, org_id: org }); const next = [...rows, ...(own ? [{ ...own, name: `Agentut ${this.plans.view(own)!.name}` }] : [])].filter((l) => ['active', 'past_due'].includes(l.status) && l.auto_renew && !l.cancel_at_period_end).sort((a, b) => a.period_end - b.period_end)[0];
      const method = await t.one("select method, payer from payments where user_id = $1 and status <> 'pending' and org_id is null order by created_at desc limit 1", [ctx.userId]);
      return { items: rows.map((l) => this.billing.licenseView(l)), credits: await this.ledger.creditBalance(ctx.userId, t), plan: { id: u.plan, renews_at: u.plan_renews_at }, subscription: this.plans.view(own), month_spent_cents: spent, month_limit_cents: u.month_limit_cents, next_charge: next ? { at: next.period_end, cents: next.price_cents + next.tax_cents, agent: next.name } : null, last_method: method?.method ?? null };
    });
  }
  @Api({ m: 'POST', path: '/v1/subscriptions/:id/cancel', access: 'user', summary: 'Cancel. Access stays until the end of the period', body: z.strictObject({ reason: z.string().max(300).optional() }) })
  async cancel(@C() ctx: Ctx, @In() i: any) { return await this.db.service(async (t) => { const s = await this.plans.own(ctx, i.params.id, t); return s && this.plans.cancel(t, ctx, s, i.body.reason); }) ?? this.billing.cancel(ctx, i.params.id, i.body.reason); }
  @Api({ m: 'POST', path: '/v1/subscriptions/:id/resume', access: 'user', summary: 'Undo a cancellation before the period ends' })
  async resume(@C() ctx: Ctx, @In() i: any) { return this.db.service(async (t) => { const s = await this.plans.own(ctx, i.params.id, t); if (s) return this.plans.resume(t, ctx, s); const l = await this.billing.license(ctx, i.params.id, t); if (!l.cancel_at_period_end || l.status !== 'active') throw conflict('closed', 'This subscription can’t be resumed'); if (l.agent_status !== 'selling') throw conflict('not_for_sale', 'This agent is no longer sold, so it can’t renew'); await t.q("update licenses set cancel_at_period_end = false, auto_renew = channel = 'card' where id = $1", [l.id]); await this.plans.follow(t, l); return { ok: true }; }); }
  @Api({ m: 'POST', path: '/v1/subscriptions/:id/card', access: 'user', limit: 10, summary: 'A page where the person puts another card' })
  card(@C() ctx: Ctx, @In() i: any) { return this.billing.cardPage(ctx, i.params.id); }
  @Api({ m: 'POST', path: '/v1/subscriptions/:id/pay', access: 'user', limit: 10, summary: 'Try the open payment again with the present card' })
  payNow(@C() ctx: Ctx, @In() i: any) { return this.billing.payNow(ctx, i.params.id); }
  @Api({ m: 'POST', path: '/v1/subscriptions/:id/plan', access: 'user', summary: 'Preview or apply another platform plan, period or number of people', body: z.strictObject({ plan: z.enum(['pro', 'team', 'business', 'supplier_pro']).optional(), seats: z.number().int().min(1).max(5000).optional(), period: z.enum(['month', 'year']).optional(), apply: z.boolean().default(false) }) })
  async plan(@C() ctx: Ctx, @In() i: any) { return this.db.service(async (t) => this.plans.change(t, first(await this.plans.own(ctx, i.params.id, t), 'This subscription'), i.body)); }
  @Api({ m: 'POST', path: '/v1/subscriptions/:id/change', access: 'user', summary: 'Preview or apply another plan or number of seats', body: z.strictObject({ plan_id: uuid.optional(), seats: z.number().int().min(1).max(5000).optional(), apply: z.boolean().default(false) }) })
  async change(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => {
      const l = await this.billing.license(ctx, i.params.id, t); if (!['active', 'trial'].includes(l.status)) throw conflict('closed', 'This subscription is not active');
      const p = first(await t.one('select * from plans where id = $1 and agent_id = $2 and active', [i.body.plan_id ?? l.plan_id, l.agent_id]), 'This plan'); const seats = i.body.seats ?? l.seats; const full = (l.period === 'year' ? p.price_year : p.price_month) * (p.model === 'per_seat' ? seats : 1);
      if (full > l.price_cents || l.status === 'trial') return { when: 'now' as const, pay_now_cents: l.status === 'trial' ? full : prorate(full - l.price_cents, l.period_start, l.period_end, this.clock.now()), then_cents: full, order: { kind: 'agent', plan_id: p.id, license_id: l.id, seats, org_id: l.org_id ?? undefined } };
      const used = (await t.one('select count(*)::int as n from license_seats where license_id = $1', [l.id]))!.n; if (p.model === 'per_seat' && seats < used) throw conflict('seats_in_use', `Free ${used - seats} seats first`);
      if (i.body.apply) { await t.q('update licenses set next_plan_id = $2, next_seats = $3 where id = $1', [l.id, p.id, seats]); await this.plans.follow(t, l); }
      return { when: 'next_period' as const, from: l.period_end, then_cents: full, pay_now_cents: 0, applied: i.body.apply };
    });
  }
  @Api({ m: 'POST', path: '/v1/me/spending-limit', access: 'user', summary: 'Monthly spending limit', body: z.strictObject({ month_limit_cents: z.number().int().min(100).max(10_000_000).nullable() }) })
  async limit(@C() ctx: Ctx, @In() i: any) { await this.db.s.q('update users set month_limit_cents = $2 where id = $1', [ctx.userId, i.body.month_limit_cents]); return { ok: true }; }
  @Api({ m: 'GET', path: '/v1/credits', access: 'user', summary: 'Credit balance and movements' })
  async credits(@C() ctx: Ctx) { return this.db.service(async (t) => ({ balance: await this.ledger.creditBalance(ctx.userId, t), movements: (await t.q("select x.at, x.kind, x.memo, l.account, (l.credit - l.debit) / 10000 as amount from ledger_lines l join ledger_tx x on x.id = l.tx_id where l.owner = $1 and l.account like 'credits.%' and l.account <> 'credits.reserved' order by x.id desc limit 100", [ctx.userId])).map((m) => ({ ...m, account: m.account.split('.')[1] })) })); }
  @Api({ m: 'GET', path: '/v1/invoices', access: 'user', summary: 'Receipts and invoices', query: z.object({ org_id: uuid.optional() }) })
  async invoices(@C() ctx: Ctx, @In() i: any) { if (i.query.org_id) needOrg(ctx, i.query.org_id, 'invoices', ['all', 'read']); return { items: await this.db.tenant(ctx, (t) => t.q('select id, number, kind, order_id, purchase_order, lines, net_cents, tax_cents, total_cents, tax_label, status, due_at, issued_at, paid_at from invoices where ($1::uuid is null and user_id = $2 and org_id is null) or org_id = $1 order by issued_at desc limit 300', [i.query.org_id ?? null, ctx.userId])) }; }
  @Api({ m: 'GET', path: '/v1/invoices/:id/pdf', access: 'user', summary: 'Download a receipt', params: idParams })
  async invoicePdf(@C() ctx: Ctx, @In() i: any, @Res() res: Response) {
    const buf = await this.db.service(async (t) => {
      const v = first(await t.one('select i.*, coalesce(o.name, u.name) as buyer from invoices i left join users u on u.id = i.user_id left join orgs o on o.id = i.org_id where i.id = $1', [i.params.id]), 'This document');
      const mine = v.org_id ? ctx.orgs.some((o) => o.id === v.org_id) && ['all', 'read'].includes(orgRight(ctx, v.org_id, 'invoices')) || v.user_id === ctx.userId : v.user_id === ctx.userId || (v.kind === 'commission' && ctx.suppliers.some((s) => s.id === v.supplier_id)); if (!mine) throw notFound('This document');
      return { v, b: this.billing.document(v, v.order_id ? await t.one('select * from orders where id = $1', [v.order_id]) : null) };
    });
    res.setHeader('content-type', 'application/pdf').setHeader('content-disposition', `attachment; filename="${buf.v.number}.pdf"`).send(buf.b);
  }

  // ---- built-in test payment page ----
  @Api({ m: 'GET', path: '/v1/sandbox-pay/:session', access: 'public', hidden: true, summary: 'Test payment page data' })
  async sandboxView(@In() i: any) { if (config.PAYMENT_MODE !== 'sandbox') throw notFound(); const c = first(await this.db.s.one('select c.*, o.title, o.number, o.id as order_id, o.tax_cents, o.period, s.name as supplier from sandbox_charges c left join payments p on p.id = c.payment_id left join orders o on o.id = p.order_id left join suppliers s on s.id = o.supplier_id where c.session_id = $1', [i.params.session]), 'This payment'); return { state: c.state, method: c.method, back: c.back, amount_cents: c.amount_cents, tax_cents: c.tax_cents, title: c.title, supplier: c.supplier, order_id: c.order_id, order_number: c.number, period: c.period }; }
  @Api({ m: 'POST', path: '/v1/sandbox-pay/:session', access: 'public', hidden: true, summary: 'Act on the test payment page', body: z.strictObject({ action: z.enum(['pay', 'decline', 'close', 'delay', 'confirm']), card: z.string().regex(/^\d{16}$/).default('4242424242424242') }) })
  async sandboxPay(@In() i: any) {
    if (config.PAYMENT_MODE !== 'sandbox') throw notFound(); const sid = i.params.session; const card = i.body.card; const declined = i.body.action === 'decline' || card === '4000000000000002';
    const next = i.body.action === 'close' ? 'open' : declined ? 'failed' : i.body.action === 'delay' ? 'processing' : 'paid';
    const c = await this.db.s.one("update sandbox_charges set state = $2, card = $3, charge_id = case when $2 in ('paid','processing') then coalesce(charge_id, $4) else charge_id end, paid_at = case when $2 = 'paid' then app_now() else null end where session_id = $1 and state in ('open','failed','processing') returning *", [sid, next, card, `ch_test_${sha256(sid).slice(0, 20)}`]);
    if (!c) throw conflict('closed', 'This test payment is already finished');
    const pays = c.method === 'setup' ? c.subscription : c.recurring ? `sub_test_${sid.slice(8, 24)}` : null; if (pays && next === 'paid') await this.db.s.q('insert into sandbox_cards (subscription, card) values ($1,$2) on conflict (subscription) do update set card = excluded.card', [pays, card]);
    if (next !== 'open' && c.method !== 'setup') { const e = this.providers.sandbox.event(next === 'failed' ? 'checkout.session.async_payment_failed' : 'checkout.session.completed', { id: sid }); await this.billing.ingest('sandbox', this.providers.sandbox.verifyWebhook(e.raw, { 'stripe-signature': e.signature }), e.raw); }
    return { state: next };
  }
}
export { addMonths, HOUR };
