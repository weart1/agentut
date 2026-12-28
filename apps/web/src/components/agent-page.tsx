'use client';
import { ASKS, buyLabel, fmtDate, fmtDuration, priceLabel, usd } from '@agentut/shared';
import { A, Access, AgentCard, api, Avatar, Button, ButtonLink, Chip, cn, Cover, Facts, Icon, Markdown, More, Note, Price, Rating, Risk, Stars, TabPanel, Tabs, Tag, TextArea, useAct, useList, useToast } from '@agentut/ui';
import { useRouter } from '@/lib/router';
import { useEffect, useState } from 'react';
import { signInUrl, useMe } from '@/lib/me';
import { AgentGrid, useCompare, useSaved } from './agents';
import { track } from './cookies';
import { ReportButton } from './report';
import { WorksWith } from './works-with';

const TABS = [['overview', 'Overview'], ['access', 'Access'], ['reviews', 'Reviews'], ['versions', 'Versions'], ['terms', 'Terms']] as const;
const DEVICE: Record<string, string> = { web: 'Web', ios: 'iPhone', android: 'Android', macos: 'Mac', windows: 'Windows' }; const LEVEL: Record<string, string> = { closed: 'Works as it is, without settings', parameters: 'You choose the settings below', advanced: 'You also add your own instructions and files', open_copy: 'You can make your own version and change everything in it' };
export const priceOf = (p: any, period: 'month' | 'year') => (period === 'year' && p.price_year ? p.price_year : p.price_month) ?? 0;

