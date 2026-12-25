'use client';
import { ASKS, SCOPE_MAP } from '@agentut/shared';
import { cn, Icon, Input, Select, Switch, Tag, TextArea } from '@agentut/ui';

const SERVICE: Record<string, string> = { mail: 'mail', calendar: 'calendar', files: 'folder', chat: 'chat', crm: 'people', shop: 'store', code: 'code', social: 'megaphone', webhook: 'plug', knowledge: 'book', web: 'globe', accounting: 'receipt', local: 'laptop' };
export const scopeIcon = (service: string) => SERVICE[service] ?? 'key';
/** The list of rights: what, why, needed or not, and a switch. */
export function Rights({ grants, value, onChange, disabled }: { grants: any[]; value: Record<string, boolean>; onChange: (scope: string, on: boolean) => void; disabled?: boolean }) {
  return <ul className="divide-y rounded-card border">{grants.map((g) => <li key={g.scope} className="flex items-start gap-3 p-4"><Icon name={scopeIcon(g.service)} size={20} className="mt-3 text-brand max-sm:hidden" /><div className="min-w-0 flex-1 py-2"><p className="flex flex-wrap items-center gap-2 font-medium">{g.label}{g.required ? <Tag>Required</Tag> : <Tag tone="white" className="border">Optional</Tag>}{g.asks && <Tag tone="warning" icon="hand">{ASKS[g.asks as keyof typeof ASKS]}</Tag>}</p><p className="mt-0.5 text-sm text-muted">{g.reason}</p>{g.required && !value[g.scope] && <p className="mt-1 text-sm text-warning">Without this the agent can’t do its work.</p>}</div><Switch hidden label={g.label} on={!!value[g.scope]} disabled={disabled} onChange={(v) => onChange(g.scope, v)} /></li>)}</ul>;
}
/** Fields of the agent. The supplier may lock some of them. */
export function SettingsFields({ defs, value, onChange, errors = {} }: { defs: any[]; value: Record<string, any>; onChange: (k: string, v: any) => void; errors?: Record<string, string> }) {
  const field = (d: any) => {
    const p = { label: d.label, help: d.locked ? 'Set by supplier' : d.help, error: errors[`settings.${d.key}`] ?? errors[d.key], disabled: d.locked }; const v = value[d.key]; const set = (x: any) => onChange(d.key, x);
    if (d.type === 'boolean') return <div key={d.key} className="flex items-center justify-between gap-4 rounded-ctl border px-4 py-1"><span className="text-sm"><b className="font-medium">{d.label}</b>{p.help && <span className="block text-muted">{p.help}</span>}</span><Switch hidden label={d.label} on={!!v} disabled={d.locked} onChange={set} /></div>;
    if (d.type === 'select') return <Select key={d.key} {...p} value={v ?? ''} onChange={(e) => set(e.target.value)} options={d.options.map((o: string) => ({ value: o, label: o }))} />;
    if (d.type === 'long_text') return <TextArea key={d.key} {...p} value={v ?? ''} onChange={(e) => set(e.target.value)} />;
    if (d.type === 'time_range') { const [a = '09:00', b = '17:00'] = String(v ?? '').split('-'); return <fieldset key={d.key} className="flex flex-col gap-1.5"><legend className="mb-1.5 text-sm font-medium">{d.label}</legend><div className="flex items-end gap-3"><Input wrap="flex-1" label="From" type="time" value={a} disabled={d.locked} onChange={(e) => set(`${e.target.value}-${b}`)} /><Input wrap="flex-1" label="To" type="time" value={b} disabled={d.locked} onChange={(e) => set(`${a}-${e.target.value}`)} /></div>{p.help && <p className="text-sm text-muted">{p.help}</p>}</fieldset>; }
    return <Input key={d.key} {...p} type={{ number: 'number', time: 'time', email: 'email' }[d.type as 'number'] ?? 'text'} min={d.min} max={d.max} value={v ?? ''} onChange={(e) => set(d.type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />;
  };
  const main = defs.filter((d) => !d.advanced), more = defs.filter((d) => d.advanced);
  return <div className="flex flex-col gap-4">{main.map(field)}{more.length > 0 && <details className="group"><summary className="flex min-h-11 items-center gap-2 text-sm font-medium text-brand">Advanced<Icon name="down" size={16} className="transition-transform group-open:rotate-180" /></summary><div className="flex flex-col gap-4 pt-2">{more.map(field)}</div></details>}</div>;
}
export const valuesOf = (x: any): Record<string, any> => ({ ...Object.fromEntries(x.settings.map((d: any) => [d.key, d.value])), ...(x.draft_settings ?? {}) });
/** Only what the buyer may change goes to the server. */
export const changed = (x: any, v: Record<string, any>) => Object.fromEntries(x.settings.filter((d: any) => !d.locked && v[d.key] !== undefined && v[d.key] !== null).map((d: any) => [d.key, v[d.key]]));
export const scopeName = (s: string) => SCOPE_MAP.get(s)?.label ?? s;
export const Bubble = ({ children, me }: { children: React.ReactNode; me?: boolean }) => <div className={cn('max-w-[85%] rounded-card px-4 py-3', me ? 'self-end bg-accent' : 'self-start bg-panel')}>{children}</div>;
