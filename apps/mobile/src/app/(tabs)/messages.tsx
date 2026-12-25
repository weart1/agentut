import { fmtAgo } from '@agentut/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useMine, useSession } from '../../lib/app';
import { NetNote } from '../../ui/agent';
import { Button, C, Chip, Chips, Empty, IconButton, Load, R, Row, Screen, T } from '../../ui';

export const Face = ({ name, size = 44 }: { name: string; size?: number }) => <View aria-hidden style={{ width: size, height: size, borderRadius: R.round, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}><T v="strong" c="brandDark">{name.slice(0, 1).toUpperCase()}</T></View>;
export function TalkList({ side = 'buyer' }: { side?: 'buyer' | 'supplier' }) {
  const [f, setF] = useState('all'); const router = useRouter(); const q = useMine(`/v1/conversations?side=${side}&filter=${f}`);
  return <><Chips>{[['all', 'All'], ['unread', 'Unread'], ['orders', 'Orders'], ['support', 'Support']].map(([v, t]) => <Chip key={v} title={t!} on={f === v} onPress={() => setF(v!)} />)}</Chips><Load q={q} empty={(d: any) => !d.items.length && <Empty icon="chat" title={f === 'all' ? 'No conversations yet' : 'Nothing found'} about={side === 'buyer' ? 'Your conversations with suppliers will appear here.' : 'Questions of buyers will appear here.'} />}>{(d: any) => <View>{d.items.map((c: any) => { const who = side === 'supplier' ? c.buyer?.name ?? 'Buyer' : c.official ? 'Agentut' : c.supplier?.name ?? 'Agentut'; return (
    <Pressable key={c.id} accessibilityRole="link" accessibilityLabel={`${who}. ${c.agent?.name ?? c.subject}. ${c.unread ? `${c.unread} new messages` : 'No new messages'}`} onPress={() => router.push(`/message/${c.id}${side === 'supplier' ? '?side=supplier' : ''}` as any)} style={({ pressed }) => [{ flexDirection: 'row', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: C.line, alignItems: 'center' }, pressed && { backgroundColor: C.panel }]}><Face name={who} /><View style={{ flex: 1 }}><Row style={{ justifyContent: 'space-between' }}><T v="strong" numberOfLines={1} style={{ flex: 1 }}>{who}</T><T v="caption" c="muted">{c.last_at ? fmtAgo(c.last_at) : ''}</T></Row><T v="small" c="muted" numberOfLines={1}>{c.agent?.name ?? c.subject ?? (c.order_number ? `Order ${c.order_number}` : 'Support')}</T><T v="small" numberOfLines={1}>{c.last_text}</T></View>{c.unread > 0 && <View style={{ backgroundColor: C.brand, borderRadius: R.round, minWidth: 24, height: 24, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}><T v="captionStrong" c="page">{c.unread}</T></View>}</Pressable>); })}</View>}</Load></>;
}
export default function Messages() {
  const { signedIn } = useSession(); const router = useRouter(); if (!signedIn) return <Screen title="Messages"><Empty icon="chat" title="Talk to suppliers here" about="Sign in to ask a question or continue a conversation." action={<Button title="Sign in" onPress={() => router.push('/sign-in' as any)} />} /></Screen>;
  return <Screen title="Messages" right={<IconButton icon="headset" label="Write to Agentut support" onPress={() => router.push('/support' as any)} />}><NetNote /><TalkList /></Screen>;
}
