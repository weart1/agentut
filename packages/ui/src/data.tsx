'use client';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Button, ButtonLink, cn, Tag, type Tone } from './base';
import { Icon } from './icon';
import type { Fail } from './api';

// ---- five states of every screen: loading, empty, data, error, no access ----
export const Bone = ({ className }: { className?: string }) => <div className={cn('animate-pulse rounded-ctl bg-panel', className ?? 'h-4 w-full')} />;
export const Bones = ({ rows = 4, className }: { rows?: number; className?: string }) => <div role="status" aria-label="Loading" className={cn('flex flex-col gap-3', className)}>{Array.from({ length: rows }, (_, i) => <Bone key={i} className="h-16" />)}</div>;
export function Empty({ icon = 'spark', text, about, action, children }: { icon?: string; text: string; about?: string; action?: { label: string; href?: string; run?: () => void }; children?: ReactNode }) {
  return <div className="flex flex-col items-center gap-4 px-4 py-12 text-center"><span className="flex size-16 items-center justify-center rounded-full bg-accent text-brand"><Icon name={icon} size={28} /></span><p className="max-w-md">{text}</p>{about && <p className="-mt-2 max-w-md text-sm text-muted">{about}</p>}{action && (action.href ? <ButtonLink href={action.href}>{action.label}</ButtonLink> : <Button onClick={action.run}>{action.label}</Button>)}{children}</div>;
}
export function ErrorBox({ error, retry, what }: { error?: Fail | null; retry?: () => void; what?: string }) {
  const no = error?.status === 403 || error?.status === 404;
  return <div role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center"><span className="flex size-16 items-center justify-center rounded-full bg-panel text-danger"><Icon name={no ? 'lock' : 'error'} size={28} /></span><p className="max-w-md font-medium">{error?.message ?? what ?? 'We couldn’t load this'}</p>{!no && <p className="max-w-md text-sm text-muted">Your data is safe and nothing was charged.</p>}{error?.requestId && <p className="text-xs text-muted">Request {error.requestId}</p>}{retry && !no ? <Button look="quiet" size="md" icon="refresh" onClick={retry}>Try again</Button> : no && <ButtonLink look="quiet" size="md" href="/">Go to the home page</ButtonLink>}</div>;
}
/** Shows loading, an error or the data. */
export function Load<T>({ q, children, bones, empty }: { q: { data?: T; error?: Fail; mutate?: () => unknown }; children: (d: T) => ReactNode; bones?: ReactNode; empty?: (d: T) => ReactNode | false | null }) {
  if (q.data !== undefined) return <>{empty?.(q.data) || children(q.data)}</>;
  return q.error ? <ErrorBox error={q.error} retry={q.mutate && (() => void q.mutate!())} /> : <>{bones ?? <Bones />}</>;
}
export function Offline() {
  const [at, setAt] = useState<Date | null>(null);
  useEffect(() => { const off = () => setAt(new Date()); const on = () => setAt(null); if (!navigator.onLine) off(); addEventListener('offline', off); addEventListener('online', on); return () => { removeEventListener('offline', off); removeEventListener('online', on); }; }, []);
  return at && <div role="status" className="bg-warning-bg px-4 py-2 text-center text-sm text-warning">You’re offline. Last updated at {at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</div>;
}
export function Note({ tone = 'info', title, children, action, className }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const look = { info: 'bg-accent', warning: 'bg-warning-bg text-warning', danger: 'border border-danger bg-page text-danger', success: 'bg-success-bg text-success' }[tone];
  return <div data-note role={tone === 'danger' ? 'alert' : undefined} className={cn('flex flex-col gap-3 rounded-card p-4 text-sm sm:flex-row sm:items-center', look, className)}><Icon name={{ info: 'info', warning: 'warn', danger: 'error', success: 'ok' }[tone]} size={20} className="sm:self-start" /><div className="min-w-0 flex-1">{title && <p className="font-semibold">{title}</p>}{children && <div className={tone === 'info' ? 'text-ink' : ''}>{children}</div>}</div>{action}</div>;
}

// ---- layout of cabinets ----
export function Head({ title, about, children, back }: { title: ReactNode; about?: ReactNode; children?: ReactNode; back?: { href: string; label: string } }) {
  return <header className="mb-6 flex flex-col gap-3">{back && <a href={back.href} className="inline-flex min-h-6 items-center gap-1 self-start text-sm text-muted hover:text-ink"><Icon name="left" size={16} />{back.label}</a>}<div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><h1 className="text-title font-bold">{title}</h1>{about && <p className="mt-1 max-w-3xl text-sm text-muted">{about}</p>}</div>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</div></header>;
}
export function Section({ title, about, children, action, className, id }: { title?: ReactNode; about?: ReactNode; children: ReactNode; action?: ReactNode; className?: string; id?: string }) {
  return <section id={id} className={cn('mb-10', className)}>{(title || action) && <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div className="min-w-0">{title && <h2 className="text-block font-bold">{title}</h2>}{about && <p className="mt-1 max-w-3xl text-sm text-muted">{about}</p>}</div>{action}</div>}{children}</section>;
}
export const Card = ({ children, className, as: As = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'section' | 'li' | 'article' }) => <As className={cn('min-w-0 rounded-card border bg-page p-5', className)}>{children}</As>;
export const Panel = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('min-w-0 rounded-card bg-panel p-5', className)}>{children}</div>;
export function Facts({ items, className }: { items: ([ReactNode, ReactNode] | false | null | undefined)[]; className?: string }) {
  return <dl className={cn('grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm', className)}>{items.filter(Boolean).map((x, i) => { const [k, v] = x as [ReactNode, ReactNode]; return <Fragment key={i}><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right sm:text-left">{v ?? 'Not set'}</dd></Fragment>; })}</dl>;
}
export function Stat({ label, value, about, tone, href }: { label: string; value: ReactNode; about?: ReactNode; tone?: Tone; href?: string }) {
  const body = <><p className="text-sm text-muted">{label}</p><p className="mt-1 text-title font-bold">{value}</p>{about && <p className={cn('mt-1 text-sm', tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : tone === 'danger' ? 'text-danger' : 'text-muted')}>{about}</p>}</>;
  return href ? <a href={href} className="min-w-0 rounded-card border p-4 hover:bg-panel">{body}</a> : <div className="min-w-0 rounded-card border p-4">{body}</div>;
}
export const Stats = ({ children, className = 'mb-8' }: { children: ReactNode; className?: string }) => <div className={cn('grid grid-cols-2 gap-3 lg:grid-cols-4', className)}>{children}</div>;
export function Meter({ value, max, label, about }: { value: number; max: number | null; label: string; about?: ReactNode }) {
  const p = max ? Math.min(100, (value / max) * 100) : 0;
  return <div><div className="mb-1.5 flex justify-between gap-3 text-sm"><span>{label}</span>{about && <span className="num text-muted">{about}</span>}</div><div role="meter" aria-label={label} aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-accent"><div className={cn('h-full rounded-full', p >= 100 ? 'bg-danger' : p >= 80 ? 'bg-warning' : 'bg-brand')} style={{ width: `${p}%` }} /></div></div>;
}
export function Steps({ steps, now, label = 'Steps' }: { steps: string[]; now: number; label?: string }) {
  return <ol aria-label={label} className="mb-8 flex gap-2">{steps.map((s, i) => <li key={s} aria-current={i === now ? 'step' : undefined} className="min-w-0 flex-1"><span className={cn('block h-1.5 rounded-full', i <= now ? 'bg-brand' : 'bg-line')} /><span className={cn('mt-2 block text-xs', i === now ? 'font-semibold' : 'text-muted', i !== now && 'max-sm:sr-only')}>{i < now && <span className="sr-only">Done: </span>}{s}</span></li>)}</ol>;
}

// ---- tables: a row becomes a card on a phone ----
export type Col<T> = { key: string; title: string; cell: (r: T) => ReactNode; right?: boolean; wide?: boolean; hide?: boolean };
export function Table<T>({ cols, rows, id, href, onRow, dense, caption, empty, selected }: { cols: Col<T>[]; rows: T[]; id: (r: T) => string; href?: (r: T) => string | null; onRow?: (r: T) => void; dense?: boolean; caption: string; empty?: ReactNode; selected?: string | null }) {
  const show = cols.filter((c) => !c.hide); if (!rows.length && empty) return <>{empty}</>;
  return (
    <div className="sm:scroll-x sm:rounded-card sm:border">
      <table className="w-full text-sm max-sm:block"><caption className="sr-only">{caption}</caption>
        <thead className="max-sm:sr-only"><tr className="bg-panel text-left">{show.map((c) => <th key={c.key} scope="col" className={cn('sticky top-0 whitespace-nowrap bg-panel px-4 font-medium text-muted', dense ? 'h-9' : 'h-11', c.right && 'text-right')}>{c.title}</th>)}</tr></thead>
        <tbody className="max-sm:flex max-sm:flex-col max-sm:gap-3">{rows.map((r) => { const link = href?.(r); return (
          <tr key={id(r)} aria-selected={selected === undefined ? undefined : selected === id(r)} className={cn('border-t max-sm:block max-sm:rounded-card max-sm:border max-sm:p-4', dense ? 'sm:h-10' : 'sm:h-13', (link || onRow) && 'relative hover:bg-panel', selected === id(r) && 'bg-accent')}>
            {show.map((c, i) => <td key={c.key} className={cn('max-sm:flex max-sm:justify-between max-sm:gap-4 max-sm:py-1 sm:px-4', dense ? 'sm:py-1.5' : 'sm:py-2.5', c.right && 'num sm:whitespace-nowrap sm:text-right', c.wide && 'sm:min-w-56')}>
              {i > 0 && <span className="shrink-0 text-muted sm:hidden">{c.title}</span>}
              <span className={cn('min-w-0', i === 0 ? 'font-medium' : 'max-sm:text-right')}>{i === 0 && link ? <a href={link} className="after:absolute after:inset-0">{c.cell(r)}</a> : i === 0 && onRow ? <button type="button" onClick={() => onRow(r)} className="text-left after:absolute after:inset-0">{c.cell(r)}</button> : c.cell(r)}</span>
            </td>)}
          </tr>); })}</tbody>
      </table>
    </div>
  );
}
/** Controls inside a row that is a link. */
export const Above = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn('relative z-10 inline-flex flex-wrap gap-2', className)}>{children}</span>;
export const More = ({ list }: { list: { more: (() => void) | null; loadingMore: boolean } }) => (list.more ? <div className="mt-6 text-center"><Button look="quiet" size="md" onClick={list.more} busy={list.loadingMore}>Show more</Button></div> : null);

// ---- statuses always have a word, never only a color ----
const STATUS: Record<string, [string, Tone]> = {
  active: ['Active', 'success'], trial: ['Free trial', 'pink'], paused: ['Paused', 'plain'], setup: ['Finish setup', 'warning'], needs_attention: ['Needs attention', 'warning'], stopped: ['Stopped', 'danger'], removed: ['Removed', 'plain'], past_due: ['Payment failed', 'warning'], cancelled: ['Cancelled', 'plain'], expired: ['Ended', 'plain'], ended: ['Ended', 'plain'],
  queued: ['Waiting to start', 'plain'], running: ['Working', 'blue'], waiting_approval: ['Needs your approval', 'warning'], waiting_device: ['Waiting for your device', 'warning'], succeeded: ['Done', 'success'], failed: ['Didn’t finish', 'danger'], pending: ['Pending', 'warning'], approved: ['Approved', 'success'], declined: ['Declined', 'plain'], edited: ['Edited', 'blue'],
  paid: ['Paid', 'success'], created: ['Not paid', 'plain'], awaiting_payment: ['Waiting for payment', 'warning'], processing: ['Processing', 'blue'], refunded: ['Refunded', 'plain'], partially_refunded: ['Partly refunded', 'plain'], disputed: ['Bank dispute', 'danger'], done: ['Done', 'success'], supplier_review: ['With the supplier', 'warning'], platform_review: ['With Agentut', 'warning'], second_approval: ['Second person', 'warning'],
  draft: ['Draft', 'plain'], auto_check: ['Automatic check', 'blue'], manual_review: ['In review', 'blue'], changes_needed: ['Changes needed', 'warning'], selling: ['On sale', 'success'], sales_stopped: ['Sales stopped', 'plain'], suspended: ['Paused by Agentut', 'danger'], archived: ['Archived', 'plain'], released: ['Live', 'success'], rolled_back: ['Rolled back', 'plain'], blocked: ['Blocked', 'danger'], rejected: ['Rejected', 'danger'],
  open: ['Open', 'warning'], opened: ['Opened', 'warning'], supplier_reply: ['Supplier reply', 'warning'], review: ['Agentut review', 'blue'], resolved: ['Resolved', 'success'], closed: ['Closed', 'plain'], accepted: ['Accepted', 'success'], withdrawn: ['Withdrawn', 'plain'], in_progress: ['In progress', 'blue'], submitted: ['In review', 'blue'], funded: ['Paid, in progress', 'blue'], new: ['New', 'blue'],
  held: ['On hold', 'warning'], in_batch: ['In a batch', 'blue'], sent: ['Sent', 'blue'], verified: ['Verified', 'success'], in_review: ['In review', 'blue'], not_started: ['Not started', 'plain'], action_needed: ['Action needed', 'warning'], published: ['Published', 'success'], scheduled: ['Scheduled', 'blue'], waiting_person: ['Waiting for a person', 'warning'], disconnected: ['Disconnected', 'warning'], revoked: ['Revoked', 'plain'], invited: ['Invited', 'plain'], disabled: ['Turned off', 'plain'], operational: ['Works', 'success'], degraded: ['Slow', 'warning'], partial: ['Partly down', 'warning'], major: ['Down', 'danger'], maintenance: ['Planned work', 'blue'], low: ['Low', 'success'], medium: ['Medium', 'warning'], high: ['High', 'danger'], critical: ['Critical', 'danger'],
};
export const statusName = (s: string) => STATUS[s]?.[0] ?? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const Status = ({ of, label }: { of: string; label?: string }) => <Tag tone={STATUS[of]?.[1] ?? 'plain'}>{label ?? statusName(of)}</Tag>;
export const Risk = ({ level }: { level: string }) => <Tag tone={level === 'low' ? 'success' : level === 'medium' ? 'warning' : 'danger'} icon="shield">{statusName(level)} risk</Tag>;
export function Avatar({ name, src, size = 40, square }: { name: string; src?: string | null; size?: number; square?: boolean }) {
  const tones = ['bg-tag-blue-bg text-tag-blue', 'bg-tag-pink-bg text-tag-pink', 'bg-success-bg text-success', 'bg-warning-bg text-warning']; const n = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 4; const shape = square ? 'rounded-ctl' : 'rounded-full';
  return src ? <img src={src} alt="" width={size} height={size} className={cn('shrink-0 object-cover', shape)} style={{ width: size, height: size }} /> : <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center font-semibold', shape, tones[n])} style={{ width: size, height: size, fontSize: Math.max(12, size * 0.38) }}>{name.trim().charAt(0).toUpperCase()}</span>;
}
export function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return <Button look="quiet" size="sm" icon={ok ? 'check' : 'copy'} onClick={() => { void navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 2000); }}>{ok ? 'Copied' : label}</Button>;
}
