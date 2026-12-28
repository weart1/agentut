'use client';
import { Button, Check, Chip, cn, Dialog, Empty, Icon, query, Select, useApi } from '@agentut/ui';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { useEffect, useMemo, useState } from 'react';
import { AgentGrid, Demand, Feed } from './agents';
import { track } from './cookies';
import { remember } from './search';

const KEYS = ['category', 'segment', 'min_price', 'max_price', 'rating', 'connections', 'platform', 'language', 'risk', 'place', 'trial', 'award', 'sort'] as const; type Filters = Partial<Record<(typeof KEYS)[number], string>>;
const PRICE: [string, string][] = [['0', 'Free'], ['1000', 'Up to $10'], ['2000', 'Up to $20'], ['5000', 'Up to $50'], ['', 'Any price']];
const LANG = [['', 'Any'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['nl', 'Dutch'], ['it', 'Italian'], ['pt', 'Portuguese']];
const NAMES: Record<string, Record<string, string>> = { segment: { b2c: 'For myself', b2b: 'For business' }, risk: { low: 'Low risk', medium: 'Up to medium risk', high: 'Any risk' }, place: { cloud: 'Agentut cloud', device: 'On your computer', supplier: 'Supplier server' }, platform: { web: 'Web', ios: 'iPhone', android: 'Android', macos: 'Mac', windows: 'Windows' }, trial: { 1: 'Free trial' } };
/** Search and filters. Everything is in the address, so a link shows the same list. */
export function Catalog({ first, fixed, title, initial }: { first?: any; fixed?: Filters; title: string; initial: string }) {
  const router = useRouter(); const sp = useSearchParams(); const q = sp.get('q') ?? ''; const f = useMemo(() => { const o: Filters = {}; for (const k of KEYS) { const v = sp.get(k); if (v) o[k] = v; } return o; }, [sp]); const [open, setOpen] = useState(false);
  const cats = useApi('/v1/categories'); const cons = useApi('/v1/connectors'); const path = `/v1/agents${query({ q, ...f, ...fixed })}`; useEffect(() => { if (q) { remember(q); track('search'); } }, [q]);
  const set = (p: Filters) => { const n = { ...f, ...p }; router.replace(`${location.pathname}${query({ q, ...n })}`, { scroll: false }); }; const on = Object.entries(f).filter(([k]) => k !== 'sort'); const name = (k: string, v: string) => (k === 'category' ? cats.data?.items.find((c: any) => c.slug === v)?.name ?? v : k === 'connections' ? v.split(',').map((x) => cons.data?.items.find((c: any) => c.id === x)?.name ?? x).join(', ') : k === 'max_price' ? (v === '0' ? 'Free' : `Up to $${Number(v) / 100}`) : k === 'rating' ? `Rating from ${v}` : k === 'language' ? LANG.find((x) => x[0] === v)?.[1] ?? v : NAMES[k]?.[v] ?? v);
  const near = useApi(q ? `/v1/agents${query({ sort: 'popular', limit: 5 })}` : null); const picked = (f.connections ?? '').split(',').filter(Boolean);
  const none = <div className="flex flex-col gap-8"><Empty icon="search" text={q ? `Nothing matches “${q}” yet` : 'Nothing matches these filters'} about="Remove a filter, use other words or ask suppliers to make such an agent."><div className="flex flex-wrap justify-center gap-2">{on.length > 0 && <Button look="quiet" onClick={() => router.replace(`${location.pathname}${query({ q })}`)}>Clear filters</Button>}<Demand query={q} category={fixed?.category ?? f.category} /></div></Empty>{near.data?.items.length > 0 && <section><h2 className="mb-4 text-block font-bold">Popular right now</h2><AgentGrid items={near.data.items} /></section>}</div>;
  const form = <div className="flex flex-col gap-5">
    {!fixed?.category && <Select label="Category" value={f.category ?? ''} onChange={(e) => set({ category: e.target.value })} options={[{ value: '', label: 'All categories' }, ...(cats.data?.items ?? []).map((c: any) => ({ value: c.slug, label: `${c.name} (${c.agents})` }))]} />}
    <Group title="For whom">{Object.entries(NAMES.segment).map(([v, l]) => <Chip key={v} on={f.segment === v} onClick={() => set({ segment: f.segment === v ? '' : v })}>{l}</Chip>)}</Group>
    <Group title="Price a month">{PRICE.map(([v, l]) => <Chip key={l} on={(f.max_price ?? '') === v} onClick={() => set({ max_price: v })}>{l}</Chip>)}<Chip on={f.trial === '1'} onClick={() => set({ trial: f.trial ? '' : '1' })}>Free trial</Chip></Group>
    <Group title="Rating">{['4.5', '4', '3'].map((v) => <Chip key={v} on={f.rating === v} onClick={() => set({ rating: f.rating === v ? '' : v })}>From {v}</Chip>)}</Group>
    <Group title="Risk">{Object.entries(NAMES.risk).slice(0, 2).map(([v, l]) => <Chip key={v} on={f.risk === v} onClick={() => set({ risk: f.risk === v ? '' : v })}>{l}</Chip>)}</Group>
    <Group title="Where it works">{Object.entries(NAMES.place).map(([v, l]) => <Chip key={v} on={f.place === v} onClick={() => set({ place: f.place === v ? '' : v })}>{l}</Chip>)}</Group>
    <Group title="Device">{Object.entries(NAMES.platform).map(([v, l]) => <Chip key={v} on={f.platform === v} onClick={() => set({ platform: f.platform === v ? '' : v })}>{l}</Chip>)}</Group>
    <Select label="Language" value={f.language ?? ''} onChange={(e) => set({ language: e.target.value })} options={LANG.map(([value, label]) => ({ value, label }))} />
    <fieldset><legend className="mb-1 text-sm font-medium">Works with</legend><div className="max-h-56 overflow-y-auto">{(cons.data?.items ?? []).map((c: any) => <Check key={c.id} label={c.name} checked={picked.includes(c.id)} onChange={() => set({ connections: (picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id]).join(',') })} />)}</div></fieldset>
  </div>;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3"><h1 className="text-title font-bold">{title}</h1><label className="flex h-9 items-center gap-1 text-sm"><span className="text-muted">Sort:</span><select value={f.sort ?? 'relevance'} onChange={(e) => set({ sort: e.target.value })} className="h-9 rounded-ctl bg-page font-medium"><option value="relevance">Best match</option><option value="popular">Popular</option><option value="new">New</option><option value="rating">Best rated</option><option value="price">Price: low to high</option></select></label></div>
      <div className="flex flex-wrap items-center gap-2"><Chip icon="filter" onClick={() => setOpen(true)} className="lg:hidden">Filters{on.length > 0 && ` · ${on.length}`}</Chip>{on.map(([k, v]) => <Chip key={k} on aria-label={`Remove filter ${name(k, v!)}`} onClick={() => set({ [k]: '' })}>{name(k, v!)}<Icon name="close" size={14} /></Chip>)}{on.length > 0 && <button type="button" onClick={() => router.replace(`${location.pathname}${query({ q })}`)} className="min-h-9 px-2 text-sm text-brand">Clear all</button>}</div>
      <div className="flex gap-8"><aside aria-label="Filters" className="hidden w-60 shrink-0 lg:block"><div className="sticky top-24 max-h-[calc(100dvh-7rem)] overflow-y-auto pb-6 pr-2">{form}</div></aside><div className={cn('min-w-0 flex-1 lg:[&_.grid-agents]:grid-cols-3 xl:[&_.grid-agents]:grid-cols-4')}><Feed key={path} path={path} first={path === initial ? first : undefined} none={none} /></div></div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Filters" side>{form}<div className="sticky bottom-0 -mx-6 mt-6 border-t bg-page px-6 py-4"><Button wide onClick={() => setOpen(false)}>Show agents</Button></div></Dialog>
    </div>
  );
}
const Group = ({ title, children }: { title: string; children: React.ReactNode }) => <div role="group" aria-label={title}><p className="mb-2 text-sm font-medium">{title}</p><div className="flex flex-wrap gap-2">{children}</div></div>;
