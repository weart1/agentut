export type Region = 'us' | 'eu';
export interface Country { code: string; name: string; region: Region; vat: number | null; eu: boolean; wave: 1 | 2 | 3 | 4; payouts: boolean }

const eu = (code: string, name: string, vat: number, wave: 2 | 4 = 4): Country => ({ code, name, region: 'eu', vat, eu: true, wave, payouts: true });
/**
 * Standard VAT rates in basis points for electronically supplied services.
 * Rates are configuration: the tax consultant confirms them before a country opens.
 */
export const COUNTRIES: Country[] = [
  { code: 'US', name: 'United States', region: 'us', vat: null, eu: false, wave: 1, payouts: true },
  eu('IE', 'Ireland', 2300, 2), eu('NL', 'Netherlands', 2100, 2),
  { code: 'GB', name: 'United Kingdom', region: 'eu', vat: 2000, eu: false, wave: 3, payouts: true },
  eu('DE', 'Germany', 1900), eu('FR', 'France', 2000), eu('AT', 'Austria', 2000), eu('BE', 'Belgium', 2100), eu('BG', 'Bulgaria', 2000),
  eu('HR', 'Croatia', 2500), eu('CY', 'Cyprus', 1900), eu('CZ', 'Czechia', 2100), eu('DK', 'Denmark', 2500), eu('EE', 'Estonia', 2400),
  eu('FI', 'Finland', 2550), eu('GR', 'Greece', 2400), eu('HU', 'Hungary', 2700), eu('IT', 'Italy', 2200), eu('LV', 'Latvia', 2100),
  eu('LT', 'Lithuania', 2100), eu('LU', 'Luxembourg', 1700), eu('MT', 'Malta', 1800), eu('PL', 'Poland', 2300), eu('PT', 'Portugal', 2300),
  eu('RO', 'Romania', 2100), eu('SK', 'Slovakia', 2300), eu('SI', 'Slovenia', 2200), eu('ES', 'Spain', 2100), eu('SE', 'Sweden', 2500),
];
export const COUNTRY_MAP = new Map(COUNTRIES.map((c) => [c.code, c]));
/** Suppliers may come from more countries than buyers. Countries outside this list can publish only free agents. */
export const PAYOUT_COUNTRIES = new Set([...COUNTRIES.map((c) => c.code), 'CA', 'AU', 'NZ', 'JP', 'SG', 'CH', 'NO', 'IS', 'LI', 'MX', 'BR', 'IN', 'TH', 'HK']);
export const regionOf = (code: string | null | undefined): Region => COUNTRY_MAP.get(code ?? 'US')?.region ?? 'us';
export const hasWithdrawalRight = (code: string | null | undefined): boolean => regionOf(code) === 'eu' && COUNTRY_MAP.has(code ?? '');

/** Demo sales-tax rates for US states where the company is registered. Stripe Tax replaces this in production. */
export const US_STATE_TAX: Record<string, number> = { NY: 400, TX: 625, WA: 650, PA: 600, CO: 290 };

export interface TaxQuote { rateBps: number; taxCents: number; netCents: number; totalCents: number; kind: 'none' | 'sales_tax' | 'vat' | 'reverse_charge'; inclusive: boolean; label: string }
/**
 * Listing prices never include tax in the USA. In the EU and UK personal buyers see one price with VAT inside it.
 * A company with a valid VAT number pays without VAT (reverse charge).
 */
export function quoteTax(p: { netCents: number; country: string; state?: string | null; business?: boolean; vatValid?: boolean; storeCollects?: boolean }): TaxQuote {
  const none = (label: string, kind: TaxQuote['kind'] = 'none'): TaxQuote => ({ rateBps: 0, taxCents: 0, netCents: p.netCents, totalCents: p.netCents, kind, inclusive: false, label });
  if (p.storeCollects) return none('Tax is handled by the store');
  const c = COUNTRY_MAP.get(p.country);
  if (!c) throw new Error('Country is not supported');
  if (c.vat !== null) {
    if (p.business && p.vatValid) return none('Reverse charge: VAT is paid by the customer', 'reverse_charge');
    const taxCents = Math.round((p.netCents * c.vat) / 10_000);
    return { rateBps: c.vat, taxCents, netCents: p.netCents, totalCents: p.netCents + taxCents, kind: 'vat', inclusive: !p.business, label: `VAT ${c.vat / 100}% (${c.name})` };
  }
  const rate = US_STATE_TAX[p.state ?? ''] ?? 0;
  if (!rate) return none('No sales tax');
  const taxCents = Math.round((p.netCents * rate) / 10_000);
  return { rateBps: rate, taxCents, netCents: p.netCents, totalCents: p.netCents + taxCents, kind: 'sales_tax', inclusive: false, label: `Sales tax ${rate / 100}% (${p.state})` };
}

const VAT_PATTERNS: Record<string, RegExp> = {
  IE: /^IE\d[A-Z0-9+*]\d{5}[A-Z]{1,2}$/, NL: /^NL\d{9}B\d{2}$/, GB: /^GB(\d{9}|\d{12})$/, DE: /^DE\d{9}$/, FR: /^FR[A-Z0-9]{2}\d{9}$/, ES: /^ES[A-Z0-9]\d{7}[A-Z0-9]$/, IT: /^IT\d{11}$/, PL: /^PL\d{10}$/, BE: /^BE[01]\d{9}$/, AT: /^ATU\d{8}$/, SE: /^SE\d{12}$/, DK: /^DK\d{8}$/, FI: /^FI\d{8}$/, PT: /^PT\d{9}$/, LU: /^LU\d{8}$/,
};
export function vatFormatOk(vat: string, country: string): boolean {
  const v = vat.toUpperCase().replace(/[\s.-]/g, '');
  return (VAT_PATTERNS[country] ?? new RegExp(`^${country === 'GR' ? 'EL' : country}[A-Z0-9]{8,12}$`)).test(v);
}

export const US_STATES: [code: string, name: string][] = 'AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming'.split('|').map((x) => [x.slice(0, 2), x.slice(3)]);
