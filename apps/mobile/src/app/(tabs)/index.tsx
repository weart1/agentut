import { fmtAgo, fmtDateTime } from '@agentut/shared/phone';
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useMe, useMine, useQueue, useSession } from '../../lib/app';
import { files } from '../../lib/device';
import { AgentLine, ApprovalLine, NetNote } from '../../ui/agent';
import { Block, Button, Card, Empty, Icon, C, Line, Lines, Load, Row, Screen, Stack, Status, T } from '../../ui';

/** The first tab: what waits for a decision, then the agents. */
export default function Agents() {
  const { signedIn } = useSession(); const me = useMe(); const router = useRouter(); const q = useMine('/v1/installations'); const a = useMine(me?.approvals ? '/v1/approvals?status=pending' : null); useMine('/v1/runs?text=1&limit=30'); /* keeps the last results on the phone for the time without a connection */ const wait = useQueue(); const [seen, setSeen] = useState<boolean | null>(null);
  useEffect(() => { void files.read('welcome').then((v) => setSeen(!!v)); }, []); if (seen === null) return null; if (!seen && !signedIn) return <Redirect href={'/welcome' as any} />;
  if (!signedIn) return <Screen title="My agents"><Empty icon="spark" title="Your agents will be here" about="Sign in to see the agents you use on any device." action={<><Button title="Sign in" onPress={() => router.push('/sign-in' as any)} /><Button look="text" title="Look around first" onPress={() => router.push('/explore' as any)} /></>} /></Screen>;
  return <Screen title={me?.name ? `Hi, ${me.name.split(' ')[0]}` : 'My agents'} refresh={async () => { await Promise.all([q.mutate(), a.mutate()]); }}>
    <NetNote />{wait.length > 0 && <Lines><Line icon="clock" title={`${wait.length} ${wait.length === 1 ? 'task waits' : 'tasks wait'} to be sent`} onPress={() => router.push('/offline' as any)} last /></Lines>}
    {!!a.data?.items.length && <Block title="Needs your approval" right={a.data.items.length > 2 ? <Button small look="text" title="See all" onPress={() => router.push('/approvals' as any)} /> : null}>{a.data.items.slice(0, 2).map((x: any) => <ApprovalLine key={x.id} a={x} />)}</Block>}
    <Load q={q} empty={(d: any) => !d.items.length && <Empty icon="spark" title="No agents yet" about="Choose the first one. Many have a free trial." action={<Button title="Browse agents" onPress={() => router.push('/explore' as any)} />} />}>{(d: any) => <Block title="My agents"><Stack>{d.items.map((x: any) => <Card key={x.id} label={`${x.name}. ${x.status}`} onPress={() => router.push((x.status === 'setup' ? `/setup/${x.id}` : `/my/${x.id}`) as any)}><AgentLine x={x} right={<Status of={x.agent_status === 'suspended' ? 'suspended' : x.status} />} />
      <Row gap={6}><Icon name="clock" size={16} color={C.muted} /><T v="small" c="muted" style={{ flex: 1 }}>{x.next_run_at ? `Next ${fmtDateTime(x.next_run_at)}` : x.last_run_at ? `Last task ${fmtAgo(x.last_run_at)}` : 'No tasks yet'}{x.runs_limit ? `. ${x.runs_left} of ${x.runs_limit} runs left` : ''}</T></Row></Card>)}</Stack></Block>}</Load>
    <Lines><Line icon="history" title="Activity" about="Everything your agents did" onPress={() => router.push('/activity' as any)} /><Line icon="calendar" title="Schedules" onPress={() => router.push('/schedules' as any)} /><Line icon="broom" title="Clean up this phone" about="Copies of photos, large videos, similar contacts" onPress={() => router.push('/care' as any)} last /></Lines>
  </Screen>;
}
