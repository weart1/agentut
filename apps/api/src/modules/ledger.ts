import { Injectable, type OnModuleInit } from '@nestjs/common';
import { bps, CHANNEL_FEES, channelFee, COMMISSION_LADDER, COMMISSION_WARN_AT, commissionFor, HOLD_DAYS, HOLD_DAYS_NEW, MICROS_PER_CENT, microsToCents, spendCredits, splitSale, usd, type Channel } from '@agentut/shared';
import { Clock, DAY } from '../core/clock.js';
import { Db, type Tx } from '../core/db.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { setting } from './common.js';

/** What one task of an own version costs: the cost and 15%, at least one cent and never more than was reserved. */
export const ownRunPrice = (costCents: number, max = Infinity) => Math.min(max, Math.max(1, Math.ceil(costCents * 1.15)));
export interface Line { account: string; owner?: string | null; debit?: number; credit?: number }
export interface Posting { kind: string; ref?: [string, string]; supplier?: string | null; order?: string | null; memo?: string; dedupe?: string; reverses?: number; lines: Line[]; micros?: boolean }

/**
 * Accounts
 *  cash.stripe, cash.store, cash.bank      where the money is
 *  supplier.pending / available / frozen   what we owe a supplier (a debit balance is a debt)
 *  run.reserve                             money set aside for runs of one order
 *  credits.free|plan|bought|apple|reserved what a buyer can still spend
 *  income.*, expense.*, tax.payable, provider.payable, payouts.in_transit
 */
@Injectable()
export class Ledger implements OnModuleInit {
  constructor(private readonly db: Db, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify) {}
  onModuleInit() {
    this.jobs.every('ledger.release_holds', 600, () => this.releaseHolds());
    this.jobs.every('ledger.true_up', 3600, () => this.trueUpReserves());
  }

  /** Every posting is balanced (checked again by the database) and never edited. Returns null when it was already posted. */
  async post(t: Tx, p: Posting): Promise<number | null> {
    const k = p.micros ? 1 : MICROS_PER_CENT;
    const lines = p.lines.map((l) => ({ ...l, debit: Math.round((l.debit ?? 0) * k), credit: Math.round((l.credit ?? 0) * k) }))
      .map((l) => (l.debit < 0 ? { ...l, credit: l.credit - l.debit, debit: 0 } : l.credit < 0 ? { ...l, debit: l.debit - l.credit, credit: 0 } : l)).filter((l) => l.debit || l.credit);
    const d = lines.reduce((a, l) => a + l.debit, 0); const c = lines.reduce((a, l) => a + l.credit, 0);
    if (d !== c) throw new Error(`Posting ${p.kind} does not balance: ${d} and ${c}`);
    if (!lines.length) return null;
    const tx = await t.one('insert into ledger_tx (kind, ref_type, ref_id, supplier_id, order_id, memo, dedupe_key, reverses) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (dedupe_key) do nothing returning id', [p.kind, p.ref?.[0] ?? null, p.ref?.[1] ?? null, p.supplier ?? null, p.order ?? null, p.memo ?? '', p.dedupe ?? null, p.reverses ?? null]);
    if (!tx) return null;
    for (const l of lines) await t.insert('ledger_lines', { tx_id: tx.id, account: l.account, owner: l.owner, debit: l.debit, credit: l.credit }, '');
    return tx.id;
  }
  /** Credit balance in micros: positive means we owe it. */
  async balance(account: string, owner: string | null, t: Tx = this.db.s): Promise<number> {
    return (await t.one('select coalesce(sum(credit) - sum(debit), 0)::bigint as b from ledger_lines where account = $1 and owner is not distinct from $2', [account, owner]))!.b;
  }
  async supplierBalance(id: string, t: Tx = this.db.s) {
    const rows = await t.q("select account, (sum(credit) - sum(debit))::bigint as b from ledger_lines where owner = $1 and account like 'supplier.%' group by account", [id]);
    const g = (a: string) => Math.floor((rows.find((r) => r.account === `supplier.${a}`)?.b ?? 0) / MICROS_PER_CENT);
    const paid = (await t.one("select coalesce(sum(amount_cents),0)::bigint as v from payouts where supplier_id = $1 and status = 'paid'", [id]))!.v;
    return { pending: g('pending'), available: g('available'), frozen: g('frozen'), paid_out: paid };
  }
  async rateFor(supplierId: string, t: Tx): Promise<number> {
    const s = await t.one('select lifetime_sales_cents, rate_override_bps from suppliers where id = $1 for no key update', [supplierId]);
    return s!.rate_override_bps ?? commissionFor(s!.lifetime_sales_cents, await setting(t, 'commission', COMMISSION_LADDER as any)).bps;
  }
  /** Sales are counted for life, net of refunds. The new rate applies from the next sale. */
  async addSales(t: Tx, supplierId: string, cents: number) {
    const s = await t.one('update suppliers set lifetime_sales_cents = greatest(0, lifetime_sales_cents + $2) where id = $1 returning *', [supplierId, cents]);
    if (s!.lifetime_sales_cents >= COMMISSION_WARN_AT && !s!.warned_8000) {
      await t.q('update suppliers set warned_8000 = true where id = $1', [supplierId]);
      const o = await t.one("select user_id from supplier_members where supplier_id = $1 and role = 'owner' limit 1", [supplierId]);
      if (o) await this.notify.user(o.user_id, 'commission.change', { body: 'Your sales reached $8,000. After $10,000 the commission changes from 10% to 15%, then it goes down again as you grow.', link: '/supplier/awards' }, t);
    }
  }
  private async holdDays(id: string, t: Tx) { const d = await setting(t, 'hold_days', { new: HOLD_DAYS_NEW, proven: HOLD_DAYS }); return (await this.isNewSupplier(id, t)) ? d.new : d.proven; }
  async isNewSupplier(id: string, t: Tx) { return !(await t.one("select 1 from payouts where supplier_id = $1 and status = 'paid' limit 1", [id])); }

