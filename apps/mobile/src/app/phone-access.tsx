import { fmtDate } from '@agentut/shared/phone';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { AppState } from 'react-native';
import { again, useMine, useSession } from '../lib/app';
import { client, store } from '../lib/core';
import { accessNow, openSettings, system } from '../lib/device';
import { ACCESS, NAMES, next, stateOf, unused, type AccessId, type SystemAnswer } from '../lib/phone-access';
import { AgentLine } from '../ui/agent';
import { useAccess } from '../ui/access';
import { Block, Button, Card, Icon, C, Line, Lines, Note, Row, Screen, Stack, T, Tag, useAct } from '../ui';

/** P-07. What the system gave to the app and which agents get something from it. The system switch and the right of an agent are two different locks. */
export default function PhoneAccess() {
  const { signedIn } = useSession(); const [now, setNow] = useState<Partial<Record<AccessId, SystemAnswer>>>({}); const [used, setUsed] = useState<Record<string, number>>({}); const [open, setOpen] = useState<AccessId | null>(null); const q = useMine('/v1/access'); const need = useAccess(); const { act, busy } = useAct();
  const look = useCallback(async () => { const l = await Promise.all(ACCESS.filter((a) => !a.android || system === 'android').map(async (a) => [a.id, await accessNow(a.id)] as const)); setNow(Object.fromEntries(l)); setUsed((await store.get<Record<string, number>>('access_used'))?.value ?? {}); }, []);
  useFocusEffect(useCallback(() => { void look(); const s = AppState.addEventListener('change', (x) => { if (x === 'active') void look(); }); return () => s.remove(); }, [look]));
  const of = (scopes: string[]) => (q.data?.items ?? []).filter((x: any) => x.grants.some((g: any) => scopes.includes(g.scope)));
  const revoke = (x: any, scopes: string[]) => act(`r${x.installation_id ?? x.id}`, async () => { await client.put(`/v1/installations/${x.installation_id ?? x.id}/grants`, { grants: x.grants.filter((g: any) => scopes.includes(g.scope)).map((g: any) => ({ scope: g.scope, allow: false })) }); await Promise.all([q.mutate(), again('/v1/installations')]); }, { done: 'Taken back' });
  const pause = (x: any) => act(`p${x.installation_id ?? x.id}`, async () => { await client.post(`/v1/installations/${x.installation_id ?? x.id}/pause`); await Promise.all([q.mutate(), again('/v1/installations')]); }, { done: 'The agent is paused' });
  return <Screen back title="Phone access" refresh={look}><T c="muted">The phone gives access to the app. Then you decide which agent may use it.</T>
    <Stack>{ACCESS.filter((a) => now[a.id]).map((a) => { const s = stateOf(now[a.id]!); const l = of(a.scopes); const last = used[a.id] ?? null; const old = unused(s, last, Date.now()); return (
      <Card key={a.id}><Row><Icon name={a.icon} /><T v="strong" style={{ flex: 1 }}>{a.title}</T><Tag title={NAMES[s]} tone={s === 'allowed' ? 'success' : s === 'limited' ? 'warning' : 'plain'} /></Row><T v="small" c="muted">{a.sees}</T>
        <T v="small">{l.length ? `Agents: ${l.map((x: any) => x.name ?? x.agent).join(', ')}` : a.scopes.length ? 'No agent uses it' : 'Only the app uses it'}. {last ? `Last used ${fmtDate(new Date(last))}` : 'Not used yet'}</T>
        {old && <Note tone="warningBg" title="Not used for 90 days">It is safer to switch it off. You can allow it again when you need it.</Note>}
        <Row gap={8} wrap>{s === 'off' || s === 'not_asked' ? <Button small look="soft" title="Allow" onPress={() => need(a.id, () => void look())} /> : <Button small look="quiet" title={old ? 'Switch off in Settings' : 'Open Settings'} onPress={() => openSettings(a.id)} />}{s === 'off' && next(now[a.id]!) === 'settings' && <Button small look="quiet" title="Open Settings" onPress={() => openSettings(a.id)} />}{l.length > 0 && <Button small look="text" title={open === a.id ? 'Hide agents' : 'Manage agents'} onPress={() => setOpen(open === a.id ? null : a.id)} />}</Row>
        {open === a.id && l.map((x: any) => { const id = x.installation_id ?? x.id; return <Stack key={id} gap={8} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 12 }}><AgentLine x={{ ...x, name: x.name ?? x.agent }} /><Row gap={8} wrap><Button small look="quiet" title="Revoke" busy={busy === `r${id}`} onPress={() => revoke(x, a.scopes)} /><Button small look="quiet" title="Pause agent" busy={busy === `p${id}`} onPress={() => pause(x)} /></Row></Stack>; })}</Card>); })}</Stack>
    <Block title="Agentut never asks for"><Lines><Line icon="pin" title="Your location" /><Line icon="phone" title="Calls and SMS" /><Line icon="eye" title="Control of the screen" last /></Lines></Block>{!signedIn && <T v="small" c="muted">Sign in to see which agents use this access.</T>}</Screen>;
}
