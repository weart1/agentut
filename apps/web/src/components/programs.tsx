'use client';
import { fmtAgo, fmtDate } from '@agentut/shared';
import { api, Button, ButtonLink, Card, Copy, Fail, Head, Icon, IconButton, Link, Load, Note, Radios, Section, Switch, useAct, useApi, useConfirm } from '@agentut/ui';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { signInUrl } from '@/lib/me';
import { useRouter } from '@/lib/router';
import { ShowHow } from './clip';
import { ServiceIcon } from './connect';
import { useSupplier } from './supplier-shell';

type Kind = 'agents' | 'studio';
const where = (place: string) => (place === 'computer' ? 'on your computer' : place.includes('.') ? `at ${place}` : `the ${place} app on your computer`);

// ---- the page a program opens ----
/** A program asks for access. The person sees who asks, where the access goes and chooses what to give. */
export function LetIn() {
  const p = useSearchParams(); const path = usePathname(); const router = useRouter(); const ask = `/v1/oauth/request?${p.toString()}`; const q = useApi(ask, { shouldRetryOnError: false, revalidateOnFocus: false }); const out = (q.error as Fail | undefined)?.status === 401;
  useEffect(() => { if (out) router.replace(signInUrl(`${path}?${p.toString()}`)); }, [out, router, path, p]);
  if (q.data) return <Choose key={q.data.kind} x={q.data} asked={Object.fromEntries(['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'].flatMap((k) => (p.get(k) === null ? [] : [[k, p.get(k)!]])))} />;
  if (q.error && !out) return <div className="flex max-w-md flex-col gap-5"><h1 className="text-title font-bold">This program can’t connect</h1><Note tone="danger">{q.error.message}</Note><p className="text-sm">Start again from the program, or read <Link href="/docs/claude-code" className="font-medium text-brand">how to connect Claude Code</Link>.</p></div>;
  return <><h1 className="sr-only">Connect a program</h1><p role="status" className="text-muted">Loading</p></>;
}
function Choose({ x, asked }: { x: any; asked: Record<string, string> }) {
  const studio = x.kind === 'studio'; const [ids, setIds] = useState<string[]>(x.agents.map((a: any) => a.id)); const [later, setLater] = useState(!x.agents.length); const [shop, setShop] = useState<string>(x.suppliers[0]?.id ?? ''); const s = x.suppliers.find((y: any) => y.id === shop); const [change, setChange] = useState(true); const [done, setDone] = useState(false); const { act, busy, error } = useAct();
  if (studio && !x.suppliers.length) return <div className="flex max-w-md flex-col gap-5"><h1 className="text-title font-bold">First open a supplier account</h1><p>{x.name} wants to help you make agents, and {x.email} has no supplier account yet. It takes two minutes. After that connect again.</p><div className="flex flex-wrap gap-3"><ButtonLink href="/supplier/new">Start selling</ButtonLink><Button look="quiet" onClick={() => location.assign(x.refuse)}>Cancel</Button></div></div>;
  if (done) return <div className="flex max-w-md flex-col gap-4"><Icon name="ok" size={40} className="text-success" /><h1 className="text-title font-bold">{x.name} is connected</h1><p>Go back to the program. You can close this page.</p><p className="text-sm text-muted">You can disconnect it at any time in <Link href={studio ? '/supplier/claude' : '/work/connections#programs'} className="font-medium text-brand">{studio ? 'the supplier account' : 'Connectors'}</Link>.</p></div>;
  const allow = () => act('yes', async () => { const { to } = await api.post('/v1/oauth/allow', { ...asked, ...(studio ? { supplier_id: shop, may_change: change && !!s?.may_change } : { installation_ids: ids, all_agents: later }) }); setDone(true); location.assign(to); }, { quiet: true });
  return <div className="flex max-w-lg flex-col gap-5"><div className="flex items-center gap-3" aria-hidden><ServiceIcon id="mcp" size={44} /><Icon name="link" className="text-muted" /><span className="flex size-11 items-center justify-center rounded-ctl bg-accent text-brand"><Icon name={studio ? 'store' : 'spark'} /></span></div>
    <h1 className="text-title font-bold">Connect {x.name}?</h1><p>A program that calls itself <b>{x.name}</b>, {where(x.place)}, asks for access to {studio ? 'your supplier account' : 'your agents'}. You are signed in as <b>{x.email}</b>.</p>
    {studio ? <>{x.suppliers.length > 1 && <Radios legend="Supplier account" name="shop" value={shop} onChange={setShop} options={x.suppliers.map((y: any) => ({ value: y.id, label: y.name }))} />}
      <Lists yes={[`See the agents, sales and reviews of ${s?.name}`, ...(change && s?.may_change ? ['Make drafts, change instructions and pages, run tests in the lab'] : [])]} no={['Set prices or send an agent to the check', 'Release a version, withdraw money or change the team', 'See the data of buyers']} />{s?.may_change ? <Switch on={change} onChange={setChange} label="It may make and change agents. Off: it can only look" /> : <Note>Your role in this team lets the program only look.</Note>}</>
      : <><fieldset className="flex flex-col"><legend className="mb-1 text-sm font-medium">Agents it may use</legend>{x.agents.map((a: any) => <label key={a.id} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={later || ids.includes(a.id)} disabled={later} onChange={(e) => setIds(e.target.checked ? [...ids, a.id] : ids.filter((y) => y !== a.id))} />{a.name}</label>)}<label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-brand" checked={later} onChange={(e) => setLater(e.target.checked)} />{x.agents.length ? 'All my agents, also those I get later' : 'Agents I get later. You have none yet'}</label></fieldset>
        <Lists yes={['Give tasks to these agents and read the answers. Each task counts as a run', 'Look for agents in the catalog']} no={['Approve actions for you', 'Buy anything or change the access of an agent', 'See your chats, cards or connected services']} /></>}
    {error && <Note tone="danger">{error.message}</Note>}<Note tone="warning">Allow only if you started this yourself a minute ago. We can’t check the name of the program.</Note>
    <div className="grid grid-cols-2 gap-3"><Button busy={busy === 'yes'} disabled={!studio && !ids.length && !later} onClick={allow}>Allow</Button><Button look="quiet" onClick={() => location.assign(x.refuse)}>Cancel</Button></div></div>;
}
const Lists = ({ yes, no }: { yes: string[]; no: string[] }) => <div className="grid gap-4 rounded-card border p-4 text-sm sm:grid-cols-2">{([['It will be able to', yes, 'check', 'text-success'], ['It will never', no, 'close', 'text-muted']] as const).map(([t, l, icon, c]) => <div key={t}><p className="mb-2 font-medium">{t}</p><ul className="flex flex-col gap-2">{l.map((v) => <li key={v} className="flex gap-2"><Icon name={icon} size={18} className={`mt-0.5 shrink-0 ${c}`} />{v}</li>)}</ul></div>)}</div>;

