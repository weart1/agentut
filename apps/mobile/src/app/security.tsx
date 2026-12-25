import { fmtAgo } from '@agentut/shared/phone';
import { useEffect, useState } from 'react';
import * as Passkeys from 'react-native-passkeys';
import { useMine, useSession } from '../lib/app';
import { client } from '../lib/core';
import { deviceKey, system } from '../lib/device';
import { Block, Button, Line, Lines, Load, Note, Screen, Switch, T, useAct, useOver } from '../ui';

export default function Security() {
  const q = useMine('/v1/me/security'); const { act, busy, error } = useAct(); const { ask } = useOver(); const { site } = useSession(); const [key, setKey] = useState<boolean | null>(null); const [can, setCan] = useState(false); useEffect(() => { void deviceKey.exists().then(setKey); void deviceKey.possible().then(setCan); }, []);
  const flip = (v: boolean) => act('key', async () => { if (v) { const k = await deviceKey.create(); if (!k) return; try { await client.post('/v1/auth/device-key', { public_key: k }); } catch (e) { await deviceKey.remove(); throw e; } } else await deviceKey.remove(); setKey(v); }, { done: v ? 'Ready' : 'Switched off' });
  const addPasskey = () => act('pass', async () => { const o = await client.post('/v1/me/passkeys/options', {}); const response = await Passkeys.create(o.options).catch(() => null); if (!response) throw new Error('The passkey was not saved. Try again'); await client.post('/v1/me/passkeys', { id: o.id, name: system === 'ios' ? 'iPhone' : 'Android phone', response }); await q.mutate(); }, { done: 'Passkey saved' });
  return <Screen back title="Security and devices" refresh={() => q.mutate()}>{error && <Note tone="danger" title={error.message} />}
    <Block title="This phone"><Lines><Switch label={system === 'ios' ? 'Confirm with Face ID or Touch ID' : 'Confirm with a fingerprint or face'} about={can ? 'For sending, payments, deletion and access' : 'Turn on the screen lock of the phone first'} value={!!key} disabled={!can || busy === 'key'} onChange={flip} /></Lines><T v="small" c="muted">Dangerous actions always ask who you are. Without this switch you enter a code from email.</T></Block>
    <Load q={q}>{(d: any) => <><Block title="Passkeys"><Lines>{d.passkeys.map((p: any) => <Line key={p.id} icon="key" title={p.name} about={p.last_used_at ? `Used ${fmtAgo(p.last_used_at)}` : 'Not used yet'} right={<Button small look="text" title="Delete" onPress={async () => { if (await ask({ title: `Delete the passkey ${p.name}?`, yes: 'Delete', danger: true })) await act(p.id, async () => { await client.del(`/v1/me/passkeys/${p.id}`); await q.mutate(); }, { done: 'Deleted' }); }} />} />)}<Line icon="plus" title="Add a passkey" onPress={Passkeys.isSupported() ? addPasskey : () => act('site', () => site('/app/profile'))} last /></Lines></Block>
      <Block title="Where you are signed in"><Lines>{d.sessions.map((s: any, i: number) => <Line key={s.id} icon={['ios', 'android'].includes(s.platform) ? 'phone' : 'laptop'} title={s.device_name || 'Device'} about={s.current ? 'This phone' : [s.country, fmtAgo(s.last_seen_at)].filter(Boolean).join(', ')} right={s.current ? undefined : <Button small look="text" title="Sign out" busy={busy === s.id} onPress={() => act(s.id, async () => { await client.del(`/v1/me/sessions/${s.id}`); await q.mutate(); }, { done: 'Signed out there' })} />} last={i === d.sessions.length - 1} />)}</Lines></Block>
      <Lines><Line icon="lock" title="Second step" about={d.totp ? 'On, an authenticator app' : 'Off'} onPress={() => act('site', () => site('/app/profile'))} last /></Lines></>}</Load></Screen>;
}