export function AgentPage({ a }: { a: any }) {
  const { me } = useMe(); const router = useRouter(); const [tab, setTab] = useState('overview'); const [planId, setPlan] = useState<string>(a.plans[0]?.id); const [period, setPeriod] = useState<'month' | 'year'>('month'); const saved = useSaved(); const cmp = useCompare(); const toast = useToast(); const { act, busy } = useAct();
  const plan = a.plans.find((p: any) => p.id === planId) ?? a.plans[0]; const yearly = !!plan?.price_year && ['subscription', 'per_seat'].includes(plan.model); const per = yearly ? period : 'month'; const cents = plan ? priceOf(plan, per) : 0; const free = plan?.model === 'free'; const owned = a.owned; const ok = a.available.ok;
  useEffect(() => { track('agent_view', a.id); const h = location.hash.slice(1); if (TABS.some(([t]) => t === h)) setTab(h); }, [a.id]);
  const go = (t: string) => { setTab(t); history.replaceState(null, '', `#${t}`); };
  const buy = (trial?: boolean) => router.push(`/checkout?plan=${plan.id}&period=${per}${trial ? '&trial=1' : ''}`);
  const ask = () => (me ? act('ask', async () => { const c = await api.post('/v1/conversations', { kind: 'question', agent_id: a.id }); router.push(`/messages/${c.id}`); }) : router.push(signInUrl(`/agents/${a.slug}`)));
  const share = async () => { const url = `${location.origin}/agents/${a.slug}`; if (navigator.share) await navigator.share({ title: a.name, url }).catch(() => {}); else { await navigator.clipboard.writeText(url); toast({ text: 'The link is copied' }); } };
  const main = owned?.installation_id ? <ButtonLink href={`/work/${owned.installation_id}`} size="xl" wide>Open my agent</ButtonLink> : !ok ? null : free ? <Button wide size="xl" onClick={() => buy()}>Get for free</Button> : plan ? <Button look="buy" wide onClick={() => buy()}>{buyLabel(plan.model, cents, per)}</Button> : null;
  return (
    <div className="wrap pb-24 sm:pb-6">
      <nav aria-label="Breadcrumbs" className="mb-4 flex min-w-0 gap-1.5 text-sm text-muted"><a href="/explore" className="hover:text-ink">Explore</a><span>/</span><a href={`/categories/${a.category}`} className="hover:text-ink">{a.category_name}</a><span>/</span><span className="truncate text-ink">{a.name}</span></nav>
      {!ok && <Note tone="warning" className="mb-5" title={a.available.reason ?? 'This agent is not on sale'}>{a.available.reason_detail}{owned && a.available.works_until && ` Your copy works until ${fmtDate(a.available.works_until, 'UTC')}.`} Similar agents are below.</Note>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-10">
        <div className="min-w-0">
          <Cover size="hero" icon={a.icon} tone={a.cover} src={a.cover_url}><span className="absolute bottom-4 left-4 flex flex-wrap gap-2">{plan?.trial_days > 0 && <Tag tone="pink">Free trial</Tag>}{a.segment.length === 1 && a.segment[0] === 'b2b' && <Tag tone="blue">For business</Tag>}</span></Cover>
          <div className="mt-6 max-lg:hidden"><Details a={a} tab={tab} go={go} plan={plan} /></div>
        </div>
        <div className="min-w-0"><div className="flex flex-col gap-4 lg:sticky lg:top-24">
          <div className="flex items-center gap-2"><a href={`/suppliers/${a.supplier.slug}`} className="flex min-w-0 items-center gap-2 text-sm hover:text-brand"><Avatar name={a.supplier.name} src={a.supplier.logo_url} size={32} /><span className="truncate font-medium">{a.supplier.name}</span></a>{a.supplier.verified && <Tag tone="success" icon="check">Verified</Tag>}<span className="ml-auto flex"><button type="button" aria-label="Save" aria-pressed={saved.has(a.id)} onClick={() => saved.toggle(a)} className={cn('flex size-11 items-center justify-center rounded-ctl hover:bg-panel', saved.has(a.id) && 'text-brand')}><Icon name="saved" size={20} className={saved.has(a.id) ? 'fill-current' : ''} /></button><button type="button" aria-label="Compare" aria-pressed={cmp.ids.includes(a.id)} onClick={() => cmp.toggle(a.id)} className={cn('flex size-11 items-center justify-center rounded-ctl hover:bg-panel', cmp.ids.includes(a.id) && 'text-brand')}><Icon name="compare" size={20} /></button><button type="button" aria-label="Share" onClick={() => void share()} className="flex size-11 items-center justify-center rounded-ctl hover:bg-panel"><Icon name="share" size={20} /></button></span></div>
          <div><h1 className="text-title font-bold">{a.name}</h1><p className="mt-1 text-muted">{a.tagline}</p></div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><button type="button" onClick={() => { go('reviews'); document.getElementById('details')?.scrollIntoView(); }} className="min-h-6"><Rating value={a.rating} count={a.reviews_count} /></button><span className="num text-sm text-muted">{a.installs} {a.installs === 1 ? 'person uses' : 'people use'} it</span><Risk level={a.risk} />{a.business_ready && <Tag tone="blue">Ready for business</Tag>}</div>
          {a.plans.length > 1 && <div role="group" aria-label="Plan" className="flex flex-col gap-2">{a.plans.map((p: any) => <button key={p.id} type="button" aria-pressed={p.id === plan.id} onClick={() => setPlan(p.id)} className={cn('flex min-h-14 items-center justify-between gap-3 rounded-ctl border px-4 py-2 text-left', p.id === plan.id ? 'border-brand bg-accent' : 'border-control')}><span className="min-w-0"><b>{p.name}</b><span className="block text-sm text-muted">{included(p)}</span></span><span className="num shrink-0 font-semibold">{priceLabel(p.model, priceOf(p, 'month'))}</span></button>)}</div>}
          {yearly && <div role="group" aria-label="Billing period" className="flex gap-2"><Chip on={period === 'month'} onClick={() => setPeriod('month')}>Monthly</Chip><Chip on={period === 'year'} onClick={() => setPeriod('year')}>Yearly{plan.price_year < plan.price_month * 12 && `, save ${Math.round((1 - plan.price_year / (plan.price_month * 12)) * 100)}%`}</Chip></div>}
          {plan && <div><Price size="page" cents={cents} list={per === 'month' ? plan.list_price_month : null} model={plan.model} period={per} /><p className="mt-1 text-sm text-muted">{free ? 'No card needed' : 'Plus tax, shown before you pay'}{a.plans.length === 1 && ` · ${included(plan)}`}</p>{plan.overage_credits && <p className="text-sm text-muted">Above the plan: {usd(plan.overage_credits)} for one run, only if you allow it</p>}{plan.result_definition && <p className="mt-1 text-sm">You pay for: {plan.result_definition}</p>}</div>}
          <Access access={a.access} />
          <div className="flex flex-col gap-2 max-sm:hidden">{main}</div>
          <div className={cn('grid gap-2', ok && !owned && plan?.trial_days > 0 ? 'grid-cols-2' : 'grid-cols-1')}>{ok && !owned && plan?.trial_days > 0 && <Button look="soft" onClick={() => buy(true)}>Start free</Button>}<Button look="quiet" onClick={ask} busy={busy === 'ask'}>Message supplier</Button></div>
          {ok && !owned && plan?.trial_days > 0 && <p className="text-sm text-muted">Free for {plan.trial_days} days. We remind you before the first charge.</p>}
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm"><A href="/help#buying">How buying works</A><A href="/legal/refunds">Refunds</A><span className="text-muted">Sold by Digital Demons LLC</span></p>
        </div></div>
        <div className="min-w-0 lg:hidden"><Details a={a} tab={tab} go={go} plan={plan} /></div>
      </div>
      {a.similar.length > 0 && <section aria-labelledby="similar" className="mt-14"><h2 id="similar" className="mb-4 text-block font-bold sm:text-title">Similar agents</h2><AgentGrid items={a.similar} /></section>}
      {main && <div className="fixed inset-x-0 bottom-14 z-20 border-t bg-page p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:hidden">{main}</div>}
    </div>
  );
}
const included = (p: any) => [p.runs ? `${p.runs.toLocaleString('en-US')} runs ${p.model === 'one_time' ? 'included' : 'a month'}` : p.model === 'per_run' || p.model === 'per_result' ? 'Pay only for what you use' : null, p.free_runs ? `${p.free_runs} free runs to try` : null, p.trial_days ? `${p.trial_days} days free` : null].filter(Boolean).join(' · ') || 'No limit on runs';

function Details({ a, tab, go, plan }: { a: any; tab: string; go: (t: string) => void; plan: any }) {
  return (
    <div id="details"><Tabs label="About the agent" tabs={TABS.map(([id, label]) => ({ id, label, count: undefined }))} value={tab} onChange={go} />
      {tab === 'overview' && <TabPanel id="overview"><div className="flex flex-col gap-8">
        <Markdown text={a.description} />
        {a.video_url && <A href={a.video_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2"><Icon name="play" size={18} />Watch the video</A>}
        {a.screenshots.length > 0 && <ul className="scroll-x flex gap-3">{a.screenshots.map((s: any, i: number) => <li key={i}><img src={s.url ?? s} alt={s.alt ?? `Screen ${i + 1} of ${a.name}`} className="h-56 rounded-card border" loading="lazy" /></li>)}</ul>}
        <WorksWith permissions={a.permissions} />
        {a.examples.length > 0 && <section><h2 className="mb-3 text-block font-bold">What you can ask</h2><ul className="flex flex-col gap-3">{a.examples.map((e: any) => <li key={e.text} className="flex flex-col gap-2"><span className="self-end rounded-card bg-accent px-4 py-3 text-sm">{e.text}</span>{e.result && <span className="self-start rounded-card bg-panel px-4 py-3 text-sm">{e.result}</span>}</li>)}</ul></section>}
        <section><h2 className="mb-3 text-block font-bold">What it can’t do</h2><ul className="flex flex-col gap-2 text-sm">{a.limitations.map((l: string) => <li key={l} className="flex gap-2"><Icon name="close" size={18} className="mt-0.5 text-muted" />{l}</li>)}</ul></section>
        <Facts items={[['Languages', a.languages.join(', ')], ['Devices', a.platforms.map((p: string) => DEVICE[p] ?? p).join(', ')], ['Works', a.place], ['Age', `${a.age_min}+`], ['Settings', LEVEL[a.customization]]]} />
        {a.settings.length > 0 && <section><h2 className="mb-3 text-block font-bold">What you can set up</h2><ul className="divide-y rounded-card border">{a.settings.map((s: any) => <li key={s.key} className="p-4 text-sm"><b>{s.label}</b>{!s.editable && <Tag className="ml-2">Set by supplier</Tag>}<span className="block text-muted">{s.help}</span></li>)}</ul></section>}
        {a.awards.length > 0 && <p className="flex flex-wrap gap-2">{a.awards.map((w: string) => <Tag key={w} icon="award">{({ verified: 'Verified supplier', reliable: 'Reliable agent', buyers_choice: 'Buyers’ choice', business_ready: 'Ready for business', bronze: 'Bronze supplier', silver: 'Silver supplier', gold: 'Gold supplier', platinum: 'Platinum supplier' } as any)[w] ?? w}</Tag>)}</p>}
        {a.ai && <p className="text-sm text-muted">This is an AI agent. It can make mistakes, so check important results.</p>}
      </div></TabPanel>}
      {tab === 'access' && <TabPanel id="access"><div className="flex flex-col gap-8">
        <section><h2 className="mb-3 text-block font-bold">Permissions</h2>{a.permissions.length ? <ul className="divide-y rounded-card border">{a.permissions.map((p: any) => <li key={p.scope} className="p-4 text-sm"><span className="flex flex-wrap items-center gap-2"><b>{p.label}</b><Tag>{p.required ? 'Required' : 'Optional'}</Tag>{p.asks && <Tag tone="warning" icon="hand">{ASKS[p.asks as keyof typeof ASKS]}</Tag>}</span><span className="mt-1 block text-muted">Why: {p.reason}</span></li>)}</ul> : <p className="text-sm">This agent doesn’t need access to your services.</p>}</section>
        {a.category_rule && <Note>{a.category_rule}</Note>}
        <section><h2 className="mb-3 text-block font-bold">Safety</h2><Facts items={[['Risk', <Risk key="r" level={a.security.risk} />], ['Works', a.security.place], ['Models', a.security.models.join(', ') || 'No AI model'], ['Keeps results', `${a.security.retention_days} days, you can choose less`], ['Checked', a.security.checked_at && fmtDate(a.security.checked_at, 'UTC')], ['Can go to', a.network.length ? a.network.map((n: any) => n.host ?? n).join(', ') : 'No other sites'], ['Shares data with', a.security.shared_with.length ? a.security.shared_with.join(', ') : 'Nobody'], ['Longest run', fmtDuration(a.security.max_run_seconds)]]} />{a.security.remote_note && <Note tone="warning" className="mt-4">{a.security.remote_note}</Note>}<div className="mt-4 flex flex-wrap gap-4"><A href="/security">How we check agents</A><ReportButton type="agent" id={a.id} name="this agent" /></div></section>
      </div></TabPanel>}
      {tab === 'reviews' && <TabPanel id="reviews"><Reviews a={a} /></TabPanel>}
      {tab === 'versions' && <TabPanel id="versions"><ol className="flex flex-col gap-3">{a.versions.map((v: any, i: number) => <li key={v.version} className="rounded-card border p-4 text-sm"><p className="flex flex-wrap items-center gap-2"><b>Version {v.version}</b>{i === 0 && <Tag tone="success">Current</Tag>}<span className="text-muted">{fmtDate(v.date, 'UTC')}</span></p><p className="mt-1">{v.changelog}</p>{v.new_access.length > 0 && <p className="mt-2 text-warning">New access: {v.new_access.join(', ')}</p>}</li>)}</ol></TabPanel>}
      {tab === 'terms' && <TabPanel id="terms"><div className="flex flex-col gap-8">
        <section><h2 className="mb-3 text-block font-bold">Support</h2><Facts items={[['Channel', 'Chat on Agentut'], ['Usual reply', a.support.reply_seconds ? fmtDuration(a.support.reply_seconds) : 'Not enough data yet'], ['Answers on time', a.support.on_time !== null && `${Math.round(a.support.on_time * 100)}%`], ['Terms', a.support.terms]]} /></section>
        <section><h2 className="mb-3 text-block font-bold">Money</h2><ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm"><li>You buy from Digital Demons LLC. The supplier of the agent is {a.supplier.name}.</li>{plan?.model !== 'one_time' && <li>A subscription renews until you cancel. Two clicks are enough.</li>}<li>A run that failed because of the agent is not charged.</li><li><A href="/legal/refunds">Refund policy</A> · <A href="/legal/terms">Terms of service</A></li></ul></section>
        <section><h2 className="mb-3 text-block font-bold">Seller of the agent</h2><Facts items={[['Name', a.seller.name], ['Kind', a.seller.trader ? 'Trader: consumer protection laws apply' : 'Private person, not a trader'], ['Country', a.seller.country], ['Address', a.seller.address], ['Phone', a.seller.phone], ['Email', a.seller.email], a.seller.registration_no && ['Registration', a.seller.registration_no]]} /></section>
        {a.customization === 'open_copy' && <p className="text-sm">{a.resale_allowed ? 'You may copy this agent, change it and sell your version.' : 'You may copy this agent and change it. Only you or your company can use the copy, and it can’t be sold.'}</p>}
        <p className="text-sm">{a.resale_allowed ? 'You may use the results for your clients.' : 'The license is for you or your company. You can’t resell the agent.'}</p>
      </div></TabPanel>}
    </div>
  );
}
function Reviews({ a }: { a: any }) {
  const [r, setR] = useState(0); const l = useList(`/v1/agents/${a.id}/reviews${r ? `?rating=${r}` : ''}`); const total = a.reviews_summary.reduce((n: number, x: any) => n + x.count, 0); const [rate, setRate] = useState(0); const [body, setBody] = useState(''); const { act, busy } = useAct();
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-6 sm:flex-row"><div className="shrink-0"><p className="num text-price font-bold">{a.rating?.toFixed(1) ?? 'New'}</p><p className="text-sm text-muted">{total ? `${total} ${total === 1 ? 'review' : 'reviews'} of buyers` : 'No reviews yet'}</p></div><ul className="flex max-w-sm flex-1 flex-col gap-1">{a.reviews_summary.map((x: any) => <li key={x.rating}><button type="button" aria-pressed={r === x.rating} onClick={() => setR(r === x.rating ? 0 : x.rating)} className={cn('flex min-h-6 w-full items-center gap-3 rounded-tick text-sm', r === x.rating && 'bg-panel font-semibold')}><span className="num w-4">{x.rating}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-panel"><span className="block h-full rounded-full bg-brand" style={{ width: `${total ? (x.count / total) * 100 : 0}%` }} /></span><span className="num w-6 text-right text-muted">{x.count}</span></button></li>)}</ul></div>
      <p className="text-sm text-muted">Only people who used the agent can write a review. We don’t change or hide reviews for money. <A href="/legal/review-rules">Review rules</A></p>
      {l.head?.may_review && <form className="flex flex-col gap-3 rounded-card bg-panel p-4" onSubmit={(e) => { e.preventDefault(); void act('review', () => api.post(`/v1/agents/${a.id}/reviews`, { rating: rate, body }), { done: 'Thank you for the review', reload: '/reviews' }); }}><fieldset><legend className="mb-1 text-sm font-medium">Your rating</legend><div className="flex">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-label={`${n} of 5`} aria-pressed={rate === n} onClick={() => setRate(n)} className="flex size-11 items-center justify-center"><Icon name="star" className={n <= rate ? 'fill-current text-warning' : 'text-control'} /></button>)}</div></fieldset><TextArea label="What was good and what was not?" optional value={body} onChange={(e) => setBody(e.target.value)} maxLength={3000} /><Button type="submit" size="md" className="self-start" disabled={!rate} busy={busy === 'review'}>Publish review</Button></form>}
      <ul className="flex flex-col gap-4">{l.items.map((x: any) => <li key={x.id} className="rounded-card border p-4 text-sm"><p className="flex flex-wrap items-center gap-2"><Stars n={x.rating} /><b>{x.author}</b>{x.mine && <Tag>Your review</Tag>}<span className="text-muted">{fmtDate(x.created_at, 'UTC')} · version {x.version}</span></p>{x.body && <p className="mt-2">{x.body}</p>}{x.reply && <p className="mt-3 rounded-ctl bg-panel p-3"><b>{a.supplier.name}:</b> {x.reply}</p>}<span className="mt-2 block"><ReportButton type="review" id={x.id} /></span></li>)}</ul>{!l.items.length && !l.loading && <p className="text-sm text-muted">{r ? 'There are no reviews with this rating.' : 'Nobody has written a review yet.'}</p>}<More list={l} />
    </div>
  );
}
