'use client';
import { fmtDate, fmtDateTime } from '@agentut/shared';
import { api, Avatar, Button, Check, cn, Count, Dialog, Empty, Icon, Input, Load, Menu, Money, Select, TextArea, useAct, useApi, useToast, type Choice } from '@agentut/ui';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

// ---- who works here ----
export interface Staff { id: string; name: string; email: string; roles: string[]; rights: string[]; waiting: number; can: (...r: string[]) => boolean; is: (...r: string[]) => boolean }
const Me = createContext<Staff | null>(null);
export const useStaff = () => useContext(Me)!;
export const ROLE: Record<string, string> = { support: 'Support', moderator: 'Moderator', security: 'Security', finance: 'Finance', editor: 'Editor', admin: 'Administrator', auditor: 'Auditor' };
export const day = (d?: string | null) => (d ? fmtDate(d) : 'Not set');
export const time = (d?: string | null) => (d ? fmtDateTime(d) : 'Not yet');
/** A deadline says how much is left. The word “late” is there, not only a color. */
export function Due({ at }: { at?: string | null }) { if (!at) return <span className="text-muted">No deadline</span>; const h = (new Date(at).getTime() - Date.now()) / 3_600_000; const n = Math.abs(h); const s = n < 1 ? `${Math.max(1, Math.round(n * 60))} min` : n < 48 ? `${Math.round(n)} h` : `${Math.round(n / 24)} days`; return <span className={cn('num whitespace-nowrap', h < 0 ? 'font-semibold text-danger' : h < 24 && 'text-warning')} title={fmtDateTime(at)}>{h < 0 ? `Late by ${s}` : `${s} left`}</span>; }

