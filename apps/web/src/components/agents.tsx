'use client';
import { AgentCard, api, Button, ButtonLink, CardBones, cn, Dialog, Empty, ErrorBox, Icon, Input, Money, More, Select, TextArea, useAct, useApi, useList, type CardAgent } from '@agentut/ui';
import { usd } from '@agentut/shared';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { signInUrl, useMe } from '@/lib/me';

// ---- saved agents and the list for comparison ----
const Pick = createContext<{ ids: string[]; toggle: (id: string) => void }>({ ids: [], toggle: () => {} });
export const useCompare = () => useContext(Pick);
export function CompareProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<string[]>([]); useEffect(() => { try { setIds(JSON.parse(sessionStorage.getItem('agt_compare') ?? '[]')); } catch { /* empty */ } }, []);
  const toggle = useCallback((id: string) => setIds((l) => { const n = l.includes(id) ? l.filter((x) => x !== id) : [...l, id].slice(-4); sessionStorage.setItem('agt_compare', JSON.stringify(n)); return n; }), []);
  return <Pick.Provider value={{ ids, toggle }}>{children}{ids.length > 0 && <div className="fixed inset-x-3 bottom-18 z-20 mx-auto flex max-w-lg items-center gap-3 rounded-card border bg-page p-3 shadow-pop sm:bottom-4"><span className="flex-1 text-sm">{ids.length} of 4 to compare</span><Button look="quiet" size="sm" onClick={() => ids.forEach(toggle)}>Clear</Button><ButtonLink size="sm" href={`/compare?ids=${ids.join(',')}`}>Compare</ButtonLink></div>}</Pick.Provider>;
}
export function useSaved() {
  const { me } = useMe(); const q = useApi<{ items: CardAgent[] }>(me ? '/v1/favorites' : null); const { act } = useAct(); const router = useRouter(); const has = (id: string) => !!q.data?.items.some((a) => a.id === id);
  return { has, items: q.data?.items, q, toggle: (a: { id: string }) => { if (!me) { router.push(signInUrl(location.pathname + location.search)); return; } const on = has(a.id); void act('save', () => (on ? api.del(`/v1/favorites/${a.id}`) : api.put(`/v1/favorites/${a.id}`, {})), { done: on ? 'Removed from saved agents' : 'Saved. Find it in your account', reload: '/v1/favorites' }); } };
}
function CardTools({ a }: { a: CardAgent }) {
  const s = useSaved(); const c = useCompare(); const on = s.has(a.id); const cmp = c.ids.includes(a.id); const b = 'flex size-9 items-center justify-center rounded-full bg-page';
  return <span className="flex flex-col gap-1.5"><button type="button" aria-pressed={on} aria-label={`Save ${a.name}`} title="Save" onClick={() => s.toggle(a)} className={cn(b, on ? 'text-brand' : 'text-ink')}><Icon name="saved" size={18} className={on ? 'fill-current' : ''} /></button><button type="button" aria-pressed={cmp} aria-label={`Compare ${a.name}`} title="Compare" onClick={() => c.toggle(a.id)} className={cn(b, 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-sm:hidden', cmp && 'text-brand opacity-100')}><Icon name="compare" size={18} /></button></span>;
}
export function AgentGrid({ items, ads }: { items: CardAgent[]; ads?: (a: CardAgent) => void }) { return <div className="grid-agents">{items.map((a) => <AgentCard key={(a.sponsored ? 'ad' : '') + a.id} a={a} action={<CardTools a={a} />} onOpen={a.sponsored ? () => ads?.(a) : undefined} />)}</div>; }
export const adClick = (a: CardAgent) => { if (a.campaign_id) void api.post(`/v1/ads/${a.campaign_id}/click`).catch(() => {}); };

/** Endless list of the catalog. The first page comes from the server. */
export function Feed({ path, first, none }: { path: string; first?: any; none?: ReactNode }) {
  const l = useList<CardAgent>(path, { first });
  if (l.error) return <ErrorBox error={l.error} retry={() => void l.mutate()} />; if (l.loading) return <CardBones />;
  return l.items.length ? <><AgentGrid items={l.items} ads={adClick} />{l.items.some((a) => a.sponsored) && <details className="mt-6 text-sm text-muted"><summary className="inline-flex min-h-6 items-center gap-1 text-brand">Why do I see sponsored agents?</summary><p className="mt-1 max-w-2xl">The supplier paid for this place. At most one of eight cards is sponsored. Agents with a low rating or an open security issue can’t be advertised. We don’t use your tasks or messages for ads.</p></details>}<More list={l} /></> : <>{none ?? <Empty icon="search" text="Nothing matches these filters" about="Remove a filter or describe the task in other words." />}</>;
}
/** Nobody sells such an agent yet: ask suppliers to make one. */
export function Demand({ query: text = '', category }: { query?: string; category?: string }) {
  const { me } = useMe(); const [open, setOpen] = useState(false); const [q, setQ] = useState(text); const [cents, setCents] = useState<number | null>(null); const [seg, setSeg] = useState('b2c'); const [mail, setMail] = useState(''); const { act, busy, error } = useAct(); const [ok, setOk] = useState(false);
  useEffect(() => setQ(text), [text]);
  const send = () => act('demand', async () => { await api.post('/v1/demand', { query: q, segment: seg, ...(category ? { category } : {}), ...(cents ? { budget_cents: cents } : {}), ...(!me && mail ? { email: mail } : {}) }); setOk(true); }, { quiet: true });
  return <><Button look="soft" onClick={() => setOpen(true)}>Ask suppliers to make it</Button><Dialog open={open} onClose={() => setOpen(false)} title="Ask suppliers">{ok ? <Empty icon="check" text="Thank you. Suppliers will see your task without your name." about="We’ll write to you when a matching agent appears." /> : <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void send(); }}><TextArea label="What should the agent do?" value={q} onChange={(e) => setQ(e.target.value)} required minLength={10} maxLength={500} error={error?.fields.query} /><div className="grid gap-4 sm:grid-cols-2"><Select label="For whom" value={seg} onChange={(e) => setSeg(e.target.value)} options={[{ value: 'b2c', label: 'For myself' }, { value: 'b2b', label: 'For business' }]} /><Money label="Budget a month" optional cents={cents} onCents={setCents} /></div>{!me && <Input label="Email" type="email" optional value={mail} onChange={(e) => setMail(e.target.value)} help="Only to tell you about a new agent" />}{error && !error.fields.query && <p role="alert" className="text-sm text-danger">{error.message}</p>}<Button type="submit" busy={busy === 'demand'}>Send</Button></form>}</Dialog></>;
}
export function BundleCard({ b }: { b: any }) {
  return <article className="flex flex-col gap-4 rounded-card bg-panel p-5"><div><h3 className="font-bold">{b.name}</h3><p className="mt-1 text-sm text-muted">{b.about}</p></div><ul className="flex flex-col gap-2 text-sm">{b.agents.map((a: CardAgent) => <li key={a.id} className="flex items-center gap-2"><Icon name={a.icon} size={18} className="text-brand" /><a href={`/agents/${a.slug}`} className="hover:text-brand">{a.name}</a></li>)}</ul><div className="mt-auto flex flex-wrap items-center justify-between gap-3"><p className="num"><b className="text-success">{usd(b.price_cents)}/mo</b> <s className="text-sm text-muted">{usd(b.list_cents)}</s></p>{b.available ? <ButtonLink size="md" look="soft" href={`/checkout?bundle=${b.slug}`}>Get the set</ButtonLink> : <span className="text-sm text-muted">Not available right now</span>}</div></article>;
}
