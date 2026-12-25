import { fmtAgo } from '@agentut/shared/phone';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { useNet, useQueue, useSession } from '../lib/app';
import { check, queue, savedCopy } from '../lib/core';
import { needsConsent } from '../lib/queue';
import { AgentLine } from '../ui/agent';
import { Block, Button, Card, Empty, Note, Row, Screen, Stack, T, useAct } from '../ui';

const plain = (s: string) => s.replace(/[*_`#>]/g, '').replace(/\n{2,}/g, '\n').trim();
/** P-08. What can be read without a connection and what waits for it. Nothing that needs a decision, money or access is here. */
export default function Offline() {
  const net = useNet(); const { signedIn } = useSession(); const wait = useQueue(); const [saved, setSaved] = useState<{ at: number; items: any[] } | null>(null); const router = useRouter(); const { act, busy } = useAct();
  useEffect(() => { if (signedIn) void savedCopy('/v1/runs?text=1&limit=30').then((v) => { if (!v) return setSaved(null); const seen = new Set<string>(); setSaved({ at: v.at, items: v.value.items.filter((r: any) => r.output && !seen.has(r.installation_id) && seen.add(r.installation_id)) }); }); }, [signedIn, net.online]);
  const retry = () => act('try', async () => { if (await check()) await queue.flush(); });
  return <Screen back title={net.online ? 'Saved for offline' : 'You’re offline'}>{!net.online && <Note tone="warningBg" title="You see saved data" action={<Button small look="quiet" title="Try again" busy={busy === 'try'} onPress={retry} />}>{saved ? `Updated ${fmtAgo(new Date(saved.at))}. ` : ''}Decisions, payments and access need a connection.</Note>}
    <Block title="Waiting to be sent">{wait.length ? <Stack>{wait.map((w) => <Card key={w.key}><T v="strong">{w.title}</T><T numberOfLines={3}>{w.about}</T><T v="small" c="muted">{w.kind === 'task' ? 'Task' : 'Message'}, {fmtAgo(new Date(w.at))}</T>{w.error && <T v="small" c="danger">{w.error}</T>}{needsConsent(w, Date.now()) && <Note tone="warningBg" title="This is older than a day">Send it only if you still need it.</Note>}<Row gap={8} wrap>{needsConsent(w, Date.now()) && <Button small look="soft" title="Send it now" disabled={!net.online} onPress={() => act(w.key, async () => { await queue.agree(w.key); await queue.flush(); })} />}<Button small look="quiet" title="Remove from queue" onPress={() => queue.remove(w.key)} /></Row></Card>)}</Stack> : <T c="muted">Nothing waits. Tasks and messages you write without a connection are kept here and go by themselves.</T>}</Block>
    <Block title="Last results">{saved?.items.length ? <Stack>{saved.items.map((r: any) => <Card key={r.id} label={`${r.agent}. Last result`} onPress={() => router.push(`/run/${r.id}` as any)}><AgentLine x={{ ...r, name: r.agent }} right={<T v="caption" c="muted">{fmtAgo(r.finished_at ?? r.queued_at)}</T>} /><T numberOfLines={4}>{plain(r.output)}</T></Card>)}</Stack> : <Empty icon="offline" title="No saved results yet" about="The last result of each agent is kept on this phone, encrypted." />}</Block></Screen>;
}
