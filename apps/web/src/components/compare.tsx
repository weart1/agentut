'use client';
import { priceLabel, usd } from '@agentut/shared';
import { AgentCard, Button, ButtonLink, cn, Cover, Empty, Load, Rating, Risk, Switch, useApi } from '@agentut/ui';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { useState, type ReactNode } from 'react';

const SERVICE: Record<string, string> = { mail: 'Email', calendar: 'Calendar', files: 'Files', chat: 'Messenger', crm: 'CRM', shop: 'Online store', helpdesk: 'Help desk', sheets: 'Spreadsheets', accounting: 'Accounting', payments: 'Payments', web: 'Web', social: 'Social networks' };
type Row = [string, (a: any) => string, ((a: any) => ReactNode)?];
const ROWS: Row[] = [
  ['Price', (a) => (a.plan ? priceLabel(a.plan.model, a.plan.price_month ?? 0) : '')], ['Runs', (a) => (a.plan?.runs ? `${a.plan.runs.toLocaleString('en-US')} a month` : 'No limit')], ['Above the plan', (a) => (a.plan?.overage_credits ? `${usd(a.plan.overage_credits)} a run` : 'Not offered')], ['Free trial', (a) => (a.plan?.trial_days ? `${a.plan.trial_days} days` : a.plan?.free_runs ? `${a.plan.free_runs} runs` : 'No')],
  ['Rating', (a) => String(a.rating), (a) => <Rating value={a.rating} count={a.reviews_count} />], ['Risk', (a) => a.risk, (a) => <Risk level={a.risk} />], ['Reads', (a) => a.access.reads], ['Asks first', (a) => a.access.asksFirst], ['Never', (a) => a.access.never], ['Works with', (a) => a.connections.map((c: string) => SERVICE[c] ?? c).join(', ') || 'No connections'], ['Where it works', (a) => a.place], ['Languages', (a) => a.languages.join(', ')], ['Models', (a) => a.models.join(', ') || 'No AI model'],
];
/** Two to four agents side by side. Rows that differ are marked, and one switch hides the same ones. */
export function Compare() {
  const sp = useSearchParams(); const router = useRouter(); const ids = (sp.get('ids') ?? '').split(',').filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 4); const [only, setOnly] = useState(false); const q = useApi(ids.length ? `/v1/compare?ids=${ids.join(',')}` : null, { keepPreviousData: true }); const to = (l: string[]) => router.replace(`/compare${l.length ? `?ids=${l.join(',')}` : ''}`, { scroll: false });
  const drop = (id: string) => { to(ids.filter((x) => x !== id)); sessionStorage.setItem('agt_compare', JSON.stringify(ids.filter((x) => x !== id))); };
  if (!ids.length) return <><h1 className="text-title font-bold">Compare agents</h1><Empty icon="compare" text="Choose agents to compare" about="Press the compare sign on a card. You can compare up to four agents." action={{ label: 'Explore agents', href: '/explore' }} /></>;
  return <Load q={q}>{(d: any) => { const rows = ROWS.filter(([, f]) => !only || new Set(d.items.map(f)).size > 1); return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-title font-bold">Compare agents</h1>{d.items.length > 1 && <Switch on={only} onChange={setOnly} label="Show differences only" />}</div>
      <div className="scroll-x -mx-3 px-3 lg:mx-0 lg:overflow-visible lg:px-0" tabIndex={0} role="region" aria-label="Comparison table"><table className="w-full border-separate border-spacing-0 text-sm"><thead><tr><th scope="col" className="lg:sticky lg:top-20 z-10 w-36 bg-page max-sm:hidden"><span className="sr-only">Property</span></th>{d.items.map((a: any) => <th key={a.id} scope="col" className="lg:sticky lg:top-20 z-10 min-w-40 bg-page p-3 text-left align-top font-normal"><span className="flex flex-col gap-2"><Cover icon={a.icon} tone={a.cover} size="icon" /><a href={`/agents/${a.slug}`} className="text-base font-semibold hover:text-brand">{a.name}</a><span className="text-muted">{a.supplier.name}</span><span className="flex flex-wrap gap-2"><ButtonLink size="sm" href={`/agents/${a.slug}`}>Choose</ButtonLink><Button size="sm" look="quiet" onClick={() => drop(a.id)} aria-label={`Remove ${a.name}`}>Remove</Button></span></span></th>)}</tr></thead>
        <tbody>{rows.map(([name, text, view]) => { const diff = d.items.length > 1 && new Set(d.items.map(text)).size > 1; return <tr key={name}><th scope="row" className="border-t p-3 text-left align-top font-medium max-sm:hidden">{name}</th>{d.items.map((a: any) => <td key={a.id} className={cn('border-t p-3 align-top', diff && 'bg-accent')}><span className="mb-0.5 block text-xs text-muted sm:hidden">{name}</span>{view ? view(a) : text(a)}</td>)}</tr>; })}</tbody></table></div>
      {d.items.length < 4 && d.similar.length > 0 && <section><h2 className="mb-4 text-block font-bold">{d.items.length === 1 ? 'Add one more to compare' : 'Similar agents'}</h2><div className="grid-agents">{d.similar.slice(0, 5).map((a: any) => <div key={a.id} className="flex flex-col gap-2"><AgentCard a={a} /><Button look="soft" size="sm" onClick={() => to([...ids, a.id])}>Add to compare</Button></div>)}</div></section>}
    </div>); }}</Load>;
}
