import { usd } from '@agentut/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Share, View } from 'react-native';
import { useApi, useMine, useSession } from '../../lib/app';
import { client } from '../../lib/core';
import { WEB } from '../../lib/device';
import { BigCover, price, Rating } from '../../ui/agent';
import { Report } from '../../ui/report';
import { Block, Button, C, Chip, Chips, Icon, IconButton, Line, Lines, Load, Note, R, Row, Screen, Stack, T, Tag, useAct } from '../../ui';

const RISK: Record<string, [string, 'success' | 'warning' | 'danger']> = { low: ['Only reads and answers', 'success'], medium: ['Changes data after your approval', 'warning'], high: ['Sends or changes after your approval', 'warning'], critical: ['Works with money', 'danger'] };
const Points = ({ title, icon, list, color = C.ink }: { title: string; icon: string; list: string; color?: string }) => <Row style={{ alignItems: 'flex-start' }}><Icon name={icon} color={color} /><View style={{ flex: 1 }}><T v="smallStrong">{title}</T><T>{list}</T></View></Row>;
export default function Agent() {
  const { slug } = useLocalSearchParams<{ slug: string }>(); const router = useRouter(); const { signedIn } = useSession(); const q = useApi(`/v1/agents/${encodeURIComponent(slug)}`); const mine = useMine('/v1/installations'); const fav = useMine('/v1/favorites'); const reviews = useApi(q.data ? `/v1/agents/${q.data.id}/reviews` : null); const [report, setReport] = useState(false); const [plan, setPlan] = useState<string | null>(null); const { act } = useAct();
  const a = q.data; const have = a && mine.data?.items.find((x: any) => x.agent_id === a.id && x.status !== 'ended'); const p = a?.plans.find((x: any) => x.id === plan) ?? a?.plans[0]; const liked = !!fav.data?.items?.some((x: any) => x.id === a?.id || x.agent_id === a?.id);
  const start = () => { const to = `/buy/${slug}?plan=${p.id}`; router.push((signedIn ? to : `/sign-in?next=${encodeURIComponent(`agentut://agent/${slug}`)}`) as any); };
  return <Screen back right={a && <><IconButton icon="share" label="Share" onPress={() => Share.share({ message: `${a.name} on Agentut: ${WEB}/agents/${slug}` })} />{signedIn && <IconButton icon="heart" color={liked ? C.danger : C.ink} label={liked ? 'Remove from favorites' : 'Add to favorites'} onPress={() => act('fav', async () => { if (liked) await client.del(`/v1/favorites/${a.id}`); else await client.put(`/v1/favorites/${a.id}`, {}); await fav.mutate(); })} />}<IconButton icon="flag" label="Report this agent" onPress={() => setReport(true)} /></>} title=" "
    foot={a && (have ? <Button wide title="Open" onPress={() => router.push((have.status === 'setup' ? `/setup/${have.id}` : `/my/${have.id}`) as any)} /> : a.available?.ok === false ? <Note tone="warningBg" title={a.available.reason ?? 'Not on sale now'} /> : p && <Button wide look="buy" title={p.trial_days ? `Try free for ${p.trial_days} days` : p.model === 'free' || !p.price_month ? 'Get it for $0.00' : `Get it, ${price({ cents: p.price_month, model: p.model })}`} onPress={start} />)}>
    <Load q={q}>{() => <><View style={{ height: 200, borderRadius: R.hero, overflow: 'hidden' }}><BigCover icon={a.icon} tone={a.cover} /></View><Stack gap={6}><T v="title">{a.name}</T><T c="muted">{a.tagline}</T><Row gap={12} wrap><Rating value={a.rating} count={a.reviews_count} /><T v="small">by {a.supplier.name}</T>{a.supplier.verified && <Tag title="Verified supplier" tone="success" />}</Row></Stack>
      <Row gap={8} wrap><Tag title={RISK[a.risk]?.[0] ?? a.risk} tone={RISK[a.risk]?.[1] ?? 'plain'} /><Tag title={a.place} tone="blue" /></Row>
      <Block title="What it can do and what it can’t"><Stack gap={16}><Points title="Reads" icon="eye" list={a.access.reads} /><Points title="Asks you first" icon="hand" color={C.warning} list={a.access.asksFirst} /><Points title="Never" icon="ban" color={C.danger} list={a.access.never} /></Stack></Block>
      {a.plans.length > 1 && <Block title="Plans"><Chips>{a.plans.map((x: any) => <Chip key={x.id} title={`${x.name}, ${price({ cents: x.price_month, model: x.model })}`} on={p.id === x.id} onPress={() => setPlan(x.id)} />)}</Chips></Block>}{p && <T v="small" c="muted">{p.runs ? `${p.runs} runs a month. ` : ''}{p.trial_days ? `${p.trial_days} days free, then ${usd(p.price_month)} a month if you continue.` : 'You can cancel at any time.'}</T>}
      <Block title="About"><T>{a.description}</T></Block>{a.examples?.length > 0 && <Block title="Examples"><Stack>{a.examples.slice(0, 3).map((e: any, i: number) => <View key={i} style={{ backgroundColor: C.panel, borderRadius: R.card, padding: 16, gap: 6 }}><T v="smallStrong">{e.input ?? e.task ?? e.title ?? String(e)}</T>{(e.output ?? e.result) && <T v="small" numberOfLines={8}>{e.output ?? e.result}</T>}</View>)}</Stack></Block>}
      {a.limitations && <Block title="What to know"><T>{Array.isArray(a.limitations) ? a.limitations.join('\n') : a.limitations}</T></Block>}
      {!!reviews.data?.items?.length && <Block title="Reviews"><Stack>{reviews.data.items.slice(0, 5).map((r: any) => <View key={r.id} style={{ gap: 4 }}><Row><T v="smallStrong" style={{ flex: 1 }}>{r.author ?? r.name ?? 'Buyer'}</T><Rating value={r.rating} count={0} /></Row>{r.body && <T>{r.body}</T>}{r.reply && <T v="small" c="muted">Supplier: {typeof r.reply === 'string' ? r.reply : r.reply.body}</T>}</View>)}</Stack></Block>}
      <Lines><Line icon="chat" title="Ask the supplier" onPress={() => router.push((signedIn ? `/message/new?agent=${a.id}` : `/sign-in?next=${encodeURIComponent(`agentut://agent/${slug}`)}`) as any)} last /></Lines></>}</Load>{a && <Report open={report} close={() => setReport(false)} type="agent" id={a.id} name={a.name} />}
  </Screen>;
}