// ---- the instruction and the list ----
export const Line = ({ children, text }: { children?: ReactNode; text: string }) => <div className="flex items-start gap-2 rounded-ctl bg-panel p-3"><pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs leading-6">{children ?? text}</pre><Copy text={text} /></div>;
const NAME: Record<Kind, string> = { agents: 'agentut', studio: 'agentut-supplier' };
/** Two commands, then a browser page. No keys to copy. */
export function ClaudeSteps({ kind, address }: { kind: Kind; address: string }) {
  const add = `claude mcp add --transport http --scope user ${NAME[kind]} ${address}`; const login = `claude mcp login ${NAME[kind]}`;
  const steps: [string, ReactNode][] = [['Add Agentut to Claude Code. Paste this into the terminal', <Line key="a" text={add} />], ['Sign in. The browser opens this site, and you choose what to allow', <Line key="b" text={login} />], [kind === 'studio' ? 'Open Claude Code in any project and ask in your own words' : 'Open Claude Code and give your agent a task', <Line key="c" text={kind === 'studio' ? 'Make an Agentut agent from the skill in this folder, add five examples and run them' : 'Ask my Agentut agent to sort the mail of this morning'} />]];
  return <ol className="flex flex-col gap-5">{steps.map(([t, v], n) => <li key={t} className="flex gap-3"><span aria-hidden className="num flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-brand">{n + 1}</span><div className="flex min-w-0 flex-1 flex-col gap-2"><p className="pt-0.5 text-sm font-medium">{t}</p>{v}</div></li>)}</ol>;
}
export function Programs({ kind, items, names, shop }: { kind: Kind; items: any[]; names?: (id: string) => string | undefined; shop?: string }) {
  const { act } = useAct(); const confirm = useConfirm(); const mine = items.filter((p) => p.kind === kind && (!shop || p.supplier_id === shop)); if (!mine.length) return null;
  const what = (p: any) => (kind === 'studio' ? (p.may_change ? 'May make and change agents' : 'May only look') : p.all_agents ? 'All your agents' : p.installation_ids.map((x: string) => names?.(x)).filter(Boolean).join(', ') || 'No agents left');
  return <ul className="divide-y rounded-card border">{mine.map((p) => <li key={p.id} className="flex items-center gap-3 p-4 text-sm"><ServiceIcon id="mcp" size={32} /><div className="min-w-0 flex-1"><p className="font-medium">{p.name} <span className="font-normal text-muted">{where(p.place)}</span></p><p className="text-muted">{what(p)}. {p.last_used_at ? `Used ${fmtAgo(p.last_used_at)}` : `Connected ${fmtDate(p.created_at)}`}</p></div><IconButton icon="trash" label={`Disconnect ${p.name}`} onClick={async () => { if (await confirm({ title: `Disconnect ${p.name}?`, text: 'The program loses access at once. You can connect it again.', yes: 'Disconnect', danger: true })) await act(p.id, () => api.del(`/v1/mcp/programs/${p.id}`), { done: 'The program is disconnected', reload: '/v1/mcp/programs' }); }} /></li>)}</ul>;
}

