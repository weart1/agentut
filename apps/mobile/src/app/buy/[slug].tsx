import { usd } from '@agentut/shared/phone';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { again, useApi, useMe } from '../../lib/app';
import { client } from '../../lib/core';
import { system } from '../../lib/device';
import { buy, manageUrl, offerOf, restore, type Offer } from '../../lib/purchase';
import { AgentLine } from '../../ui/agent';
import { Button, Icon, C, Line, Lines, Load, Note, Row, Screen, Stack, T, useAct } from '../../ui';

const STORE = system === 'ios' ? 'App Store' : 'Google Play';
/** A purchase in the app goes only through the store. A free plan and a free trial need no payment at all. */
export default function Buy() {
  const { slug, plan } = useLocalSearchParams<{ slug: string; plan?: string }>(); const q = useApi(`/v1/agents/${encodeURIComponent(slug)}`); const me = useMe(); const router = useRouter(); const [offer, setOffer] = useState<Offer | null | undefined>(); const { act, busy, error } = useAct();
  const a = q.data; const p = a?.plans.find((x: any) => x.id === plan) ?? a?.plans[0]; const free = !!p && (p.model === 'free' || !p.price_month); const trial = !!p?.trial_days && !free; const paid = p && !free && !trial;
  useEffect(() => { if (paid) offerOf(p.id).then(setOffer, () => setOffer(null)); }, [paid, p?.id]);
  /** The agent is installed by the platform after the payment is confirmed, so the page waits for it and not for the store. */
  const opened = async () => { for (let i = 0; i < 20; i++) { const l = await client.get('/v1/installations'); const x = l.items.find((y: any) => y.agent_id === a.id && y.status !== 'ended'); if (x) { await again('/v1/installations'); router.replace(`/setup/${x.id}` as any); return; } await new Promise((r) => setTimeout(r, 700)); } await again('/v1/installations'); router.replace('/' as any); };
  const go = () => act('buy', async () => {
    if (paid) { await buy(p.id, me!.id, offer!); return opened(); }
    const body = { kind: 'agent', plan_id: p.id, period: 'month', seats: 1, trial, start_now: true }; const quote = await client.post('/v1/orders/quote', body); await client.post('/v1/orders', { ...body, expected_total_cents: quote.total_cents }); await opened();
  }, { quiet: true });
  return <Screen back title={trial ? 'Start your free trial' : 'Subscribe'} foot={<><Button wide look="buy" title={free ? 'Get it for $0.00' : trial ? 'Start free' : offer?.price ? `Subscribe, ${offer.price} a month` : 'Subscribe'} busy={busy === 'buy'} disabled={!a || !me || (paid && !offer)} onPress={go} />{!free && !trial && <Button wide small look="text" title="Restore purchases" busy={busy === 'restore'} onPress={() => act('restore', async () => { const n = await restore(); await again('/v1/installations'); if (n) router.replace('/' as any); else throw new Error('There is nothing to restore'); })} />}</>}>
    <Load q={q}>{() => <><AgentLine x={a} /><Lines><Line title="Plan" right={<T v="strong">{p.name}</T>} /><Line title="Runs a month" right={<T v="strong">{p.runs ?? 'No limit'}</T>} />{trial && <Line title="Free" right={<T v="strong">{p.trial_days} days</T>} />}<Line title={trial ? 'After the trial' : 'Price'} right={<T v="strong">{free ? 'Free' : trial ? `${usd(p.price_month)} a month` : offer === undefined ? 'Loading' : offer?.price || usd(p.price_month)}</T>} last /></Lines>
      {error && error.code !== 'cancelled' && <Note tone="danger" title={error.message} />}{error?.code === 'cancelled' && <Note title={error.message} />}
      <Stack gap={12}>{(free ? ['No card is needed.'] : trial ? ['No card is needed. You decide at the end if you want to continue.', 'We remind you two days before the trial ends.'] : [`The payment goes through ${system === 'ios' ? 'the App Store' : 'Google Play'}. The store shows the final sum and tax.`, 'The subscription renews every month until you cancel it. Cancel at least a day before the renewal.', 'The agent opens after the store confirms the payment.']).map((x) => <Row key={x} style={{ alignItems: 'flex-start' }}><Icon name="check" size={20} color={C.success} /><T style={{ flex: 1 }}>{x}</T></Row>)}</Stack>
      {paid && offer === null && <Note tone="warningBg" title={`This plan is not in the ${STORE} yet`}>Try again later.</Note>}{paid && <Button small look="text" title="Manage subscriptions in the store" onPress={() => Linking.openURL(manageUrl())} />}
      <T v="small" c="muted">By continuing you accept the <T v="small" c="brand" style={{ textDecorationLine: 'underline' }} accessibilityRole="link" onPress={() => router.push('/legal?doc=terms' as any)}>Terms of service</T> and the <T v="small" c="brand" style={{ textDecorationLine: 'underline' }} accessibilityRole="link" onPress={() => router.push('/legal?doc=refunds' as any)}>Refund policy</T>.</T></>}</Load></Screen>;
}
