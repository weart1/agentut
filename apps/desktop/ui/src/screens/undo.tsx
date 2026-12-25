import { fmtDateTime } from '@agentut/shared';
import { Button, Empty, Head, Icon, Load, Note, Table, useAct, useConfirm } from '@agentut/ui';
import { host } from '../bridge';
import { files, size, useHost } from '../data';
import Link from '../link';

const at = (ms: number) => fmtDateTime(new Date(ms).toISOString());
/** D-08. Everything that agents changed in files during 30 days. */
export function Undo({ id }: { id?: string }) {
  const q = useHost('undo.list'); if (id) return <One key={id} id={id} />;
  return <div className="mx-auto max-w-3xl p-8"><Head title="Undo changes" about="Changes of agents in your files are kept here for 30 days." /><Load q={q}>{(d: any) => (d.items.length ? <ul className="divide-y rounded-card border">{d.items.map((x: any) => <li key={x.id}><Link href={`/undo/${x.id}`} className="flex min-h-16 items-center gap-4 px-5 py-3 hover:bg-panel"><Icon name="folder" size={22} /><span className="min-w-0 flex-1"><b className="block text-sm">{x.agent}</b><span className="block text-sm">{x.result}</span><span className="text-xs text-muted">{at(x.at)}</span></span><span className="text-sm text-muted">{x.open ? `${files(x.open)} can be returned` : 'Undone'}</span><Icon name="right" size={18} /></Link></li>)}</ul> : <Empty icon="undo" text="No changes yet" about="When an agent changes files here, you can return them from this page." />)}</Load></div>;
}
const DID: Record<string, string> = { move: 'Moved', trash: 'Put to Trash', write: 'Written' };
function One({ id }: { id: string }) {
  const q = useHost('undo.get', { id }); const { act, busy, error } = useAct(); const confirm = useConfirm(); const reload = ['host:undo', '/v1/runs'];
  return <div className="p-8"><Load q={q}>{(d: any) => { const can = d.files.filter((f: any) => f.can).length; return <><Head back={{ href: '/undo', label: 'Undo changes' }} title={d.result ?? 'Changes'} about={`${d.agent}, ${at(d.at)}. You can undo it until ${at(d.until)}.`}><Button icon="undo" look="quiet" disabled={!can} busy={busy === 'all'} onClick={async () => { if (await confirm({ title: `Return ${files(can)}?`, text: 'Files go back to their places. If you changed a file after the agent, both versions stay.', yes: 'Undo entire run' })) void act('all', () => host('undo.run', { id }), { done: 'The files are back in their places', quiet: true, reload }); }}>Undo entire run</Button></Head>{error && <Note tone="danger" className="mb-4">{error.message}</Note>}
    <Table caption="Files that the agent changed" id={(f: any) => String(f.n)} rows={d.files} cols={[
      { key: 'file', title: 'File', cell: (f: any) => <span className="break-all">{f.from ?? f.to}</span> }, { key: 'what_was_done', title: 'What was done', cell: (f: any) => <span className="break-all">{DID[f.op]}{f.op === 'move' ? ` to ${f.to}` : ''}{f.replaced ? '. The old file is in Trash' : ''}</span> }, { key: 'size', title: 'Size', cell: (f: any) => <span className="num whitespace-nowrap">{f.size === null || f.size === undefined ? '' : size(f.size)}</span> },
      { key: 'state', title: 'State', cell: (f: any) => (f.state === 'restored' ? <span className="text-success">Returned{f.now_at !== (f.from ?? f.to) ? `. ${f.now_at}` : ''}</span> : f.state === 'skipped' ? <span className="text-muted">Skipped. {f.why}</span> : f.can ? 'Can be returned' : <span className="text-warning">Can’t be restored{f.why ? `. ${f.why}` : ''}</span>) },
      { key: 'actions', title: 'Actions', cell: (f: any) => <span className="flex gap-1 whitespace-nowrap">{f.can && <Button size="sm" look="quiet" busy={busy === `f${f.n}`} onClick={() => act(`f${f.n}`, () => host('undo.file', { id, n: f.n }), { done: 'The file is back', reload })}>Restore file</Button>}{f.state !== 'skipped' && <Button size="sm" look="text" onClick={() => act(`o${f.n}`, () => host('undo.show', { id, n: f.n }))}>Show in folder</Button>}</span> },
    ]} /></>; }}</Load></div>;
}
