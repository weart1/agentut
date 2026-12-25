import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useMine } from '../lib/app';
import { client } from '../lib/core';
import { accessNow } from '../lib/device';
import { registerPush } from '../lib/push';
import { useAccess } from '../ui/access';
import { Block, Button, Field, Lines, Load, Note, Row, Screen, Switch, T, useAct } from '../ui';

const NAMES: Record<string, string> = { approvals: 'Approvals', messages: 'Messages', billing: 'Payments', security: 'Security', activity: 'Tasks and news' };
export default function Notifications() {
  const q = useMine('/v1/notifications/settings'); const [on, setOn] = useState<boolean | null>(null); const need = useAccess(); const { act, error } = useAct(); const [t, setT] = useState<{ from: string; to: string } | null>(null); const look = useCallback(() => void accessNow('notifications').then((a) => setOn(a.granted)), []); useFocusEffect(look);
  const save = (b: unknown) => act('save', async () => { await client.patch('/v1/notifications/settings', b); await q.mutate(); }); const ok = (x: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
  return <Screen back title="Notifications">{on === false && <Note tone="warningBg" title="Notifications are off on this phone" action={<Button small look="soft" title="Allow" onPress={() => need('notifications', () => { look(); void registerPush(); })} />}>You’ll see approvals only inside the app.</Note>}{error && <Note tone="danger" title={error.message} />}<Load q={q}>{(d: any) => { const quiet = t ?? { from: d.quiet_from ?? '', to: d.quiet_to ?? '' }; return <><Lines><Switch label="Show details on the lock screen" about="Off: the lock screen shows only “An agent needs your approval”" value={d.lock_screen_details} onChange={(v) => save({ lock_screen_details: v })} /></Lines>
    <Block title="Quiet hours"><Row><View style={{ flex: 1 }}><Field label="From" value={quiet.from} onChangeText={(from) => setT({ ...quiet, from })} placeholder="22:00" maxLength={5} keyboardType="numbers-and-punctuation" /></View><View style={{ flex: 1 }}><Field label="To" value={quiet.to} onChangeText={(to) => setT({ ...quiet, to })} placeholder="07:00" maxLength={5} keyboardType="numbers-and-punctuation" /></View></Row><Row gap={8}><Button small look="soft" title="Save" disabled={!ok(quiet.from) || !ok(quiet.to)} onPress={() => save({ quiet_from: quiet.from, quiet_to: quiet.to })} />{d.quiet_from && <Button small look="text" title="Switch off" onPress={() => { setT({ from: '', to: '' }); void save({ quiet_from: null, quiet_to: null }); }} />}</Row><T v="small" c="muted">Security messages come at any time.</T></Block>
    {Object.entries(NAMES).map(([g, name]) => { const l = d.events.filter((e: any) => e.group === g); return l.length ? <Block key={g} title={name}><Lines>{l.map((e: any) => <Switch key={e.event} label={e.title} about={e.can_disable ? null : 'Always on'} value={e.push} disabled={!e.can_disable} onChange={(v) => save({ channels: { [e.event]: { push: v } } })} />)}</Lines></Block> : null; })}</>; }}</Load></Screen>;
}
