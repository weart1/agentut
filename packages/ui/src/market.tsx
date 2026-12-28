'use client';
import { priceLabel, usd, usdShort } from '@agentut/shared';
import { Link } from './link';
import type { ReactNode } from 'react';
import { cn, Tag } from './base';
import { Icon } from './icon';

const TONES: Record<string, string> = { blue: 'cover-blue', sky: 'cover-teal', teal: 'cover-teal', orange: 'cover-orange', violet: 'cover-violet', purple: 'cover-violet', pink: 'cover-violet', red: 'cover-orange', green: 'cover-teal' };
/** The picture of an agent. Without an uploaded one it is a gradient with an icon of the set. */
export function Cover({ icon, tone, src, size = 'card', children, zoom }: { icon?: string; tone?: string; src?: string | null; size?: 'row' | 'small' | 'icon' | 'card' | 'hero'; children?: ReactNode; zoom?: boolean }) {
  const flat = size === 'row' || size === 'small' || size === 'icon'; const box = { row: 'size-6 rounded-tick', small: 'size-8 rounded-ctl', icon: 'size-12 rounded-ctl', card: 'aspect-4/3 w-full rounded-card', hero: cn('aspect-4/3 w-full rounded-hero', !src && 'sm:aspect-16/9') }[size]; const s = { row: 14, small: 18, icon: 24, card: 40, hero: 88 }[size];
  return (
    <span className={cn('relative block shrink-0 overflow-hidden', box)}>
      <span className={cn('absolute inset-0 flex items-center justify-center', TONES[tone ?? 'blue'] ?? 'cover-blue', zoom && 'transition-transform duration-200 group-hover:scale-102')}>
        {src ? <img src={src} alt="" loading="lazy" className="size-full object-cover" /> : <>{!flat && <><span className="absolute -right-6 -top-10 size-2/5 rounded-full bg-page/15" /><span className="absolute -bottom-8 left-4 size-1/4 rounded-full bg-page/15" /></>}<span className={cn('relative flex items-center justify-center', flat ? 'text-page' : 'rounded-card bg-page/92 p-4 text-brand', size === 'hero' && 'rounded-hero p-8')}><Icon name={icon ?? 'spark'} size={s} /></span></>}
      </span>{children}
    </span>
  );
}
export interface CardAgent { id: string; slug: string; name: string; tagline: string; icon: string; cover: string; cover_url: string | null; supplier: { id: string; slug: string; name: string; verified: boolean }; rating: number | null; reviews_count: number; price: { cents: number | null; list_cents: number | null; model: string; trial_days: number }; segment: string[]; business_ready?: boolean; sponsored?: boolean; campaign_id?: string; published_at?: string; risk?: string }
export function Price({ cents, list, model, period = 'month', size = 'card' }: { cents: number | null; list?: number | null; model: string; period?: 'month' | 'year'; size?: 'card' | 'page' }) {
  const off = list && cents !== null && list > cents ? Math.round((1 - cents / list) * 100) : 0;
  return <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={cn('num font-bold', size === 'page' ? 'text-title sm:text-price' : 'text-base sm:text-block', off && 'text-success')}>{priceLabel(model as 'free', cents ?? 0, period)}</span>{!!off && <><span className="num rounded-full bg-success-bg px-2 py-0.5 text-xs font-medium text-success">−{off}%</span><s className="num text-sm text-muted"><span className="sr-only">Before </span>{usdShort(list!)}</s></>}</span>;
}
export const Rating = ({ value, count, className }: { value: number | null; count: number; className?: string }) => <span className={cn('num inline-flex items-center gap-1 text-sm text-muted', className)}>{value !== null ? <><Icon name="star" size={14} className="fill-current" /><span className="sr-only">Rating </span>{value.toFixed(1)} · {count} {count === 1 ? 'review' : 'reviews'}</> : count ? `${count} ${count === 1 ? 'review' : 'reviews'}` : 'No reviews yet'}</span>;
export const Stars = ({ n, size = 16 }: { n: number; size?: number }) => <span role="img" aria-label={`${n} of 5`} className="inline-flex">{[1, 2, 3, 4, 5].map((i) => <Icon key={i} name="star" size={size} className={i <= n ? 'fill-current text-warning' : 'text-line'} />)}</span>;
export function AgentCard({ a, action, onOpen }: { a: CardAgent; action?: ReactNode; onOpen?: () => void }) {
  const tags = [a.sponsored && <Tag key="s" tone="white">Sponsored</Tag>, a.price.trial_days > 0 && <Tag key="t" tone="pink">Free trial</Tag>, a.segment.length === 1 && a.segment[0] === 'b2b' && <Tag key="b" tone="blue">For business</Tag>, !a.reviews_count && <Tag key="n" tone="white">New</Tag>].filter(Boolean).slice(0, 2);
  return (
    <article className="group relative flex min-w-0 flex-col">
      <Link href={`/agents/${a.slug}`} onClick={onOpen} className="flex min-w-0 flex-col gap-2 after:absolute after:inset-0">
        <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted"><span className="truncate">{a.supplier.name}</span>{a.supplier.verified && <Icon name="ok" size={14} className="text-success" label="Verified supplier" />}</span>
        <Cover icon={a.icon} tone={a.cover} src={a.cover_url} zoom>{tags.length > 0 && <span className="absolute bottom-2.5 left-2.5 flex max-w-[calc(100%-1.25rem)] flex-wrap gap-1">{tags}</span>}</Cover>
        <span className="mt-1 flex flex-col gap-1"><Price cents={a.price.cents} list={a.price.list_cents} model={a.price.model} /><span className="line-clamp-2 text-sm"><span className="font-semibold">{a.name}.</span> {a.tagline}</span><Rating value={a.rating} count={a.reviews_count} /></span>
      </Link>
      {action && <span className="absolute right-2 top-9 z-10">{action}</span>}
    </article>
  );
}
export const CardBones = ({ n = 8 }: { n?: number }) => <div role="status" aria-label="Loading agents" className="grid-agents">{Array.from({ length: n }, (_, i) => <div key={i} className="flex animate-pulse flex-col gap-2"><div className="h-4 w-1/2 rounded-full bg-panel" /><div className="aspect-4/3 rounded-card bg-panel" /><div className="h-5 w-1/3 rounded-full bg-panel" /><div className="h-10 rounded-ctl bg-panel" /></div>)}</div>;
/** What an agent can reach, in three lines. It always stands above the button that takes money. */
export function Access({ access, className }: { access: { reads: string; asksFirst: string; never: string }; className?: string }) {
  return <section aria-label="What it can access" className={cn('rounded-card bg-panel p-4 text-sm', className)}><h2 className="mb-2 text-base font-bold">What it can access</h2><dl className="flex flex-col gap-1.5">{([['eye', 'Reads', access.reads], ['hand', 'Asks first', access.asksFirst], ['ban', 'Never', access.never]] as const).map(([icon, k, v]) => <div key={k} className="flex gap-2"><Icon name={icon} size={18} className="mt-0.5 text-muted" /><dt className="shrink-0 font-medium">{k}:</dt><dd className="min-w-0">{v.charAt(0).toLowerCase() + v.slice(1)}</dd></div>)}</dl></section>;
}
export const Amount = ({ cents, sign }: { cents: number; sign?: boolean }) => <span className="num">{sign && cents > 0 ? '+' : ''}{usd(cents)}</span>;
