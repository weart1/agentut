export type PlanId = 'free' | 'pro' | 'team' | 'business' | 'enterprise' | 'supplier' | 'supplier_pro';
export interface PlatformPlan { id: PlanId; name: string; audience: 'person' | 'company' | 'supplier'; monthly: number | null; yearly: number | null; includedSeats: number; extraSeat: number; schedules: number; credits: number; logDays: number; features: string[] }
/** Prices are hypotheses from the specification and live in one place so they are easy to change. */
export const PLATFORM_PLANS: PlatformPlan[] = [
  { id: 'free', name: 'Free', audience: 'person', monthly: 0, yearly: 0, includedSeats: 1, extraSeat: 0, schedules: 3, credits: 0, logDays: 30, features: ['Buy and run agents', '3 active schedules', '30-day activity log'] },
  { id: 'pro', name: 'Pro', audience: 'person', monthly: 900, yearly: 9000, includedSeats: 1, extraSeat: 0, schedules: 20, credits: 1000, logDays: 365, features: ['1,000 credits every month', '20 active schedules', 'Priority runs'] },
  { id: 'team', name: 'Team', audience: 'company', monthly: 4900, yearly: 49_000, includedSeats: 5, extraSeat: 800, schedules: 50, credits: 0, logDays: 365, features: ['5 people included, then $8 each', 'Roles and approvals', 'Spending limits', 'One shared invoice'] },
  { id: 'business', name: 'Business', audience: 'company', monthly: 19_900, yearly: 199_000, includedSeats: 20, extraSeat: 900, schedules: 500, credits: 0, logDays: 365, features: ['20 people included, then $9 each', 'Everything in Team', 'SSO', 'Data policies', 'Audit log export'] },
  { id: 'enterprise', name: 'Enterprise', audience: 'company', monthly: null, yearly: null, includedSeats: 0, extraSeat: 0, schedules: 10_000, credits: 0, logDays: 1095, features: ['SCIM', 'Dedicated environment', 'Your own encryption keys', 'SLA and a named manager'] },
  { id: 'supplier', name: 'Supplier', audience: 'supplier', monthly: 0, yearly: 0, includedSeats: 3, extraSeat: 0, schedules: 0, credits: 0, logDays: 365, features: ['All publishing and sales tools'] },
  { id: 'supplier_pro', name: 'Supplier Pro', audience: 'supplier', monthly: 2900, yearly: 29_000, includedSeats: 10, extraSeat: 0, schedules: 0, credits: 0, logDays: 365, features: ['Price tests on two groups', 'Analytics for any period, not only 90 days', 'Team of up to 10'] },
];
export const PLAN_MAP = new Map(PLATFORM_PLANS.map((p) => [p.id, p]));
export function planPrice(id: PlanId, seats: number, period: 'month' | 'year'): number | null {
  const p = PLAN_MAP.get(id)!;
  const base = period === 'year' ? p.yearly : p.monthly;
  if (base === null) return null;
  return base + Math.max(0, seats - p.includedSeats) * p.extraSeat * (period === 'year' ? 10 : 1);
}
export const planHas = (id: PlanId, f: 'org' | 'sso' | 'scim' | 'own_key' | 'data_policy' | 'audit_export'): boolean => {
  if (f === 'org') return ['team', 'business', 'enterprise'].includes(id);
  if (f === 'scim' || f === 'own_key') return id === 'enterprise';
  return ['business', 'enterprise'].includes(id);
};
/** Months of prepaid access for stablecoin purchases: there is no automatic charge from a crypto wallet. */
export const CRYPTO_MONTHS = [1, 3, 12] as const;

export const AWARDS = [
  { id: 'verified', name: 'Verified supplier', condition: 'Identity and payout details are confirmed', gives: 'A mark in the profile, paid agents' },
  { id: 'reliable', name: 'Reliable agent', condition: '90 days on sale and at least 99% successful runs', gives: 'A mark on the card, higher in search' },
  { id: 'buyers_choice', name: "Buyers' choice", condition: 'Rating from 4.7 and at least 100 reviews', gives: 'A place in the home page collection' },
  { id: 'business_ready', name: 'Ready for business', condition: 'Extended security audit is passed', gives: 'Access to the company catalog' },
  { id: 'bronze', name: 'Bronze', condition: '$1,000 in sales after the first $10,000', gives: '14% commission' },
  { id: 'silver', name: 'Silver', condition: '$10,000 in sales after the first $10,000', gives: '12% commission' },
  { id: 'gold', name: 'Gold', condition: '$100,000 in sales after the first $10,000', gives: '10% commission' },
  { id: 'agent_of_month', name: 'Agent of the month', condition: "Editors' choice", gives: 'Promotion and a cash prize' },
] as const;
