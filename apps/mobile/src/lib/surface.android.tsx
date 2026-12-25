import { Column, LinearProgressIndicator, Row, Text } from '@expo/ui/jetpack-compose';
import { background, clip, fillMaxSize, fillMaxWidth, padding, Shapes, weight } from '@expo/ui/jetpack-compose/modifiers';
import { createCustomNotification, createWidget } from 'expo-widgets';
import { client } from './core';
import { EMPTY, glanceNow, workOf, type Glance, type Work } from './glance';

const Day = createWidget<Glance>('DayPlan', (p: Glance) => {
  'widget';
  return (
    <Column modifiers={[fillMaxSize(), background('#ffffff'), padding(16, 12, 16, 12)]}>
      <Row modifiers={[fillMaxWidth()]}><Text color="#5b6478" maxLines={1} style={{ fontSize: 13, fontWeight: '600' }} modifiers={[weight(1)]}>{p.about}</Text>{p.waiting ? <Text color="#8a4b00" style={{ fontSize: 13, fontWeight: '700' }}>{String(p.waiting)}</Text> : null}</Row>
      <Text color="#0b1230" maxLines={5} overflow="ellipsis" style={{ fontSize: 15 }} modifiers={[weight(1)]}>{p.plan}</Text>
      <Text color={p.waiting ? '#8a4b00' : '#5b6478'} style={{ fontSize: 12 }}>{p.waiting ? 'Needs your approval' : 'Nothing is waiting for you'}</Text>
    </Column>
  );
}, EMPTY);
const WorkLine = createCustomNotification<Work>('AgentWork', (p: Work, env) => {
  'widget';
  const ink = env.colorScheme === 'dark' ? '#ffffff' : '#0b1230';
  return { collapsed: <Column modifiers={[fillMaxWidth(), padding(0, 4, 0, 4)]}><Text color={ink} maxLines={1} style={{ fontSize: 15, fontWeight: '600' }}>{p.agent}</Text><Text color={ink} maxLines={1} style={{ fontSize: 13 }}>{p.step}</Text>{p.state === 'running' ? <LinearProgressIndicator progress={p.part} color="#1453ff" modifiers={[fillMaxWidth(), clip(Shapes.RoundedCorner(4))]} /> : null}</Column> };
});
export async function refreshWidgets() { try { Day.updateSnapshot(await glanceNow()); } catch { /* the widget keeps what it had */ } }
export async function showWork(run: string) {
  try {
    const w = workOf(await client.get(`/v1/runs/${run}`)); const id = `run-${run}`; const url = w.state === 'waiting' ? 'agentut://approvals' : `agentut://run/${run}`; const over = w.state === 'done' || w.state === 'failed'; const o = { channelId: 'work', title: w.agent, text: w.step, ongoing: !over, url };
    const now = await WorkLine.get(id); if (over) { if (now) await now.update(w, { ...o, timeoutAfter: 60_000 }); void refreshWidgets(); return; } if (now) await now.update(w, o); else await WorkLine.post(w, { id, ...o });
  } catch { /* notifications are off */ }
}
export async function clearSurfaces() { Day.updateSnapshot(EMPTY); await WorkLine.cancelAll().catch(() => {}); }
