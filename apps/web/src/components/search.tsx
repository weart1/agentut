'use client';
import { cn, Cover, Icon, query, useApi } from '@agentut/ui';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { useEffect, useId, useRef, useState } from 'react';

const RECENT = 'agt_recent';
export const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) ?? '[]'); } catch { return []; } };
export function remember(q: string) { if (q) localStorage.setItem(RECENT, JSON.stringify([q, ...recent().filter((x) => x !== q)].slice(0, 6))); }
type Hit = { key: string; label: string; about?: string; icon?: string; cover?: string; go: string };
/** Search with suggestions after two letters. Works from the keyboard. */
export function Search({ big, placeholder = 'Search agents or tasks' }: { big?: boolean; placeholder?: string }) {
  const router = useRouter(); const params = useSearchParams(); const [q, setQ] = useState(''); const [late, setLate] = useState(''); const [open, setOpen] = useState(false); const [at, setAt] = useState(-1); const id = useId(); const box = useRef<HTMLFormElement>(null); const [old, setOld] = useState<string[]>([]);
  useEffect(() => setQ(params.get('q') ?? ''), [params]); useEffect(() => { const t = setTimeout(() => setLate(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  const { data } = useApi(open && late.length >= 2 ? `/v1/agents/suggest${query({ q: late })}` : null, { keepPreviousData: true });
  const hits: Hit[] = late.length < 2 ? old.map((x) => ({ key: x, label: x, icon: 'history', go: `/search${query({ q: x })}` })) : data ? [...data.agents.map((a: any) => ({ key: a.id ?? a.slug, label: a.name, about: a.supplier ?? a.tagline, icon: a.icon, cover: a.cover, go: `/agents/${a.slug}` })), ...data.tasks.map((t: any) => ({ key: `t${t.text}`, label: t.text, icon: 'search', go: `/search${query({ q: t.text })}` })), ...data.categories.map((c: any) => ({ key: c.slug, label: c.name, about: 'Category', icon: 'apps', go: `/categories/${c.slug}` }))] : [];
  const go = (h?: Hit) => { setOpen(false); if (h) { router.push(h.go); return; } remember(q.trim()); router.push(`/search${query({ q: q.trim() })}`); };
  const key = (e: React.KeyboardEvent) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(hits.length - 1, a + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(-1, a - 1)); } else if (e.key === 'Escape') setOpen(false); else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); go(hits[at]); } };
  return (
    <form ref={box} role="search" className="relative w-full" onSubmit={(e) => { e.preventDefault(); go(); }} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <Icon name="search" size={20} className={cn('pointer-events-none absolute left-4 text-muted', big ? 'top-4' : 'top-3.5')} />
      <input type="search" value={q} aria-label={placeholder} placeholder={placeholder} role="combobox" aria-expanded={open && hits.length > 0} aria-controls={id} aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined} autoComplete="off" maxLength={200} onChange={(e) => { setQ(e.target.value); setOpen(true); setAt(-1); }} onFocus={() => { setOld(recent()); setOpen(true); }} onKeyDown={key} className={cn('w-full rounded-ctl border border-control bg-page pl-12 pr-4 text-base', big ? 'h-14' : 'h-12')} />
      {open && hits.length > 0 && <ul id={id} role="listbox" aria-label="Suggestions" className="absolute inset-x-0 top-full z-40 mt-2 max-h-96 overflow-y-auto rounded-card border bg-page p-2 shadow-pop">{late.length < 2 && <li role="presentation" className="px-3 py-1 text-xs text-muted">Recent searches</li>}{hits.map((h, i) => <li key={h.key} id={`${id}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); go(h); }} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl px-3 text-sm', i === at ? 'bg-panel' : 'hover:bg-panel')}>{h.cover ? <span className="scale-75"><Cover icon={h.icon} tone={h.cover} size="icon" /></span> : <Icon name={h.icon ?? 'search'} size={18} className="text-muted" />}<span className="min-w-0 truncate">{h.label}</span>{h.about && <span className="ml-auto shrink-0 truncate text-xs text-muted">{h.about}</span>}</li>)}</ul>}
    </form>
  );
}
