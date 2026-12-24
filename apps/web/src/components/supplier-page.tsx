'use client';
import { fmtDate, fmtDuration } from '@agentut/shared';
import { api, Avatar, Button, Facts, Icon, Markdown, Note, Stars, Stat, Stats, Tag, useAct } from '@agentut/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { signInUrl, useMe } from '@/lib/me';
import { AgentGrid } from './agents';
import { ReportButton } from './report';

export function SupplierPage({ s }: { s: any }) {
  const { me } = useMe(); const router = useRouter(); const { act, busy } = useAct(); const [follow, setFollow] = useState(!!(s.following ?? s.followed)); const need = () => { if (me) return false; router.push(signInUrl(`/suppliers/${s.slug}`)); return true; };
  return (
    <div className="wrap flex flex-col gap-10">
      <header><div className="h-32 overflow-hidden rounded-hero cover-blue sm:h-52">{s.cover_url && <img src={s.cover_url} alt="" className="size-full object-cover" />}</div><div className="-mt-10 flex flex-col gap-4 px-4 sm:flex-row sm:items-end sm:px-8"><span className="rounded-hero bg-page p-1.5"><Avatar name={s.name} src={s.logo_url} size={88} /></span><div className="min-w-0 flex-1"><h1 className="flex flex-wrap items-center gap-2 text-title font-bold">{s.name}{s.verified && <Tag tone="success" icon="check">Verified</Tag>}{s.is_new && <Tag tone="blue">New supplier</Tag>}</h1></div><div className="flex flex-wrap gap-2">{!s.suspended && <Button onClick={() => need() || void act('msg', async () => { const c = await api.post('/v1/conversations', { kind: 'question', supplier_id: s.id }); router.push(`/messages/${c.id}`); })} busy={busy === 'msg'}>Message supplier</Button>}<Button look="quiet" aria-pressed={follow} onClick={() => need() || void act('follow', async () => { await (follow ? api.del(`/v1/suppliers/${s.id}/follow`) : api.put(`/v1/suppliers/${s.id}/follow`, {})); setFollow(!follow); })}>{follow ? 'Following' : 'Follow'}</Button></div></div></header>
      {s.suspended && <Note tone="danger" title="This supplier doesn’t sell on Agentut now">{s.suspended}</Note>}
      <Stats><Stat label="Rating" value={s.rating ? s.rating.toFixed(1) : 'New'} about={`${s.reviews_count} reviews`} /><Stat label="Sales" value={s.sales.toLocaleString('en-US')} about={`${s.installs} people use its agents`} /><Stat label="Usual reply" value={s.reply_seconds ? fmtDuration(s.reply_seconds) : 'No data'} about={s.reply_on_time !== null ? `${Math.round(s.reply_on_time * 100)}% on time` : undefined} /><Stat label="On Agentut since" value={fmtDate(s.since, 'UTC')} /></Stats>
      {s.about && <section className="-mt-6 max-w-3xl"><Markdown text={s.about} /></section>}
      <section aria-labelledby="ag"><h2 id="ag" className="mb-4 text-block font-bold">Agents</h2>{s.agents.length ? <AgentGrid items={s.agents} /> : <p className="text-sm text-muted">There are no agents on sale now.</p>}</section>
      {s.awards.length > 0 && <section aria-labelledby="aw"><h2 id="aw" className="mb-4 text-block font-bold">Awards</h2><ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{s.awards.map((w: any, i: number) => <li key={w.id + i} className="flex gap-3 rounded-card border p-4 text-sm"><Icon name="award" className="text-violet" /><span><b className="block">{w.name}{w.agent && `: ${w.agent}`}</b><span className="text-muted">{w.condition}</span></span></li>)}</ul></section>}
      {s.reviews.length > 0 && <section aria-labelledby="rv"><h2 id="rv" className="mb-4 text-block font-bold">Reviews</h2><ul className="grid gap-3 lg:grid-cols-2">{s.reviews.map((r: any) => <li key={r.id} className="rounded-card border p-4 text-sm"><p className="flex flex-wrap items-center gap-2"><Stars n={r.rating} /><a href={`/agents/${r.agent_slug}`} className="font-semibold hover:text-brand">{r.agent}</a><span className="text-muted">{fmtDate(r.created_at, 'UTC')}</span></p>{r.body && <p className="mt-2">{r.body}</p>}{r.reply && <p className="mt-3 rounded-ctl bg-panel p-3"><b>{s.name}:</b> {r.reply}</p>}</li>)}</ul></section>}
      <section aria-labelledby="sl" className="max-w-2xl"><h2 id="sl" className="mb-4 text-block font-bold">Who this is</h2><Facts items={[['Legal name', s.seller.name], ['Kind', s.seller.trader ? 'Trader: consumer protection laws apply' : 'Private person, not a trader'], ['Country', s.seller.country], ['Address', s.seller.address], ['Phone', s.seller.phone], ['Email', s.seller.email], s.seller.registration_no && ['Registration', s.seller.registration_no], s.website && ['Website', <a key="w" href={`/leave?to=${encodeURIComponent(s.website)}`} className="text-brand">{s.website.replace(/^https:\/\//, '')}</a>]]} /><div className="mt-4"><ReportButton type="supplier" id={s.id} name="this supplier" /></div></section>
    </div>
  );
}
