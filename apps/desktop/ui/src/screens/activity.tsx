import { fmtDateTime } from '@agentut/shared';
import { api, Button, Empty, ErrorBox, Head, Icon, More, useAct, useList } from '@agentut/ui';
import Link from '../link';

export function Activity() {
  const l = useList('/v1/activity'); const { act, busy } = useAct();
  return <div className="mx-auto max-w-3xl p-8"><Head title="Activity" about="Everything agents did for you, on any device." />{l.error && !l.items.length ? <ErrorBox error={l.error} retry={() => l.mutate()} /> : !l.loading && !l.items.length ? <Empty icon="history" text="Nothing yet" about="Actions of agents appear here." /> : null}
    <ul className="divide-y rounded-card border empty:hidden">{l.items.map((x: any) => <li key={x.id} className="flex items-start gap-3 px-5 py-3"><Icon name={x.undone_at ? 'undo' : ['failed', 'denied', 'declined'].includes(x.result) ? 'warn' : 'check'} size={18} className="mt-0.5 text-muted" /><div className="min-w-0 flex-1"><p className="text-sm">{x.summary}</p><p className="text-xs text-muted">{x.agent ? `${x.agent}, ` : ''}{x.service_name ? `${x.service_name}, ` : ''}{fmtDateTime(x.at)}{x.undone_at ? '. Undone' : ''}{x.run_id && <> <Link className="text-brand" href={`/run/${x.run_id}`}>Open the task</Link></>}</p></div>{x.undo && !x.undone_at && <Button size="sm" look="quiet" busy={busy === x.id} onClick={() => act(x.id, async () => { await api.post(`/v1/activity/${x.id}/undo`); await l.mutate(); }, { done: 'Undone' })}>Undo</Button>}</li>)}</ul><More list={l} /></div>;
}
