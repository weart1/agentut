import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useMine, useSession } from '../lib/app';
import { client } from '../lib/core';
import { donateDayPlan } from '../lib/shortcuts';
import { phoneFiles, startTask } from '../ui/agent';
import { Button, Empty, Note, Screen, useAct, Wait } from '../ui';

/** Siri, Shortcuts, the widget and the long press on the icon come here. Running a plan only reads, so it needs no extra question. */
export default function DayPlan() {
  const { signedIn, ready } = useSession(); const q = useMine('/v1/installations'); const router = useRouter(); const { act, error } = useAct(); const once = useRef(false); const [none, setNone] = useState(false);
  useEffect(() => { if (ready && !signedIn) router.replace(`/sign-in?next=${encodeURIComponent('agentut://day-plan')}` as any); }, [ready, signedIn, router]);
  useEffect(() => {
    if (!q.data || once.current) return; once.current = true; const x = q.data.items.find((y: any) => y.category === 'planning' && y.status === 'active') ?? q.data.items.find((y: any) => y.icon === 'calendar' && y.status === 'active'); if (!x) { setNone(true); return; }
    void act('plan', async () => { const files = await phoneFiles(await client.get(`/v1/installations/${x.id}`)).catch(() => []); const r = await startTask(x, 'Plan my day', files); void donateDayPlan(); router.replace((r.sent ? `/my/${x.id}` : '/offline') as any); }, { quiet: true });
  }, [q.data, act, router]);
  return <Screen back title="Day plan">{none ? <Empty icon="calendar" title="You have no agent for the day plan" about="Choose one from the group Planning." action={<Button title="Browse agents" onPress={() => router.replace('/explore?category=planning' as any)} />} /> : error ? <Note tone="danger" title={error.message} action={<Button small look="quiet" title="Back" onPress={() => router.replace('/' as any)} />} /> : <Wait label="Starting the plan" />}</Screen>;
}