  /** One sale of an agent, exactly as in the "Postings for a card payment" table. */
  async postSale(t: Tx, o: any, p: { channel: Channel; feeCents: number; paymentId?: string | null; runReserveCents: number; periodEnd: Date | null; frozen?: boolean; storePaid?: boolean; rateBps?: number; availableAt?: Date }) {
    const rate = p.rateBps ?? await this.rateFor(o.supplier_id, t);
    const room = Math.max(0, o.total_cents - o.tax_cents - p.feeCents);
    const reserve = Math.min(p.runReserveCents, room);
    const s = splitSale({ gross: o.total_cents, tax: o.tax_cents, channelFee: p.feeCents, runCost: reserve, rateBps: rate });
    const cash = p.channel === 'app_store' || p.channel === 'app_store_small' || p.channel === 'google_play' ? 'cash.store' : 'cash.stripe';
    const posted = await this.post(t, {
      kind: 'sale', ref: ['order', o.id], supplier: o.supplier_id, order: o.id, dedupe: `sale:${o.id}`, lines: [
        { account: cash, debit: o.total_cents - p.feeCents }, { account: 'expense.channel_fee', debit: p.feeCents },
        { account: 'supplier.pending', owner: o.supplier_id, credit: s.supplier }, { account: 'run.reserve', owner: o.id, credit: reserve },
        { account: 'income.commission', credit: s.commission }, { account: 'income.fee_recovery', credit: p.feeCents }, { account: 'tax.payable', credit: o.tax_cents }],
    });
    if (!posted) return null;
    const days = await this.holdDays(o.supplier_id, t);
    const hold = await t.insert('sale_holds', { order_id: o.id, payment_id: p.paymentId, supplier_id: o.supplier_id, agent_id: o.agent_id, channel: p.channel, gross_cents: o.total_cents, tax_cents: o.tax_cents, fee_cents: p.feeCents, run_reserve_cents: reserve, commission_cents: s.commission, supplier_cents: s.supplier, rate_bps: rate, available_at: p.availableAt ?? this.clock.in(days * DAY), store_paid: p.storePaid ?? !cash.endsWith('store'), status: p.frozen ? 'frozen' : 'pending', period_end: p.periodEnd });
    await this.addSales(t, o.supplier_id, o.total_cents - o.tax_cents);
    return { hold, split: s, rate };
  }
  /** Revenue of one run paid with credits. */
  async postUsage(t: Tx, p: { runId: string; userId: string; supplierId: string; agentId: string; cents: number; costMicros: number }) {
    const rate = await this.rateFor(p.supplierId, t); const fee = bps(p.cents, CHANNEL_FEES.credits.bps); const cost = microsToCents(p.costMicros);
    const s = splitSale({ gross: p.cents, channelFee: fee, runCost: cost, rateBps: rate });
    const id = await this.post(t, { kind: 'usage', ref: ['run', p.runId], supplier: p.supplierId, dedupe: `usage:${p.runId}`, lines: [
      { account: 'credits.reserved', owner: p.userId, debit: p.cents }, { account: 'provider.payable', credit: cost }, { account: 'income.fee_recovery', credit: fee },
      { account: 'income.commission', credit: s.commission }, { account: 'supplier.pending', owner: p.supplierId, credit: s.supplier }] });
    if (!id) return;
    const days = await this.holdDays(p.supplierId, t);
    await t.insert('sale_holds', { run_id: p.runId, supplier_id: p.supplierId, agent_id: p.agentId, channel: 'credits', gross_cents: p.cents, tax_cents: 0, fee_cents: fee, run_reserve_cents: cost, commission_cents: s.commission, supplier_cents: s.supplier, rate_bps: rate, available_at: this.clock.in(days * DAY), reserve_released: true });
    await this.addSales(t, p.supplierId, p.cents);
  }
  /** An own version of an agent under a licence without resale: its author pays what the task has cost and 15%, nobody earns. The rest of the reserved sum goes back. */
  async postOwnUsage(t: Tx, p: { runId: string; userId: string; reserved: number; costMicros: number }): Promise<number> {
    const cost = Math.min(p.reserved, microsToCents(p.costMicros)); const cents = ownRunPrice(cost, p.reserved); let back = p.reserved - cents; const parts = await t.q("select l.account, (l.debit / $2)::int as cents from ledger_lines l join ledger_tx x on x.id = l.tx_id where x.dedupe_key = $1 and l.account <> 'credits.reserved' order by l.id desc", [`reserve:${p.runId}`, MICROS_PER_CENT]);
    const returned: Line[] = []; for (const l of parts) { const n = Math.min(back, l.cents); if (n > 0) returned.push({ account: l.account, owner: p.userId, credit: n }); back -= n; }
    await this.post(t, { kind: 'own_usage', ref: ['run', p.runId], dedupe: `usage:${p.runId}`, lines: [{ account: 'credits.reserved', owner: p.userId, debit: p.reserved }, ...returned, ...(cost ? [{ account: 'provider.payable', credit: cost }] : []), { account: 'income.commission', credit: cents - cost }] }); return cents;
  }
  /** Model and sandbox cost of a run that belongs to a subscription, a trial or a failed attempt. */
  async postRunCost(t: Tx, p: { runId: string; orderId: string | null; supplierId: string; micros: number; payer: 'reserve' | 'supplier' | 'platform' }) {
    if (p.micros <= 0) return;
    const lines: Line[] = []; let left = p.micros;
    if (p.payer === 'reserve' && p.orderId) { const have = await this.balance('run.reserve', p.orderId, t); const take = Math.max(0, Math.min(have, left)); if (take) lines.push({ account: 'run.reserve', owner: p.orderId, debit: take }); left -= take; }
    if (left) lines.push(p.payer === 'platform' ? { account: 'expense.failed_runs', debit: left } : { account: 'supplier.available', owner: p.supplierId, debit: left });
    await this.post(t, { kind: 'run_cost', micros: true, ref: ['run', p.runId], supplier: p.supplierId, order: p.orderId, dedupe: `run_cost:${p.runId}`, lines: [...lines, { account: 'provider.payable', credit: p.micros }] });
  }

