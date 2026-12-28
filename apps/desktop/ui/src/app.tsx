import { Button, cn, Count, Cover, Dialog, Icon, Note, Status, useAct, useApi, useConfirm, useToast } from '@agentut/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { host, onHost } from './bridge';
import { files, LiveProvider, useAppState, useHost, useOffline } from './data';
import Link, { openSite } from './link';
import { go, useRoute } from './route';
import { Activity } from './screens/activity';
import { Chat, NewTask, RunScreen } from './screens/chat';
import { ApprovalScreen, Decisions } from './screens/decisions';
import { Folders } from './screens/folders';
import { Locked, useTouch } from './screens/lock';
import { Local } from './screens/local';
import { PlanScreen } from './screens/plan';
import { Quick } from './screens/quick';
import { SettingsScreen } from './screens/settings';
import { Today } from './screens/today';
import { Undo } from './screens/undo';
import { MustUpdate, UpdateScreen } from './screens/update';
import { Welcome } from './screens/welcome';

export const Mark = ({ size = 36 }: { size?: number }) => <span aria-hidden style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-ctl gradient-hero"><svg width={size * 0.55} height={size * 0.55} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="text-page"><path d="M3.5 17 10 2.8 16.5 17M6 12.4h8" /></svg></span>;

export function App() {
  const s = useAppState(); const { screen } = useRoute(); const [why, setWhy] = useState(''); useTouch(s.data?.signed_in ? s.data.settings.lock_minutes : 0, () => void s.mutate());
  useEffect(() => onHost((k, d) => { if (k === 'locked') void s.mutate(); if (k === 'signed_out') { setWhy(d?.why ?? ''); void s.mutate(); go('/'); } }), [s]);
  // The first picture is on the screen: this version works, and there is no need to go back to the previous one.
  useEffect(() => { if (s.data) void host('started'); }, [!!s.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (s.error) return <Center><Note tone="danger" title="The app didn’t start">{s.error.message}</Note></Center>; if (!s.data) return <Center><Mark size={56} /></Center>;
  if (s.data.window_locked) return <Locked small={screen === 'quick'} platform={s.data.platform} />;
  if (screen === 'quick') return s.data.signed_in ? <Quick /> : <Center><p>Sign in first. Open Agentut from the icon near the clock.</p></Center>;
  if (s.data.too_old) return <MustUpdate old />; if (s.data.update.offer?.required) return <MustUpdate />;
  if (!s.data.signed_in || !s.data.settings.welcomed) return <Welcome why={why} />;
  return <LiveProvider><Shell /></LiveProvider>;
}
const Center = ({ children }: { children: ReactNode }) => <main className="flex h-dvh flex-col items-center justify-center gap-4 p-8 text-center">{children}</main>;

/** D-02. Agents on the left, work in the middle, access and usage on the right. */
function Shell() {
  const s = useAppState().data!; const r = useRoute(); const [org, setOrg] = useState(() => localStorage.getItem('scope') ?? ''); const offline = useOffline(); const me = useApi('/v1/me'); const main = useRef<HTMLElement>(null);
  const list = useApi('/v1/installations'); const plans = useHost('plans.list'); const ask = useApi('/v1/approvals?status=pending'); const confirm = useConfirm(); const toast = useToast();
  const agents = (list.data?.items ?? []).filter((a: any) => (a.org_id ?? '') === org); const waiting = (plans.data?.items.length ?? 0) + (ask.data?.items.length ?? 0);
  useEffect(() => { main.current?.scrollTo(0, 0); }, [r.path]); useEffect(() => { localStorage.setItem('scope', org); }, [org]); useEffect(() => { if (org && me.data && !me.data.companies.some((c: any) => c.id === org)) setOrg(''); }, [org, me.data]);
  useEffect(() => onHost((k, d) => {
    if (k === 'closing') void confirm({ title: 'Close the window?', text: `${files(d?.working ?? 1, 'agent works', 'agents work')} on this computer. It stops together with the window, and its task ends. Tasks in the cloud go on.`, yes: 'Stop and close' }).then((y) => { if (y) void host('window.close'); });
    if (k === 'say' && d?.text) toast({ text: d.text });
  }), [confirm, toast]);
  useEffect(() => { const down = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); go('/new'); } }; addEventListener('keydown', down); return () => removeEventListener('keydown', down); }, []);
  const screens: Record<string, () => ReactNode> = { '': () => <Today org={org} />, new: () => <NewTask agents={agents} first={r.id} />, agent: () => <Chat key={r.id} id={r.id!} />, run: () => <RunScreen key={r.id} id={r.id!} />, approvals: () => <Decisions />, approval: () => <ApprovalScreen key={r.id} id={r.id!} />, plan: () => <PlanScreen key={r.id} id={r.id!} />, folders: () => <Folders />, local: () => <Local />, undo: () => <Undo id={r.id} />, update: () => <UpdateScreen />, settings: () => <SettingsScreen tab={r.id} />, activity: () => <Activity /> };
  const Item = ({ to, icon, label, n }: { to: string; icon: string; label: string; n?: number }) => <Link href={to} aria-current={r.path === to || (to !== '/' && r.path.startsWith(`${to}/`)) ? 'page' : undefined} className="flex min-h-11 items-center gap-3 rounded-ctl px-3 text-sm font-medium hover:bg-panel aria-[current=page]:bg-accent aria-[current=page]:text-brand-dark"><Icon name={icon} size={20} /><span className="min-w-0 flex-1 truncate">{label}</span>{n ? <Count n={n} /> : null}</Link>;
  return <div className="grid h-dvh grid-rows-[auto_minmax(0,1fr)]">
    <header className="flex items-center gap-4 border-b px-4 py-2"><Link href="/" aria-label="Agentut, today" className="flex min-h-11 w-56 shrink-0 items-center gap-2"><Mark /><span className="text-block font-medium tracking-tight">Agentut</span></Link><Palette agents={list.data?.items ?? []} site={s} /><label className="sr-only" htmlFor="scope">Personal or company</label><select id="scope" value={org} onChange={(e) => { setOrg(e.target.value); go('/'); }} className="ml-auto h-11 max-w-56 rounded-ctl border border-control bg-page px-3 text-sm"><option value="">Personal</option>{(me.data?.companies ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></header>
    <div className="grid min-h-0 grid-cols-[15rem_minmax(0,1fr)]">
      <nav aria-label="Agents and tools" className="flex min-h-0 flex-col gap-1 border-r p-3"><Button size="md" icon="plus" wide className="mb-2" onClick={() => go('/new')}>New task</Button><Item to="/" icon="calendar" label="Today" /><Item to="/approvals" icon="hand" label="Waiting for you" n={waiting} />
        <h2 className="mt-3 px-3 pb-1 text-xs font-medium text-muted">Agents</h2><ul className="-mx-1 min-h-24 flex-1 overflow-y-auto px-1">{agents.map((a: any) => <li key={a.id}><Link href={`/agent/${a.id}`} aria-current={r.screen === 'agent' && r.id === a.id ? 'page' : undefined} className="flex min-h-11 items-center gap-3 rounded-ctl px-3 text-sm hover:bg-panel aria-[current=page]:bg-accent"><span className="shrink-0"><Cover icon={a.icon} tone={a.cover} size="small" /></span><span className="min-w-0 flex-1 truncate">{a.name}</span>{a.status !== 'active' && <Icon name={a.status === 'paused' ? 'pause' : 'warn'} size={16} className="text-muted" label={a.status === 'paused' ? 'Paused' : 'Needs attention'} />}</Link></li>)}{list.data && !agents.length && <li className="px-3 py-2 text-sm text-muted">No agents here yet</li>}</ul>
        <button type="button" className="flex min-h-11 items-center gap-3 rounded-ctl px-3 text-sm text-brand hover:bg-panel" onClick={() => openSite('/explore')}><Icon name="plus" size={20} />Add an agent<Icon name="external" size={14} className="ml-auto" label="Opens in the browser" /></button>
        <div className="mt-1 border-t pt-2"><Item to="/local" icon="laptop" label="On this computer" /><Item to="/folders" icon="folder" label="Folders" /><Item to="/undo" icon="undo" label="Undo changes" /><Item to="/activity" icon="history" label="Activity" /><Item to="/settings" icon="settings" label="Settings" n={s.update.ready ? 1 : 0} /></div></nav>
      <div className="flex min-h-0 flex-col">{offline && <p role="status" className="flex items-center gap-2 bg-warning-bg px-6 py-2 text-sm text-warning"><Icon name="warn" size={18} />No connection. You see what was saved at {new Date(offline).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. Agents on this computer still work.</p>}{s.came_back && <CameBack v={s.came_back} />}{s.weak && <Weak why={s.weak} />}<main ref={main} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto outline-none">{(screens[r.screen] ?? screens['']!)()}</main></div>
    </div></div>;
}
/** The spec asks for a warning, not for a refusal: only money can't be taken out from such a computer. */
function Weak({ why }: { why: string }) { const [on, setOn] = useState(sessionStorage.getItem('weak') !== '1'); return on ? <div role="status" className="flex items-center gap-3 bg-warning-bg px-6 py-2 text-sm text-warning"><Icon name="warn" size={18} /><span>{why} Payouts are closed on this computer.</span><Button look="text" className="ml-auto" onClick={() => { sessionStorage.setItem('weak', '1'); setOn(false); }}>Got it</Button></div> : null; }
function CameBack({ v }: { v: string }) { const [on, setOn] = useState(sessionStorage.getItem('back') !== v); return on ? <div role="status" className="flex items-center gap-3 bg-warning-bg px-6 py-2 text-sm text-warning"><Icon name="undo" size={18} />Version {v} didn’t start twice, so we returned the previous one. Nothing was lost.<Button look="text" className="ml-auto" onClick={() => { sessionStorage.setItem('back', v); setOn(false); }}>Got it</Button></div> : null; }

/** “Find an agent or a command”. */
function Palette({ agents, site }: { agents: any[]; site: any }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [at, setAt] = useState(0); const box = useRef<HTMLInputElement>(null); const me = useApi('/v1/me'); const { act } = useAct();
  useEffect(() => { const down = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); box.current?.focus(); } }; addEventListener('keydown', down); return () => removeEventListener('keydown', down); }, []);
  const all = useMemo(() => [
    ...agents.map((a) => ({ id: a.id, icon: a.icon, name: a.name, about: 'Agent', run: () => go(`/agent/${a.id}`) })),
    ...([['New task', 'plus', '/new'], ['Waiting for you', 'hand', '/approvals'], ['Agents on this computer', 'laptop', '/local'], ['Folder access', 'folder', '/folders'], ['Undo changes in files', 'undo', '/undo'], ['Activity', 'history', '/activity'], ['Settings', 'settings', '/settings'], ['Shortcuts', 'settings', '/settings/shortcuts'], ['Update', 'download', '/update']] as const).map(([name, icon, to]) => ({ id: to, icon, name, about: 'Command', run: () => go(to) })),
    { id: 'lock', icon: 'lock', name: 'Lock Agentut', about: 'Command', run: () => void host('lock') },
    { id: 'pause', icon: 'pause', name: 'Pause all my agents', about: 'Command', run: () => void act('pause', () => host('pause_all'), { done: 'All your agents are paused' }) },
    ...([['Catalog', '/explore'], ['Subscriptions', '/subscriptions'], ['Chats with suppliers', '/messages'], ['Help', '/help']] as const).map(([name, to]) => ({ id: to, icon: 'external', name, about: 'Opens in the browser', run: () => void openSite(to) })),
    ...(me.data?.suppliers?.length ? [{ id: 'sup', icon: 'store', name: 'Supplier cabinet', about: 'Opens in a window', run: () => void openSite('/supplier', true) }] : []), ...(me.data?.companies?.length ? [{ id: 'com', icon: 'building', name: 'Company cabinet', about: 'Opens in a window', run: () => void openSite('/company', true) }] : []),
  ], [agents, me.data, act]);
  const found = all.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8); const pick = (x?: (typeof all)[number]) => { if (!x) return; setOpen(false); setQ(''); box.current?.blur(); x.run(); };
  return <div className="relative w-full max-w-xl"><Icon name="search" size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" /><input ref={box} role="combobox" aria-expanded={open} aria-controls="found" aria-label="Find an agent or a command" aria-activedescendant={open && found[at] ? `f-${found[at].id}` : undefined} placeholder="Find an agent or a command" value={q} onFocus={() => { setOpen(true); setAt(0); }} onBlur={() => setTimeout(() => setOpen(false), 150)} onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }}
    onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(found.length - 1, n + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(0, n - 1)); } else if (e.key === 'Enter') { e.preventDefault(); pick(found[at]); } else if (e.key === 'Escape') { setOpen(false); box.current?.blur(); } }} className="h-11 w-full rounded-ctl border border-control bg-page pl-11 pr-20 text-sm" /><kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-tick bg-panel px-2 py-0.5 text-xs text-muted">{site.platform === 'macos' ? 'Command K' : 'Ctrl K'}</kbd>
    {open && <ul id="found" role="listbox" aria-label="Agents and commands" className="absolute inset-x-0 top-full z-40 mt-1 max-h-96 overflow-y-auto rounded-card border bg-page p-1 shadow-pop">{found.map((x, n) => <li key={x.id} id={`f-${x.id}`} role="option" aria-selected={n === at} onMouseDown={(e) => { e.preventDefault(); pick(x); }} onMouseEnter={() => setAt(n)} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl px-3 text-sm', n === at && 'bg-accent')}><Icon name={x.icon} size={18} /><span className="flex-1">{x.name}</span><span className="text-xs text-muted">{x.about}</span></li>)}{!found.length && <li className="px-3 py-3 text-sm text-muted">Nothing found. <button type="button" className="text-brand" onMouseDown={() => { void openSite(`/search?q=${encodeURIComponent(q)}`); }}>Look in the catalog</button></li>}</ul>}</div>;
}
export { Dialog, Status };
