'use client';
import { Link } from './link';
import { useId, type ButtonHTMLAttributes, type ComponentProps, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Icon } from './icon';

export const cn = (...a: (string | number | boolean | null | undefined)[]) => a.filter((x) => typeof x === 'string' && x).join(' ');

// ---- buttons ----
type Look = 'main' | 'buy' | 'soft' | 'quiet' | 'danger' | 'text' | 'white' | 'google' | 'github';
const LOOK: Record<Look, string> = {
  main: 'bg-brand text-page font-semibold shadow-[inset_0_-2px_0_var(--color-brand-dark)] hover:bg-brand-dark',
  buy: 'gradient-buy text-page font-semibold hover:brightness-90',
  soft: 'bg-accent text-brand-dark font-semibold hover:bg-tag-blue-bg',
  quiet: 'bg-panel text-ink font-medium hover:bg-line',
  google: 'border border-control bg-page text-ink font-medium hover:bg-panel',
  github: 'bg-github text-page font-medium hover:opacity-85',
  danger: 'border border-danger text-danger bg-page font-semibold hover:bg-panel',
  text: 'text-brand font-medium hover:text-brand-dark hover:underline',
  white: 'bg-page text-brand font-semibold hover:bg-accent',
};
const SIZE = { sm: 'min-h-9 px-3 text-sm', md: 'min-h-11 px-4 text-sm', lg: 'min-h-12 px-5 text-base', xl: 'min-h-14 px-6 text-base' };
type Common = { look?: Look; size?: keyof typeof SIZE; icon?: string; busy?: boolean; wide?: boolean };
const shape = ({ look = 'main', size = look === 'buy' ? 'xl' : 'lg', wide }: Common, extra?: string) => cn('inline-flex items-center justify-center gap-2 rounded-ctl py-1.5 text-center transition-[background-color,filter,color] duration-100 disabled:opacity-50 aria-disabled:opacity-50', LOOK[look], look === 'text' ? 'min-h-6 text-sm' : SIZE[size], wide && 'w-full', extra);
export function Button({ look, size, icon, busy, wide, className, children, disabled, type = 'button', ...rest }: Common & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={shape({ look, size, wide }, className)} {...rest}>{icon && <Icon name={busy ? 'refresh' : icon} size={size === 'sm' ? 16 : 20} className={busy ? 'animate-spin' : ''} />}{children}{busy && !icon && <Icon name="refresh" size={16} className="animate-spin" />}</button>;
}
export function ButtonLink({ look, size, icon, wide, className, children, ...rest }: Common & ComponentProps<typeof Link>) {
  return <Link className={shape({ look, size, wide }, className)} {...rest}>{icon && <Icon name={icon} size={size === 'sm' ? 16 : 20} />}{children}</Link>;
}
export function IconButton({ icon, label, count, className, ...rest }: { icon: string; label: string; count?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-label={count ? `${label}, ${count} new` : label} title={label} className={cn('relative inline-flex size-11 shrink-0 items-center justify-center rounded-ctl text-ink hover:bg-line', className)} {...rest}><Icon name={icon} size={20} />{!!count && <Count n={count} className="absolute right-0.5 top-0.5" />}</button>;
}
export const Count = ({ n, className }: { n: number; className?: string }) => <span className={cn('num inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-semibold text-page', className)}>{n > 99 ? '99+' : n}</span>;
export const A = ({ className, ...p }: ComponentProps<typeof Link>) => <Link className={cn('text-brand underline-offset-2 hover:text-brand-dark hover:underline', className)} {...p} />;

// ---- fields ----
const BOX = 'w-full rounded-ctl border border-control bg-page px-4 text-base text-ink disabled:border-line disabled:bg-panel disabled:text-muted aria-invalid:border-danger';
export function Field({ label, help, error, children, id, optional, className }: { label: ReactNode; help?: ReactNode; error?: string | null; children: (p: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode; id?: string; optional?: boolean; className?: string }) {
  const auto = useId(); const me = id ?? auto; const about = [help && `${me}-h`, error && `${me}-e`].filter(Boolean).join(' ');
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={me} className="text-sm font-medium">{label}{optional && <span className="font-normal text-muted"> (optional)</span>}</label>
      {children({ id: me, 'aria-describedby': about || undefined, 'aria-invalid': error ? true : undefined })}
      {help && <p id={`${me}-h`} className="text-sm text-muted">{help}</p>}
      {error && <p id={`${me}-e`} className="flex items-start gap-1.5 text-sm text-danger"><Icon name="error" size={16} className="mt-0.5" />{error}</p>}
    </div>
  );
}
type Labeled = { label: ReactNode; help?: ReactNode; error?: string | null; optional?: boolean; wrap?: string };
export function Input({ label, help, error, optional, wrap, className, ...rest }: Labeled & InputHTMLAttributes<HTMLInputElement>) {
  return <Field {...{ label, help, error, optional }} id={rest.id} className={wrap}>{(p) => <input className={cn(BOX, 'h-12', className)} {...rest} {...p} />}</Field>;
}
export function TextArea({ label, help, error, optional, wrap, className, ...rest }: Labeled & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <Field {...{ label, help, error, optional }} id={rest.id} className={wrap}>{(p) => <textarea rows={4} className={cn(BOX, 'min-h-24 py-3', className)} {...rest} {...p} />}</Field>;
}
export type Choice = { value: string; label: string; disabled?: boolean };
export function Select({ label, help, error, optional, wrap, className, options, ...rest }: Labeled & { options: Choice[] } & SelectHTMLAttributes<HTMLSelectElement>) {
  return <Field {...{ label, help, error, optional }} id={rest.id} className={wrap}>{(p) => <span className="relative block"><select className={cn(BOX, 'h-12 appearance-none truncate pr-10', className)} {...rest} {...p}>{options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}</select><Icon name="down" size={20} className="pointer-events-none absolute right-3 top-3.5" /></span>}</Field>;
}
/** A dollar amount. The value outside is whole cents. */
export function Money({ cents, onCents, ...rest }: Labeled & { cents: number | null; onCents: (c: number | null) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const { label, help, error, optional, wrap, className, ...input } = rest;
  return <Field {...{ label, help, error, optional }} id={input.id} className={wrap}>{(p) => <span className="relative block"><span className="absolute left-4 top-3 text-muted" aria-hidden>$</span><input inputMode="decimal" type="number" min={0} step="0.01" className={cn(BOX, 'num h-12 pl-8', className)} defaultValue={cents === null ? '' : cents / 100} onChange={(e) => onCents(e.target.value === '' ? null : Math.round(Number(e.target.value) * 100))} {...input} {...p} /></span>}</Field>;
}
export function Switch({ on, onChange, label, hidden, disabled, id }: { on: boolean; onChange: (v: boolean) => void; label: string; hidden?: boolean; disabled?: boolean; id?: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={on} aria-label={hidden ? label : undefined} disabled={disabled} onClick={() => onChange(!on)} className="inline-flex min-h-11 items-center gap-3 text-left text-sm disabled:opacity-60">
      <span className={cn('relative h-7 w-12 shrink-0 rounded-full border transition-colors duration-100', on ? 'border-brand bg-brand' : 'border-control bg-page')}><span className={cn('absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full transition-[left] duration-100', on ? 'left-6 bg-page text-brand' : 'left-1 bg-control')}>{on && <Icon name="check" size={12} />}</span></span>
      {!hidden && <span>{label}</span>}
    </button>
  );
}
export function Check({ label, className, ...rest }: { label: ReactNode } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return <label className={cn('flex min-h-11 items-start gap-3 py-2 text-sm', className)}><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-brand" {...rest} /><span className="min-w-0">{label}</span></label>;
}
export function Radios({ legend, name, value, onChange, options, className }: { legend: string; name: string; value: string | null; onChange: (v: string) => void; options: { value: string; label: ReactNode; about?: ReactNode; disabled?: boolean }[]; className?: string }) {
  return (
    <fieldset className={cn('flex flex-col gap-2', className)}><legend className="mb-2 text-sm font-medium">{legend}</legend>
      {options.map((o) => <label key={o.value} className={cn('flex min-h-12 items-start gap-3 rounded-ctl border px-4 py-3', value === o.value ? 'border-brand bg-accent' : 'border-control', o.disabled && 'opacity-60')}><input type="radio" name={name} value={o.value} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} className="mt-0.5 size-5 shrink-0 accent-brand" /><span className="min-w-0 text-sm"><span className="font-medium">{o.label}</span>{o.about && <span className="block text-muted">{o.about}</span>}</span></label>)}
    </fieldset>
  );
}

// ---- chips, tabs, tags ----
export function Chip({ on, children, icon, className, ...rest }: { on?: boolean; icon?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-pressed={!!on} className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm transition-colors duration-100', on ? 'bg-ink text-page' : 'bg-panel text-ink hover:bg-line', className)} {...rest}>{icon && <Icon name={icon} size={16} />}{children}</button>;
}
export function ChipLink({ on, children, icon, ...rest }: { on?: boolean; icon?: string } & ComponentProps<typeof Link>) {
  return <Link aria-current={on ? 'true' : undefined} className={cn('inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm', on ? 'bg-ink text-page' : 'bg-panel text-ink hover:bg-line')} {...rest}>{icon && <Icon name={icon} size={16} />}{children}</Link>;
}
export function Tabs({ tabs, value, onChange, label }: { tabs: { id: string; label: string; count?: number }[]; value: string; onChange: (id: string) => void; label: string }) {
  const go = (e: React.KeyboardEvent, i: number) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); const n = tabs[(i + d + tabs.length) % tabs.length]; onChange(n.id); (e.currentTarget.parentElement?.children[tabs.indexOf(n)] as HTMLElement)?.focus(); };
  return <div role="tablist" aria-label={label} className="scroll-x flex gap-6 border-b">{tabs.map((t, i) => <button key={t.id} id={`tab-${t.id}`} role="tab" type="button" aria-selected={value === t.id} aria-controls={`panel-${t.id}`} tabIndex={value === t.id ? 0 : -1} onKeyDown={(e) => go(e, i)} onClick={() => onChange(t.id)} className={cn('-mb-px flex min-h-11 shrink-0 items-center gap-2 border-b-2 text-sm', value === t.id ? 'border-brand font-semibold text-brand' : 'border-page text-ink hover:text-brand')}>{t.label}{!!t.count && <Count n={t.count} />}</button>)}</div>;
}
export const TabPanel = ({ id, children }: { id: string; children: ReactNode }) => <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} tabIndex={0} className="pt-6 outline-none">{children}</div>;
export type Tone = 'success' | 'warning' | 'danger' | 'blue' | 'pink' | 'plain' | 'white';
const TONE: Record<Tone, string> = { success: 'bg-success-bg text-success', warning: 'bg-warning-bg text-warning', danger: 'border border-danger bg-page text-danger', blue: 'bg-tag-blue-bg text-tag-blue', pink: 'bg-tag-pink-bg text-tag-pink', plain: 'bg-panel text-ink', white: 'bg-page text-ink' };
export const Tag = ({ tone = 'plain', icon, children, className }: { tone?: Tone; icon?: string; children: ReactNode; className?: string }) => <span className={cn('inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium', TONE[tone], className)}>{icon && <Icon name={icon} size={12} />}<span className="truncate">{children}</span></span>;
