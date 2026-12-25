import { fmtDate, usd } from '@agentut/shared/phone';
import { useRouter } from 'expo-router';
import { useMine, useSession } from '../lib/app';
import { NetNote } from '../ui/agent';
import { Button, Card, Cover, Empty, Load, Row, Screen, Stack, statusName, T, useAct } from '../ui';

export default function Orders() {
  const q = useMine('/v1/orders?limit=50'); const router = useRouter(); const { site } = useSession(); const { act, busy } = useAct();
  return <Screen back title="Orders and receipts" refresh={() => q.mutate()}><NetNote /><Load q={q} empty={(d: any) => !d.items.length && <Empty icon="receipt" title="No orders yet" />}>{(d: any) => <Stack>{d.items.map((o: any) => <Card key={o.id}><Row><Cover icon={o.icon ?? 'receipt'} tone={o.cover} size={40} /><T v="strong" style={{ flex: 1 }}>{o.title}</T><T v="strong">{usd(o.total_cents)}</T></Row><T v="small" c="muted">{o.number}, {fmtDate(o.created_at)}, {statusName(o.status).toLowerCase()}{o.tax_cents ? `. ${o.tax_label}: ${usd(o.tax_cents)}` : ''}</T><Row gap={8} wrap><Button small look="quiet" title="Receipt" busy={busy === o.id} onPress={() => act(o.id, () => site(`/orders/${o.id}`))} /><Button small look="text" title="Problem with this order" onPress={() => router.push(`/support?order=${o.id}` as any)} /></Row></Card>)}</Stack>}</Load></Screen>;
}