const GROUPS: { title?: string; items: [href: string, icon: string, label: string, right: string][] }[] = [
  { items: [['/', 'chart', 'Overview', 'overview']] },
  { title: 'Queues', items: [['/reviews', 'shield', 'Agent checks', 'review'], ['/cases', 'chat', 'Requests and disputes', 'disputes'], ['/appeals', 'refresh', 'Appeals', 'review|kill|suppliers|content'], ['/content', 'flag', 'Content reports', 'content'], ['/messages', 'inbox', 'Flagged messages', 'messages'], ['/fraud', 'warn', 'Fraud', 'fraud']] },
  { title: 'Market', items: [['/agents', 'spark', 'Agents', 'agents'], ['/suppliers', 'store', 'Suppliers', 'suppliers'], ['/companies', 'building', 'Companies', 'orgs'], ['/users', 'people', 'Users', 'users'], ['/storefront', 'layers', 'Storefront', 'storefront']] },
  { title: 'Money', items: [['/orders', 'receipt', 'Orders and refunds', 'orders'], ['/payouts', 'bank', 'Payouts and checks', 'payouts']] },
  { title: 'Platform', items: [['/security', 'bolt', 'Security center', 'incidents'], ['/models', 'server', 'Models and cost', 'models'], ['/settings', 'settings', 'Settings and documents', 'settings'], ['/audit', 'list', 'Audit and reports', 'audit'], ['/people', 'key', 'Employees', 'staff']] },
];
export function Desk({ children }: { children: ReactNode }) {
  const q = useApi('/v1/staff/me', { refreshInterval: 60_000 }); const router = useRouter(); const path = usePathname(); const out = q.error?.status === 401; const [open, setOpen] = useState(false); useEffect(() => setOpen(false), [path]);
  useEffect(() => { if (out) router.replace(`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`); }, [out, router]);
  if (!q.data) return <main id="main" className="mx-auto w-full max-w-xl p-6">{q.error && !out ? <Load q={q}>{() => null}</Load> : <p className="text-sm text-muted">One moment</p>}</main>;
  const me: Staff = { ...q.data, can: (...r) => r.some((x) => q.data.rights.includes(x)), is: (...r) => r.some((x) => q.data.roles.includes(x)) };
  const own: [string, string, string, string][] = [['/requests', 'people', 'Second person', ''], ['/access', 'eye', 'Access to tasks', '']]; const groups = [...GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => me.can(...i[3].split('|'))) })), { title: 'Mine', items: own }].filter((g) => g.items.length);
  const all = groups.flatMap((g) => g.items); const now = all.filter((i) => path === i[0] || (i[0] !== '/' && path.startsWith(`${i[0]}/`)))[0];
  return (
    <Me.Provider value={me}><div className="flex min-h-dvh flex-col lg:flex-row">
      <aside className="shrink-0 border-b lg:w-60 lg:border-b-0 lg:border-r"><div className="lg:sticky lg:top-0 lg:flex lg:max-h-dvh lg:flex-col lg:overflow-y-auto">
        <div className="flex items-center gap-3 p-3"><button type="button" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)} className="flex size-11 items-center justify-center rounded-ctl bg-panel lg:hidden"><Icon name="menu" size={20} /></button><Link href="/" className="flex-1 px-1 font-semibold">Agentut console</Link>
          <Menu label={`Account of ${me.name}`} button={<Avatar name={me.name} size={32} />} items={[{ label: me.email, disabled: true }, { label: me.roles.map((r) => ROLE[r]).join(', '), disabled: true }, { label: 'Sign out', icon: 'logout', run: () => void api.post('/v1/auth/logout', { audience: 'staff' }).finally(() => location.assign('/sign-in')) }]} /></div>
        <nav aria-label="Console" className={cn('px-2 pb-4', !open && 'max-lg:hidden')}>{groups.map((g, n) => <div key={n} className="mt-3 first:mt-0">{g.title && <p className="px-3 pb-1 text-xs text-muted">{g.title}</p>}<ul>{g.items.map(([href, icon, label]) => <li key={href}><Link href={href} aria-current={now?.[0] === href ? 'page' : undefined} className={cn('flex min-h-10 items-center gap-3 rounded-ctl px-3 text-sm max-lg:min-h-11', now?.[0] === href ? 'bg-panel font-semibold' : 'hover:bg-panel')}><Icon name={icon} size={18} className={now?.[0] === href ? 'text-brand' : 'text-muted'} />{label}{href === '/requests' && me.waiting > 0 && <Count n={me.waiting} className="ml-auto" />}</Link></li>)}</ul></div>)}</nav></div></aside>
      <main id="main" className="min-w-0 flex-1 p-4 pb-16 sm:p-6">{children}</main></div></Me.Provider>
  );
}
/** A page for people with a right. Others see why it is closed. */
export function Only({ right, children }: { right: string; children: ReactNode }) { const me = useStaff(); return me.can(...right.split('|')) ? <>{children}</> : <Empty icon="lock" text="Your role doesn’t open this page" about="An administrator changes roles with the agreement of a second person." />; }

