/** All amounts are integers: cents for money people see, micros (1/1,000,000 USD) for the cost of a run. */
export type Cents = number;
export type Micros = number;

export const MICROS_PER_CENT = 10_000;
export const centsToMicros = (c: Cents): Micros => c * MICROS_PER_CENT;
/** Costs are rounded up to a cent so the platform never under-counts them. */
export const microsToCents = (m: Micros): Cents => Math.ceil(m / MICROS_PER_CENT);

const assertCents = (...v: number[]) => { for (const n of v) if (!Number.isSafeInteger(n)) throw new Error(`Not an integer amount: ${n}`); };
/** Half-up rounding of amount × basis points, done on integers. */
export const bps = (amount: Cents, points: number): Cents => { assertCents(amount, points); return Math.floor((amount * points + 5000) / 10_000); };

export type Channel = 'card' | 'stablecoin' | 'invoice' | 'app_store' | 'app_store_small' | 'google_play' | 'credits';

export const CHANNEL_FEES: Record<Channel, { bps: number; fixed: Cents; label: string }> = {
  card: { bps: 290, fixed: 30, label: 'Card on the website' },
  stablecoin: { bps: 150, fixed: 0, label: 'Stablecoins on the website' },
  invoice: { bps: 80, fixed: 0, label: 'Bank transfer by invoice' },
  app_store: { bps: 3000, fixed: 0, label: 'App Store, 30%' },
  app_store_small: { bps: 1500, fixed: 0, label: 'App Store, 15%' },
  google_play: { bps: 1500, fixed: 0, label: 'Google Play, 10% + 5%' },
  credits: { bps: 440, fixed: 0, label: 'Agentut credits, average top-up fee' },
};
export function channelFee(channel: Channel, amount: Cents): Cents {
  const f = CHANNEL_FEES[channel];
  return amount === 0 ? 0 : bps(amount, f.bps) + f.fixed;
}

/** Commission ladder approved in the specification. Sales are lifetime sales net of refunds. */
export const COMMISSION_LADDER = [
  { from: 0, bps: 1000, level: 'Starter' },
  { from: 1_000_000, bps: 1500, level: 'Standard' },
  { from: 1_100_000, bps: 1400, level: 'Bronze' },
  { from: 2_000_000, bps: 1200, level: 'Silver' },
  { from: 11_000_000, bps: 1000, level: 'Gold' },
] as const;
export const COMMISSION_MIN_BPS = 1000;
export const COMMISSION_MAX_BPS = 1500;
export const COMMISSION_WARN_AT: Cents = 800_000;

export function commissionFor(lifetimeSales: Cents, ladder: readonly { from: Cents; bps: number; level: string }[] = COMMISSION_LADDER): { bps: number; level: string; nextAt: Cents | null; nextBps: number | null } {
  let i = 0;
  while (i + 1 < ladder.length && lifetimeSales >= ladder[i + 1].from) i++;
  const next = ladder[i + 1];
  return { bps: ladder[i].bps, level: ladder[i].level, nextAt: next?.from ?? null, nextBps: next?.bps ?? null };
}

export interface Split { gross: Cents; tax: Cents; channelFee: Cents; runCost: Cents; base: Cents; commission: Cents; supplier: Cents }

/**
 * Order of deductions from tab 7: tax, channel fee, run cost, commission, the rest goes to the supplier.
 * The commission is rounded down, so the leftover fraction of a cent goes to the supplier.
 */
export function splitSale(p: { gross: Cents; tax?: Cents; channelFee: Cents; runCost: Cents; rateBps: number }): Split {
  const tax = p.tax ?? 0;
  assertCents(p.gross, tax, p.channelFee, p.runCost, p.rateBps);
  if (p.rateBps < COMMISSION_MIN_BPS || p.rateBps > COMMISSION_MAX_BPS) throw new Error('Commission is outside 10–15%');
  const base = p.gross - tax - p.channelFee - p.runCost;
  if (base <= 0) return { gross: p.gross, tax, channelFee: p.channelFee, runCost: p.runCost, base, commission: 0, supplier: base };
  const commission = Math.floor((base * p.rateBps) / 10_000);
  return { gross: p.gross, tax, channelFee: p.channelFee, runCost: p.runCost, base, commission, supplier: base - commission };
}

/** Minimum price = (run cost × runs + fixed fee) ÷ (1 − percentage fee). */
export function minimumPrice(costPerRun: Micros, runs: number, channel: Channel = 'card'): Cents {
  const f = CHANNEL_FEES[channel];
  const cost = microsToCents(costPerRun * runs);
  return Math.ceil(((cost + f.fixed) * 10_000) / (10_000 - f.bps));
}

export interface PriceCheck { ok: boolean; minimum: Cents; perChannel: { channel: Channel; label: string; split: Split }[] }
export function checkPrice(price: Cents, costPerRun: Micros, runs: number, rateBps: number): PriceCheck {
  const runCost = microsToCents(costPerRun * runs);
  const channels: Channel[] = ['card', 'app_store', 'google_play'];
  const perChannel = channels.map((channel) => ({ channel, label: CHANNEL_FEES[channel].label, split: splitSale({ gross: price, channelFee: channelFee(channel, price), runCost, rateBps }) }));
  return { ok: price === 0 || perChannel.every((c) => c.split.base > 0), minimum: Math.max(...channels.map((c) => minimumPrice(costPerRun, runs, c))), perChannel };
}

/** Divides an amount in proportion to weights; the last pieces absorb rounding so the sum is exact. */
export function allocate(total: Cents, weights: number[]): Cents[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) throw new Error('Weights must be positive');
  let used = 0; let acc = 0;
  return weights.map((w) => { acc += w; const upto = Math.round((total * acc) / sum); const part = upto - used; used = upto; return part; });
}

/** Unused share of a paid period, used for upgrades and for agents removed through the supplier's fault. */
export function prorate(amount: Cents, start: Date, end: Date, at: Date): Cents {
  const total = end.getTime() - start.getTime();
  if (total <= 0) return 0;
  const left = Math.min(Math.max(end.getTime() - at.getTime(), 0), total);
  return Math.floor((amount * left) / total);
}

export type CreditBucket = 'free' | 'plan' | 'bought' | 'apple';
/** Free credits are spent first, then plan credits, then purchased ones. */
export const CREDIT_ORDER: CreditBucket[] = ['free', 'plan', 'bought', 'apple'];
export function spendCredits(balance: Partial<Record<CreditBucket, number>>, amount: number): { bucket: CreditBucket; amount: number }[] | null {
  const out: { bucket: CreditBucket; amount: number }[] = [];
  let left = amount;
  for (const b of CREDIT_ORDER) {
    const take = Math.min(balance[b] ?? 0, left);
    if (take > 0) { out.push({ bucket: b, amount: take }); left -= take; }
  }
  return left > 0 ? null : out;
}

export const HOLD_DAYS = 14;
export const HOLD_DAYS_NEW = 30;
export const MIN_PAYOUT: Cents = 5000;
export const PAYOUT_CHANGE_PAUSE_HOURS = 72;
export const DUAL_APPROVAL_REFUND: Cents = 20_000;
export const CRYPTO_LIMITS = { perOrder: 50_000, perMonth: 200_000, newAccount: 10_000, newAccountDays: 7 };
