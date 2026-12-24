'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Chip, cn } from './base';

export type Series = { key: string; name: string; color?: 's1' | 's2' | 's3' | 's4' };
type Row = { x: string; [key: string]: string | number | null };
const FILL = { s1: 'var(--color-s1)', s2: 'var(--color-s2)', s3: 'var(--color-s3)', s4: 'var(--color-s4)' }; const ORDER = ['s1', 's2', 's3', 's4'] as const;
function nice(max: number) { if (max <= 0) return { top: 4, step: 1 }; const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw)); const step = Math.max(([1, 2, 2.5, 5, 10].find((m) => m * p >= raw) ?? 10) * p, 1); return { top: Math.ceil(max / step) * step, step }; }
const compact = (n: number) => (Math.abs(n) >= 10_000 ? new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : n.toLocaleString('en-US'));

/** Change over time: thin columns for amounts of a period, lines for several series. The same numbers are in a table. */
export function Chart({ rows, series, kind = 'line', format = compact, title, height = 220 }: { rows: Row[]; series: Series[]; kind?: 'line' | 'columns'; format?: (n: number) => string; title: string; height?: number }) {
  const box = useRef<HTMLDivElement>(null); const [w, setW] = useState(640); const [at, setAt] = useState<number | null>(null); const [table, setTable] = useState(false); const id = useId();
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width))); o.observe(el); return () => o.disconnect(); }, [table]);
  const S = series.map((s, i) => ({ ...s, color: s.color ?? ORDER[i % 4] })); const num = (r: Row, k: string) => (r[k] === null || r[k] === undefined ? null : Number(r[k]));
  const { top, step } = nice(Math.max(0, ...rows.flatMap((r) => S.map((s) => num(r, s.key) ?? 0)))); const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const left = Math.max(...ticks.map((t) => format(t).length)) * 7 + 12; const B = 26; const T = 10; const R = 12; const pw = w - left - R; const ph = height - T - B; const n = rows.length; const band = pw / Math.max(1, n);
  const x = (i: number) => (kind === 'columns' ? left + band * (i + 0.5) : left + (n < 2 ? pw / 2 : (pw * i) / (n - 1))); const y = (v: number) => T + ph - (v / top) * ph;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / 84)))); const bar = Math.min(24, Math.max(2, (band - 2) / S.length - 2));
  const find = (px: number) => Math.min(n - 1, Math.max(0, kind === 'columns' ? Math.floor((px - left) / band) : Math.round(((px - left) / pw) * (n - 1)))); const r = at === null ? null : rows[at];
  const key = (e: React.KeyboardEvent) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); setAt((a) => Math.min(n - 1, Math.max(0, (a ?? (d > 0 ? -1 : n)) + d))); } if (e.key === 'Escape') setAt(null); };
  if (!n) return <p className="py-10 text-center text-sm text-muted">There is no data for this period yet</p>;
  return (
    <figure aria-labelledby={id}>
      <figcaption className="mb-3 flex flex-wrap items-center justify-between gap-2"><span id={id} className="text-sm font-medium">{title}</span><span className="flex flex-wrap items-center gap-4">{S.length > 1 && S.map((s) => <span key={s.key} className="flex items-center gap-1.5 text-xs text-muted"><i className={kind === 'line' ? 'h-0.5 w-4 rounded-full' : 'size-2.5 rounded-tick'} style={{ background: FILL[s.color] }} />{s.name}</span>)}<Chip on={table} onClick={() => setTable(!table)} className="h-7 px-3 text-xs">Table</Chip></span></figcaption>
      {table ? <div className="max-h-72 overflow-auto rounded-ctl border"><table className="w-full text-sm"><thead><tr><th scope="col" className="sticky top-0 bg-panel px-3 py-2 text-left font-medium">Date</th>{S.map((s) => <th key={s.key} scope="col" className="sticky top-0 bg-panel px-3 py-2 text-right font-medium">{s.name}</th>)}</tr></thead><tbody>{rows.map((q) => <tr key={q.x} className="border-t"><td className="px-3 py-1.5">{q.x}</td>{S.map((s) => <td key={s.key} className="num px-3 py-1.5 text-right">{num(q, s.key) === null ? '' : format(num(q, s.key)!)}</td>)}</tr>)}</tbody></table></div> : (
        <div ref={box} className="relative" tabIndex={0} role="group" aria-label={`${title}. Use the arrow keys to read the values`} onKeyDown={key} onBlur={() => setAt(null)} onPointerMove={(e) => setAt(find(e.clientX - e.currentTarget.getBoundingClientRect().left))} onPointerLeave={() => setAt(null)}>
          <svg width={w} height={height} className="block max-w-full" aria-hidden>
            {ticks.map((t) => <g key={t}><line x1={left} x2={w - R} y1={y(t)} y2={y(t)} stroke="var(--color-line)" /><text x={left - 8} y={y(t) + 4} textAnchor="end" className="num fill-muted text-xs">{format(t)}</text></g>)}
            {rows.map((q, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 6} textAnchor={kind === 'line' && i === 0 ? 'start' : 'middle'} className="fill-muted text-xs">{q.x.replace(/, \d{4}$/, '')}</text>)}
            {kind === 'columns' ? rows.map((q, i) => S.map((s, j) => { const v = num(q, s.key); if (!v) return null; const h = Math.max(1, T + ph - y(v)); const bx = x(i) - (S.length * (bar + 2) - 2) / 2 + j * (bar + 2); const c = Math.min(4, bar / 2, h); return <path key={s.key + i} d={`M${bx},${T + ph} v${-(h - c)} q0,${-c} ${c},${-c} h${bar - 2 * c} q${c},0 ${c},${c} v${h - c} z`} fill={FILL[s.color]} opacity={at === null || at === i ? 1 : 0.45} />; })) : <>
              {S.map((s) => { const pts = rows.map((q, i) => [x(i), num(q, s.key)] as const).filter((p) => p[1] !== null).map(([a, v]) => `${a},${y(v!)}`); return <g key={s.key}>{S.length === 1 && pts.length > 1 && <path d={`M${pts[0].split(',')[0]},${T + ph} L${pts.join(' L')} L${pts.at(-1)!.split(',')[0]},${T + ph} Z`} fill={FILL[s.color]} opacity={0.1} />}<polyline points={pts.join(' ')} fill="none" stroke={FILL[s.color]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" /></g>; })}
              {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={T + ph} stroke="var(--color-control)" />}
              {S.map((s) => { const i = at ?? n - 1; const v = num(rows[i], s.key); return v === null ? null : <circle key={s.key} cx={x(i)} cy={y(v)} r={4.5} fill={FILL[s.color]} stroke="var(--color-page)" strokeWidth={2} />; })}</>}
          </svg>
          {r && at !== null && <div role="status" className="pointer-events-none absolute top-0 z-10 min-w-32 rounded-ctl border bg-page px-3 py-2 text-sm shadow-pop" style={x(at) > w / 2 ? { right: w - x(at) + 12 } : { left: x(at) + 12 }}><p className="text-xs text-muted">{r.x}</p>{S.map((s) => <p key={s.key} className="flex items-center gap-2 whitespace-nowrap"><i className="h-0.5 w-3 rounded-full" style={{ background: FILL[s.color] }} /><b className="num">{num(r, s.key) === null ? 'No data' : format(num(r, s.key)!)}</b><span className="text-muted">{s.name}</span></p>)}</div>}
        </div>)}
    </figure>
  );
}
/** Compares amounts: the name, a thin bar and one number at its end. */
export function Bars({ rows, format = compact, title, max }: { rows: { name: string; value: number; about?: string }[]; format?: (n: number) => string; title: string; max?: number }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return <figure><figcaption className="mb-3 text-sm font-medium">{title}</figcaption>{rows.length ? <ul className="grid grid-cols-[minmax(0,2fr)_3fr_auto] gap-3">{rows.map((r) => <li key={r.name} title={`${r.name}: ${format(r.value)}${r.about ? `. ${r.about}` : ''}`} className="col-span-3 grid grid-cols-subgrid items-center text-sm"><span className="truncate">{r.name}</span><span className="h-3"><span className={cn('block h-3 rounded-r-tick bg-s1', !r.value && 'w-0')} style={{ width: `${Math.max(r.value ? 1 : 0, (r.value / top) * 100)}%` }} /></span><span className="num text-right font-medium">{format(r.value)}</span></li>)}</ul> : <p className="py-6 text-center text-sm text-muted">There is no data for this period yet</p>}</figure>;
}
