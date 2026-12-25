import { fmtDate, fmtTime } from '@agentut/shared/phone';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useMine } from '../lib/app';
import { client } from '../lib/core';
import { Block, Button, Chip, Chips, Empty, Line, Lines, Load, Screen, useAct, useOver } from '../ui';
import { NetNote } from '../ui/agent';

const KINDS: [string, string, string][] = [['', 'All', 'history'], ['read', 'Read', 'eye'], ['write', 'Changed', 'edit'], ['send', 'Sent', 'send'], ['delete', 'Deleted', 'trash'], ['pay', 'Paid', 'card']];
const ICON: Record<string, string> = { read: 'eye', draft: 'edit', modify_record: 'edit', permissions: 'lock', send_one: 'send', send_bulk: 'send', publish: 'megaphone', delete: 'trash', payment: 'card' };
export default function Activity() {
  const p = useLocalSearchParams<{ agent?: string }>(); const [kind, setKind] = useState(''); const q = useMine(`/v1/activity?limit=50${kind ? `&kind=${kind}` : ''}${p.agent ? `&installation_id=${p.agent}` : ''}`); const router = useRouter(); const { act, busy } = useAct(); const { ask } = useOver();
  const undo = async (x: any) => { if (await ask({ title: 'Undo this change?', text: x.summary, yes: 'Undo' })) await act(x.id, async () => { await client.post(`/v1/activity/${x.id}/undo`); await q.mutate(); }, { done: 'Undone' }); };
  return <Screen back title="Activity" refresh={() => q.mutate()}><Chips>{KINDS.map(([v, t]) => <Chip key={v} title={t} on={kind === v} onPress={() => setKind(v)} />)}</Chips><NetNote /><Load q={q} empty={(d: any) => !d.items.length && <Empty icon="history" title="Nothing here yet" about="Every step of your agents appears here: what was opened, changed and sent." />}>{(d: any) => { const days = new Map<string, any[]>(); for (const x of d.items) days.set(fmtDate(x.at), [...(days.get(fmtDate(x.at)) ?? []), x]); return [...days].map(([day, l]) => <Block key={day} title={day}><Lines>{l.map((x, i) => <Line key={x.id} icon={ICON[x.kind] ?? 'history'} title={x.summary} about={[x.agent, x.service_name, fmtTime(x.at), x.undone_at ? 'Undone' : x.approved ? 'You approved' : null, ['done', 'ok'].includes(x.result) ? null : x.result].filter(Boolean).join(', ')} onPress={() => router.push(`/run/${x.run_id}` as any)} right={x.undo && !x.undone_at ? <Button small look="text" title="Undo" busy={busy === x.id} onPress={() => undo(x)} /> : undefined} last={i === l.length - 1} />)}</Lines></Block>); }}</Load></Screen>;
}
