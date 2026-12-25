import { fmtDateTime } from '@agentut/shared';
import { Bones, Cover, Empty, ErrorBox, Icon, Status, useApi } from '@agentut/ui';
import { useHost } from '../data';
import Link from '../link';
import { Compose } from './chat';
import { Waiting } from './decisions';

/** What needs the person, what works now and what is ready. */
export function Today({ org }: { org: string }) {
  const mine = useApi('/v1/installations'); const agents = (mine.data?.items ?? []).filter((a: any) => (a.org_id ?? '') === org); const ids = new Set(agents.map((a: any) => a.id));
  const live = useApi('/v1/runs?status=running&limit=20', { refreshInterval: 10_000 }); const done = useApi('/v1/runs?status=succeeded&limit=12'); const here = useHost('local.list', undefined, { refreshInterval: 5000 });
  const working = (live.data?.items ?? []).filter((r: any) => ids.has(r.installation_id)); const ready = (done.data?.items ?? []).filter((r: any) => ids.has(r.installation_id)).slice(0, 6); const local = (here.data?.items ?? []).filter((x: any) => x.run && !x.run.finished_at && ids.has(x.installation_id) && !working.some((r: any) => r.id === x.run.id));
  const rows = (l: any[], f: (r: any) => [string, string, any, string]) => <ul className="divide-y rounded-card border">{l.map((r) => { const [id, to, state, when] = f(r); return <li key={id}><Link href={to} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-panel"><span className="shrink-0"><Cover icon={r.icon} tone={r.cover} size="small" /></span><span className="min-w-0 flex-1 truncate text-sm font-medium">{r.agent ?? r.name}</span><span className="text-xs text-muted">{when}</span>{state}</Link></li>; })}</ul>;
  return <div className="mx-auto flex max-w-3xl flex-col gap-8 p-8"><h1 className="text-title font-bold">What do you want to hand off?</h1><Compose agents={agents} />
    <Waiting title="Waiting for you" />
    {(working.length > 0 || local.length > 0) && <section><h2 className="mb-3 text-block font-bold">Working now</h2>{rows([...local, ...working], (r) => [r.run?.id ?? r.id, `/agent/${r.installation_id}`, <Icon key="s" name="refresh" size={18} className="animate-spin text-brand" label="Working" />, r.run?.progress || 'Working'])}</section>}
    <section><h2 className="mb-3 text-block font-bold">Results</h2>{done.error && !done.data ? <ErrorBox error={done.error} retry={() => done.mutate()} /> : !done.data ? <Bones rows={3} /> : ready.length ? rows(ready, (r) => [r.id, `/run/${r.id}`, <Status key="s" of={r.status} />, fmtDateTime(r.finished_at)]) : <Empty icon="spark" text="Results will appear here" about="Give an agent the first task above." />}</section></div>;
}
