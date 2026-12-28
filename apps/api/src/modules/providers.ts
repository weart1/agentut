import { Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { randomBytes, X509Certificate } from 'node:crypto';
import { decodeProtectedHeader, importX509, jwtVerify } from 'jose';
import { channelFee } from '@agentut/shared';
import { config } from '../core/config.js';
import { googleToken } from '../core/google.js';
import { hmac, safeEqual, sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { bad, conflict } from '../core/errors.js';

export interface CreateInput { paymentId: string; orderNumber: string; title: string; supplier: string | null; totalCents: number; taxCents: number; method: 'card' | 'stablecoin' | 'invoice'; recurring: 'month' | 'year' | null; email: string; idempotencyKey: string; successUrl: string; cancelUrl: string }
export interface Created { externalId: string; url: string; expiresAt: Date | null; details?: Record<string, unknown> }
export interface State { state: 'open' | 'processing' | 'paid' | 'failed' | 'expired'; amountCents: number; currency: string; feeCents: number; chargeId: string | null; subscriptionId: string | null; payer: { country?: string; fingerprint?: string; email?: string } }
export interface ProviderEvent { id: string; type: string; object: any; account?: string }
export interface ReportLine { externalId: string; kind: 'charge' | 'refund'; amountCents: number; feeCents: number }

/** The rest of the system does not know who took the money. */
export interface PaymentProvider {
  readonly id: string;
  create(p: CreateInput): Promise<Created>;
  status(externalId: string): Promise<State>;
  refund(p: { chargeId: string; externalId: string; amountCents: number; key: string }): Promise<{ externalId: string }>;
  verifyWebhook(raw: Buffer, headers: Record<string, string | undefined>): ProviderEvent;
  report(day: string): Promise<ReportLine[]>;
}

const stripeClient = () => new Stripe(config.STRIPE_SECRET_KEY ?? 'sk_test_unset');

/** Stripe: Checkout, Billing, Connect Express, stablecoins. Card data never reaches our servers. */
export class StripeProvider implements PaymentProvider {
  readonly id = 'stripe'; private readonly s = stripeClient();
  async create(p: CreateInput): Promise<Created> {
    const sub = p.recurring && p.method === 'card';
    const session = await this.s.checkout.sessions.create({
      mode: sub ? 'subscription' : 'payment', client_reference_id: p.paymentId, customer_email: p.email, currency: 'usd',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: p.totalCents, product_data: { name: p.title, description: p.supplier ? `Supplier: ${p.supplier}. Sold by Digital Demons LLC` : 'Sold by Digital Demons LLC' }, ...(sub ? { recurring: { interval: p.recurring! } } : {}) } }],
      payment_method_types: p.method === 'stablecoin' ? ['crypto'] : p.method === 'invoice' ? ['customer_balance'] : undefined,
      metadata: { payment_id: p.paymentId, order: p.orderNumber }, ...(sub ? { subscription_data: { metadata: { payment_id: p.paymentId } } } : { payment_intent_data: { metadata: { payment_id: p.paymentId } } }),
      success_url: p.successUrl, cancel_url: p.cancelUrl,
    } as any, { idempotencyKey: p.idempotencyKey });
    return { externalId: session.id, url: session.url!, expiresAt: new Date(session.expires_at * 1000) };
  }
  async status(id: string): Promise<State> {
    const x: any = await this.s.checkout.sessions.retrieve(id, { expand: ['payment_intent.latest_charge.balance_transaction'] });
    const invoice = typeof x.invoice === 'string' ? x.invoice : x.invoice?.id; const charge: any = x.payment_intent?.latest_charge ?? (invoice && x.payment_status === 'paid' ? await this.invoiceCharge(invoice) : null);
    const state = x.payment_status === 'paid' ? 'paid' : x.status === 'expired' ? 'expired' : x.status === 'complete' ? 'processing' : 'open';
    return { state, amountCents: x.amount_total ?? 0, currency: x.currency ?? 'usd', feeCents: charge?.balance_transaction?.fee ?? channelFee('card', x.amount_total ?? 0), chargeId: charge?.id ?? null, subscriptionId: typeof x.subscription === 'string' ? x.subscription : x.subscription?.id ?? null, payer: { country: charge?.payment_method_details?.card?.country, fingerprint: charge?.payment_method_details?.card?.fingerprint, email: x.customer_details?.email } };
  }
  /** Which charge paid an invoice, with the fee of the payment system. */
  async invoiceCharge(id: string): Promise<Stripe.Charge | null> {
    const pay = (await this.s.invoicePayments.list({ invoice: id, status: 'paid', limit: 1, expand: ['data.payment.payment_intent'] })).data[0]?.payment; const pi = pay?.payment_intent; const charge = pay?.charge ?? (typeof pi === 'object' ? pi.latest_charge : null); const cid = typeof charge === 'string' ? charge : charge?.id;
    return cid ? this.s.charges.retrieve(cid, { expand: ['balance_transaction'] }) : null;
  }
  async refund(p: { chargeId: string; externalId: string; amountCents: number; key: string }) { const r = await this.s.refunds.create({ charge: p.chargeId, amount: p.amountCents }, { idempotencyKey: p.key }); return { externalId: r.id }; }
  /** The signature is checked on the raw text, before anything reads it. */
  verifyWebhook(raw: Buffer, h: Record<string, string | undefined>): ProviderEvent {
    for (const secret of [config.STRIPE_WEBHOOK_SECRET, config.STRIPE_CONNECT_WEBHOOK_SECRET]) if (secret) try { const e = this.s.webhooks.constructEvent(raw, h['stripe-signature'] ?? '', secret, 300); return { id: e.id, type: e.type, object: e.data.object, account: e.account }; } catch { /* the other secret may fit */ }
    throw bad('bad_signature', 'The signature is not valid');
  }
  async report(day: string): Promise<ReportLine[]> {
    const from = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000); const out: ReportLine[] = [];
    for await (const b of this.s.balanceTransactions.list({ created: { gte: from, lt: from + 86400 }, limit: 100, expand: ['data.source'] })) if (['charge', 'payment', 'refund', 'payment_refund'].includes(b.type)) out.push({ externalId: typeof b.source === 'string' ? b.source : b.source?.id ?? b.id, kind: b.type.includes('refund') ? 'refund' : 'charge', amountCents: Math.abs(b.amount), feeCents: b.fee });
    return out;
  }
  // Connect Express
  async createAccount(p: { country: string; kind: string; email: string }) { const a = await this.s.accounts.create({ type: 'express', country: p.country, email: p.email, business_type: p.kind === 'company' ? 'company' : 'individual', capabilities: { transfers: { requested: true } }, settings: { payouts: { schedule: { interval: 'daily' } } }, ...(p.country === 'US' ? {} : { tos_acceptance: { service_agreement: 'recipient' } }) } as Stripe.AccountCreateParams); return a.id; } // people outside the US only receive money, Stripe has a separate agreement for that
  async onboardingLink(account: string, back: string) { return (await this.s.accountLinks.create({ account, type: 'account_onboarding', return_url: back, refresh_url: back })).url; }
  async transfer(p: { account: string; amountCents: number; payoutId: string }) { const t = await this.s.transfers.create({ destination: p.account, amount: p.amountCents, currency: 'usd', metadata: { payout_id: p.payoutId } }, { idempotencyKey: `payout:${p.payoutId}` }); return t.id; }
  /** Stripe itself pays the bank from the account of the supplier and names only its own payout. These are our transfers inside of it. */
  async transfersIn(account: string, payout: string): Promise<string[]> {
    const out: string[] = []; for await (const b of this.s.balanceTransactions.list({ payout, limit: 100, expand: ['data.source'] }, { stripeAccount: account })) { const from = (b.source as Stripe.Charge | null)?.source_transfer; if (from) out.push(typeof from === 'string' ? from : from.id); } return out;
  }
  /** Brings a whole transfer back from the account of the supplier. */
  async takeBack(transfer: string) { await this.s.transfers.createReversal(transfer, {}, { idempotencyKey: `back:${transfer}` }); }
  /** Makes the subscription what our record says: the next sum, how often, and whether it goes on. No charge happens now. */
  async subscriptionSet(id: string, p: { cents: number | null; period: 'month' | 'year'; end: Date | null; cancel: boolean }) {
    const s = await this.s.subscriptions.retrieve(id); if (['canceled', 'incomplete_expired'].includes(s.status)) return; const item = s.items.data[0]; const every = item.price.recurring?.interval; const same = p.cents === null || (item.price.unit_amount === p.cents && every === p.period);
    if (same && s.cancel_at_period_end === p.cancel) return;
    await this.s.subscriptions.update(id, { cancel_at_period_end: p.cancel, proration_behavior: 'none', ...(same ? {} : { items: [{ id: item.id, price_data: { currency: 'usd', product: typeof item.price.product === 'string' ? item.price.product : item.price.product.id, unit_amount: p.cents!, recurring: { interval: p.period } } }] }), ...(!same && every !== p.period && p.end ? { trial_end: Math.floor(p.end.getTime() / 1000) } : {}) });
  }
  async subscriptionEnd(id: string) { const s = await this.s.subscriptions.retrieve(id); if (s.status !== 'canceled') await this.s.subscriptions.cancel(id); }
  /** A page of Stripe where the person puts another card. The number never reaches us. */
  async cardPage(id: string, back: string) { const s = await this.s.subscriptions.retrieve(id); return (await this.s.billingPortal.sessions.create({ customer: typeof s.customer === 'string' ? s.customer : s.customer.id, return_url: back, flow_data: { type: 'payment_method_update', after_completion: { type: 'redirect', redirect: { return_url: back } } } })).url; }
  /** The new card of the person pays for this subscription too, and for what is still open. */
  async payOpen(id: string) {
    const s = await this.s.subscriptions.retrieve(id, { expand: ['customer'] }); const pm = (s.customer as Stripe.Customer).invoice_settings?.default_payment_method; const card = typeof pm === 'string' ? pm : pm?.id;
    if (card && card !== (typeof s.default_payment_method === 'string' ? s.default_payment_method : s.default_payment_method?.id)) await this.s.subscriptions.update(id, { default_payment_method: card });
    for (const v of (await this.s.invoices.list({ subscription: id, status: 'open', limit: 3 })).data) await this.s.invoices.pay(v.id!, card ? { payment_method: card } : {});
  }
}