const ASK = ['Make an agent from the skill in .claude/skills and write its page', 'Run the examples of my agent and fix the instructions until all pass', 'What did the check find in my agent? Suggest changes', 'Read the reviews of the last month and tell me what to improve'];
/** The workshop of a supplier inside Claude Code. */
export function SupplierClaude() {
  const { s, can } = useSupplier(); const q = useApi('/v1/mcp/programs');
  return <><Head title="Claude Code" about="Make, test and improve your agents without leaving the terminal."><ShowHow id="claude" /></Head>
    <Load q={q}>{(d: any) => <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]"><div className="min-w-0"><Section title="Connect"><ClaudeSteps kind="studio" address={d.addresses.studio} /></Section>
      {d.items.some((p: any) => p.kind === 'studio' && p.supplier_id === s.id) && <Section className="mt-10" title="Connected programs" about="Only programs that you connected. Other people of the team see their own."><Programs kind="studio" items={d.items} shop={s.id} /></Section>}
      <Section className="mt-10" title="What to ask"><ul className="grid gap-3 sm:grid-cols-2">{ASK.map((t) => <li key={t} className="flex items-start gap-3 rounded-card border p-4 text-sm"><Icon name="chat" size={18} className="mt-0.5 shrink-0 text-brand" /><span>{t}</span></li>)}</ul></Section></div>
      <Card className="flex flex-col gap-4 text-sm"><div><p className="mb-2 font-medium">Claude Code can</p><ul className="flex flex-col gap-2">{['Make a draft from a skill, a subagent or instructions', 'Connect an agent on your server', 'Change instructions, access and the page', 'Run examples and read the answers', 'Read sales, reviews and findings of the check'].map((t) => <li key={t} className="flex gap-2"><Icon name="check" size={18} className="mt-0.5 shrink-0 text-success" />{t}</li>)}</ul></div>
        <div><p className="mb-2 font-medium">You do it here</p><ul className="flex flex-col gap-2">{['Plans and prices', 'Sending to the check and the release', 'Money and the team'].map((t) => <li key={t} className="flex gap-2"><Icon name="lock" size={18} className="mt-0.5 shrink-0 text-muted" />{t}</li>)}</ul></div>
        {can('code') && <p className="text-muted">No browser on the machine? Make an API key in <Link href="/supplier/team" className="font-medium text-brand">Team and keys</Link> and add <code className="font-mono text-xs">--header &quot;Authorization: Bearer KEY&quot;</code> to the first command.</p>}<Link href="/docs/claude-code" className="flex min-h-11 items-center font-medium text-brand">All tools in the docs</Link></Card></div>}</Load></>;
}
