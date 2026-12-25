import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import { allocate, bps, channelFee, COUNTRY_MAP, CRYPTO_LIMITS, fmtDate, hasWithdrawalRight, microsToCents, PLAN_MAP, planPrice, prorate, quoteTax, regionOf, usd, type Channel, type PlanId, type PriceModel, type TaxQuote } from '@agentut/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { Api, cursorOf, page, readCursor, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Bus } from '../core/bus.js';
import { Clock, DAY, MIN } from '../core/clock.js';
import { config } from '../core/config.js';
import { ipCountry } from '../core/country.js';
import { C, In, Req, type Ctx } from '../core/context.js';
import { fingerprint, sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { ApiError, bad, conflict, forbidden, notFound } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { addMonths, companyWorks, first, killReason, needOrg, orgOf, orgRight } from './common.js';
import { Fraud } from './fraud.js';
import { Hooks } from './hooks.js';
import { Ledger } from './ledger.js';
import { Plans } from './plans.js';
import { Providers, type State } from './providers.js';
import { Vat } from './tax.js';

export const orderBody = z.strictObject({
  kind: z.enum(['agent', 'bundle', 'credits', 'platform_plan']).default('agent'),
  plan_id: uuid.optional(), bundle: z.string().max(80).optional(), platform_plan: z.enum(['pro', 'team', 'business', 'supplier_pro']).optional(), credits_cents: z.number().int().min(500).max(100_000).optional(),
  license_id: uuid.optional(), runs_pack: z.boolean().default(false),
  /** The next period of a prepaid subscription, before the present one ends. */
  extend: z.boolean().default(false),
  period: z.enum(['month', 'year']).default('month'), months: z.union([z.literal(1), z.literal(3), z.literal(12)]).default(1), seats: z.number().int().min(1).max(5000).default(1),
  trial: z.boolean().default(false), promo_code: z.string().trim().toUpperCase().max(40).optional(), org_id: uuid.optional(), supplier_id: uuid.optional(),
  country: z.string().length(2).optional(), state: z.string().max(3).optional(), country_confirmed: z.boolean().default(false), vat_number: z.string().max(20).optional(), purchase_order: z.string().max(60).optional(),
  start_now: z.boolean().default(false),
  /** What the buyer saw. If it is not what the server counts, nothing is charged. */
  expected_total_cents: z.number().int().min(0).optional(),
});
export type OrderIn = z.infer<typeof orderBody>;
interface Item { agent: any; plan: any; list: number; net: number; seats: number }
export interface Quote { title: string; subtitle: string; model: PriceModel | 'credits' | 'platform_plan'; list_cents: number; discount_cents: number; discount_label: string | null; net_cents: number; tax_cents: number; tax_label: string; total_cents: number; tax_kind: TaxQuote['kind']; tax_rate_bps: number; period: 'month' | 'year' | null; months: number; seats: number; renews_at: string | null; renew_cents: number | null; renew_net_cents: number | null; country: string; state: string | null; region: string; withdrawal_right: boolean; vat: string | null; needs_payment: boolean; requires_run_credits: number | null; methods: { id: string; label: string; available: boolean; reason?: string }[]; usd_notice: string | null; items: { agent_id: string; name: string; net_cents: number; slug: string; icon: string; cover: string; cover_url: string | null; supplier: string; plan_id: string; plan: string; runs: number | null; overage_cents: number | null; trial_days: number }[] }

@Injectable()
export class Orders implements OnModuleInit {
  constructor(private readonly db: Db, private readonly ledger: Ledger, private readonly providers: Providers, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify, private readonly vat: Vat, private readonly fraud: Fraud, private readonly hooks: Hooks, private readonly bus: Bus, private readonly audit: Audit, private readonly plans: Plans) {}
  onModuleInit() {
    this.jobs.handle('payment.poll', (p) => this.poll(p.id));
    this.jobs.handle('order.vat', (p) => this.recheckVat(p.id));
    this.jobs.every('payments.orphans', 3600, () => this.orphans());
    this.jobs.every('orders.expire', 900, () => this.db.s.q("update orders set status = 'expired' where status = 'awaiting_payment' and created_at < app_now() - interval '1 day' and not exists (select 1 from payments p where p.order_id = orders.id and p.status = 'checking') and kind <> 'milestone'"));
  }

  // ---- price ----
  private async item(t: Tx, planId: string, ctx: Ctx, i: OrderIn, country: string, renewal = false): Promise<Item> {
    const plan = first(await t.one('select * from plans where id = $1 and active', [planId]), 'This plan');
    const agent = first(await t.one('select a.*, s.name as supplier_name, s.status as supplier_status, s.dispute_state, s.verification from agents a join suppliers s on s.id = a.supplier_id where a.id = $1', [plan.agent_id]), 'This agent');
    const price = i.period === 'year' ? plan.price_year ?? null : plan.price_month;
    if (!renewal) {
      if (agent.status !== 'selling' || agent.supplier_status !== 'active') throw conflict('not_for_sale', 'This agent is not for sale right now');
      if ((agent.private_org_id && agent.private_org_id !== i.org_id) || (agent.only_user_id && agent.only_user_id !== ctx.userId)) throw notFound('This agent');
      if (await killReason(t, { agent: agent.id, version: agent.live_version_id, supplier: agent.supplier_id })) throw conflict('stopped', 'This agent is stopped while we check it');
      if (!agent.sale_countries.includes(country)) throw conflict('country_closed', `This agent is not sold in ${COUNTRY_MAP.get(country)?.name ?? country} yet`);
      if (agent.eu_blocked && regionOf(country) === 'eu') throw conflict('country_closed', 'This agent is not sold in Europe yet');
      if (agent.dispute_state === 'stopped') throw conflict('not_for_sale', 'New sales of this supplier are paused');
      if (agent.resale && ctx.suppliers.some((s) => s.id === agent.supplier_id)) throw forbidden('You can’t buy your own agent. Use the test mode in the lab');
    }
    if (price === null || (i.period === 'year' && !['subscription', 'per_seat'].includes(plan.model))) throw bad('no_yearly', 'This plan has no yearly price');
    let one = price ?? 0;
    if (i.period === 'month' && !renewal) { const x = await t.one('select * from price_tests where plan_id = $1 and active', [plan.id]); if (x && parseInt(sha256(`${x.id}:${ctx.userId}`).slice(0, 2), 16) % 2) one = x.price_b; }
    const seats = plan.model === 'per_seat' ? i.seats : 1;
    const due = ['usage', 'per_result', 'free'].includes(plan.model) ? 0 : one * seats * (i.period === 'month' && plan.model !== 'run_pack' ? i.months : 1);
    return { agent, plan, list: due, net: due, seats };
  }
  private async promo(t: Tx, code: string, items: Item[]): Promise<{ row: any; cents: number }> {
    const p = await t.one('select * from promo_codes where code = $1 and active and expires_at > app_now() and used < max_uses for no key update', [code]);
    const it = p && items.find((x) => x.agent.supplier_id === p.supplier_id && (!p.agent_id || p.agent_id === x.agent.id));
    if (!it) throw bad('promo_invalid', 'This promo code doesn’t work for this order', { fields: { promo_code: 'This promo code doesn’t work for this order' } });
    const cents = Math.min(it.net, p.percent ? bps(it.net, p.percent * 100) : p.amount_cents); it.net -= cents;
    return { row: p, cents };
  }
  /** One place that counts the price. The app never sends one (PAY-3). */
  async price(t: Tx, ctx: Ctx, i: OrderIn, ipCountry: string | null = null): Promise<{ q: Quote; items: Item[]; promo: any | null; upgrade: any | null; vatState: string | null; org: any | null }> {
    const org = i.org_id ? first(await t.one("select * from orgs where id = $1 and status = 'active'", [orgOf(ctx, i.org_id).id]), 'This company') : null;
    const country = (i.country ?? org?.country ?? ctx.country).toUpperCase(); const state = i.state ?? org?.state ?? (await t.one('select state from users where id = $1', [ctx.userId]))?.state ?? null;
    const cn = await t.one('select * from countries where code = $1', [country]);
    if (!cn?.open_sales) throw conflict('country_closed', `Agentut is not selling in ${COUNTRY_MAP.get(country)?.name ?? 'this country'} yet`);
    if (ipCountry && COUNTRY_MAP.has(ipCountry) && ipCountry !== country && !i.country_confirmed) throw conflict('confirm_country', 'Your address and your location don’t match. Check the billing country', { country, location: ipCountry });
    let items: Item[] = []; let title = ''; let subtitle = ''; let model: Quote['model'] = 'subscription'; let label: string | null = null; let list = 0; let upgrade: any = null; let promo: any = null; let renew: number | null = null; let pay: number | null = null;
    if (i.kind === 'agent') {
      if (!i.plan_id) throw bad('invalid_input', 'Choose a plan');
      let it: Item;
      if (i.license_id) {
        const l = first(await t.one("select * from licenses where id = $1 and status in ('active','past_due','trial','paused')", [i.license_id]), 'This subscription');
        if (l.org_id ? l.org_id !== i.org_id : l.user_id !== ctx.userId) throw notFound('This subscription');
        it = await this.item(t, i.plan_id, ctx, { ...i, period: (l.period ?? i.period) as 'month' }, country, true);
        if (it.agent.id !== l.agent_id) throw notFound('This plan');
        if (l.status === 'past_due' || l.status === 'paused') throw conflict('past_due', 'Pay for the current period first. Change the card in Subscriptions');
        if (i.extend) {
          if (l.status !== 'active' || l.auto_renew || !l.period_end || l.plan_id !== i.plan_id || ['app_store', 'google_play'].includes(l.channel)) throw conflict('renews', 'This subscription renews by itself');
          upgrade = { license: l.id, type: 'renew', from: l.period_end }; renew = it.list; title = `${it.agent.name}: next period`;
        } else if (i.runs_pack) { const c = it.plan.price_month; it = { ...it, list: c, net: c }; upgrade = { license: l.id, type: 'runs', runs: it.plan.runs }; title = `${it.agent.name}: ${it.plan.runs} more runs`; }
        else {
          const full = it.list; const old = l.price_cents; if (full <= old) throw conflict('use_downgrade', 'A lower plan starts from the next period. Use Change plan');
          const span = l.period === 'year' ? 1 : Math.max(1, Math.round((l.period_end.getTime() - l.period_start.getTime()) / (30.44 * DAY))); const due = l.status === 'trial' ? full : Math.max(50, prorate((full - old) * span, l.period_start, l.period_end, this.clock.now()));
          it = { ...it, list: due, net: due }; upgrade = { license: l.id, type: 'plan', plan: it.plan.id, seats: it.seats, full, start: l.status === 'trial' || undefined }; renew = full;
        }
      } else { it = await this.item(t, i.plan_id, ctx, i, country); renew = ['subscription', 'per_seat'].includes(it.plan.model) ? it.list : null; }
      items = [it]; model = it.plan.model; title ||= it.agent.name; subtitle = `${it.plan.name}, by ${it.agent.supplier_name}`; list = it.list;
      if (org) await this.orgMayBuy(t, ctx, org, it);
      if (i.promo_code && !i.license_id) { promo = await this.promo(t, i.promo_code, items); label = `Promo code ${i.promo_code}`; }
    } else if (i.kind === 'bundle') {
      const b = first(await t.one('select * from bundles where slug = $1 and active', [i.bundle ?? '']), 'This set');
      for (const id of b.agent_ids) { const p = first(await t.one("select id from plans where agent_id = $1 and active and model = 'subscription' order by position, price_month limit 1", [id]), 'A plan of this set'); items.push(await this.item(t, p.id, ctx, { ...i, seats: 1 }, country)); }
      list = items.reduce((a, x) => a + x.list, 0); const total = list - bps(list, b.discount_bps);
      const parts = allocate(total, items.map((x) => Math.max(1, x.list))); items.forEach((x, n) => { x.net = parts[n]; }); renew = total;
      title = b.name; subtitle = `${items.length} agents`; if (b.discount_bps) label = `Set discount ${b.discount_bps / 100}%`;
      if (org) for (const it of items) await this.orgMayBuy(t, ctx, org, it);
    } else if (i.kind === 'credits') {
      if (!i.credits_cents) throw bad('invalid_input', 'Choose an amount');
      list = i.credits_cents; title = `${i.credits_cents.toLocaleString('en-US')} credits`; subtitle = 'Credits for runs, they can’t be withdrawn or transferred'; model = 'credits';
    } else {
      const id = i.platform_plan as PlanId | undefined; const p = id && PLAN_MAP.get(id); if (!p) throw bad('invalid_input', 'Choose a plan');
      if (p.audience === 'company') { if (!org) throw bad('invalid_input', 'Choose a company'); needOrg(ctx, org.id, 'invoices'); }
      if (p.audience === 'supplier' && !ctx.suppliers.some((s) => s.id === i.supplier_id && s.role === 'owner')) throw forbidden();
      const seats = p.audience === 'company' ? i.seats : 1; const full = planPrice(id, seats, i.period)!; const price = full - bps(full, org?.discount_bps ?? 0); const months = i.period === 'year' ? 1 : i.months; if (org?.discount_bps) label = `Agreed discount ${org.discount_bps / 100}%`;
      title = `Agentut ${p.name}`; subtitle = p.audience === 'company' ? `${i.seats} people` : 'Platform plan'; model = 'platform_plan'; list = full * months; pay = price * months; renew = pay;
      const live = await this.plans.live(t, { user_id: ctx.userId, org_id: org?.id, supplier_id: p.audience === 'supplier' ? i.supplier_id : null });
      if (live && live.status !== 'active') throw conflict('past_due', 'Pay for the current plan first. Change the card if it was declined');
      if (live && i.extend) { if (live.auto_renew || live.plan !== id || live.seats !== seats) throw conflict('renews', 'This plan renews by itself'); upgrade = { type: 'renew', subscription: live.id, from: live.period_end }; }
      else if (live) {
        if (live.plan === id && live.seats === seats && live.period === i.period) throw conflict('already_owned', `You already have Agentut ${p.name}`);
        if (live.period !== i.period || price <= live.price_cents) throw conflict('use_downgrade', 'This change starts from the next period. Use Change plan');
        list = pay = Math.max(50, prorate(price - live.price_cents, live.period_start, live.period_end, this.clock.now())); label = null; renew = price; upgrade = { type: 'platform', subscription: live.id, full: price, end: live.period_end };
      }
    }
    const net = items.length ? items.reduce((a, x) => a + x.net, 0) : pay ?? list;
    const business = !!org || !!i.vat_number; const number = i.vat_number ?? org?.vat_number ?? null; let vatState: string | null = null;
    if (number && regionOf(country) === 'eu') { const v = await this.vat.check(number, country); vatState = v.state; if (v.state === 'invalid') throw bad('vat_invalid', 'This VAT number is not valid', { fields: { vat_number: 'This VAT number is not in the official register' } }); }
    const tax = quoteTax({ netCents: net, country, state, business, vatValid: vatState === 'valid' });
    const recurring = model === 'subscription' || model === 'per_seat' || model === 'platform_plan'; const renewsAt = recurring && !(upgrade?.type === 'runs') ? (upgrade && !upgrade.start && upgrade.type !== 'renew' ? upgrade.end ?? (await t.one('select period_end from licenses where id = $1', [upgrade.license]))!.period_end : addMonths(upgrade?.from ?? this.clock.now(), i.period === 'year' ? 12 : i.months)) : null;
    const taxed = (c: number) => quoteTax({ netCents: c, country, state, business, vatValid: vatState === 'valid' }).totalCents;
    const q: Quote = {
      title, subtitle, model, list_cents: list, discount_cents: list - net, discount_label: label, net_cents: net, tax_cents: tax.taxCents, tax_label: tax.label, total_cents: tax.totalCents, tax_kind: tax.kind, tax_rate_bps: tax.rateBps,
      period: recurring ? i.period : null, months: i.months, seats: items[0]?.seats ?? i.seats, renews_at: renewsAt?.toISOString() ?? null, renew_cents: renew === null ? null : taxed(renew), renew_net_cents: renew, country, state, region: regionOf(country), withdrawal_right: !business && hasWithdrawalRight(country), vat: number, needs_payment: tax.totalCents > 0,
      requires_run_credits: model === 'usage' || model === 'per_result' ? items[0].plan.price_month : null, methods: await this.methods(t, ctx, tax.totalCents, cn, !!org, items[0]?.agent ?? null, i),
      usd_notice: country === 'US' ? null : 'Charged in USD. Your bank may convert the amount and add a fee', items: items.map((x) => ({ agent_id: x.agent.id, name: x.agent.name, net_cents: x.net, slug: x.agent.slug, icon: x.agent.icon, cover: x.agent.cover, cover_url: x.agent.cover_url, supplier: x.agent.supplier_name, plan_id: x.plan.id, plan: x.plan.name, runs: x.plan.runs, overage_cents: x.plan.overage_credits ?? null, trial_days: x.plan.trial_days ?? 0 })),
    };
    return { q, items, promo: promo?.row ?? null, upgrade, vatState, org };
  }
  private async orgMayBuy(t: Tx, ctx: Ctx, org: any, it: Item) {
    if (!companyWorks(org, this.clock.now())) throw new ApiError(402, 'company_plan', 'The plan of your company has ended. The owner can choose a plan in Billing');
    const level = orgRight(ctx, org.id, 'buy');
    if (level === 'request' || level === 'none') throw new ApiError(403, 'request_needed', 'Ask your company for this agent. A manager will decide', { agent_id: it.agent.id });
    const p = await t.one('select * from org_agent_policy where org_id = $1 and agent_id = $2', [org.id, it.agent.id]);
    if (p?.state === 'blocked') throw forbidden('Your company does not allow this agent');
    const chain = (await t.q("select * from org_rules where org_id = $1 and subject = 'purchase' and active", [org.id])).find((r) => (r.min_cents === null || it.net >= r.min_cents) && (!r.risk || r.risk === it.agent.risk));
    const mine = orgOf(ctx, org.id).role;
    if (chain && mine !== 'owner' && !(chain.chain.length === 1 && chain.chain[0] === mine)) throw new ApiError(403, 'request_needed', `Your company asks for an approval here (${chain.name})`, { agent_id: it.agent.id });
    if (level === 'within_limit') {
      const me = await t.one('select m.*, d.month_limit_cents as dep_limit from org_members m left join departments d on d.id = m.department_id where m.org_id = $1 and m.user_id = $2', [org.id, ctx.userId]);
      const spent = (await t.one("select coalesce(sum(total_cents),0)::int as v from orders where org_id = $1 and user_id = $2 and status = 'paid' and paid_at >= date_trunc('month', app_now())", [org.id, ctx.userId]))!.v;
      const cap = Math.min(me?.month_limit_cents ?? Infinity, me?.dep_limit ?? Infinity);
      if (spent + it.net > cap) throw new ApiError(403, 'request_needed', `This is over your monthly limit of ${usd(cap)}`, { agent_id: it.agent.id });
    }
    if (org.month_budget_cents !== null) { const spent = (await t.one("select coalesce(sum(total_cents),0)::int as v from orders where org_id = $1 and status = 'paid' and paid_at >= date_trunc('month', app_now())", [org.id]))!.v; if (spent + it.net > org.month_budget_cents) throw conflict('limit_reached', 'This purchase is over the company budget for this month'); }
  }
  private async methods(t: Tx, ctx: Ctx, total: number, cn: any, org: boolean, agent: any, i: OrderIn): Promise<Quote['methods']> {
    const out: Quote['methods'] = [{ id: 'card', label: 'Card, Apple Pay or Google Pay', available: true }];
    if (org) out.push({ id: 'invoice', label: 'Bank transfer by invoice', available: total >= 10_000, reason: total >= 10_000 ? undefined : 'From $100' });
    const flag = await t.one("select * from feature_flags where key = 'crypto_checkout'");
    const mine = flag?.enabled && (flag.percent >= 100 || parseInt(sha256(ctx.userId).slice(0, 4), 16) % 100 < flag.percent || !!(await t.one('select 1 from staff where user_id = $1 and active', [ctx.userId])));
    // Closed countries never see this way to pay (EU-9).
    if (config.CRYPTO_ENABLED && mine && cn.open_crypto && ctx.platform !== 'ios' && ctx.platform !== 'android' && (!i.license_id || i.extend)) {
      const u = (await t.one("select created_at > app_now() - interval '7 days' as fresh, (select coalesce(sum(amount_cents),0)::int from payments where user_id = $1 and method = 'stablecoin' and status = 'succeeded' and created_at > app_now() - interval '30 days') as month from users where id = $1", [ctx.userId]))!;
      const max = org ? Infinity : Math.min(u.fresh ? CRYPTO_LIMITS.newAccount : CRYPTO_LIMITS.perOrder, CRYPTO_LIMITS.perMonth - u.month);
      out.push({ id: 'stablecoin', label: 'Stablecoins (USDC)', available: total <= max, reason: total <= max ? undefined : `Up to ${usd(Math.max(0, max))} right now` });
    }
    return out;
  }

  // ---- order ----
  async create(ctx: Ctx, i: OrderIn, req: { ip: string; ipCountry: string | null }) {
    const r = await this.db.service(async (t) => {
      const { q, items, promo, upgrade, vatState, org } = await this.price(t, ctx, i, req.ipCountry);
      if (i.expected_total_cents !== undefined && i.expected_total_cents !== q.total_cents) throw conflict('price_changed', `The price is now ${usd(q.total_cents)}. Check the order and confirm again`, { total_cents: q.total_cents });
      const it = i.kind === 'agent' ? items[0] : null;
      if (it && !upgrade) {
        const have = await t.one("select id from licenses where agent_id = $1 and status in ('trial','active','past_due') and ((org_id is null and user_id = $2 and $3::uuid is null) or org_id = $3)", [it.agent.id, ctx.userId, i.org_id ?? null]);
        if (have) throw conflict('already_owned', org ? 'Your company already has this agent' : 'You already have this agent', { license_id: have.id });
      }
      if (i.trial) {
        if (!it || !it.plan.trial_days) throw bad('no_trial', 'This plan has no free trial');
        const used = await t.one("select 1 from trials x where x.agent_id = $1 and (x.user_id = $2 or x.user_id in (select case when l.a = $2 then l.b else l.a end from account_links l where l.a = $2 or l.b = $2) or x.payment_fingerprint in (select payer->>'fingerprint' from payments where user_id = $2)) limit 1", [it.agent.id, ctx.userId]);
        if (used) throw conflict('trial_used', 'You already tried this agent');
      }
      if (q.withdrawal_right && q.needs_payment && !i.start_now && !i.trial) throw bad('start_now_required', 'Agree to start now, or the agent can begin only after 14 days', { fields: { start_now: 'Needed to start before the 14 days end' } });
      const free = i.trial || !q.needs_payment; const v = i.trial ? { ...q, list_cents: 0, discount_cents: 0, net_cents: 0, tax_cents: 0, total_cents: 0 } : q;
      const o = await t.insert('orders', {
        number: `AG-${(await t.one("select nextval('order_numbers') as n"))!.n}`, user_id: ctx.userId, org_id: i.org_id, supplier_id: it?.agent.supplier_id, agent_id: it?.agent.id, plan_id: it?.plan.id, kind: upgrade?.type === 'runs' ? 'overage' : i.kind, title: v.title, period: v.period, months: v.months, seats: v.seats,
        list_cents: v.list_cents, discount_cents: v.discount_cents, promo_code: promo?.code, net_cents: v.net_cents, tax_cents: v.tax_cents, total_cents: v.total_cents, tax_kind: v.tax_kind, tax_rate_bps: v.tax_rate_bps, country: v.country, state: v.state,
        evidence: { billing_country: v.country, ip_country: req.ipCountry, ip_hash: sha256(req.ip).slice(0, 16), user_agent_platform: ctx.platform, terms_accepted_at: this.clock.now() }, vat_number: q.vat ? this.vat.clean(q.vat) : null, vat_status: vatState, start_now_consent: i.start_now,
        status: vatState === 'unavailable' ? 'vat_check' : 'awaiting_payment', license_id: upgrade?.license, meta: { upgrade, trial: i.trial || undefined, tax_label: v.tax_label, renew_cents: q.renew_cents, renew_net_cents: q.renew_net_cents, subscription: upgrade?.type === 'renew' ? upgrade.subscription : undefined, items: i.kind === 'bundle' ? items.map((x) => ({ plan: x.plan.id, agent: x.agent.id, supplier: x.agent.supplier_id, list: x.list, net: x.net })) : undefined, platform_plan: i.platform_plan, supplier_id: i.supplier_id, purchase_order: i.purchase_order },
      });
      if (promo) await t.q('update promo_codes set used = used + 1 where id = $1', [promo.id]);
      if (!free && await this.fraud.order(t, o, ctx, req.ipCountry)) { await t.q('update orders set manual_check = true where id = $1', [o.id]); o.manual_check = true; }
      if (o.status === 'vat_check') await this.jobs.add('order.vat', { id: o.id }, { tx: t, runAt: this.clock.in(5 * MIN), max: 20 });
      await t.insert('analytics_events', { event: 'checkout_start', user_id: ctx.userId, agent_id: it?.agent.id }, '');
      if (free && o.status !== 'vat_check') { await this.markPaid(t, o, { channel: 'credits', feeCents: 0, payment: null }); }
      return (await t.one('select * from orders where id = $1', [o.id]))!;
    });
    return this.view(r);
  }
  view(o: any) { return { id: o.id, number: o.number, kind: o.kind, title: o.title, status: o.status, org_id: o.org_id, agent_id: o.agent_id, supplier_id: o.supplier_id, plan_id: o.plan_id, license_id: o.license_id, period: o.period, seats: o.seats, list_cents: o.list_cents, discount_cents: o.discount_cents, net_cents: o.net_cents, tax_cents: o.tax_cents, total_cents: o.total_cents, tax_kind: o.tax_kind, tax_label: o.meta?.tax_label ?? null, renew_cents: o.meta?.renew_cents ?? null, currency: 'USD', country: o.country, vat_number: o.vat_number, manual_check: o.manual_check, created_at: o.created_at, paid_at: o.paid_at }; }
  private async recheckVat(id: string) {
    const o = await this.db.s.one("select * from orders where id = $1 and status = 'vat_check'", [id]); if (!o) return;
    const v = await this.vat.check(o.vat_number, o.country); if (v.state === 'unavailable') throw new Error('The VAT register does not answer');
    const tax = quoteTax({ netCents: o.net_cents, country: o.country, state: o.state, business: true, vatValid: v.state === 'valid' });
    await this.db.service(async (t) => { await t.q("update orders set status = 'awaiting_payment', vat_status = $2, tax_cents = $3, total_cents = $4, tax_kind = $5, tax_rate_bps = $6, meta = meta || jsonb_build_object('tax_label', $7::text) where id = $1", [id, v.state, tax.taxCents, tax.totalCents, tax.kind, tax.rateBps, tax.label]); await this.notify.user(o.user_id, 'case.update', { title: v.state === 'valid' ? 'Your VAT number is confirmed' : 'Your VAT number is not valid', body: `Order ${o.number} is ready to pay`, link: `/orders/${o.id}` }, t); });
  }

  // ---- payment ----
  async own(ctx: Ctx, id: string, t: Tx): Promise<any> {
    const o = await t.one('select * from orders where id = $1', [id]);
    if (!o || (o.org_id ? !ctx.orgs.some((x) => x.id === o.org_id) : o.user_id !== ctx.userId)) throw notFound('This order');
    if (o.org_id && o.user_id !== ctx.userId) { const l = orgRight(ctx, o.org_id, 'invoices'); if (l !== 'all' && l !== 'read' && orgRight(ctx, o.org_id, 'buy') !== 'all') throw notFound('This order'); }
    return o;
  }
  /** Twice the same button or a lost connection gives the same payment (PAY-1). */
  async checkout(ctx: Ctx, orderId: string, method: 'card' | 'stablecoin' | 'invoice', key: string, network?: string) {
    const { o, p } = await this.db.service(async (t) => {
      const o = await this.own(ctx, orderId, t); await t.q('select 1 from orders where id = $1 for no key update', [o.id]);
      if (o.status === 'paid') throw conflict('already_paid', 'This order is already paid');
      if (o.status === 'vat_check') throw conflict('vat_check', 'We are still checking the VAT number');
      if (o.status !== 'awaiting_payment' && o.status !== 'failed') throw conflict('order_closed', 'This order is closed. Start again from the agent page');
      if (method !== 'card') { const cn = await t.one('select * from countries where code = $1', [o.country]); const m = (await this.methods(t, ctx, o.total_cents, cn, !!o.org_id, null, { license_id: o.meta?.upgrade?.license, extend: o.meta?.upgrade?.type === 'renew' } as OrderIn)).find((x) => x.id === method); if (!m?.available) throw conflict('method_unavailable', m?.reason ?? 'This way to pay is not available. Use a card'); if (method === 'stablecoin' && !this.providers.crypto.enabled && this.providers.main.id === 'sandbox' && process.env.CRYPTO_DOWN) throw conflict('method_unavailable', 'Stablecoins are not available right now. Use a card'); }
      const open = await t.one("select * from payments where order_id = $1 and method = $2 and status in ('pending','checking') and (expires_at is null or expires_at > app_now())", [o.id, method]);
      const provider = method === 'stablecoin' && this.providers.crypto.enabled ? 'crypto' : this.providers.main.id;
      const p = open ?? await t.insert('payments', { order_id: o.id, user_id: o.user_id, org_id: o.org_id, provider, method, amount_cents: o.total_cents, idempotency_key: key });
      if (o.status === 'failed') await t.q("update orders set status = 'awaiting_payment' where id = $1", [o.id]);
      return { o, p };
    });
    if (p.checkout_url) return this.payView(p, o);
    if (p.provider === 'crypto') {
      const inv = await this.providers.crypto.createInvoice({ paymentId: p.id, usdCents: p.amount_cents, coin: 'USDC', network: network ?? 'base' });
      await this.db.service(async (t) => { await t.q('update payments set external_id = $2, checkout_url = $3, expires_at = $4 where id = $1', [p.id, inv.id, inv.pageUrl ?? `${config.WEB_URL}/orders/${o.id}/crypto`, inv.expiresAt]); await t.q('insert into crypto_payments (payment_id, network, amount_coin, address, expires_at) values ($1,$2,$3,$4,$5) on conflict do nothing', [p.id, network ?? 'base', inv.amountCoin, inv.address, inv.expiresAt]); });
      return this.payView((await this.db.s.one('select * from payments where id = $1', [p.id]))!, o);
    }
    const sup = o.supplier_id ? (await this.db.s.one('select name from suppliers where id = $1', [o.supplier_id]))!.name : null;
    const c = await this.providers.byId(p.provider).create({ paymentId: p.id, orderNumber: o.number, title: o.title, supplier: sup, totalCents: o.total_cents, taxCents: o.tax_cents, method, recurring: ['agent', 'platform_plan', 'bundle'].includes(o.kind) && o.period && (o.period === 'year' || o.months === 1) && (!o.meta?.upgrade || o.meta.upgrade.start) ? o.period : null, email: ctx.email, idempotencyKey: `pay:${p.id}`, successUrl: `${config.WEB_URL}/orders/${o.id}?paid=1`, cancelUrl: `${config.WEB_URL}/checkout?order=${o.id}` });
    const saved = await this.db.s.one('update payments set external_id = $2, checkout_url = $3, expires_at = $4 where id = $1 returning *', [p.id, c.externalId, c.url, c.expiresAt]);
    // If the signed event is lost, we ask the provider ourselves.
    await this.jobs.add('payment.poll', { id: p.id }, { runAt: this.clock.in(MIN), dedupe: p.id, max: 12 });
    return this.payView(saved, o);
  }
  payView(p: any, o: any) { return { id: p.id, order_id: o.id, order_number: o.number, method: p.method, status: p.status, amount_cents: p.amount_cents, checkout_url: ['pending', 'checking'].includes(p.status) ? p.checkout_url : null, failure: p.failure, created_at: p.created_at, succeeded_at: p.succeeded_at }; }
  private async poll(id: string) {
    const p = await this.db.s.one("select * from payments where id = $1 and status in ('pending','checking')", [id]);
    if (!p?.external_id || p.provider === 'crypto') return;
    const st = await this.settle(p.provider, p.external_id);
    if (st === 'open' || st === 'processing') throw new Error('Payment is not finished yet');
  }
  /** Asks the provider, never trusts the order of events (PAY-2, PAY-4). */
  async settle(provider: string, externalId: string): Promise<State['state']> {
    const s = await this.providers.byId(provider).status(externalId);
    await this.db.service(async (t) => {
      const p = await t.one('select * from payments where provider = $1 and external_id = $2 for no key update', [provider, externalId]);
      if (!p) return;
      if (s.state === 'paid') return this.succeed(t, p, s);
      if (['succeeded', 'refunded', 'partially_refunded', 'disputed'].includes(p.status)) return;
      if (s.state === 'processing') { await t.q("update payments set status = 'checking' where id = $1", [p.id]); await t.q("update orders set status = 'checking' where id = $1 and status = 'awaiting_payment'", [p.order_id]); }
      else if (s.state === 'failed' || s.state === 'expired') { await t.q('update payments set status = $2, failure = $3 where id = $1', [p.id, s.state, s.state === 'failed' ? 'Your bank declined the payment' : 'The payment page has expired']); await t.q("update orders set status = 'failed' where id = $1 and status in ('awaiting_payment','checking')", [p.order_id]); }
      else return;
      t.onCommit(() => this.bus.publish(`user:${p.user_id}`, { kind: 'order', id: p.order_id }));
    });
    return s.state;
  }
  async succeed(t: Tx, p: any, s: State) {
    if (['succeeded', 'refunded', 'partially_refunded', 'disputed'].includes(p.status)) return;
    const o = (await t.one('select * from orders where id = $1 for no key update', [p.order_id]))!;
    if (s.amountCents !== p.amount_cents || s.currency !== 'usd') { await this.audit.security('payment_amount_mismatch', 'high', { user: p.user_id, details: { payment: p.id, expected: p.amount_cents, got: s.amountCents }, action: 'access not opened' }, t); return; }
    await t.q("update payments set status = 'succeeded', fee_cents = $2, charge_id = $3, payer = $4, succeeded_at = app_now() where id = $1", [p.id, s.feeCents, s.chargeId, JSON.stringify(s.payer)]);
    if (o.status === 'paid') { await this.jobs.add('payment.duplicate', { id: p.id }, { tx: t }); return; }
    const ch: Channel = p.method === 'stablecoin' ? 'stablecoin' : p.method === 'invoice' ? 'invoice' : 'card';
    await t.q("update orders set evidence = evidence || jsonb_build_object('card_country', $2::text) where id = $1", [o.id, s.payer.country ?? null]);
    await this.markPaid(t, o, { channel: ch, feeCents: s.feeCents, payment: { ...p, charge_id: s.chargeId, subscription: s.subscriptionId, fingerprint: s.payer.fingerprint } });
  }

  /** Ledger, licence, receipt and notices are written together or not at all. */
  async markPaid(t: Tx, o: any, p: { channel: Channel; feeCents: number; payment: any | null; storePaid?: boolean }) {
    await t.q("update orders set status = 'paid', paid_at = app_now(), channel = $2 where id = $1", [o.id, o.total_cents === 0 ? 'free' : p.channel]);
    let licenseId: string | null = null;
    if (o.kind === 'agent') licenseId = await this.applyAgent(t, o, p);
    else if (o.kind === 'overage') { licenseId = o.license_id; const u = o.meta.upgrade; await t.q('update licenses set extra_runs = extra_runs + $2 where id = $1', [o.license_id, u.runs]); await this.sale(t, o, p, u.runs, null); }
    else if (o.kind === 'bundle') {
      const fees = allocate(p.feeCents, o.meta.items.map((x: any) => Math.max(1, x.net))); const taxes = allocate(o.tax_cents, o.meta.items.map((x: any) => Math.max(1, x.net)));
      for (const [n, x] of o.meta.items.entries()) {
        const a = (await t.one('select name from agents where id = $1', [x.agent]))!;
        const c = await t.insert('orders', { number: `${o.number}-${n + 1}`, user_id: o.user_id, org_id: o.org_id, supplier_id: x.supplier, agent_id: x.agent, plan_id: x.plan, parent_id: o.id, kind: 'agent', title: a.name, period: o.period, months: o.months, list_cents: x.list, discount_cents: x.list - x.net, net_cents: x.net, tax_cents: taxes[n], total_cents: x.net + taxes[n], tax_kind: o.tax_kind, tax_rate_bps: o.tax_rate_bps, country: o.country, state: o.state, evidence: o.evidence, start_now_consent: o.start_now_consent, status: 'paid', paid_at: this.clock.now(), channel: p.channel, ...(x.license ? { license_id: x.license, seats: x.seats } : {}), meta: { tax_label: o.meta.tax_label } });
        const lic = await this.applyAgent(t, c, { ...p, feeCents: fees[n] }); await t.q('update orders set license_id = $2 where id = $1', [c.id, lic]); if (p.payment?.subscription) await t.q('update licenses set external_subscription_id = $2 where id = $1', [lic, p.payment.subscription]);
      }
    } else if (o.kind === 'credits') await this.ledger.post(t, { kind: 'credits_sale', ref: ['order', o.id], order: o.id, dedupe: `sale:${o.id}`, lines: [{ account: 'cash.stripe', debit: o.total_cents - p.feeCents }, { account: 'expense.channel_fee', debit: p.feeCents }, { account: 'credits.bought', owner: o.org_id ?? o.user_id, credit: o.net_cents }, { account: 'tax.payable', credit: o.tax_cents }] });
    else if (o.kind === 'platform_plan') { await this.ledger.post(t, { kind: 'platform_plan', ref: ['order', o.id], order: o.id, dedupe: `sale:${o.id}`, lines: [{ account: 'cash.stripe', debit: o.total_cents - p.feeCents }, { account: 'expense.channel_fee', debit: p.feeCents }, { account: 'income.platform_plans', credit: o.net_cents }, { account: 'tax.payable', credit: o.tax_cents }] }); const s = await this.plans.paid(t, o, { channel: p.channel, subscription: p.payment?.subscription }); if (o.meta.upgrade) await this.plans.follow(t, s); }
    else if (o.kind === 'milestone') await this.milestonePaid(t, o, p);
    if (licenseId) await t.q('update orders set license_id = $2 where id = $1', [o.id, licenseId]);
    if (o.total_cents > 0) await this.receipt(t, o, p.payment);
    if (licenseId && p.payment?.subscription) await t.q('update licenses set external_subscription_id = $2 where id = $1', [licenseId, p.payment.subscription]);
    // After a promo code, a change of the plan or a price that is not the first one the bank has to know the next sum.
    if (licenseId && (o.meta?.upgrade || (o.meta?.renew_cents && o.meta.renew_cents !== o.total_cents))) { const x = (await t.one('select external_subscription_id from licenses where id = $1', [licenseId]))!; await this.plans.follow(t, x); }
    if (p.payment) { if (o.agent_id && p.payment.fingerprint) await t.q('update trials set payment_fingerprint = $3 where agent_id = $1 and user_id = $2 and payment_fingerprint is null and not exists (select 1 from trials x where x.agent_id = $1 and x.payment_fingerprint = $3)', [o.agent_id, o.user_id, p.payment.fingerprint]); }
    await t.insert('analytics_events', { event: 'purchase', user_id: o.user_id, agent_id: o.agent_id, props: { kind: o.kind } }, '');
    await this.referral(t, o);
    await this.notify.user(o.user_id, 'receipt', { title: o.total_cents ? `Receipt for ${o.title}` : `${o.title} is ready`, body: o.total_cents ? `Paid ${usd(o.total_cents)} to Digital Demons LLC. Order ${o.number}.${o.meta?.renew_cents && o.period ? ` Renews at ${usd(o.meta.renew_cents)} per ${o.period}. Cancel any time in Subscriptions.` : ''}` : `Order ${o.number}`, link: `/orders/${o.id}`, dedupe: `receipt:${o.id}` }, t);
    t.onCommit(() => this.bus.publish(`user:${o.user_id}`, { kind: 'order', id: o.id }));
  }
  private async sale(t: Tx, o: any, p: { channel: Channel; feeCents: number; payment: any | null; storePaid?: boolean }, runs: number, periodEnd: Date | null) {
    if (!o.total_cents) return;
    const a = (await t.one('select avg_cost_micros, supplier_id, name from agents where id = $1', [o.agent_id]))!;
    const s = await this.ledger.postSale(t, o, { channel: p.channel, feeCents: p.feeCents, paymentId: p.payment?.id, runReserveCents: microsToCents(a.avg_cost_micros * runs), periodEnd, frozen: o.manual_check, storePaid: p.storePaid });
    const owner = await t.one("select user_id from supplier_members where supplier_id = $1 and role = 'owner'", [a.supplier_id]);
    if (owner && s) await this.notify.user(owner.user_id, 'sale', { title: `New sale of ${a.name}`, body: `You get ${usd(s.split.supplier)} after the hold`, link: '/supplier/wallet', dedupe: `sale:${o.id}` }, t);
    await this.hooks.emit({ supplier: a.supplier_id }, 'order.paid', { order: o.number, agent_id: o.agent_id, net_cents: o.net_cents, supplier_cents: s?.split.supplier ?? 0, currency: 'USD' }, t);
    await t.q('update agents set sales_30d = (select count(*) from sale_holds where agent_id = $1 and created_at > app_now() - interval $$30 days$$) where id = $1', [o.agent_id]);
  }
  private async applyAgent(t: Tx, o: any, p: { channel: Channel; feeCents: number; payment: any | null; storePaid?: boolean }): Promise<string> {
    const plan = (await t.one('select * from plans where id = $1', [o.plan_id]))!; const now = this.clock.now(); const up = o.meta?.upgrade;
    if (up?.type === 'plan') {
      const runs = plan.runs * up.seats; const l = (await t.one("update licenses set plan_id = $2, model = $3, seats = $4, price_cents = $5, runs_limit = $6, status = 'active', next_plan_id = null, next_seats = null, cancel_at_period_end = false, period_start = case when status = 'trial' then app_now() else period_start end, period_end = case when status = 'trial' then $7 else period_end end, period = coalesce(period, $9), auto_renew = case when status = 'trial' then $10 else auto_renew end, channel = case when status = 'trial' then $11 else channel end, last_order_id = $8, tax_cents = $12 where id = $1 returning *", [up.license, plan.id, plan.model, up.seats, up.full, runs, addMonths(now, o.period === 'year' ? 12 : 1), o.id, o.period, p.channel === 'card' && ['subscription', 'per_seat'].includes(plan.model), p.channel, Math.round((up.full * o.tax_rate_bps) / 10_000)]))!;
      await this.sale(t, o, p, Math.max(0, runs - l.runs_used), l.period_end); return l.id;
    }
    const each = o.meta?.renew_net_cents && !o.license_id ? Math.round(o.meta.renew_net_cents / (o.period === 'year' ? 1 : o.months)) : o.period !== 'year' && o.months > 1 ? Math.round(o.net_cents / o.months) : o.net_cents; // the price of one period, without the promo code of the first one
    const months = plan.model === 'run_pack' ? 12 : o.period === 'year' ? 12 : o.months; const runs = plan.runs * (plan.model === 'per_seat' ? o.seats : 1);
    if (o.license_id) { // renewal
      const l = (await t.one('select * from licenses where id = $1 for no key update', [o.license_id]))!; const from = l.period_end && l.period_end > new Date(now.getTime() - 40 * DAY) ? l.period_end : now; const end = addMonths(from, months);
      await t.q("update licenses set status = 'active', plan_id = $2, seats = $3, price_cents = $4, runs_limit = $5, runs_used = 0, period_start = $6, period_end = $7, runs_reset_at = $8, next_plan_id = null, next_seats = null, dunning_step = 0, past_due_since = null, last_order_id = $9, tax_cents = $10 where id = $1", [l.id, plan.id, o.seats, each, runs, from, end, months > 1 ? addMonths(from, 1) : null, o.id, Math.round((each * o.tax_rate_bps) / 10_000)]);
      await t.q("update schedules set status = 'active', pause_reason = null where installation_id in (select id from installations where license_id = $1) and pause_reason = 'payment'", [l.id]);
      await t.q("update installations set status = 'active', status_reason = null where license_id = $1 and status_reason = 'payment'", [l.id]);
      await this.sale(t, o, p, runs * (plan.model === 'run_pack' ? 1 : months), end);
      await t.insert('analytics_events', { event: 'renewal', user_id: o.user_id, agent_id: o.agent_id }, ''); return l.id;
    }
    const trial = !!o.meta?.trial; const endless = ['usage', 'per_result', 'free'].includes(plan.model); const end = trial ? this.clock.in(plan.trial_days * DAY) : endless ? null : addMonths(now, months);
    const l = await t.insert('licenses', { user_id: o.user_id, org_id: o.org_id, agent_id: o.agent_id, supplier_id: o.supplier_id, plan_id: plan.id, model: plan.model, channel: o.total_cents ? p.channel : 'free', period: endless || plan.model === 'run_pack' ? null : o.period, price_cents: trial ? 0 : each, tax_cents: Math.round((each * o.tax_rate_bps) / 10_000), seats: o.seats, status: trial ? 'trial' : 'active', runs_limit: plan.model === 'free' ? plan.free_runs || plan.runs : endless ? 0 : trial ? Math.max(5, Math.ceil((runs * plan.trial_days) / 30)) : runs, period_start: now, period_end: end, runs_reset_at: !endless && plan.model !== 'run_pack' && months > 1 ? addMonths(now, 1) : plan.model === 'free' ? addMonths(now, 1) : null, auto_renew: !trial && plan.model !== 'run_pack' && !endless && p.channel === 'card' && (o.period === 'year' || o.months === 1), trial_used: trial, first_order_id: o.id, last_order_id: o.id });
    if (trial) await t.q('insert into trials (agent_id, user_id) values ($1,$2) on conflict do nothing', [o.agent_id, o.user_id]);
    if (o.org_id) await t.q('insert into license_seats (license_id, user_id, assigned_by) values ($1,$2,$2) on conflict do nothing', [l.id, o.user_id]);
    await t.q('update agents set installs = installs + 1 where id = $1', [o.agent_id]);
    await this.sale(t, o, p, runs * (plan.model === 'run_pack' ? 1 : months), end);
    // The bought agent appears in My agents on every device without a visit to the order page.
    await this.jobs.add('installation.first', { license: l.id, user: o.user_id }, { tx: t }); return l.id;
  }
  /** Custom work: 15% on every accepted step; the money waits until the step is accepted. */
  private async milestonePaid(t: Tx, o: any, p: { channel: Channel; feeCents: number; payment: any | null }) {
    await this.ledger.postSale(t, o, { channel: p.channel, feeCents: p.feeCents, paymentId: p.payment?.id, runReserveCents: 0, periodEnd: null, rateBps: 1500, availableAt: new Date('2999-01-01T00:00:00Z') });
    const m = await t.one("update milestones set status = 'in_progress' where order_id = $1 and status = 'awaiting_payment' returning *", [o.id]);
    const owner = await t.one("select user_id from supplier_members where supplier_id = $1 and role = 'owner'", [o.supplier_id]);
    if (owner && m) await this.notify.user(owner.user_id, 'sale', { title: 'A project step is paid', body: `“${m.title}” is paid. You can start`, link: '/supplier/messages' }, t);
  }
  private async referral(t: Tx, o: any) {
    if (!o.total_cents) return;
    const r = await t.one('update referrals set rewarded_at = app_now() where friend = $1 and rewarded_at is null returning *', [o.user_id]);
    if (!r || await t.one('select 1 from account_links where (a = $1 and b = $2) or (a = $2 and b = $1)', [r.referrer, r.friend])) return;
    await this.ledger.grantCredits(t, r.referrer, 500, 'free', `referral:${r.id}`, 'Your friend made a first purchase');
  }
  async receipt(t: Tx, o: any, payment: any | null, kind: 'receipt' | 'invoice' = o.org_id ? 'invoice' : 'receipt') {
    const n = (await t.one("select nextval('invoice_numbers') as n"))!.n; const sup = o.supplier_id ? (await t.one('select name from suppliers where id = $1', [o.supplier_id]))!.name : null;
    return t.insert('invoices', { number: `AGT-${n}`, kind, order_id: o.id, org_id: o.org_id, user_id: o.user_id, supplier_id: o.supplier_id, purchase_order: o.meta?.purchase_order, lines: JSON.stringify([{ title: o.title, supplier: sup, period: o.period, seats: o.seats, list_cents: o.list_cents, discount_cents: o.discount_cents, net_cents: o.net_cents }]), net_cents: o.net_cents, tax_cents: o.tax_cents, total_cents: o.total_cents, tax_label: o.meta?.tax_label ?? null, status: 'paid', paid_at: this.clock.now(), due_at: null });
  }
  /** Every hour: payments without an order state and orders without a payment. */
  async orphans() {
    for (const p of await this.db.s.q("select * from payments where status in ('pending','checking') and external_id is not null and provider <> 'crypto' and created_at between app_now() - interval '2 days' and app_now() - interval '10 minutes' limit 200")) await this.settle(p.provider, p.external_id).catch(() => {});
    const lost = await this.db.s.q("select o.id from orders o where o.status = 'paid' and o.total_cents > 0 and o.parent_id is null and o.channel in ('card','stablecoin','invoice') and not exists (select 1 from payments p where p.order_id = o.id and p.status <> 'pending')");
    for (const o of lost) await this.audit.security('order_without_payment', 'critical', { details: { order: o.id }, action: 'finance notified' });
  }
}

@Controller()
export class OrdersController {
  constructor(private readonly orders: Orders, private readonly db: Db) {}
  @Api({ m: 'POST', path: '/v1/orders/quote', access: 'user', summary: 'Full price with tax and the renewal date, before payment', body: orderBody })
  async quote(@C() ctx: Ctx, @In() i: { body: OrderIn }, @Req() req: Request) { return this.db.service(async (t) => (await this.orders.price(t, ctx, i.body, ipCountry(req))).q); }
  @Api({ m: 'POST', path: '/v1/orders', access: 'user', idempotent: true, limit: 30, summary: 'Create an order. The server counts the price', body: orderBody })
  create(@C() ctx: Ctx, @In() i: { body: OrderIn }, @Req() req: Request) { return this.orders.create(ctx, i.body, { ip: ctx.ip, ipCountry: ipCountry(req) }); }
  @Api({ m: 'GET', path: '/v1/orders', access: 'user', summary: 'My orders', query: page.extend({ org_id: uuid.optional() }) })
  async list(@C() ctx: Ctx, @In() i: any) {
    const [at, id] = readCursor(i.query.cursor); if (i.query.org_id) needOrg(ctx, i.query.org_id, 'invoices', ['all', 'read']);
    const rows = await this.db.tenant(ctx, (t) => t.q('select o.*, a.icon, a.cover, a.slug as agent_slug, (select id from invoices v where v.order_id = o.id order by issued_at limit 1) as invoice_id from orders o left join agents a on a.id = o.agent_id where o.parent_id is null and (($4::uuid is null and o.user_id = $5) or o.org_id = $4) and ($1::timestamptz is null or (o.created_at, o.id) < ($1, $2::uuid)) order by o.created_at desc, o.id desc limit $3', [at, id, i.query.limit, i.query.org_id ?? null, ctx.userId]));
    return { items: rows.map((o) => ({ ...this.orders.view(o), icon: o.icon, cover: o.cover, agent_slug: o.agent_slug, invoice_id: o.invoice_id })), next_cursor: rows.length === i.query.limit ? cursorOf(rows.at(-1)) : null };
  }
  @Api({ m: 'GET', path: '/v1/orders/:id', access: 'user', summary: 'One order with its payments and refunds' })
  async one(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => {
      const o = await this.orders.own(ctx, i.params.id, t);
      const [payments, refunds, children, agent, installation, receipt] = await Promise.all([t.q('select * from payments where order_id = $1 order by created_at', [o.parent_id ?? o.id]), t.q('select id, kind, reason, amount_cents, status, decision_reason, due_at, created_at, done_at from refunds where order_id = $1 order by created_at desc', [o.id]), t.q('select * from orders where parent_id = $1', [o.id]), o.agent_id ? t.one('select a.id, a.slug, a.name, a.icon, a.cover, s.name as supplier, s.id as supplier_id from agents a join suppliers s on s.id = a.supplier_id where a.id = $1', [o.agent_id]) : null, o.license_id ? t.one('select id, status from installations where license_id = $1 and removed_at is null order by created_at limit 1', [o.license_id]) : null, t.one('select id, number from invoices where order_id = $1 order by issued_at limit 1', [o.id])]);
      const until = o.paid_at ? new Date(o.paid_at.getTime() + 14 * DAY) : null; const mayWithdraw = !o.org_id && !o.vat_number && hasWithdrawalRight(o.country) && o.status === 'paid' && o.total_cents > 0 && until! > this.orders['clock'].now() && !['app_store', 'google_play'].includes(o.channel);
      return { ...this.orders.view(o), agent, installation, receipt, payments: payments.map((p) => this.orders.payView(p, o)), refunds, items: children.map((c) => this.orders.view(c)), withdrawal: { available: mayWithdraw, until: until?.toISOString() ?? null }, store_refund: ['app_store', 'google_play'].includes(o.channel) ? o.channel : null };
    });
  }
  @Api({ m: 'POST', path: '/v1/checkout/card', access: 'user', idempotent: true, limit: 20, summary: 'Open the payment page. Card data never reaches Agentut', body: z.strictObject({ order_id: uuid }) })
  card(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { return this.orders.checkout(ctx, i.body.order_id, 'card', req.header('idempotency-key')!); }
  @Api({ m: 'POST', path: '/v1/checkout/crypto', access: 'user', idempotent: true, limit: 20, summary: 'Pay with stablecoins', body: z.strictObject({ order_id: uuid, network: z.enum(['base', 'polygon', 'solana', 'ethereum']).optional() }) })
  crypto(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { return this.orders.checkout(ctx, i.body.order_id, 'stablecoin', req.header('idempotency-key')!, i.body.network); }
  @Api({ m: 'POST', path: '/v1/checkout/invoice', access: 'user', idempotent: true, limit: 20, summary: 'Pay by bank transfer, for companies', body: z.strictObject({ order_id: uuid }) })
  invoice(@C() ctx: Ctx, @In() i: any, @Req() req: Request) { return this.orders.checkout(ctx, i.body.order_id, 'invoice', req.header('idempotency-key')!); }
  @Api({ m: 'GET', path: '/v1/payments/:id', access: 'user', summary: 'State of a payment' })
  async payment(@C() ctx: Ctx, @In() i: any) {
    return this.db.service(async (t) => { const p = first(await t.one('select * from payments where id = $1', [i.params.id]), 'This payment'); const o = await this.orders.own(ctx, p.order_id, t); const c = await t.one('select coin, network, amount_coin, received_coin, address, state, expires_at from crypto_payments where payment_id = $1', [p.id]); return { ...this.orders.payView(p, o), order_status: o.status, crypto: c }; });
  }
}
export { fingerprint, fmtDate, channelFee };
