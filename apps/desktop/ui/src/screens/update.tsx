import { fmtDate, fmtDateTime } from '@agentut/shared';
import { Button, Empty, Facts, Head, Icon, Note, useAct } from '@agentut/ui';
import { host } from '../bridge';
import { size, useAppState } from '../data';
import { openSite } from '../link';
import { Mark } from '@agentut/ui';

function Offer({ o, u, must }: { o: any; u: any; must?: boolean }) {
  const { act, busy, error } = useAct(); const s = useAppState();
  return <div className="flex flex-col gap-5"><Facts items={[['New version', o.version], ['Published', fmtDate(o.released_at)], ['Size', size(o.size)], ['Signature', u.ready ? 'Right. The file is from Digital Demons LLC' : 'Checked after the download']]} />{o.security && <Note tone="warning" title="This update closes a security problem">{o.reason ?? 'Install it as soon as you can.'}{o.must_by && !must ? ` It is installed by ${fmtDateTime(new Date(o.must_by).toISOString())}.` : ''}</Note>}
    <section><h2 className="mb-2 font-semibold">What changed</h2><ul className="list-disc pl-5 text-sm">{o.notes.map((n: string) => <li key={n}>{n}</li>)}</ul></section>{error && <Note tone="danger">{error.message}</Note>}{s.data!.working > 0 && <Note tone="warning">An agent works on this computer. The update waits until it finishes.</Note>}
    {o.held_until && !must ? <p className="text-sm text-muted">Your company delays updates until {fmtDate(new Date(o.held_until).toISOString())}.</p> : <div className="flex flex-wrap gap-3"><Button icon="download" busy={busy === 'now'} disabled={!u.ready} onClick={() => act('now', () => host('update.install', { now: true }), { quiet: true })}>{u.ready ? 'Update now' : 'Downloading'}</Button>{!must && <Button look="quiet" disabled={!u.ready} busy={busy === 'later'} onClick={() => act('later', () => host('update.install', { now: false }), { done: 'The update is installed when you quit the app', reload: 'host:state' })}>Update on quit</Button>}</div>}</div>;
}
/** D-09. */
export function UpdateScreen() {
  const s = useAppState(); const u = s.data!.update; const { act, busy } = useAct();
  return <div className="mx-auto max-w-2xl p-8"><Head title="Update" about={`You have version ${s.data!.version}.${u.checked_at ? ` Checked ${fmtDateTime(new Date(u.checked_at).toISOString())}.` : ''}`}>{u.available ? <Button look="quiet" icon="refresh" busy={busy === 'c'} onClick={() => act('c', () => host('update.check'), { reload: 'host:state' })}>Check now</Button> : null}</Head>{u.offer ? <Offer o={u.offer} u={u} /> : <Empty icon="ok" text="You have the latest version" about="The app checks every six hours and downloads updates itself. If a new version doesn’t start twice, the previous one returns." />}</div>;
}
/** The server no longer works with this version, or a security update can’t wait. */
export function MustUpdate({ old }: { old?: boolean }) {
  const s = useAppState().data!; const u = s.update;
  return <main className="flex h-dvh items-start justify-center overflow-y-auto p-8"><div className="flex w-full max-w-lg flex-col gap-6"><Mark size={56} /><div><h1 className="text-title font-bold">{old ? 'This version is too old' : 'Update to continue'}</h1><p className="mt-1 text-muted">{old ? 'Agentut no longer works with this version. Your agents, tasks and files stay where they are.' : 'This version has a security problem, so the app doesn’t start without the update.'}</p></div>{u.offer ? <Offer o={u.offer} u={u} must /> : <><Note><span className="flex items-center gap-2"><Icon name="download" size={18} />Download the new version from the site and install it over this one.</span></Note><Button icon="external" onClick={() => openSite('/apps')}>Open the download page</Button></>}</div></main>;
}
