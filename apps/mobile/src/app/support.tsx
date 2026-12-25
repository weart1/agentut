import { fmtDate } from '@agentut/shared/phone';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useMine, useNet, useSession } from '../lib/app';
import { client } from '../lib/core';
import { Block, Button, Chip, Empty, Field, Line, Lines, Load, Note, Row, Screen, T, useAct } from '../ui';

const ABOUT: [string, string][] = [['does_not_work', 'It doesn’t work'], ['charge', 'A charge'], ['no_reply', 'The supplier is silent'], ['access', 'Access'], ['security', 'Security'], ['other', 'Something else']];
export default function Support() {
  const p = useLocalSearchParams<{ run?: string; order?: string }>(); const { signedIn, site } = useSession(); const q = useMine('/v1/cases'); const net = useNet(); const [cat, setCat] = useState(p.order ? 'charge' : p.run ? 'does_not_work' : ''); const [text, setText] = useState(''); const [sent, setSent] = useState<string | null>(null); const { act, busy, error } = useAct(); const router = useRouter();
  if (!signedIn) return <Screen back title="Support"><Empty icon="headset" title="Sign in to write to support" action={<Button title="Sign in" onPress={() => router.push('/sign-in' as any)} />} /></Screen>;
  const send = () => act('send', async () => { const c = await client.post('/v1/cases', { kind: 'support', subject: `${ABOUT.find((x) => x[0] === cat)![1]}${p.run ? ', a task' : p.order ? ', an order' : ''}`, category: cat, text: text.trim(), ...(p.run ? { run_id: p.run } : {}), ...(p.order ? { order_id: p.order } : {}) }); setSent(c.number); setText(''); await q.mutate(); }, { quiet: true });
  return <Screen back title="Support">{sent && <Note tone="successBg" title={`We’ve got your request ${sent}`}>A person answers here and by email.</Note>}<Block title="What happened?"><Row gap={8} wrap>{ABOUT.map(([v, t]) => <Chip key={v} title={t} on={cat === v} onPress={() => setCat(v)} />)}</Row><Field label="Tell us more" multiline value={text} onChangeText={setText} maxLength={4000} help="Please don’t send passwords or card numbers" />{p.run && <T v="small" c="muted">The number of the task goes with the request. We can’t read its content until you allow it.</T>}{error && <Note tone="danger" title={error.message} />}<Button wide title="Send" busy={busy === 'send'} disabled={!cat || text.trim().length < 10 || !net.online} onPress={send} /></Block>
    <Block title="My requests"><Load q={q} empty={(d: any) => !d.items.length && <T c="muted">You have no requests.</T>}>{(d: any) => <Lines>{d.items.map((c: any, i: number) => <Line key={c.id} title={c.subject} about={`${c.number}, ${c.resolved_at ? 'closed' : 'open'}, ${fmtDate(c.created_at)}`} onPress={() => act(c.id, () => site(`/support/${c.id}`))} last={i === d.items.length - 1} />)}</Lines>}</Load></Block></Screen>;
}
