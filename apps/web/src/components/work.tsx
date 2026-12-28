'use client';
import { fmtAgo, fmtDate, fmtDateTime } from '@agentut/shared';
import { api, Avatar, Button, ButtonLink, cn, Count, Cover, Empty, Icon, IconButton, Load, Menu, Note, useAct, useApi, useConfirm } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { usePathname, useSearchParams } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { useEffect, useState } from 'react';
import { NeedMe, type Me } from '@/lib/me';
import { useLive } from '@/lib/live';
import { Connections } from './control';
import { Logo } from './shell';
import { WorkChat } from './work-chat';
import { Developer } from './work-developer';
import { WorkPanel, WorkSetup } from './work-apps';

const LAST = 'agt_last_agent'; const PANEL = 'agt_panel';
const NEXT: Record<string, string> = { access: 'It has no access that it needs', connection: 'A service was disconnected. Connect it again so the agent can go on', errors: 'It failed several times in a row', security: 'We paused this agent because of a security issue. It isn’t taking new actions', user: 'You paused it', payment: 'The payment didn’t go through', subscription_ended: 'The subscription has ended', withdrawn: 'The supplier stopped this agent' };
export const why = (x: any) => (x.agent_status === 'suspended' ? NEXT.security : NEXT[x.status_reason] ?? 'Something needs your attention');
/** The list keeps its order while agents work. */
const byAge = (l?: any[]): any[] => [...(l ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
/** One line under the name of an agent in the list. */
const state = (x: any): [string, string] => (x.status === 'setup' ? ['Not started yet', 'text-brand-dark'] : x.waiting ? ['Waits for you', 'text-warning'] : x.working ? ['Working', 'text-brand-dark'] : x.agent_status === 'suspended' || ['needs_attention', 'stopped'].includes(x.status) ? ['Needs attention', 'text-warning'] : x.status === 'paused' ? ['Paused', 'text-muted'] : [x.last_run_at ? `Last task ${fmtAgo(x.last_run_at)}` : 'Ready', 'text-muted']);

/** The workspace opens on the agent that was used last. */
export const WorkStart = () => <NeedMe>{(me) => <Start me={me} />}</NeedMe>;
function Start({ me }: { me: Me }) {
  const [menu, setMenu] = useState(false); const q = useApi('/v1/installations'); const router = useRouter(); const items = q.data?.items;
  useEffect(() => { if (!items?.length) return; let last: string | null = null; try { last = localStorage.getItem(LAST); } catch { /* the browser keeps nothing */ } router.replace(`/work/${items.find((x: any) => x.id === last)?.id ?? items[0].id}`); }, [items, router]);
  return <Frame me={me} items={items ?? []} side={null} menu={menu} setMenu={setMenu}><main id="main" className="flex flex-1 items-center justify-center p-4">{q.error ? <Note tone="danger">{q.error.message}</Note> : items && !items.length ? <div><h1 className="sr-only">Workspace</h1><Empty icon="spark" text="Your agents will work here" about="Choose an agent, connect your apps to it and give it tasks in a chat." action={{ label: 'Browse agents', href: '/explore' }} /></div> : <p role="status" className="text-sm text-muted">Opening</p>}</main></Frame>;
}

/** Every app an agent can work with, in one place. */
export const WorkConnections = ({ back }: { back: Record<string, string | undefined> }) => <NeedMe>{(me) => <Connectors me={me} back={back} />}</NeedMe>;
function Connectors({ me, back }: { me: Me; back: Record<string, string | undefined> }) { const [menu, setMenu] = useState(false); const q = useApi('/v1/installations'); return <Frame me={me} items={byAge(q.data?.items)} side={null} menu={menu} setMenu={setMenu}><main id="main" className="min-h-0 flex-1 overflow-y-auto px-3 py-6 sm:px-8"><div className="mx-auto max-w-5xl"><Connections back={back} title="Connectors" /></div></main></Frame>; }

export const Work = ({ id }: { id: string }) => <NeedMe>{(me) => <Inside me={me} id={id} />}</NeedMe>;
type Go = (o: Record<string, string | null>) => void;
function Inside({ me, id }: { me: Me; id: string }) {
  const sp = useSearchParams(); const l = useApi('/v1/installations', { refreshInterval: 30_000 }); const q = useApi(`/v1/installations/${id}`); const chats = useApi(`/v1/installations/${id}/chats`); const talk = useApi(q.data ? `/v1/conversations?agent_id=${q.data.agent_id}` : null); const [panel, setPanel] = useState(sp.get('panel') === 'apps'); const [seen, setSeen] = useState(false); const [tab, setTab] = useState('apps'); const [draft, setDraft] = useState(''); const [help, setHelp] = useState(false); const [first, setFirst] = useState<{ text: string; n: number } | null>(null); const [now, setNow] = useState<string | null>(null); const [menu, setMenu] = useState(false);
  const view = sp.get('view') === 'developer' ? 'developer' : 'chat'; const asked = sp.get('chat'); const items = byAge(l.data?.items);
  // The address holds the open chat, so a refresh and the Back button work as people expect.
  const go: Go = (o) => { const u = new URLSearchParams(location.search); for (const [k, v] of Object.entries(o)) { if (v) u.set(k, v); else u.delete(k); } const s = u.toString(); history.pushState(null, '', `${location.pathname}${s ? `?${s}` : ''}`); };
  useEffect(() => { try { localStorage.setItem(LAST, id); } catch { /* the browser keeps nothing */ } }, [id]);
  const fresh = () => { void l.mutate(); void chats.mutate(); }; useLive((e) => { if (e.type === 'live' || e.kind === 'run' || e.kind === 'approval' || e.kind === 'order') fresh(); if (e.kind === 'run' && e.installation === id) void q.mutate(); if (e.kind === 'chat' && e.type !== 'typing') void talk.mutate(); });
  // Without a choice the last chat is open. It stays the same while the list changes under it.
  useEffect(() => { if (!now && chats.data) setNow(chats.data.items[0]?.id ?? 'new'); }, [chats.data, now]); const chat = asked ?? now; const with_ = talk.data?.items.find((c: any) => c.kind !== 'support' && c.kind !== 'dispute') ?? null;
  const side = <Chats id={id} name={q.data?.name} data={chats.data} now={view === 'chat' ? chat : null} go={go} reload={() => chats.mutate()} />;
  // On a wide screen the panel stays as the person left it. On others it covers the chat, so it starts closed.
  useEffect(() => { if (seen) return; setSeen(true); try { if (localStorage.getItem(PANEL) === '1' && matchMedia('(min-width: 1440px)').matches) setPanel(true); } catch { /* the browser keeps nothing */ } }, [seen]);
  const show = (on: boolean) => { setPanel(on); try { localStorage.setItem(PANEL, on ? '1' : '0'); } catch { /* the browser keeps nothing */ } }; const open = (t: string) => { setTab(t); show(true); };
  return <Frame me={me} items={items} now={id} side={side} menu={menu} setMenu={setMenu} start={() => go({ chat: 'new', view: null })}><Load q={q} bones={<p role="status" className="p-6 text-sm text-muted">Opening</p>}>{(x: any) => <>
    <main id="main" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex min-h-16 flex-wrap items-center gap-x-1 border-b px-1 pb-2 sm:flex-nowrap sm:gap-x-3 sm:px-5 sm:pb-0"><IconButton icon="menu" label="Agents and chats" count={items.reduce((n, y) => n + (y.id === id ? 0 : y.waiting), 0)} aria-expanded={menu} className="lg:hidden" onClick={() => setMenu(true)} /><span className="max-sm:hidden"><Cover icon={x.icon} tone={x.cover} size="small" /></span><div className="min-w-0 flex-1"><h1 className="truncate font-semibold">{x.name}</h1><p className="truncate text-xs text-muted max-sm:hidden">by {x.supplier}{x.runs_left !== null ? `, ${x.runs_left} runs left` : ''}</p></div>
        <Who value={view} unread={with_?.unread} onChange={(v) => go({ view: v === 'developer' ? v : null })} />
        <div className="flex shrink-0 items-center justify-end max-sm:order-2 sm:flex-1"><IconButton icon="edit" label="Start a new chat" className="lg:hidden" onClick={() => go({ chat: 'new', view: null })} />{x.status !== 'setup' && <button type="button" aria-expanded={panel} aria-label="Apps and settings" onClick={() => (panel ? show(false) : open('apps'))} className={cn('flex min-h-11 items-center gap-2 rounded-ctl px-3 text-sm font-medium', panel ? 'bg-panel' : 'hover:bg-panel')}><Icon name="plug" size={18} /><span className="max-sm:hidden">Apps</span></button>}<AgentMenu x={x} reload={() => Promise.all([q.mutate(), l.mutate()])} open={open} /></div></header>
      <div role="tabpanel" id={`panel-${view}`} aria-labelledby={`tab-${view}`} className="flex min-h-0 flex-1 flex-col">
        {view === 'developer' ? <Developer key={with_?.id ?? 'new'} x={x} conversation={with_?.id} ready={!!talk.data} draft={draft} reload={() => talk.mutate()} /> : x.status === 'setup' ? <WorkSetup x={x} reload={async () => { await Promise.all([q.mutate(), l.mutate()]); }} /> : chat ? <WorkChat key={chat === 'new' ? `new-${id}` : chat} x={x} chat={chat} top={<News x={x} open={open} reload={() => Promise.all([q.mutate(), l.mutate()])} />} first={first} open={(t) => { if (t === 'help') { setHelp(true); open('apps'); } else open(t); }} ask={(t) => { setDraft(t); go({ view: 'developer' }); }} started={(c) => { setNow(c); go({ chat: c }); fresh(); }} fresh={fresh} /> : <p role="status" className="p-6 text-sm text-muted">Opening</p>}
      </div></main>
    {x.status !== 'setup' && <WorkPanel key={x.settings_rev} x={x} open={panel} close={() => show(false)} tab={tab} setTab={setTab} help={help} setHelp={setHelp} say={(text) => { setFirst((f) => ({ text, n: (f?.n ?? 0) + 1 })); go({ view: null }); if (!matchMedia('(min-width: 1440px)').matches) show(false); }} reload={async () => { await Promise.all([q.mutate(), l.mutate()]); }} />}</>}</Load></Frame>;
}

/** The agent and the person who made it are one press apart. */
function Who({ value, unread, onChange }: { value: string; unread?: number; onChange: (v: string) => void }) {
  const tabs = [['chat', 'Agent'], ['developer', 'Developer']] as const; const turn = (e: React.KeyboardEvent) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); const n = value === 'chat' ? 'developer' : 'chat'; onChange(n); document.getElementById(`tab-${n}`)?.focus(); };
  return <div role="tablist" aria-label="Who you talk to" className="flex shrink-0 rounded-ctl bg-panel p-1 max-sm:order-3 max-sm:mx-2 max-sm:w-full max-sm:shrink">{tabs.map(([id, label]) => <button key={id} id={`tab-${id}`} type="button" role="tab" aria-selected={value === id} aria-controls={`panel-${id}`} tabIndex={value === id ? 0 : -1} onKeyDown={turn} onClick={() => onChange(id)} className={cn('flex min-h-9 items-center justify-center gap-1.5 rounded-ctl px-3 text-sm max-sm:flex-1 sm:px-4', value === id ? 'bg-page font-semibold shadow-pop' : 'text-muted hover:text-ink')}>{label}{id === 'developer' && !!unread && <Count n={unread} />}</button>)}</div>;
}
const ROW = 'flex min-h-8.5 w-full min-w-0 items-center gap-2.5 rounded-ctl px-2 text-left text-sm max-lg:min-h-11';
const MENU = [['/approvals', 'hand', 'Approvals'], ['/work/connections', 'plug', 'Connectors'], ['/explore', 'store', 'Find an agent']] as const;
/** A calm list on the left: a new chat, the agents, the chats of the open agent. On a phone it opens from the menu button. */
function Frame({ me, items, now, side, start, menu, setMenu, children }: { me: Me; items: any[]; now?: string; side: React.ReactNode; start?: () => void; menu: boolean; setMenu: (on: boolean) => void; children: React.ReactNode }) {
  const path = usePathname(); useEffect(() => { if (!menu) return; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); }; addEventListener('keydown', esc); return () => removeEventListener('keydown', esc); }, [menu, setMenu]);
  return <div className="flex h-dvh flex-col overflow-hidden lg:flex-row">
    {!now && <div className="p-1 lg:hidden"><IconButton icon="menu" label="Agents and chats" aria-expanded={menu} onClick={() => setMenu(true)} /></div>}
    {menu && <button type="button" aria-label="Close the list" className="fixed inset-0 z-40 bg-ink/40 lg:hidden" onClick={() => setMenu(false)} />}
    <aside aria-label="Agents and chats" onClick={(e) => { if ((e.target as HTMLElement).closest('a,[data-go]')) setMenu(false); }} className={cn('w-72 shrink-0 flex-col border-r bg-side p-3 lg:flex', menu ? 'fixed inset-y-0 left-0 z-50 flex shadow-pop' : 'hidden')}>
      <div className="mb-3 flex min-h-11 items-center justify-between px-1"><span className="flex min-w-0 flex-col"><Logo /><span className="-mt-1.5 pl-11 text-xs text-muted">Workspace</span></span><IconButton icon="close" label="Close" className="lg:hidden" onClick={() => setMenu(false)} /></div>
      <ul className="mb-4 flex flex-col">{start && <li><button type="button" data-go onClick={start} className={cn(ROW, 'hover:bg-accent')}><Icon name="plus" size={16} />New chat</button></li>}{MENU.map(([href, icon, label]) => <li key={href}><Link href={href} aria-current={path === href ? 'page' : undefined} className={cn(ROW, path === href ? 'bg-accent font-medium' : 'hover:bg-accent')}><Icon name={icon} size={16} />{label}{href === '/approvals' && me.approvals > 0 && <Count n={me.approvals} className="ml-auto" />}</Link></li>)}</ul>
      <div className="min-h-0 flex-1 overflow-y-auto"><nav aria-label="My agents"><h2 className="px-2 pb-1 text-xs font-medium text-muted">Agents</h2><ul className="flex flex-col gap-0.5">{items.map((x) => { const [t, c] = state(x); const quiet = c === 'text-muted' && x.status !== 'paused'; return <li key={x.id}><Link href={`/work/${x.id}`} aria-current={x.id === now ? 'page' : undefined} className={cn(ROW, 'py-1', x.id === now ? 'bg-accent font-medium' : 'hover:bg-accent')}><Cover icon={x.icon} tone={x.cover} size="row" /><span className="min-w-0 flex-1"><span className="block truncate">{x.name}</span>{!quiet && <span className={cn('block truncate text-xs font-normal', c)}>{t}</span>}</span>{x.waiting > 0 ? <Count n={x.waiting} /> : x.working > 0 && <Icon name="refresh" size={16} className="animate-spin text-brand" />}</Link></li>; })}</ul></nav>{side}</div>
      <ul className="mt-2 border-t pt-2"><li><Link href="/app/agents" className={cn(ROW, 'min-h-11 hover:bg-accent')}><Avatar name={me.name || me.email} src={me.photo_url ?? undefined} size={28} /><span className="truncate font-medium">{me.name || me.email}<span className="sr-only">, my account</span></span><Icon name="right" size={16} className="ml-auto text-muted" /></Link></li></ul></aside>
    <div className="flex min-h-0 min-w-0 flex-1">{children}</div></div>;
}
/** Conversations with one agent. Each remembers only its own words. */
function Chats({ id, name, data, now, go, reload }: { id: string; name?: string; data: any; now: string | null; go: Go; reload: () => unknown }) {
  const { act } = useAct(); const confirm = useConfirm(); const [all, setAll] = useState(false); const row = (on: boolean) => cn(ROW, on ? 'bg-accent font-medium' : 'hover:bg-accent'); const open = (chat: string) => go({ chat, view: null }); const list = data?.items ?? [];
  const drop = async (c: any) => { if (!(await confirm({ title: 'Delete this chat?', text: 'Its tasks and answers are deleted for good. The activity log keeps only what the agent did.', yes: 'Delete', danger: true }))) return; await act(c.id, async () => { await api.del(`/v1/chats/${c.id}`); if (now === c.id) go({ chat: 'new' }); await reload(); }, { done: 'The chat is deleted' }); };
  if (!list.length && !data?.automatic) return null;
  return <section key={id} aria-label="Chats" className="mt-4"><h2 className="truncate px-2 pb-1 text-xs font-medium text-muted">Chats{name ? ` with ${name}` : ''}</h2><ul aria-label="Chats" className="flex flex-col gap-0.5">
    {data?.automatic > 0 && <li><button type="button" data-go aria-current={now === 'auto' ? 'true' : undefined} className={row(now === 'auto')} onClick={() => open('auto')}><Icon name="clock" size={16} />Done by itself</button></li>}
    {(all ? list : list.slice(0, 8)).map((c: any) => <li key={c.id} className="group relative flex items-center"><button type="button" data-go aria-current={now === c.id ? 'true' : undefined} className={cn(row(now === c.id), 'group-focus-within:pr-10 group-hover:pr-10')} onClick={() => open(c.id)}><span className="truncate">{c.title ?? `Chat of ${fmtDate(c.last_at)}`}</span>{c.status === 'waiting_approval' && <Icon name="hand" size={14} className="ml-auto shrink-0 text-warning" label="Waits for you" />}</button><IconButton icon="trash" label={`Delete the chat ${c.title ?? fmtDate(c.last_at)}`} className="absolute! right-0 size-9! opacity-0 focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100" onClick={() => void drop(c)} /></li>)}
    {list.length > 8 && <li><button type="button" className={cn(row(false), 'text-muted')} onClick={() => setAll(!all)}>{all ? 'Show less' : `${list.length - 8} more`}</button></li>}</ul></section>;
}
function AgentMenu({ x, reload, open }: { x: any; reload: () => Promise<unknown>; open: (t: string) => void }) {
  const { act } = useAct(); const router = useRouter(); const turn = (on: boolean) => act('p', async () => { await api.post(`/v1/installations/${x.id}/${on ? 'ready' : 'pause'}`); await reload(); }, { done: on ? 'It works again' : 'Paused' });
  return <Menu label="More" items={[x.status === 'active' && { label: 'Pause', icon: 'pause', run: () => void turn(false) }, ['paused', 'needs_attention'].includes(x.status) && { label: 'Turn on', icon: 'play', run: () => void turn(true) }, x.status !== 'setup' && { label: 'Schedule', icon: 'calendar', run: () => open('schedule') }, { label: 'All settings', icon: 'settings', run: () => router.push(`/agents/my/${x.id}/settings`) }, { label: 'What it did', icon: 'history', run: () => router.push('/activity') }, { label: 'Subscription', icon: 'refresh', run: () => router.push('/subscriptions') }, { label: 'Page in the catalog', icon: 'store', run: () => router.push(`/agents/${x.slug}`) }]} />;
}
/** What a person has to know before the next task. */
function News({ x, open, reload }: { x: any; open: (t: string) => void; reload: () => Promise<unknown> }) {
  const { act, busy } = useAct(); const confirm = useConfirm(); const answer = (accept: boolean) => act('up', async () => { await api.post(`/v1/installations/${x.id}/update`, { accept }); await reload(); }, accept ? { done: 'Updated' } : {});
  return <>{x.agent_status === 'suspended' || ['needs_attention', 'stopped', 'paused'].includes(x.status) ? <Note tone="warning" title={why(x)} action={['connection', 'access'].includes(x.status_reason) ? <Button size="md" onClick={() => open('apps')}>Open apps</Button> : x.status === 'paused' ? <Button size="md" busy={busy === 'on'} onClick={() => act('on', async () => { await api.post(`/v1/installations/${x.id}/ready`); await reload(); }, { done: 'It works again' })}>Turn on</Button> : x.export_until ? <ButtonLink size="md" look="soft" href={`/api/v1/installations/${x.id}/export`} prefetch={false}>Download my data</ButtonLink> : undefined}>{x.export_until ? `You can download results until ${fmtDateTime(x.export_until)}.` : null}</Note> : null}
    {x.pending && <Note title={`Version ${x.pending.version} is ready`} action={<><Button size="md" busy={busy === 'up'} onClick={() => answer(true)}>Update</Button><Button size="md" look="quiet" onClick={async () => { if (await confirm({ title: 'Stay on this version?', text: 'The agent keeps working as it is. New access in the update is not given.', yes: 'Skip update' })) await answer(false); }}>Skip</Button></>}>{x.pending.changelog}{x.pending.new_access?.length ? ` It asks for new access: ${x.pending.new_access.join(', ')}.` : ''}</Note>}</>;
}
