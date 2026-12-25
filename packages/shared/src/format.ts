import type { Cents } from './money.js';

/** $1,250.00 — cents are dropped only in short prices such as $24/mo. */
export const usd = (c: Cents): string => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const usdShort = (c: Cents): string => (c % 100 === 0 ? `${c < 0 ? '−' : ''}$${Math.abs(c / 100).toLocaleString('en-US')}` : usd(c));

export type PriceModel = 'subscription' | 'usage' | 'run_pack' | 'per_seat' | 'per_result' | 'free';
export function priceLabel(model: PriceModel, cents: Cents, period: 'month' | 'year' | null = 'month'): string {
  if (model === 'free' || cents === 0) return 'Free';
  if (model === 'usage') return `${usd(cents)} per task`;
  if (model === 'per_result') return `${usd(cents)} per result`;
  if (model === 'run_pack') return `${usdShort(cents)} once`;
  const p = period === 'year' ? 'yr' : 'mo';
  return model === 'per_seat' ? `${usdShort(cents)}/seat/${p}` : `${usdShort(cents)}/${p}`;
}
export function buyLabel(model: PriceModel, cents: Cents, period: 'month' | 'year' | null = 'month'): string {
  if (model === 'free' || cents === 0) return 'Add for free';
  if (model === 'usage' || model === 'per_result') return `Add for ${priceLabel(model, cents, period)}`;
  if (model === 'run_pack') return `Buy for ${usdShort(cents)}`;
  return `Subscribe for ${priceLabel(model, cents, period)}`;
}
const parts = (d: Date | string, o: Intl.DateTimeFormatOptions, tz?: string) => new Intl.DateTimeFormat('en-US', { ...o, timeZone: tz }).format(new Date(d));
/** Mar 14, 2027 */
export const fmtDate = (d: Date | string, tz?: string) => parts(d, { month: 'short', day: 'numeric', year: 'numeric' }, tz);
/** 3:30 PM EST */
export const fmtTime = (d: Date | string, tz?: string) => parts(d, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }, tz);
export const fmtDateTime = (d: Date | string, tz?: string) => `${fmtDate(d, tz)}, ${fmtTime(d, tz)}`;
export function fmtAgo(d: Date | string, now = Date.now()): string {
  const s = Math.round((now - new Date(d).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(d);
}
export function fmtDuration(seconds: number | null | undefined): string {
  if (seconds == null) return 'No data yet';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86400 * 2) return `${Math.round(seconds / 3600)} h`;
  return `${Math.round(seconds / 86400)} days`;
}
export const fmtSize = (b: number) => (b < 1000 ? `${b} B` : b < 1e6 ? `${Math.round(b / 1000)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${(b / 1e9).toFixed(1)} GB`);
