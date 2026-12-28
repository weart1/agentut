import { CATEGORIES } from '@agentut/shared/phone';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { useApi } from '../../lib/app';
import { WEB } from '../../lib/device';
import { AgentCard, NetNote } from '../../ui/agent';
import { Block, Button, Chip, Chips, Empty, Field, Icon, C, Load, R, S, Screen, T } from '../../ui';

const LISTS: [string, string][] = [['featured', 'Picks of our editors'], ['trial', 'Try for free'], ['popular', 'Popular this week'], ['home', 'For home and family'], ['business', 'For business'], ['new', 'New']];
/** The banners of the site. A picture is a door to its page there; the main banner leads to the list below. */
function Banners({ list }: { list: any[] }) { const { width } = useWindowDimensions(); if (!list.length) return null; const w = Math.min(width - S.page * 2, 420);
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={w + 12} decelerationRate="fast" style={{ marginHorizontal: -S.page }} contentContainerStyle={{ gap: 12, paddingHorizontal: S.page }}>{list.map((b) => <Pressable key={b.id} disabled={b.type === 'hero'} accessibilityRole={b.type === 'hero' ? undefined : 'link'} accessibilityLabel={`${b.title}. ${b.text}`} onPress={() => void WebBrowser.openBrowserAsync(b.link.startsWith('/') ? `${WEB}${b.link}` : b.link)} style={{ width: w, borderRadius: R.head, overflow: 'hidden', backgroundColor: b.background }}><Image accessibilityLabel={b.alt || b.title} source={/^https:/.test(b.image_phone ?? b.image) ? b.image_phone ?? b.image : `${WEB}${b.image_phone ?? b.image}`} style={{ width: '100%', aspectRatio: 16 / 9 }} contentFit="cover" /><View style={{ padding: 16, gap: 6 }}><T v="strong" style={{ color: b.color }}>{b.title}</T><T v="small" style={{ color: b.color }}>{b.text}</T></View></Pressable>)}</ScrollView>; }
/** Open without an account. Searching and reading never ask to sign in. */
export default function Explore() {
  const p = useLocalSearchParams<{ q?: string; category?: string }>(); const [text, setText] = useState(p.q ?? ''); const [find, setFind] = useState(p.q ?? ''); const [cat, setCat] = useState<string | null>(p.category ?? null); const { width, fontScale } = useWindowDimensions(); const cols = fontScale > 1.5 ? 1 : width > 700 ? 3 : 2; const w = (Math.min(width, 900) - S.page * 2 - 12 * (cols - 1)) / cols; const router = useRouter();
  useEffect(() => { const t = setTimeout(() => setFind(text.trim()), 350); return () => clearTimeout(t); }, [text]); useEffect(() => { if (p.q) setText(p.q); }, [p.q]);
  const looking = !!find || !!cat; const home = useApi(looking ? null : '/v1/storefront'); const list = useApi(looking ? `/v1/agents?limit=30${find ? `&q=${encodeURIComponent(find)}` : ''}${cat ? `&category=${cat}` : ''}` : null); const hero = home.data?.blocks.find((b: any) => b.type === 'hero');
  return <Screen title="Explore" refresh={async () => { await (looking ? list : home).mutate(); }}><Field label="Search agents" hideLabel placeholder="What should be done?" value={text} onChangeText={setText} returnKeyType="search" autoCorrect={false} right={<Icon name="search" size={20} color={C.muted} />} />
    <Chips>{CATEGORIES.map((c: any) => <Chip key={c.id} title={c.name} on={cat === c.id} onPress={() => setCat(cat === c.id ? null : c.id)} />)}</Chips><NetNote />
    {looking ? <Load q={list} empty={(d: any) => !d.items.length && <Empty icon="search" title="Nothing found" about="Try other words or look at all agents." action={<Button look="quiet" title="Clear the search" onPress={() => { setText(''); setCat(null); }} />} />}>{(d: any) => <><T v="small" c="muted" accessibilityLiveRegion="polite">{d.total ?? d.items.length} agents</T><View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 24 }}>{d.items.map((a: any) => <AgentCard key={a.id} a={a} width={w} />)}</View></>}</Load>
      : <Load q={home}>{(d: any) => <><Banners list={d.blocks.filter((b: any) => ['hero', 'banner'].includes(b.type) && b.image)} />{hero && <View style={{ gap: 8 }}>{!hero.image && <><T v="promo" head>{hero.title}</T><T c="muted">{hero.text}</T></>}<Chips>{(hero.chips ?? []).map((c: any) => <Chip key={c.label} title={c.label} onPress={() => setText(c.label)} />)}</Chips></View>}
        {LISTS.filter(([k]) => d.lists[k]?.length).map(([k, t]) => <Block key={k} title={t}><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -S.page }} contentContainerStyle={{ gap: 12, paddingHorizontal: S.page }}>{d.lists[k].map((a: any) => <AgentCard key={a.id} a={a} width={Math.min(w, 220)} />)}</ScrollView></Block>)}<Button look="text" title="How we check agents" onPress={() => router.push('/help' as any)} /></>}</Load>}
  </Screen>;
}
