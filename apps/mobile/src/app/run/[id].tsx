import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Share } from 'react-native';
import { useApi, useNet } from '../../lib/app';
import { NetNote, RunCard } from '../../ui/agent';
import { Report } from '../../ui/report';
import { IconButton, Line, Lines, Load, Screen } from '../../ui';

export default function Run() {
  const { id } = useLocalSearchParams<{ id: string }>(); const q = useApi(`/v1/runs/${id}`); const [bad, setBad] = useState(false); const router = useRouter(); const r = q.data; const net = useNet();
  return <Screen back title={r?.agent ?? 'Task'} right={r?.output ? <IconButton icon="share" label="Share the result" onPress={() => Share.share({ message: r.output })} /> : null} refresh={() => q.mutate()}><NetNote /><Load q={q}>{(d: any) => <><RunCard id={id} given={d} full /><Lines><Line icon="apps" title={`Open ${d.agent}`} onPress={() => router.push(`/my/${d.installation_id}` as any)} />{net.online && <Line icon="flag" title="Report this answer" about="If it is wrong, harmful or offensive" onPress={() => setBad(true)} />}<Line icon="headset" title="Get help with this task" onPress={() => router.push(`/support?run=${id}` as any)} last /></Lines><Report open={bad} close={() => setBad(false)} type="agent" id={d.agent_id} name={`Answer of ${d.agent}`} run={id} /></>}</Load></Screen>;
}
