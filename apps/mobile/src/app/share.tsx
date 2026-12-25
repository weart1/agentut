import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useMine, useNet, useSession } from '../lib/app';
import { bytes } from '../lib/care';
import { readPiece } from '../lib/device';
import { useIncoming } from '../lib/incoming';
import { personal, problem, taskOf, unfit, type Agent } from '../lib/share';
import { AgentLine, startTask } from '../ui/agent';
import { PieceList } from '../ui/compose';
import { Block, Button, Card, Empty, Field, Icon, C, Load, Note, Screen, Stack, T, useAct, useOver, Wait } from '../ui';

/** P-05. Text and links may wait without a connection. Files go only at once, so they never lie in a queue. */
export default function Share() {
  const { list, loading, clear } = useIncoming(); const { signedIn } = useSession(); const q = useMine('/v1/installations'); const [to, setTo] = useState<any>(null); const [task, setTask] = useState(''); const net = useNet(); const router = useRouter(); const { act, busy, error } = useAct(); const { toast } = useOver(); const bad = problem(list); const found = personal(list, task); const files = list.filter((p) => p.uri); const total = list.reduce((n, p) => n + p.size, 0);
  const close = () => { clear(); if (router.canGoBack()) router.back(); else router.replace('/' as any); };
  const send = () => act('send', async () => { if (!net.online && files.length) throw new Error('Files need a connection. Text and links can wait in the queue'); const r = await startTask(to, taskOf(task, list), await Promise.all(files.map(readPiece))); clear(); if (r.sent) router.replace(`/my/${to.id}` as any); else { toast('No connection. The task waits and goes by itself'); router.replace('/offline' as any); } }, { quiet: true });
  if (!signedIn) return <Screen title="Send to an agent" back><Empty icon="share" title="Sign in to send this to an agent" action={<Button title="Sign in" onPress={() => router.replace('/sign-in?next=agentut%3A%2F%2Fshare' as any)} />} /></Screen>;
  return <Screen title="Send to an agent" foot={<><Button wide title="Send" icon="send" busy={busy === 'send'} disabled={!to || !!bad || loading} onPress={send} /><Button wide look="quiet" title="Cancel" onPress={close} /></>}>
    {loading ? <Wait label="Opening what you shared" /> : <><Block title="What you send" right={total > 0 ? <T v="small" c="muted">{bytes(total)}</T> : null}><PieceList list={list} />{bad && <Note tone="danger" title={bad} />}</Block>{found.length > 0 && <Note tone="warningBg" title={`This looks like it has ${found.join(' and ')}`}>Send only what the agent needs for the task.</Note>}<Field label="Add a task" multiline value={task} onChangeText={setTask} placeholder="What should the agent do with it?" />{error && <Note tone="danger" title={error.message} />}
      <Block title="Who does it"><Load q={q} empty={(d: any) => !d.items.length && <Empty icon="spark" title="No agents yet" action={<Button title="Browse agents" onPress={() => router.replace('/explore' as any)} />} />}>{(d: any) => <Stack gap={8}>{[...d.items].sort((a: Agent, b: Agent) => Number(!!unfit(a, list)) - Number(!!unfit(b, list))).map((x: any) => { const no = unfit(x, list); const on = to?.id === x.id; return <Card key={x.id} label={`${x.name}${no ? `. ${no}` : on ? '. Chosen' : ''}`} tone={on ? 'accent' : 'page'} onPress={no ? undefined : () => setTo(x)} style={no ? { opacity: 0.7 } : undefined}><AgentLine x={{ ...x, supplier: no ?? x.supplier }} right={on ? <Icon name="check" color={C.brand} /> : null} /></Card>; })}</Stack>}</Load></Block></>}
  </Screen>;
}