  /**
   * Returns money to the buyer. The supplier share, the commission, the tax and the unused run reserve go back in
   * proportion. The part that cannot be recovered (channel fee, runs already used) is paid by the side at fault.
   */
  async postRefund(t: Tx, p: { order: any; refundId: string; amount: number; fault: 'supplier' | 'platform' | 'none'; kind?: string; extraFee?: number; fromFrozen?: boolean }) {
    const h = await t.one('select * from sale_holds where order_id = $1 for no key update', [p.order.id]);
    const cash = h && ['app_store', 'app_store_small', 'google_play'].includes(h.channel) ? 'cash.store' : 'cash.stripe';
    const total = p.order.total_cents; const part = (x: number) => Math.round((x * p.amount) / total);
    const tax = part(p.order.tax_cents);
    if (!h) { // credits or a platform plan
      const acc = p.order.kind === 'credits' ? { account: 'credits.bought', owner: p.order.org_id ?? p.order.user_id } : { account: 'income.platform_plans' };
      return this.post(t, { kind: p.kind ?? 'refund', ref: ['refund', p.refundId], order: p.order.id, dedupe: `refund:${p.refundId}`, lines: [{ ...acc, debit: p.amount - tax }, { account: 'tax.payable', debit: tax }, { account: 'expense.refund_loss', debit: p.extraFee ?? 0 }, { account: cash, credit: p.amount + (p.extraFee ?? 0) }] });
    }
    const reserveLeft = Math.floor(Math.max(0, await this.balance('run.reserve', p.order.id, t)) / MICROS_PER_CENT);
    const reserve = Math.min(reserveLeft, part(h.run_reserve_cents), p.amount - tax); const commission = Math.min(part(h.commission_cents), p.amount - tax - reserve);
    const share = Math.min(part(h.supplier_cents), p.amount - tax - reserve - commission);
    const lost = p.amount - tax - reserve - commission - share + (p.extraFee ?? 0);
    const bySupplier = share + (p.fault === 'supplier' ? lost : 0); const byPlatform = p.fault === 'supplier' ? 0 : lost;
    const inPending = h.status === 'pending' || h.status === 'frozen';
    const fromPending = p.fromFrozen ? 0 : inPending ? Math.min(bySupplier, Math.max(0, h.supplier_cents - h.reversed_cents)) : 0;
    const fromFrozen = p.fromFrozen ? Math.min(bySupplier, h.supplier_cents) : 0;
    const id = await this.post(t, { kind: p.kind ?? 'refund', ref: ['refund', p.refundId], supplier: h.supplier_id, order: p.order.id, dedupe: `refund:${p.refundId}`, lines: [
      { account: 'tax.payable', debit: tax }, { account: 'run.reserve', owner: p.order.id, debit: reserve }, { account: 'income.commission', debit: commission },
      { account: 'supplier.pending', owner: h.supplier_id, debit: fromPending }, { account: 'supplier.frozen', owner: h.supplier_id, debit: fromFrozen }, { account: 'supplier.available', owner: h.supplier_id, debit: bySupplier - fromPending - fromFrozen },
      { account: 'expense.refund_loss', debit: byPlatform }, { account: cash, credit: p.amount + (p.extraFee ?? 0) }] });
    if (!id) return null;
    const reversed = h.reversed_cents + fromPending + fromFrozen;
    const gone = (await t.one("select coalesce(sum(amount_cents),0)::int as v from refunds where order_id = $1 and status = 'done' and id <> $2", [p.order.id, p.refundId]))!.v + p.amount >= total;
    await t.q('update sale_holds set reversed_cents = $2, status = case when $3 and status in ($4, $5) then $6 else status end where id = $1', [h.id, reversed, gone, 'pending', 'frozen', 'reversed']);
    await this.addSales(t, h.supplier_id, -(p.amount - tax));
    return id;
  }
  /** A bank dispute: the supplier share is out of reach until the bank decides (PAY-6). */
  async freeze(t: Tx, orderId: string, ref: string) {
    const h = await t.one('select * from sale_holds where order_id = $1 for no key update', [orderId]);
    if (!h || h.status === 'reversed') return;
    const amount = h.supplier_cents - h.reversed_cents; const from = h.status === 'pending' || h.status === 'frozen' ? 'supplier.pending' : 'supplier.available';
    await this.post(t, { kind: 'dispute_hold', ref: ['dispute', ref], supplier: h.supplier_id, order: orderId, dedupe: `freeze:${ref}`, lines: [{ account: from, owner: h.supplier_id, debit: amount }, { account: 'supplier.frozen', owner: h.supplier_id, credit: amount }] });
    await t.q("update sale_holds set status = 'frozen' where id = $1", [h.id]);
  }
  async unfreeze(t: Tx, orderId: string, ref: string) {
    const h = await t.one("select * from sale_holds where order_id = $1 and status = 'frozen' for no key update", [orderId]);
    if (!h) return;
    const amount = h.supplier_cents - h.reversed_cents; const back = h.available_at > this.clock.now() ? 'pending' : 'available';
    await this.post(t, { kind: 'dispute_release', ref: ['dispute', ref], supplier: h.supplier_id, order: orderId, dedupe: `unfreeze:${ref}`, lines: [{ account: 'supplier.frozen', owner: h.supplier_id, debit: amount }, { account: `supplier.${back}`, owner: h.supplier_id, credit: amount }] });
    await t.q('update sale_holds set status = $2 where id = $1', [h.id, back]);
  }

