import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { bytes, duplicatePhotos, freed, largeVideos, rareApps, similarContacts } from '../../lib/care';
import { accessNow, openStorage, scanApps, scanContacts, scanPhotos, scanVideos, storage, system } from '../../lib/device';
import { setFound, useFound, type Kind } from '../../lib/care-state';
import { careReminder } from '../../lib/reminder';
import { useAccess } from '../../ui/access';
import { Bar, Block, Button, C, Icon, Line, Lines, Note, R, Row, Screen, Stack, Switch, T, useAct } from '../../ui';

/** P-06. Everything happens on this phone. Nothing is chosen for the person and nothing is deleted without the window of the system. */
const GROUPS: { id: Kind; icon: string; title: string; access: 'photos' | 'contacts' | 'usage'; android?: true }[] = [{ id: 'photos', icon: 'photos', title: 'Duplicate photos', access: 'photos' }, { id: 'videos', icon: 'video', title: 'Large videos', access: 'photos' }, { id: 'contacts', icon: 'contact', title: 'Similar contacts', access: 'contacts' }, { id: 'apps', icon: 'apps', title: 'Rarely used apps', access: 'usage', android: true }];
export default function Care() {
  const need = useAccess(); const router = useRouter(); const f = useFound(); const [space, setSpace] = useState<{ used: number; total: number } | null>(null); const [part, setPart] = useState(0); const stop = useRef(false); const { act, busy } = useAct(); const [month, setMonth] = useState(false);
  useEffect(() => { void storage().then(setSpace); void careReminder.on().then(setMonth); return () => { stop.current = true; }; }, []);
  const scan = async (id: Kind) => { stop.current = false; setPart(0); await act(id, async () => {
    if (id === 'photos') { const l = duplicatePhotos(await scanPhotos((d, a) => setPart(a ? d / a : 1), () => stop.current)); if (!stop.current) setFound('photos', { items: l, size: l.reduce((n, g) => n + freed(g), 0), count: l.reduce((n, g) => n + g.items.length - 1, 0) }); }
    if (id === 'videos') { const l = largeVideos(await scanVideos()); setFound('videos', { items: l, size: l.reduce((n, v) => n + v.size, 0), count: l.length }); }
    if (id === 'contacts') { const l = similarContacts(await scanContacts()); setFound('contacts', { items: l, size: 0, count: l.length }); }
    if (id === 'apps') { const usage = (await accessNow('usage')).granted; const l = rareApps(await scanApps(), Date.now(), usage); setFound('apps', { items: l, size: l.reduce((n, a) => n + (a.reason ? 0 : a.size ?? 0), 0), count: l.length, usage }); }
  }); };
  const start = (g: (typeof GROUPS)[number]) => need(g.access, () => void scan(g.id), g.id === 'apps' ? { no: () => void scan('apps') } : undefined); const total = Object.values(f).reduce((n, x) => n + (x?.size ?? 0), 0);
  return <Screen back title="Clean up this phone">
    <View style={{ backgroundColor: C.accent, borderRadius: R.head, padding: 20, gap: 12 }}><T v="small">{total ? 'You can free up to' : 'Space on this phone'}</T><T v="promo">{total ? bytes(total) : space ? `${bytes(space.used)} of ${bytes(space.total)}` : 'Counting'}</T>{space && <Bar part={space.used / space.total} label={`${Math.round((space.used / space.total) * 100)}% of the space is used`} />}<T v="small">The search runs on this phone. Photos, contacts and apps are not sent anywhere.</T></View>
    <Lines>{GROUPS.filter((g) => !g.android || system === 'android').map((g, i, l) => { const x = f[g.id]; return <Line key={g.id} icon={g.icon} title={g.title} about={busy === g.id ? (g.id === 'photos' ? `Looking, ${Math.round(part * 100)}%` : 'Looking') : x ? (x.count ? `${x.count} ${g.id === 'contacts' ? (x.count === 1 ? 'group' : 'groups') : 'found'}${x.size ? `, ${bytes(x.size)}` : ''}` : 'Nothing found') : 'Not checked yet'} last={i === l.length - 1} right={busy === g.id ? <Button small look="text" title="Stop" onPress={() => { stop.current = true; }} /> : x?.count ? <Button small look="soft" title="Review" onPress={() => router.push(`/care/${g.id}` as any)} /> : <Button small look="quiet" title={x ? 'Check again' : 'Find'} disabled={!!busy} onPress={() => start(g)} />} />; })}</Lines>
    {system === 'ios' ? <Block title="Apps you don’t use"><Stack gap={8}><T>iPhone doesn’t show the list of apps to anyone. You can see it yourself:</T>{['Open Settings on the phone', 'Go to General, then iPhone Storage', 'Look at the apps with an old date in “Last Used”', 'Tap an app and choose Offload App to keep its data, or Delete App'].map((x, i) => <Row key={x} style={{ alignItems: 'flex-start' }}><T v="strong" c="brand">{i + 1}</T><T style={{ flex: 1 }}>{x}</T></Row>)}</Stack></Block>
      : <Lines><Line icon="folder" title="Open the storage of the phone" about="The list of all apps, made by Android" onPress={() => void openStorage()} last /></Lines>}
    <Lines><Switch label="Remind me once a month" about="Only a message. Nothing is checked without you" value={month} onChange={(v) => { const set = () => void careReminder.set(v).then(setMonth); if (v) need('notifications', set); else set(); }} /></Lines><Note>{system === 'ios' ? 'Deleted photos stay in “Recently Deleted” for 30 days.' : 'Android shows its own window for every deletion.'}</Note><Row gap={6}><Icon name="lock" size={16} color={C.muted} /><T v="small" c="muted">Checked results are forgotten when you close the app.</T></Row></Screen>;
}
