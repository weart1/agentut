import { fmtDate } from '@agentut/shared/phone';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useApi } from '../lib/app';
import { Line, Lines, Load, Screen, T } from '../ui';
import { Markdown } from '../ui/markdown';

export default function Legal() {
  const { doc } = useLocalSearchParams<{ doc?: string }>(); const router = useRouter(); const q = useApi(doc ? `/v1/documents/${doc}` : '/v1/documents');
  return <Screen back title={doc ? q.data?.title ?? ' ' : 'Terms and privacy'}><Load q={q}>{(d: any) => (doc ? <><T v="small" c="muted">Version {d.version}, from {fmtDate(d.effective_at)}</T><Markdown text={String(d.body ?? '').replace(/^# .*\n+/, '')} /></> : <Lines>{(d.items ?? []).map((x: any, i: number, l: any[]) => <Line key={x.slug} title={x.title} onPress={() => router.push(`/legal?doc=${x.slug}` as any)} last={i === l.length - 1} />)}</Lines>)}</Load></Screen>;
}
