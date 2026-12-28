'use client';
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, cn, IconButton } from './base';
import { Icon } from './icon';

type DialogProps = { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; side?: boolean };
/**
 * A window above the page. The browser keeps the focus inside and closes it with Escape.
 * It lives at the end of the page, not where it is written: a form in a window must never sit inside another form.
 */
export function Dialog(p: DialogProps) { return p.open ? createPortal(<Window {...p} />, document.body) : null; }
function Window({ onClose, title, children, wide, side }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null); const id = useId();
  useLayoutEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []); // closing gives the focus back
  return (
    <dialog ref={ref} aria-labelledby={id} onSubmit={(e) => e.stopPropagation()} onClose={() => { if (ref.current) onClose(); }} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }} className={cn('max-h-[100dvh] w-full bg-page p-0 shadow-pop', side ? 'ml-auto mr-0 h-dvh max-w-md' : cn('max-w-[calc(100vw-1.5rem)] rounded-card', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'))}>
      <div className="flex max-h-[inherit] flex-col"><div className="flex items-center justify-between gap-4 px-6 pt-5"><h2 id={id} className="text-block font-bold">{title}</h2><IconButton icon="close" label="Close" onClick={onClose} className="-mr-2" /></div><div className="overflow-y-auto px-6 pb-6 pt-3">{children}</div></div>
    </dialog>
  );
}

type Toast = { id: number; text: string; about?: string; tone?: 'ok' | 'error'; action?: { label: string; run: () => void } };
type ConfirmAsk = { title: string; text?: ReactNode; yes: string; danger?: boolean; typed?: string };
const Ctx = createContext<{ toast: (t: Omit<Toast, 'id'>) => void; confirm: (c: ConfirmAsk) => Promise<boolean> }>({ toast: () => {}, confirm: async () => false });
export const useToast = () => useContext(Ctx).toast;
/** Asks before something that can’t be taken back, and says what will happen. */
export const useConfirm = () => useContext(Ctx).confirm;
export function OverlayProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]); const next = useRef(1); const [ask, setAsk] = useState<(ConfirmAsk & { done: (v: boolean) => void }) | null>(null); const [typed, setTyped] = useState('');
  const drop = useCallback((id: number) => setList((l) => l.filter((t) => t.id !== id)), []);
  const toast = useCallback((t: Omit<Toast, 'id'>) => { const id = next.current++; setList((l) => [...l.slice(-2), { ...t, id }]); if (t.tone !== 'error') setTimeout(() => drop(id), 6000); }, [drop]);
  const confirm = useCallback((c: ConfirmAsk) => new Promise<boolean>((done) => { setTyped(''); setAsk({ ...c, done }); }), []);
  const end = (v: boolean) => { ask?.done(v); setAsk(null); };
  return (
    <Ctx.Provider value={{ toast, confirm }}>{children}
      <Dialog open={!!ask} onClose={() => end(false)} title={ask?.title ?? ''}>{ask && <div className="flex flex-col gap-5">{ask.text && <div className="text-sm text-muted">{ask.text}</div>}{ask.typed && <label className="flex flex-col gap-1.5 text-sm">Type “{ask.typed}” to continue<input value={typed} onChange={(e) => setTyped(e.target.value)} className="h-12 rounded-ctl border border-control px-4 text-base" /></label>}<div className="flex flex-col gap-2 sm:flex-row sm:justify-end"><Button look="quiet" onClick={() => end(false)}>Cancel</Button><Button look={ask.danger ? 'danger' : 'main'} disabled={!!ask.typed && typed !== ask.typed} onClick={() => end(true)}>{ask.yes}</Button></div></div>}</Dialog>
      <div aria-live="polite" className="toasts pointer-events-none fixed inset-x-3 top-3 z-50 flex flex-col gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:top-auto sm:w-96">
        {list.map((t) => <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex items-start gap-3 rounded-card border bg-page p-4 shadow-pop"><Icon name={t.tone === 'error' ? 'error' : 'ok'} size={20} className={t.tone === 'error' ? 'text-danger' : 'text-success'} /><div className="min-w-0 flex-1 text-sm"><p>{t.text}</p>{t.about && <p className="text-xs text-muted">{t.about}</p>}{t.action && <button type="button" onClick={() => { t.action!.run(); drop(t.id); }} className="mt-1 font-medium text-brand">{t.action.label}</button>}</div><button type="button" aria-label="Dismiss" onClick={() => drop(t.id)} className="text-muted"><Icon name="close" size={16} /></button></div>)}
      </div>
    </Ctx.Provider>
  );
}

/** A small list that opens from a button. */
export function Menu({ label, icon = 'more', items, button, align = 'right', up }: { label: string; icon?: string; align?: 'left' | 'right'; /** Opens above the button. */ up?: boolean; button?: ReactNode; items: ({ label: string; icon?: string; danger?: boolean; href?: string; run?: () => void; disabled?: boolean } | false | null | undefined)[] }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null); const list = items.filter(Boolean) as Exclude<(typeof items)[number], false | null | undefined>[];
  useEffect(() => { if (!open) return; const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener('mousedown', out); (box.current?.querySelector('[role=menuitem]') as HTMLElement)?.focus(); return () => document.removeEventListener('mousedown', out); }, [open]);
  const move = (e: React.KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); (box.current?.querySelector('button') as HTMLElement)?.focus(); } const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!d) return; e.preventDefault(); const all = [...(box.current?.querySelectorAll('[role=menuitem]') ?? [])] as HTMLElement[]; all[(all.indexOf(document.activeElement as HTMLElement) + d + all.length) % all.length]?.focus(); };
  const row = (danger?: boolean) => cn('flex min-h-11 w-full items-center gap-3 rounded-ctl px-3 text-left text-sm hover:bg-panel disabled:opacity-50', danger && 'text-danger');
  return (
    <div ref={box} className="relative" onKeyDown={move}>
      {button ? <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-ctl"><span className="sr-only">{label}: </span>{button}</button> : <IconButton icon={icon} label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} />}
      {open && <div role="menu" aria-label={label} className={cn('absolute z-40 w-60 rounded-card border bg-page p-2 shadow-pop', up ? 'bottom-full mb-2' : 'mt-2', align === 'right' ? 'right-0' : 'left-0')}>{list.map((i) => (i.href ? <a key={i.label} role="menuitem" href={i.href} className={row(i.danger)}>{i.icon && <Icon name={i.icon} size={18} />}{i.label}</a> : <button key={i.label} role="menuitem" type="button" disabled={i.disabled} onClick={() => { setOpen(false); i.run?.(); }} className={row(i.danger)}>{i.icon && <Icon name={i.icon} size={18} />}{i.label}</button>))}</div>}
    </div>
  );
}
