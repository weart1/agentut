import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { files } from '../lib/device';
import { Button, C, Cover, Icon, R, Row, Screen, T, Tag } from '../ui';

/** P-01. Three pages, half a minute. No access of the phone is asked here. */
const Panel = ({ children }: { children: React.ReactNode }) => <View aria-hidden style={{ backgroundColor: C.panel, borderRadius: R.hero, padding: 24, gap: 12, alignSelf: 'stretch', minHeight: 260, justifyContent: 'center' }}>{children}</View>;
const Say = ({ icon, text }: { icon: string; text: string }) => <Row style={{ backgroundColor: C.page, borderRadius: R.card, padding: 12 }}><Icon name={icon} size={20} color={C.brand} /><T v="small" style={{ flex: 1 }}>{text}</T></Row>;
const PAGES = [
  { title: 'Agents do the task', text: 'Choose an agent, connect your accounts, and get a finished result.', art: <Panel><Row><Cover icon="calendar" tone="blue" /><Cover icon="mail" tone="teal" /><Cover icon="chart" tone="orange" /><Cover icon="brush" tone="violet" /></Row><Say icon="ok" text="Your day is planned: 5 meetings, 3 tasks" /><Say icon="ok" text="4 answers are ready to look at" /></Panel> },
  { title: 'You control access', text: 'You see what an agent opens, what it changes and what it can never do.', art: <Panel><Say icon="eye" text="Reads your calendar" /><Say icon="hand" text="Asks before it sends anything" /><Say icon="ban" text="Never makes payments" /></Panel> },
  { title: 'Stop anytime', text: 'One tap stops an agent. Nothing is sent, paid or deleted without you.', art: <Panel><Row style={{ backgroundColor: C.warningBg, borderRadius: R.card, padding: 16 }}><Icon name="hand" color={C.warning} /><T v="strong" style={{ flex: 1 }}>Send this letter?</T><Tag title="Needs your approval" tone="warning" /></Row><Row style={{ justifyContent: 'center' }}><Tag title="Paused" /><Tag title="Stopped" tone="danger" /></Row></Panel> },
];
export default function Welcome() {
  const router = useRouter(); const { width } = useWindowDimensions(); const [n, setN] = useState(0); const list = useRef<any>(null); const last = n === PAGES.length - 1;
  const done = async (to: string) => { await files.write('welcome', '1'); router.replace(to as any); }; const go = (i: number) => { setN(i); list.current?.scrollTo({ x: width * i, animated: true }); };
  return <Screen plain right={<View style={{ flex: 1, alignItems: 'flex-end' }}>{!last && <Button small look="text" title="Skip" onPress={() => done('/explore')} />}</View>} foot={<><View accessible role="img" accessibilityLabel={`Page ${n + 1} of ${PAGES.length}`} style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, paddingBottom: 8 }}>{PAGES.map((_, i) => <View key={i} style={{ width: i === n ? 24 : 8, height: 8, borderRadius: 4, backgroundColor: i === n ? C.brand : C.control }} />)}</View><Button wide title={last ? 'Get started' : 'Continue'} onPress={() => (last ? done('/sign-in') : go(n + 1))} /></>}>
    <ScrollView ref={list} {...({ tabIndex: 0 } as object)} horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={(e) => setN(Math.round(e.nativeEvent.contentOffset.x / width))}>{PAGES.map((p, i) => <ScrollView key={p.title} style={{ width }} importantForAccessibility={i === n ? 'auto' : 'no-hide-descendants'} aria-hidden={i !== n} contentContainerStyle={{ padding: 24, gap: 24, flexGrow: 1, justifyContent: 'center' }}>{p.art}<View style={{ gap: 8 }}><T v="promo" center>{p.title}</T><T center c="muted">{p.text}</T></View></ScrollView>)}</ScrollView></Screen>;
}