  /** After the hold (14 or 30 days) the money can be withdrawn. Store money also waits for the store. */
  async releaseHolds() {
    const due = await this.db.s.q("select id from sale_holds where status = 'pending' and available_at <= app_now() and store_paid order by available_at limit 1000");
    for (const { id } of due) await this.db.service(async (t) => {
      const h = await t.one("select * from sale_holds where id = $1 and status = 'pending' for no key update", [id]);
      if (!h) return;
      const amount = h.supplier_cents - h.reversed_cents;
      await this.post(t, { kind: 'hold_released', ref: ['hold', h.id], supplier: h.supplier_id, order: h.order_id, dedupe: `release:${h.id}`, lines: [{ account: 'supplier.pending', owner: h.supplier_id, debit: amount }, { account: 'supplier.available', owner: h.supplier_id, credit: amount }] });
      await t.q("update sale_holds set status = 'available' where id = $1", [h.id]);
    });
    return due.length;
  }
  /** The unused run reserve is added to the remainder and split at the same rate (docs/adr/0006). */
  async trueUpReserves() {
    const due = await this.db.s.q("select id from sale_holds where not reserve_released and order_id is not null and period_end <= app_now() and status <> 'frozen' limit 1000");
    for (const { id } of due) await this.db.service(async (t) => {
      const h = await t.one('select * from sale_holds where id = $1 and not reserve_released for no key update', [id]);
      if (!h) return;
      const left = await this.balance('run.reserve', h.order_id, t); const cents = Math.floor(left / MICROS_PER_CENT);
      if (left > 0) {
        const commission = Math.floor((cents * h.rate_bps) / 10_000); const crumbs = left - cents * MICROS_PER_CENT;
        await this.post(t, { kind: 'reserve_true_up', micros: true, ref: ['hold', h.id], supplier: h.supplier_id, order: h.order_id, dedupe: `true_up:${h.id}`, lines: [{ account: 'run.reserve', owner: h.order_id, debit: left }, { account: 'income.commission', credit: commission * MICROS_PER_CENT + crumbs }, { account: 'supplier.available', owner: h.supplier_id, credit: (cents - commission) * MICROS_PER_CENT }] });
      }
      await t.q('update sale_holds set reserve_released = true where id = $1', [h.id]);
    });
    return due.length;
  }

