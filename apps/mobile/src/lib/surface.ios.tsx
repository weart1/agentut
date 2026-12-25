import { HStack, Image, ProgressView, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { bold, font, foregroundStyle, lineLimit, padding, privacySensitive, tint } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, createWidget, type LiveActivity, type LiveActivityEnvironment, type WidgetEnvironment } from 'expo-widgets';
import { client } from './core';
import { EMPTY, glanceNow, workOf, type Glance, type Work } from './glance';

const Day = createWidget<Glance>('DayPlan', (p: Glance, env: WidgetEnvironment) => {
  'widget';
  const small = env.widgetFamily === 'systemSmall'; const lock = env.widgetFamily?.startsWith('accessory');
  if (lock) return <VStack alignment="leading"><Text modifiers={[font({ size: 14, weight: 'semibold' })]}>Agentut</Text><Text>{p.waiting ? `${p.waiting} waiting for you` : 'Nothing is waiting'}</Text></VStack>;
  return (
    <VStack alignment="leading" spacing={6} modifiers={[padding({ all: 4 })]}>
      <HStack><Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle('#5b6478'), lineLimit(1)]}>{p.about}</Text><Spacer />{p.waiting ? <Text modifiers={[font({ size: 13, weight: 'bold' }), foregroundStyle('#8a4b00')]}>{String(p.waiting)}</Text> : null}</HStack>
      <Text modifiers={[font({ size: small ? 13 : 15 }), lineLimit(small ? 5 : 4), privacySensitive()]}>{p.plan}</Text><Spacer />
      <Text modifiers={[font({ size: 12 }), foregroundStyle(p.waiting ? '#8a4b00' : '#5b6478')]}>{p.waiting ? 'Needs your approval' : 'Nothing is waiting for you'}</Text>
    </VStack>
  );
}, EMPTY);

const WorkLine = createLiveActivity<Work>('AgentWork', (p: Work, _env: LiveActivityEnvironment) => {
  'widget';
  const sign = p.state === 'done' ? 'checkmark.circle.fill' : p.state === 'waiting' ? 'hand.raised.fill' : p.state === 'failed' ? 'exclamationmark.circle.fill' : 'sparkles'; const color = p.state === 'waiting' ? '#8a4b00' : p.state === 'done' ? '#007a36' : p.state === 'failed' ? '#d6123f' : '#1453ff';
  return {
    banner: <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 16 })]}><HStack spacing={8}><Image systemName={sign} color={color} /><Text modifiers={[bold(), lineLimit(1)]}>{p.agent}</Text></HStack><Text modifiers={[font({ size: 14 })]}>{p.step}</Text>{p.state === 'running' ? <ProgressView value={p.part} modifiers={[tint(color)]} /> : null}</VStack>,
    compactLeading: <Image systemName={sign} color={color} />, compactTrailing: <Text modifiers={[font({ size: 12 })]}>{p.state === 'waiting' ? 'Decide' : p.state === 'done' ? 'Done' : `${Math.round(p.part * 100)}%`}</Text>, minimal: <Image systemName={sign} color={color} />,
    expandedLeading: <Image systemName={sign} color={color} />, expandedCenter: <Text modifiers={[bold(), lineLimit(1)]}>{p.agent}</Text>, expandedBottom: <Text modifiers={[font({ size: 14 })]}>{p.step}</Text>,
  };
});
const shown = new Map<string, LiveActivity<Work>>();
export async function refreshWidgets() { try { Day.updateSnapshot(await glanceNow()); } catch { /* the widget keeps what it had */ } }
export async function showWork(run: string) {
  try {
    const w = workOf(await client.get(`/v1/runs/${run}`)); const a = shown.get(run); if (w.state === 'done' || w.state === 'failed') { if (a) { await a.end('default', w); shown.delete(run); } void refreshWidgets(); return; }
    if (a) await a.update(w); else shown.set(run, WorkLine.start(w, w.state === 'waiting' ? 'agentut://approvals' : `agentut://run/${run}`));
  } catch { /* live lines are turned off in the settings of the phone */ }
}
export async function clearSurfaces() { Day.updateSnapshot(EMPTY); for (const a of WorkLine.getInstances()) await a.end('immediate').catch(() => {}); shown.clear(); }