/**
 * Built-in test provider. It keeps its own small register and sends events in Stripe's format,
 * signed the same way, so webhooks, repeats and ordering are tested on the real code path.
 */
export class SandboxProvider implements PaymentProvider {
  readonly id = 'sandbox'; private readonly s = stripeClient();
  constructor(private readonly db: Db) {}
  async create(p: CreateInput): Promise<Created> {
    const existing = await this.db.s.one('select session_id from sandbox_charges where payment_id = $1', [p.paymentId]);
    const id = existing?.session_id ?? `cs_test_${randomBytes(16).toString('hex')}`;
    if (!existing) await this.db.s.insert('sandbox_charges', { session_id: id, payment_id: p.paymentId, method: p.method, amount_cents: p.totalCents, recurring: !!p.recurring && p.method === 'card' }, '');
    return { externalId: id, url: `${config.WEB_URL}/pay/${id}`, expiresAt: null };
  }
  async status(id: string): Promise<State> {
    const c = await this.db.s.one('select * from sandbox_charges where session_id = $1', [id]);
    if (!c) throw new Error('Unknown test payment');
    return { state: c.state, amountCents: c.amount_cents, currency: 'usd', feeCents: channelFee(c.method === 'stablecoin' ? 'stablecoin' : c.method === 'invoice' ? 'invoice' : 'card', c.amount_cents), chargeId: c.charge_id, subscriptionId: c.recurring ? `sub_test_${id.slice(8, 24)}` : null, payer: { fingerprint: c.card ? sha256(c.card).slice(0, 16) : undefined } };
  }
  async refund(p: { chargeId: string; externalId: string; amountCents: number; key: string }) {
    const c = await this.db.s.one('update sandbox_charges set refunded_cents = refunded_cents + $2 where session_id = $1 and refunded_cents + $2 <= amount_cents returning *', [p.externalId, p.amountCents]);
    if (!c) throw new Error('The refund is larger than the payment');
    return { externalId: `re_test_${sha256(p.key).slice(0, 20)}` };
  }
  verifyWebhook(raw: Buffer, h: Record<string, string | undefined>): ProviderEvent {
    try { const e = this.s.webhooks.constructEvent(raw, h['stripe-signature'] ?? '', config.STRIPE_WEBHOOK_SECRET, 300); return { id: e.id, type: e.type, object: e.data.object }; } catch { throw bad('bad_signature', 'The signature is not valid'); }
  }
  /** Builds a signed event the way Stripe would. */
  event(type: string, object: Record<string, unknown>, id = `evt_test_${randomBytes(12).toString('hex')}`): { raw: Buffer; signature: string; id: string } {
    const payload = JSON.stringify({ id, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } });
    return { raw: Buffer.from(payload), signature: this.s.webhooks.generateTestHeaderString({ payload, secret: config.STRIPE_WEBHOOK_SECRET }), id };
  }
  async report(day: string): Promise<ReportLine[]> {
    const rows = await this.db.s.q("select * from sandbox_charges where state = 'paid' and method <> 'setup' and paid_at >= $1::date and paid_at < $1::date + 1", [day]);
    return rows.map((c) => ({ externalId: c.charge_id, kind: 'charge' as const, amountCents: c.amount_cents, feeCents: channelFee(c.method === 'stablecoin' ? 'stablecoin' : c.method === 'invoice' ? 'invoice' : 'card', c.amount_cents) }));
  }
}

