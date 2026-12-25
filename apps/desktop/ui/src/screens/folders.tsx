import { fmtDate } from '@agentut/shared';
import { Button, Check, Dialog, Empty, Head, Icon, Load, Note, Radios, Select, Table, useAct, useToast, type Fail } from '@agentut/ui';
import { useEffect, useState } from 'react';
import { host } from '../bridge';
import { useHost } from '../data';
import { useRoute } from '../route';

const day = (ms: number) => fmtDate(new Date(ms).toISOString());
/** D-05. The person gives folders one by one. The whole disk, system folders and folders with keys are refused by the core. */
export function Folders() {
  const q = useHost('folders.list'); const { path } = useRoute(); const wanted = new URLSearchParams(path.split('?')[1]).get('for'); const [add, setAdd] = useState(!!wanted); const { act, busy } = useAct();
  return <div className="p-8"><Head title="Folders" about="An agent on this computer sees only these folders. Hidden files and files with keys stay closed even inside them."><Button icon="plus" onClick={() => setAdd(true)}>Add folder</Button></Head>
    <Load q={q}>{(d: any) => (d.items.length ? <Table caption="Folders and agents that see them" id={(x: any) => x.id} rows={d.items} cols={[
      { key: 'folder', title: 'Folder', cell: (x: any) => <span title={x.path} className="flex items-center gap-2"><Icon name="folder" size={18} />{x.label}</span> }, { key: 'agent', title: 'Agent', cell: (x: any) => x.agent }, { key: 'access', title: 'Access', cell: (x: any) => (x.ended ? <span className="text-warning">{x.ended}</span> : x.write ? 'Read and write' : 'Read') },
      { key: 'until', title: 'Until', cell: (x: any) => (x.until ? day(x.until) : 'You revoke it') }, { key: 'last_opened', title: 'Last opened', cell: (x: any) => (x.used_at ? day(x.used_at) : 'Not yet') },
      { key: 'actions', title: 'Actions', cell: (x: any) => <span className="flex gap-1 whitespace-nowrap">{x.write && !x.ended && <Button size="sm" look="quiet" busy={busy === `r${x.id}`} onClick={() => act(`r${x.id}`, () => host('folders.read_only', { id: x.id }), { done: 'The agent can only read this folder now', reload: 'host:folders' })}>Make read-only</Button>}<Button size="sm" look="quiet" busy={busy === x.id} onClick={() => act(x.id, () => host('folders.revoke', { id: x.id }), { done: 'The agent no longer sees this folder', reload: 'host:folders' })}>Revoke</Button></span> },
    ]} /> : <Empty icon="folder" text="No agent sees your folders" about="Add a folder when an agent on this computer needs it." />)}</Load><AddFolder open={add} first={wanted} close={() => setAdd(false)} /></div>;
}
function AddFolder({ open, first, close }: { open: boolean; first: string | null; close: () => void }) {
  const l = useHost(open ? 'local.list' : null); const agents = (l.data?.items ?? []).filter((x: any) => x.allowed); const [to, setTo] = useState(first ?? ''); const [write, setWrite] = useState('read'); const [days, setDays] = useState('30'); const [sure, setSure] = useState(false); const { act, busy, error, setError } = useAct(); const toast = useToast(); const a = agents.find((x: any) => x.installation_id === to) ?? agents[0];
  useEffect(() => { if (open) { setError(null); setSure(false); } }, [open, setError]); useEffect(() => { if (a) setWrite(a.wants_write ? 'write' : 'read'); }, [a?.installation_id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Dialog open={open} onClose={close} title="Add a folder">{l.data && !agents.length ? <p className="text-sm text-muted">There are no agents that work on this computer yet. Add one from the catalog.</p> : <form className="flex flex-col gap-5" onSubmit={(e) => { e.preventDefault(); void act('add', async () => { let r: any; try { r = await host('folders.add', { installation_id: a.installation_id, write: write === 'write', days: days === '0' ? null : Number(days) }); } catch (e) { if ((e as Fail).code === 'cancelled') return; throw e; } toast({ text: `${a.name} sees “${r.label}” now` }); close(); }, { quiet: true, reload: ['host:folders', 'host:local'] }); }}>
    <Select label="Agent" value={a?.installation_id ?? ''} onChange={(e) => setTo(e.target.value)} options={agents.map((x: any) => ({ value: x.installation_id, label: x.name }))} />
    <Radios legend="What the agent may do" name="access" value={write} onChange={setWrite} options={[{ value: 'read', label: 'Read', about: 'It sees names and contents of files' }, ...(a?.wants_write ? [{ value: 'write', label: 'Read and write', about: 'It offers changes. You look at the plan before anything happens' }] : [])]} />
    <Select label="For how long" value={days} onChange={(e) => { setDays(e.target.value); setSure(false); }} options={[{ value: '1', label: 'One day' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '0', label: 'Until I revoke it' }]} />{days === '0' && <Check checked={sure} onChange={(e) => setSure(e.target.checked)} label="I will revoke this access myself when I no longer need it" />}
    {error && <Note tone="danger">{error.message}</Note>}<Button type="submit" busy={busy === 'add'} disabled={!a || (days === '0' && !sure)}>Choose a folder</Button></form>}</Dialog>;
}