// ---- one window for every action: what will happen, the reason, the fields ----
export type FieldSpec = { name: string; label: string; type?: 'text' | 'area' | 'number' | 'money' | 'percent' | 'select' | 'date' | 'datetime' | 'check' | 'lines' | 'email'; options?: Choice[]; value?: any; required?: boolean; help?: string; rows?: number; min?: number; max?: number };
export type FormSpec = { title: string; text?: ReactNode; yes: string; danger?: boolean; fields?: FieldSpec[]; reason?: boolean | string; done?: string; reload?: string | string[]; run: (v: any) => Promise<any>; after?: (r: any) => void };
const Form = createContext<(f: FormSpec) => void>(() => {}); export const useForm = () => useContext(Form);
export function FormProvider({ children }: { children: ReactNode }) { const [f, setF] = useState<FormSpec | null>(null); return <Form.Provider value={setF}>{children}<Dialog open={!!f} onClose={() => setF(null)} title={f?.title ?? ''}>{f && <Ask key={f.title} f={f} close={() => setF(null)} />}</Dialog></Form.Provider>; }
function Ask({ f, close }: { f: FormSpec; close: () => void }) {
  const fields: FieldSpec[] = [...(f.fields ?? []), ...(f.reason === false ? [] : [{ name: 'reason', label: 'Reason', type: 'area' as const, required: true, rows: 3, help: typeof f.reason === 'string' ? f.reason : 'It is saved in the audit log' }])];
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(fields.map((x) => [x.name, x.value ?? (x.type === 'check' ? false : x.type === 'select' ? x.options?.[0]?.value : x.type === 'money' || x.type === 'percent' || x.type === 'number' ? null : '')]))); const { act, busy, error } = useAct(); const toast = useToast(); const set = (k: string, x: any) => setV((o) => ({ ...o, [k]: x }));
  const empty = fields.some((x) => x.required && (v[x.name] === '' || v[x.name] === null || v[x.name] === undefined || (typeof v[x.name] === 'string' && !v[x.name].trim())));
  const go = () => act('go', async () => {
    const out: Record<string, any> = {}; for (const x of fields) { const y = v[x.name]; if (x.type === 'lines') out[x.name] = String(y).split('\n').map((s) => s.trim()).filter(Boolean); else if (x.type === 'datetime') out[x.name] = y ? new Date(y).toISOString() : undefined; else if (y === '' || y === null) out[x.name] = undefined; else out[x.name] = x.type === 'number' ? Number(y) : typeof y === 'string' ? y.trim() : y; }
    const r = await f.run(out); toast({ text: r?.status === 'second_person' ? 'Sent to a second person. It works after they agree' : f.done ?? 'Done' }); close(); f.after?.(r); }, { quiet: true, reload: [...(f.reload ? [f.reload].flat() : []), '/v1/staff/requests'] });
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void go(); }}>{f.text && <div className="text-sm">{f.text}</div>}
      {fields.map((x) => { const err = error?.fields[x.name]; const c = { label: x.label, help: x.help, optional: !x.required && x.type !== 'check' && x.type !== 'select', error: err };
        if (x.type === 'check') return <Check key={x.name} label={x.label} checked={!!v[x.name]} onChange={(e) => set(x.name, e.target.checked)} />;
        if (x.type === 'select') return <Select key={x.name} {...c} options={x.options ?? []} value={v[x.name] ?? ''} onChange={(e) => set(x.name, e.target.value)} />;
        if (x.type === 'area' || x.type === 'lines') return <TextArea key={x.name} {...c} rows={x.rows ?? 4} value={v[x.name]} onChange={(e) => set(x.name, e.target.value)} />;
        if (x.type === 'money') return <Money key={x.name} {...c} cents={v[x.name]} onCents={(n) => set(x.name, n)} />;
        if (x.type === 'percent') return <Input key={x.name} {...c} inputMode="decimal" type="number" step="0.01" min={x.min} max={x.max} defaultValue={v[x.name] === null ? '' : v[x.name] / 100} onChange={(e) => set(x.name, e.target.value === '' ? null : Math.round(Number(e.target.value) * 100))} />;
        return <Input key={x.name} {...c} type={x.type === 'datetime' ? 'datetime-local' : x.type ?? 'text'} min={x.min} max={x.max} value={v[x.name] ?? ''} onChange={(e) => set(x.name, e.target.value)} />; })}
      {error && !Object.keys(error.fields).length && <p role="alert" className="text-sm text-danger">{error.message}</p>}
      <div className="flex justify-end gap-3"><Button look="quiet" size="md" onClick={close}>Back</Button><Button type="submit" size="md" look={f.danger ? 'danger' : 'main'} busy={busy === 'go'} disabled={empty}>{f.yes}</Button></div></form>
  );
}
export const caseField: FieldSpec = { name: 'case_number', label: 'Number of the request', required: true, help: 'For example CASE-5002. The opening is written to the log' };
/** Search that starts by Enter and stays in the address. */
export function Find({ label, value, onFind, help }: { label: string; value: string; onFind: (s: string) => void; help?: string }) { const [s, setS] = useState(value); return <form role="search" className="flex flex-1 items-end gap-2 sm:max-w-xl" onSubmit={(e) => { e.preventDefault(); onFind(s.trim()); }}><Input wrap="flex-1" label={label} type="search" value={s} onChange={(e) => setS(e.target.value)} help={help} /><Button type="submit" size="lg" look="quiet" icon="search">Find</Button></form>; }
export const J = ({ v }: { v: unknown }) => <pre tabIndex={0} className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-ctl bg-panel p-3 text-xs">{typeof v === 'string' ? v : JSON.stringify(v, null, 2)}</pre>;