export interface CryptoInvoice { id: string; address: string; amountCoin: number; expiresAt: string; pageUrl?: string }
/** Backup partner, switched on only if Stripe refuses stablecoins. The partner holds, converts and screens; we never touch keys. */
export class CryptoPartner {
  readonly id = 'crypto';
  get enabled() { return !!config.CRYPTO_PARTNER_URL; }
  private async call(path: string, body: unknown): Promise<any> { const raw = JSON.stringify(body); const r = await fetch(`${config.CRYPTO_PARTNER_URL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': hmac(config.CRYPTO_WEBHOOK_SECRET, raw) }, body: raw, signal: AbortSignal.timeout(10_000) }); if (!r.ok) throw new Error(`Crypto partner answered ${r.status}`); return r.json(); }
  createInvoice(p: { paymentId: string; usdCents: number; coin: string; network: string }): Promise<CryptoInvoice> { return this.call('/invoices', p); }
  refund(p: { invoiceId: string; usdCents: number; key: string }): Promise<{ id: string }> { return this.call('/refunds', p); }
  verify(raw: Buffer, sig: string | undefined): any { if (!sig || !safeEqual(sig, hmac(config.CRYPTO_WEBHOOK_SECRET, raw))) throw bad('bad_signature', 'The signature is not valid'); return JSON.parse(raw.toString()); }
}

export interface StorePurchase { store: 'apple' | 'google'; externalId: string; originalId: string; productId: string; expiresAt: Date | null; revoked: boolean; priceCents: number | null; currency: string | null; accountToken: string | null; sandbox: boolean }
/** App Store: a signed transaction is accepted only when its certificate chain ends at Apple's root. */
export async function verifyAppleTransaction(jws: string, now = new Date()): Promise<StorePurchase> {
  const h = decodeProtectedHeader(jws); const chain = (h.x5c ?? []).map((c) => new X509Certificate(Buffer.from(c, 'base64')));
  if (h.alg !== 'ES256' || chain.length !== 3) throw bad('store_signature', 'The store receipt is not valid');
  const [leaf, mid, root] = chain;
  const ok = leaf.verify(mid.publicKey) && mid.verify(root.publicKey) && root.verify(root.publicKey) && root.fingerprint256.replace(/:/g, '').toLowerCase() === config.APPLE_ROOT_CERT_SHA256 && chain.every((c) => new Date(c.validFrom) <= now && new Date(c.validTo) >= now);
  if (!ok) throw bad('store_signature', 'The store receipt is not valid');
  const { payload: p } = await jwtVerify(jws, await importX509(leaf.toString(), 'ES256'), { currentDate: now }) as any;
  if (p.bundleId !== config.APPLE_BUNDLE_ID) throw bad('store_signature', 'The receipt belongs to another app');
  return { store: 'apple', externalId: p.transactionId, originalId: p.originalTransactionId, productId: p.productId, expiresAt: p.expiresDate ? new Date(p.expiresDate) : null, revoked: !!p.revocationDate, priceCents: p.price != null ? Math.round(p.price / 10) : null, currency: p.currency ?? null, accountToken: p.appAccountToken ?? null, sandbox: p.environment !== 'Production' };
}
/** Google Play: the purchase token is checked with Google, the app is never trusted. */
export async function verifyGooglePurchase(packageName: string, token: string): Promise<StorePurchase> {
  if (!config.GOOGLE_PLAY_KEY) throw bad('store_unavailable', 'Google Play purchases are not switched on');
  const r = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`, { headers: { authorization: `Bearer ${await googleToken('https://www.googleapis.com/auth/androidpublisher')}` } });
  if (!r.ok) throw bad('store_signature', 'Google Play does not know this purchase');
  const p = await r.json() as any; const line = p.lineItems?.[0]; const price = line?.autoRenewingPlan?.recurringPrice;
  return { store: 'google', externalId: p.latestOrderId, originalId: token, productId: line?.productId, expiresAt: line?.expiryTime ? new Date(line.expiryTime) : null, revoked: ['SUBSCRIPTION_STATE_EXPIRED', 'SUBSCRIPTION_STATE_ON_HOLD'].includes(p.subscriptionState), priceCents: price ? Number(price.units ?? 0) * 100 + Math.round((price.nanos ?? 0) / 1e7) : null, currency: price?.currencyCode ?? null, accountToken: p.externalAccountIdentifiers?.obfuscatedExternalAccountId ?? null, sandbox: !!p.testPurchase };
}

/** Until the bank is connected nobody can pay, and nothing pretends to be a payment. */
export const paymentsClosed = () => conflict('payments_closed', 'Paid plans are not open yet. Free agents work now');

@Injectable()
export class Providers {
  readonly stripe = new StripeProvider(); readonly sandbox: SandboxProvider; readonly crypto = new CryptoPartner();
  constructor(db: Db) { this.sandbox = new SandboxProvider(db); }
  /** Provider for new card payments. */
  get main(): PaymentProvider { if (config.PAYMENT_MODE === 'off') throw paymentsClosed(); return config.PAYMENT_MODE === 'stripe' ? this.stripe : this.sandbox; }
  byId(id: string): PaymentProvider { if (id === 'stripe') return this.stripe; if (id === 'sandbox') return this.sandbox; throw new Error(`Unknown provider ${id}`); }
}
