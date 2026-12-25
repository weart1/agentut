import { fmtAgo } from '@agentut/shared/phone';
import { again, useMine, useSession } from '../lib/app';
import { client } from '../lib/core';
import { NetNote } from '../ui/agent';
import { Block, Button, Card, Icon, Line, Lines, Load, Note, Row, Screen, Stack, Status, T, useAct, useOver } from '../ui';

export default function Connections() {
  const q = useMine('/v1/connections'); const { act, busy } = useAct(); const { ask } = useOver(); const { site } = useSession();
  const off = async (c: any) => { if (await ask({ title: `Disconnect ${c.name}?`, text: c.agents.length ? `${c.agents.map((a: any) => a.name).join(', ')} will lose access and may stop.` : 'No agent uses it now.', yes: 'Disconnect', danger: true })) await act(c.id, async () => { await client.del(`/v1/connections/${c.id}`); await Promise.all([q.mutate(), again('/v1/installations', '/v1/access')]); }, { done: 'Disconnected' }); };
  return <Screen back title="Connected services" refresh={() => q.mutate()}><NetNote /><Load q={q}>{(d: any) => <>{d.items.length ? <Stack>{d.items.map((c: any) => <Card key={c.id}><Row><Icon name="plug" /><T v="strong" style={{ flex: 1 }}>{c.name}</T><Status of={c.status} /></Row><T v="small" c="muted">{c.account}{c.last_used_at ? `. Used ${fmtAgo(c.last_used_at)}` : ''}</T><T v="small">{c.scopes.join(', ')}</T><T v="small" c="muted">{c.agents.length ? `Agents: ${c.agents.map((a: any) => a.name).join(', ')}` : 'No agent uses it'}</T><Row gap={8} wrap>{c.status !== 'active' && c.provider !== 'practice' && <Button small look="soft" title="Connect again" onPress={() => act('again', () => site('/connections'))} />}<Button small look="quiet" title="Disconnect" busy={busy === c.id} onPress={() => off(c)} /></Row></Card>)}</Stack> : <Note title="Nothing is connected yet">You connect a service when an agent needs it.</Note>}
    <Block title="You can connect"><Lines>{d.available.filter((x: any) => x.id !== 'practice').map((x: any, i: number, l: any[]) => <Line key={x.id} title={x.name} about={x.ready ? x.about : `${x.about}. Not available yet`} onPress={x.ready ? () => act(x.id, () => site('/connections')) : undefined} last={i === l.length - 1} />)}</Lines><T v="small" c="muted">You sign in on the page of the service. Agentut never sees your password.</T></Block></>}</Load></Screen>;
}