  async creditBalance(userId: string, t: Tx = this.db.s): Promise<{ free: number; plan: number; bought: number; apple: number; total: number }> {
    const rows = await t.q("select account, (sum(credit) - sum(debit))::bigint as b from ledger_lines where owner = $1 and account like 'credits.%' group by account", [userId]);
    const g = (k: string) => Math.max(0, Math.floor((rows.find((r) => r.account === `credits.${k}`)?.b ?? 0) / MICROS_PER_CENT));
    const v = { free: g('free'), plan: g('plan'), bought: g('bought'), apple: g('apple') };
    return { ...v, total: v.free + v.plan + v.bought + v.apple };
  }
  /** Money for one run is set aside before it starts, in the order free, plan, bought. */
  async reserveCredits(t: Tx, runId: string, owner: string, cents: number): Promise<boolean> {
    await t.q("select pg_advisory_xact_lock(hashtext('credits:' || $1))", [owner]);
    const parts = spendCredits(await this.creditBalance(owner, t), cents); if (!parts) return false;
    await this.post(t, { kind: 'credits_reserved', ref: ['run', runId], dedupe: `reserve:${runId}`, lines: [...parts.map((p) => ({ account: `credits.${p.bucket}`, owner, debit: p.amount })), { account: 'credits.reserved', owner, credit: cents }] });
    return true;
  }
  async releaseCredits(t: Tx, runId: string) {
    const lines = await t.q("select l.* from ledger_lines l join ledger_tx x on x.id = l.tx_id where x.dedupe_key = $1", [`reserve:${runId}`]); if (!lines.length) return;
    await this.post(t, { kind: 'credits_released', ref: ['run', runId], dedupe: `release_run:${runId}`, micros: true, lines: lines.map((l) => ({ account: l.account, owner: l.owner, debit: l.credit, credit: l.debit })) });
  }
  async grantCredits(t: Tx, userId: string, cents: number, bucket: 'free' | 'plan', dedupe: string, memo: string) {
    return this.post(t, { kind: 'credits_granted', ref: ['user', userId], dedupe, memo, lines: [{ account: 'expense.promo_credits', debit: cents }, { account: `credits.${bucket}`, owner: userId, credit: cents }] });
  }
  /** Credits that came with a plan leave when the plan is paid back, as far as they are still there. */
  async takeBackCredits(t: Tx, userId: string, cents: number, dedupe: string) {
    await t.q("select pg_advisory_xact_lock(hashtext('credits:' || $1))", [userId]); const n = Math.min(cents, (await this.creditBalance(userId, t)).plan); if (n <= 0) return;
    await this.post(t, { kind: 'credits_taken_back', ref: ['user', userId], dedupe, memo: 'The plan was paid back', lines: [{ account: 'credits.plan', owner: userId, debit: n }, { account: 'expense.promo_credits', credit: n }] });
  }
  /** The whole ledger must sum to zero, and every hold must match its account. */
  async selfCheck(): Promise<{ balanced: boolean; difference: number; suppliers: { id: string; expected: number; actual: number }[] }> {
    const d = (await this.db.s.one('select coalesce(sum(debit) - sum(credit), 0)::bigint as d from ledger_lines'))!.d;
    const s = await this.db.s.q(`select h.supplier_id as id, sum(h.supplier_cents - h.reversed_cents)::bigint as expected, coalesce((select floor((sum(credit) - sum(debit)) / 10000) from ledger_lines l where l.owner = h.supplier_id and l.account = 'supplier.pending'), 0)::bigint as actual from sale_holds h where h.status in ('pending') or (h.status = 'frozen' and not exists (select 1 from ledger_tx x where x.order_id = h.order_id and x.kind = 'dispute_hold')) group by h.supplier_id`);
    return { balanced: d === 0, difference: d, suppliers: s.filter((x) => x.expected !== x.actual) };
  }
  estimate(price: number, channel: Channel, runCost: number, rateBps: number) { return splitSale({ gross: price, channelFee: channelFee(channel, price), runCost, rateBps }); }
  readonly fmt = usd;
}
