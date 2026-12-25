import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useMine } from '../lib/app';
import { ApprovalLine, NetNote } from '../ui/agent';
import { Chip, Empty, Load, Row, Screen, Stack, T } from '../ui';

export default function Approvals() {
  const { org } = useLocalSearchParams<{ org?: string }>(); const [s, setS] = useState('pending'); const q = useMine(`/v1/approvals?status=${s}${org ? `&org_id=${org}` : ''}`);
  return <Screen back title="Approvals" refresh={() => q.mutate()}><Row gap={8}><Chip title="Waiting" on={s === 'pending'} onPress={() => setS('pending')} /><Chip title="Decided" on={s === 'decided'} onPress={() => setS('decided')} /></Row><NetNote /><Load q={q} empty={(d: any) => !d.items.length && <Empty icon="hand" title={s === 'pending' ? 'Nothing waits for you' : 'No decisions yet'} about="Before an agent sends, pays, publishes or deletes, it asks here." />}>{(d: any) => <Stack>{d.items.map((a: any) => <ApprovalLine key={a.id} a={a} />)}</Stack>}</Load>{s === 'pending' && <T v="small" c="muted">No answer within the time means no.</T>}</Screen>;
}
