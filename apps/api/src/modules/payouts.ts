import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import { CHANNEL_FEES, commissionFor, fmtDate, MIN_PAYOUT, PAYOUT_COUNTRIES, usd } from '@agentut/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Api, cursorOf, page, readCursor, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Clock, DAY } from '../core/clock.js';
import { config } from '../core/config.js';
import { C, In, Req, Res, type Ctx } from '../core/context.js';
import { sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { bad, conflict } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { pdf, type PdfLine } from '../core/pdf.js';
import { Vault } from '../core/vault.js';
import { needMfa, setting } from './common.js';
import { Hooks } from './hooks.js';
import { Integrity } from './integrity.js';
import { Ledger } from './ledger.js';
import { paymentsClosed, Providers } from './providers.js';

@Injectable()
export class Payouts implements OnModuleInit {
  constructor(private readonly db: Db, private readonly ledger: Ledger, private readonly providers: Providers, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify, private readonly hooks: Hooks, private readonly audit: Audit) {}
  onModuleInit() {
    this.jobs.handle('payout.send', (p) => this.send(p.id));
    this.jobs.handle('payout.event', (p) => this.event(p.type, p.object, p.account));
    this.jobs.every('payouts.schedule', 6 * 3600, () => this.schedule());
    this.jobs.every('recon.daily', 86400, () => this.reconcile(new Date(this.clock.ms() - DAY).toISOString().slice(0, 10)));
  }
  /** Why money can not leave right now, in words the supplier understands. */
  async blockers(t: Tx, s: any): Promise<string[]> {
    const out: string[] = []; const now = this.clock.now();
    if (s.verification !== 'verified') out.push('Finish the identity check first');
    if (!PAYOUT_COUNTRIES.has(s.country)) out.push('Payouts are not available in your country yet');
    if (s.payout_paused_until > now) out.push(`Payout details changed. Payouts open on ${fmtDate(s.payout_paused_until)}`);
    if (s.payout_hold_until > now || (s.payout_hold_reason && !s.payout_hold_until)) out.push(`On hold: ${s.payout_hold_reason}`);
    if (s.status === 'suspended') out.push('Your account is under review, payouts wait for the result');
    if (s.tax_form_status === 'missing') out.push('Add your tax form');
    if (await t.one('select 1 from recon_mismatches m join payments p on p.external_id = m.external_id or p.charge_id = m.external_id join orders o on o.id = p.order_id where m.resolved_at is null and o.supplier_id = $1 limit 1', [s.id])) out.push('One of your sales is being reconciled');
    if (await t.one("select 1 from recon_mismatches where resolved_at is null and (kind in ('ledger', 'not_in_our_books') or (kind = 'supplier_balance' and external_id = $1)) limit 1", [s.id])) out.push('We are checking the books. Payouts open again when every cent is explained'); // it is not known whose money it is, so nobody's leaves
    const owner = await t.one("select u.payouts_blocked_until from users u join supplier_members m on m.user_id = u.id where m.supplier_id = $1 and m.role = 'owner' and u.payouts_blocked_until > app_now()", [s.id]); if (owner) out.push(`Account recovery was used. Payouts open on ${fmtDate(owner.payouts_blocked_until)}`);
    return out;
  }
  async request(supplierId: string, amount: number | null, by: Ctx | null, key: string): Promise<any> {
    return this.db.service(async (t) => {
      // Somebody who can take money out signed in from a new country less than a day ago: a person of the finance team looks first.
      const far = await t.one("select u.id, u.new_country from users u join supplier_members m on m.user_id = u.id where m.supplier_id = $1 and m.role in ('owner','finance') and u.new_country_at > app_now() - interval '24 hours' limit 1", [supplierId]);
      const s = (await t.one('select * from suppliers where id = $1 for no key update', [supplierId]))!; const why = await this.blockers(t, s); if (why.length) throw conflict('payout_blocked', why[0], { reasons: why });
      const have = (await this.ledger.supplierBalance(supplierId, t)).available; const cents = amount ?? have;
      const min = await setting(t, 'min_payout_cents', MIN_PAYOUT); if (cents < min) throw bad('too_small', `The smallest payout is ${usd(min)}`); if (cents > have) throw bad('not_enough', `You can withdraw up to ${usd(Math.max(0, have))}`);
      const known = await t.one('select * from payouts where supplier_id = $1 and idempotency_key = $2', [supplierId, key]); if (known) return known;
      const p = await t.insert('payouts', { supplier_id: supplierId, amount_cents: cents, requested_by: by?.userId, idempotency_key: key, ...(far ? { status: 'held', hold_reason: 'Somebody signed in from a new country less than a day ago' } : {}) });
      await this.ledger.post(t, { kind: 'payout_queued', ref: ['payout', p.id], supplier: supplierId, dedupe: `payout:${p.id}`, lines: [{ account: 'supplier.available', owner: supplierId, debit: cents }, { account: 'payouts.in_transit', owner: supplierId, credit: cents }] });
      if (far) {
        await this.audit.security('new_country_payout', 'high', { user: far.id, details: { payout: p.id, supplier: supplierId, country: far.new_country, cents }, action: 'the payout is held' }, t);
        for (const m of await t.q("select user_id from supplier_members where supplier_id = $1 and role in ('owner','finance')", [supplierId])) await this.notify.user(m.user_id, 'payout', { title: `We hold a payout of ${usd(cents)}`, body: 'Somebody signed in to the account from a new country. We check it within one business day. If it was not you, end all sessions and write to support', link: '/supplier/wallet', dedupe: `far:${p.id}:${m.user_id}` }, t);
      }
      if (by) await this.audit.log(by, { action: 'payout.request', object: ['payout', p.id], supplier: supplierId, after: { cents } }, t);
      return p;
    });
  }
  /** On the chosen schedule everything over the minimum is queued by itself. Finance approves the batch with a second person. */
  async schedule() {
    const d = this.clock.now(); const monday = d.getUTCDay() === 1; const week = Math.floor(d.getTime() / (7 * DAY));
    const due = await this.db.s.q("select id from suppliers where verification = 'verified' and status = 'active' and ((payout_schedule = 'weekly' and $1) or (payout_schedule = 'biweekly' and $1 and $2) or (payout_schedule = 'monthly' and $3))", [monday, week % 2 === 0, d.getUTCDate() === 1]);
    const min = await setting(this.db.s, 'min_payout_cents', MIN_PAYOUT); for (const s of due) if ((await this.ledger.supplierBalance(s.id)).available >= min) await this.request(s.id, null, null, `auto:${d.toISOString().slice(0, 10)}`).catch(() => {});
  }
  private async send(id: string) {
    const p = await this.db.s.one("select p.*, s.connect_account_id from payouts p join suppliers s on s.id = p.supplier_id where p.id = $1 and p.status in ('in_batch','queued')", [id]); if (!p) return;
    if (config.PAYMENT_MODE === 'off') throw paymentsClosed();
    const ext = config.PAYMENT_MODE === 'stripe' ? await this.providers.stripe.transfer({ account: p.connect_account_id, amountCents: p.amount_cents, payoutId: p.id }) : `po_test_${sha256(p.id).slice(0, 20)}`;
    await this.db.service(async (t) => { await t.q("update payouts set status = 'sent', external_id = $2, sent_at = app_now() where id = $1", [id, ext]); await this.hooks.emit({ supplier: p.supplier_id }, 'payout.sent', { payout_id: id, amount_cents: p.amount_cents, currency: 'USD' }, t); });
    // The test provider confirms by the same event Stripe would send. A bank ending in 0000 refuses.
    if (config.PAYMENT_MODE === 'sandbox') { const s = await this.db.s.one('select bank_last4 from suppliers where id = $1', [p.supplier_id]); await this.jobs.add('payout.event', { type: s!.bank_last4 === '0000' ? 'payout.failed' : 'payout.paid', object: { id: ext, failure_message: 'The bank account is closed' } }); }
  }
  /**
   * We move money to the account of the supplier at Stripe, and Stripe pays the bank from there. If the bank refuses, the money
   * stays in that account, so it is brought back first and only then returns to the balance here.
   */
  private async event(type: string, o: any, account?: string | null) {
    if (account && type.startsWith('payout.')) {
      for (const id of await this.providers.stripe.transfersIn(account, o.id)) { if (!(await this.db.s.one("select 1 from payouts where external_id = $1 and status in ('sent','paid')", [id]))) continue; if (type === 'payout.failed') await this.providers.stripe.takeBack(id); await this.event(type, { id, failure_message: o.failure_message }); }
      return;
    }
    if (type === 'transfer.reversed' && o.reversed === false) { await this.audit.security('transfer_partly_reversed', 'high', { details: { transfer: o.id, cents: o.amount_reversed }, action: 'finance notified' }); return; }
    await this.db.service(async (t) => {
      const p = await t.one('select * from payouts where external_id = $1 for no key update', [o.id]); if (!p) return;
      const owner = await t.one("select user_id from supplier_members where supplier_id = $1 and role = 'owner'", [p.supplier_id]);
      if (type === 'payout.paid' && p.status === 'sent') {
        await t.q("update payouts set status = 'paid', paid_at = app_now() where id = $1", [p.id]);
        await this.ledger.post(t, { kind: 'payout_paid', ref: ['payout', p.id], supplier: p.supplier_id, dedupe: `payout_paid:${p.id}`, lines: [{ account: 'payouts.in_transit', owner: p.supplier_id, debit: p.amount_cents }, { account: 'cash.stripe', credit: p.amount_cents }] });
        if (owner) await this.notify.user(owner.user_id, 'payout', { title: `${usd(p.amount_cents)} is in your bank`, link: '/supplier/wallet', dedupe: `payout:${p.id}` }, t);
      } else if ((type === 'payout.failed' || type === 'transfer.reversed') && ['sent', 'paid'].includes(p.status)) {
        await t.q("update payouts set status = 'failed', error = $2 where id = $1", [p.id, o.failure_message ?? 'The bank returned the payout']);
        await this.ledger.post(t, { kind: 'payout_failed', ref: ['payout', p.id], supplier: p.supplier_id, dedupe: `payout_failed:${p.id}`, lines: [{ account: p.status === 'paid' ? 'cash.stripe' : 'payouts.in_transit', owner: p.status === 'paid' ? null : p.supplier_id, debit: p.amount_cents }, { account: 'supplier.available', owner: p.supplier_id, credit: p.amount_cents }] });
        if (owner) await this.notify.user(owner.user_id, 'payout', { title: 'A payout did not go through', body: `${o.failure_message ?? 'The bank returned the payout'}. The money is back in your balance`, link: '/supplier/wallet' }, t);
        await this.hooks.emit({ supplier: p.supplier_id }, 'payout.failed', { payout_id: p.id, amount_cents: p.amount_cents, reason: o.failure_message ?? null }, t);
      }
    });
  }
  /** Every payment, fee and refund of the day is matched with our books. An unexplained difference stops related payouts (PAY-10). */
  async reconcile(day: string) {
    if (config.PAYMENT_MODE === 'off') return;
    const prov = this.providers.main; const lines = await prov.report(day); const ours = new Map((await this.db.s.q("select charge_id, external_id, amount_cents, fee_cents from payments where provider = $1 and succeeded_at >= $2::date and succeeded_at < $2::date + 1", [prov.id, day])).map((p) => [p.charge_id, p]));
    return this.db.service(async (t) => {
      const run = await t.insert('recon_runs', { day, provider: prov.id }); let matched = 0; let bad = 0;
      const miss = async (kind: string, external: string, expected: number | null, actual: number | null) => { bad++; await t.insert('recon_mismatches', { run_id: run.id, external_id: external, expected_cents: expected ?? undefined, actual_cents: actual ?? undefined, kind }, ''); };
      for (const l of lines.filter((x) => x.kind === 'charge')) { const p = ours.get(l.externalId); ours.delete(l.externalId); if (!p) await miss('not_in_our_books', l.externalId, null, l.amountCents); else if (p.amount_cents !== l.amountCents) await miss('amount', l.externalId, p.amount_cents, l.amountCents); else if (p.fee_cents !== l.feeCents) await miss('fee', l.externalId, p.fee_cents, l.feeCents); else matched++; }
      for (const [id, p] of ours) await miss('not_at_provider', id, p.amount_cents, null);
      const self = await this.ledger.selfCheck(); if (!self.balanced) await miss('ledger', 'ledger', 0, self.difference); for (const s of self.suppliers) await miss('supplier_balance', s.id, s.expected, s.actual);
      await t.q('update recon_runs set matched = $2, status = $3 where id = $1', [run.id, matched, bad ? 'mismatch' : 'ok']);
      if (bad) await this.audit.security('reconciliation', 'high', { details: { day, differences: bad }, action: 'related payouts are held' }, t);
      return { id: run.id, matched, differences: bad };
    });
  }
}

const range = z.object({ from: z.string().date().optional(), to: z.string().date().optional() });
@Controller()
export class WalletController {
  constructor(private readonly db: Db, private readonly ledger: Ledger, private readonly payouts: Payouts, private readonly clock: Clock, private readonly vault: Vault, private readonly audit: Audit, private readonly integrity: Integrity) {}
  @Api({ m: 'GET', path: '/v1/supplier/balance', access: 'supplier:withdraw', summary: 'Balance, holds and payouts' })
  async balance(@C() ctx: Ctx) {
    return this.db.service(async (t) => {
      const s = (await t.one('select * from suppliers where id = $1', [ctx.supplier!.id]))!; const b = await this.ledger.supplierBalance(s.id, t); const c = commissionFor(s.lifetime_sales_cents); const bps = s.rate_override_bps ?? c.bps;
      const next = await t.one("select min(available_at) as at from sale_holds where supplier_id = $1 and status = 'pending'", [s.id]);
      return { ...b, debt: Math.max(0, -b.available), next_release_at: next?.at ?? null, lifetime_sales_cents: s.lifetime_sales_cents, commission: { bps, level: c.level, next_at_cents: c.nextAt, next_bps: c.nextBps }, schedule: s.payout_schedule, bank_last4: s.bank_last4, minimum_cents: MIN_PAYOUT, blockers: await this.payouts.blockers(t, s), paused_until: s.payout_paused_until, tax_form: { status: s.tax_form_status, type: s.tax_form?.type ?? null, last4: s.tax_form?.last4 ?? null, submitted_at: s.tax_form?.submitted_at ?? null }, since: s.created_at, payouts: await t.q('select id, amount_cents, status, error, hold_reason, created_at, sent_at, paid_at from payouts where supplier_id = $1 order by created_at desc limit 50', [s.id]) };
    });
  }
  @Api({ m: 'GET', path: '/v1/supplier/sales', access: 'supplier:withdraw', summary: 'Every sale with the full calculation', query: page.extend({ agent_id: uuid.optional(), country: z.string().length(2).optional(), channel: z.string().max(20).optional(), status: z.enum(['pending', 'frozen', 'available', 'reversed']).optional(), from: z.string().date().optional(), to: z.string().date().optional(), q: z.string().trim().max(40).optional() }) })
  async sales(@C() ctx: Ctx, @In() i: any) {
    const q = i.query; const [at, id] = readCursor(q.cursor); const where = "h.supplier_id = $1 and ($2::uuid is null or h.agent_id = $2) and ($3::text is null or o.country = $3) and ($4::text is null or h.channel = $4) and ($5::text is null or h.status = $5) and ($6::date is null or h.created_at >= $6::date) and ($7::date is null or h.created_at < $7::date + 1) and ($8::text is null or o.number = $8)"; const args = [ctx.supplier!.id, q.agent_id ?? null, q.country ?? null, q.channel ?? null, q.status ?? null, q.from ?? null, q.to ?? null, q.q || null];
    const rows = await this.db.s.q(`select h.*, a.name as agent, coalesce(o.number, 'Usage') as order_number, o.status as order_status, o.kind as order_kind, o.period, o.country, o.discount_cents, p.name as plan, (select c.id from conversations c where c.supplier_id = h.supplier_id and c.user_id = o.user_id and (c.order_id = o.id or c.agent_id = h.agent_id) order by (c.order_id = o.id) desc nulls last limit 1) as conversation_id, (select coalesce(json_agg(json_build_object('amount_cents', r.amount_cents, 'status', r.status, 'at', r.created_at, 'reason', r.reason) order by r.created_at), '[]') from refunds r where r.order_id = o.id and r.status in ('done','processing')) as refunds from sale_holds h left join orders o on o.id = h.order_id left join agents a on a.id = h.agent_id left join plans p on p.id = o.plan_id where ${where} and ($9::timestamptz is null or (h.created_at, h.id) < ($9, $10::uuid)) order by h.created_at desc, h.id desc limit $11`, [...args, at, id, q.limit]);
    const totals = at ? undefined : (await this.db.s.one(`select count(*)::int as n, coalesce(sum(h.gross_cents - h.tax_cents),0)::int as net_cents, coalesce(sum(h.commission_cents),0)::int as commission_cents, coalesce(sum(h.supplier_cents),0)::int as your_share_cents, coalesce(sum(h.reversed_cents),0)::int as reversed_cents, array_agg(distinct o.country) filter (where o.country is not null) as countries from sale_holds h left join orders o on o.id = h.order_id where ${where}`, args))!;
    return { totals, items: rows.map((h) => ({ id: h.id, created_at: h.created_at, agent: h.agent, order: h.order_number, plan: h.plan, period: h.period, status: h.status, order_status: h.order_status, available_at: h.available_at, channel: h.channel, channel_label: CHANNEL_FEES[h.channel as 'card']?.label ?? h.channel, gross_cents: h.gross_cents, tax_cents: h.tax_cents, channel_fee_cents: h.fee_cents, run_reserve_cents: h.run_reserve_cents, base_cents: h.gross_cents - h.tax_cents - h.fee_cents - h.run_reserve_cents, commission_bps: h.rate_bps, commission_cents: h.commission_cents, your_share_cents: h.supplier_cents, reversed_cents: h.reversed_cents, country: h.country, conversation_id: h.conversation_id, refunds: h.refunds, can_refund: h.order_status === 'paid' && !['app_store', 'google_play'].includes(h.channel) })), next_cursor: rows.length === q.limit ? cursorOf(rows.at(-1)) : null };
  }
  @Api({ m: 'POST', path: '/v1/supplier/payouts', access: 'supplier:withdraw', idempotent: true, reauth: true, summary: 'Withdraw money', body: z.strictObject({ amount_cents: z.number().int().positive().optional() }) })
  async withdraw(@C() ctx: Ctx, @In() i: any, @Req() r: Request) { needMfa(ctx); await this.integrity.needSound(ctx); const p = await this.payouts.request(ctx.supplier!.id, i.body.amount_cents ?? null, ctx, r.header('idempotency-key')!); return { id: p.id, amount_cents: p.amount_cents, status: p.status }; }
  @Api({ m: 'POST', path: '/v1/supplier/tax-form', access: 'supplier:withdraw', reauth: true, summary: 'Submit a tax form. The number is kept in the vault and only the last digits are shown', body: z.strictObject({ type: z.enum(['W-9', 'W-8BEN', 'W-8BEN-E']), name: z.string().trim().min(2).max(120), tax_id: z.string().trim().regex(/^[A-Za-z0-9 -]{5,30}$/, 'Check the number'), certify: z.literal(true, { message: 'Confirm that the form is true' }) }) })
  async taxForm(@C() ctx: Ctx, @In() i: any) {
    needMfa(ctx); const b = i.body; return this.db.service(async (t) => {
      const s = (await t.one('select id, country, tax_form from suppliers where id = $1 for no key update', [ctx.supplier!.id]))!; const digits = b.tax_id.replace(/[^A-Za-z0-9]/g, '');
      if ((s.country === 'US') !== (b.type === 'W-9')) throw bad('invalid_input', s.country === 'US' ? 'Suppliers in the United States submit W-9' : 'Suppliers outside the United States submit W-8BEN or W-8BEN-E', { fields: { type: 'Choose the other form' } }); if (b.type === 'W-9' && !/^\d{9}$/.test(digits)) throw bad('invalid_input', 'SSN or EIN has 9 digits', { fields: { tax_id: 'SSN or EIN has 9 digits' } });
      const vault_id = await this.vault.put(`supplier:${s.id}`, 'tax_form', JSON.stringify({ ...b, at: this.clock.now() })); const form = { type: b.type, name: b.name, last4: digits.slice(-4), submitted_at: this.clock.now(), vault_id };
      await t.q("update suppliers set tax_form = $2, tax_form_status = 'accepted' where id = $1", [s.id, JSON.stringify(form)]); await this.vault.remove(s.tax_form?.vault_id); await this.audit.log(ctx, { action: 'payout.tax_form', object: ['supplier', s.id], supplier: s.id, after: { type: b.type } }, t); return { status: 'accepted', type: form.type, last4: form.last4 };
    });
  }
  @Api({ m: 'PATCH', path: '/v1/supplier/payout-settings', access: 'supplier:withdraw', reauth: true, summary: 'Payout schedule and bank account', body: z.strictObject({ schedule: z.enum(['weekly', 'biweekly', 'monthly']).optional(), bank_last4: z.string().regex(/^\d{4}$/).optional() }) })
  async settings(@C() ctx: Ctx, @In() i: any) {
    needMfa(ctx); if (i.body.bank_last4) await this.integrity.needSound(ctx); await this.db.service(async (t) => {
      const s = (await t.one('select * from suppliers where id = $1 for no key update', [ctx.supplier!.id]))!; if (i.body.schedule) await t.q('update suppliers set payout_schedule = $2 where id = $1', [s.id, i.body.schedule]);
      if (i.body.bank_last4 && i.body.bank_last4 !== s.bank_last4) {
        if (config.PAYMENT_MODE === 'stripe') throw conflict('use_stripe', 'Change bank details on the Stripe page');
        await t.q("update suppliers set bank_last4 = $2, payout_paused_until = case when bank_last4 is null then null else app_now() + interval '72 hours' end where id = $1", [s.id, i.body.bank_last4]);
        await this.payouts['notify'].user(ctx.userId, 'payout.details_changed', { body: s.bank_last4 ? 'Payouts are paused for 72 hours. If this was not you, contact support right away' : 'Your bank account is saved', link: '/supplier/settings' }, t); await this.payouts['audit'].log(ctx, { action: 'payout.details_change', object: ['supplier', s.id], supplier: s.id }, t);
      }
    }); return { ok: true };
  }
  @Api({ m: 'GET', path: '/v1/supplier/statement', access: 'supplier:withdraw', summary: 'Statement and commission document', query: range.extend({ format: z.enum(['pdf', 'csv']).default('pdf') }) })
  async statement(@C() ctx: Ctx, @In() i: any, @Res() res: Response) {
    const from = i.query.from ?? new Date(this.clock.ms() - 30 * DAY).toISOString().slice(0, 10); const to = i.query.to ?? this.clock.now().toISOString().slice(0, 10);
    const rows = await this.db.s.q("select h.*, a.name as agent, coalesce(o.number, 'Usage') as number from sale_holds h left join orders o on o.id = h.order_id left join agents a on a.id = h.agent_id where h.supplier_id = $1 and h.created_at >= $2::date and h.created_at < $3::date + 1 order by h.created_at", [ctx.supplier!.id, from, to]);
    if (i.query.format === 'csv') { const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`; res.setHeader('content-type', 'text/csv; charset=utf-8').setHeader('content-disposition', `attachment; filename="agentut-sales-${from}.csv"`).send(['date,order,agent,channel,gross,tax,channel_fee,run_cost,commission_rate,commission,your_share,returned', ...rows.map((h) => [h.created_at.toISOString().slice(0, 10), h.number, h.agent, h.channel, ...[h.gross_cents, h.tax_cents, h.fee_cents, h.run_reserve_cents].map((c) => (c / 100).toFixed(2)), h.rate_bps / 100, ...[h.commission_cents, h.supplier_cents, h.reversed_cents].map((c) => (c / 100).toFixed(2))].map(q).join(','))].join('\n')); return; }
    const sum = (k: string) => rows.reduce((a, r) => a + r[k], 0); const L: PdfLine[] = [{ text: 'Agentut', size: 20, bold: true, gap: 10 }, { text: 'Statement and commission document', size: 14, bold: true, gap: 28 }, { text: `${ctx.supplier!.name}, ${from} to ${to}` }, { text: 'Issued by Digital Demons LLC, Wyoming, USA. All amounts in USD' }, { text: '', rule: true, gap: 20 }];
    for (const [k, n] of [['gross_cents', 'Sales'], ['tax_cents', 'Tax collected by Agentut'], ['fee_cents', 'Channel fees'], ['run_reserve_cents', 'Cost of runs'], ['commission_cents', 'Agentut commission'], ['reversed_cents', 'Returned to buyers from your share'], ['supplier_cents', 'Your share before returns']] as const) L.push({ text: n, right: usd(sum(k)), bold: k === 'supplier_cents' });
    L.push({ text: '', rule: true, gap: 24 }, ...rows.slice(0, 200).map((r) => ({ text: `${fmtDate(r.created_at)}  ${r.number}  ${r.agent ?? ''}`, right: `${usd(r.gross_cents)} / ${usd(r.supplier_cents)}`, size: 9 })));
    res.setHeader('content-type', 'application/pdf').setHeader('content-disposition', `attachment; filename="agentut-statement-${from}.pdf"`).send(pdf('Statement', L));
  }
}
