'use client';
import { fmtDate } from '@agentut/shared';
import { Button, cn, Load, Markdown, Panel, Select, slug, useApi } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { useState } from 'react';

/** Lines that were added or removed between two versions. */
export function diff(a: string, b: string) { const x = a.split('\n'), y = b.split('\n'); const t = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0)); for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]); const out: { k: ' ' | '+' | '-'; s: string }[] = []; let i = 0, j = 0; while (i < x.length || j < y.length) { if (i < x.length && j < y.length && x[i] === y[j]) { out.push({ k: ' ', s: x[i] }); i++; j++; } else if (j < y.length && (i >= x.length || t[i][j + 1] >= t[i + 1][j])) out.push({ k: '+', s: y[j++] }); else out.push({ k: '-', s: x[i++] }); } return out; }
export function Legal({ doc, list }: { doc: any; list: any[] }) {
  const [old, setOld] = useState(''); const other = useApi(old ? `/v1/documents/${doc.slug}?version=${encodeURIComponent(old)}` : null); const heads = [...doc.body.matchAll(/^##\s+(.+)$/gm)].map((m: RegExpMatchArray) => m[1]);
  return (
    <div className="wrap grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)_14rem]">
      <nav aria-label="Documents" className="max-lg:hidden print:hidden"><ul className="sticky top-24 flex flex-col gap-0.5">{list.map((d) => <li key={d.slug}><Link href={`/legal/${d.slug}`} aria-current={d.slug === doc.slug ? 'page' : undefined} className={cn('flex min-h-10 items-center rounded-ctl px-3 text-sm', d.slug === doc.slug ? 'bg-accent font-semibold text-violet' : 'hover:bg-panel')}>{d.title}</Link></li>)}</ul></nav>
      <article className="min-w-0"><Link href="/legal" className="mb-3 inline-flex min-h-6 items-center text-sm text-muted lg:hidden">All documents</Link><h1 className="text-title font-bold">{doc.title}</h1><p className="mt-1 text-sm text-muted">Version {doc.version}, in force since {fmtDate(doc.effective_at, 'UTC')}</p>
        <Panel className="my-6"><h2 className="mb-2 font-semibold">In short</h2><ul className="flex list-disc flex-col gap-1 pl-5 text-sm">{doc.summary.map((s: string) => <li key={s}>{s}</li>)}</ul></Panel>
        <div className="mb-6 flex flex-wrap items-end gap-3 print:hidden"><Button look="quiet" size="md" icon="download" onClick={() => print()}>Save as PDF</Button>{doc.versions.length > 1 && <Select wrap="w-64" label="Compare with version" value={old} onChange={(e) => setOld(e.target.value)} options={[{ value: '', label: 'Don’t compare' }, ...doc.versions.filter((v: any) => v.version !== doc.version).map((v: any) => ({ value: v.version, label: `${v.version}, ${fmtDate(v.effective_at, 'UTC')}` }))]} />}</div>
        {old ? <Load q={other}>{(o: any) => <div className="text-sm">{diff(o.body, doc.body).map((l, i) => <p key={i} className={cn('min-h-5 whitespace-pre-wrap px-2', l.k === '+' && 'bg-success-bg text-success', l.k === '-' && 'bg-warning-bg text-warning line-through')}>{l.k === '+' && <span className="sr-only">Added: </span>}{l.k === '-' && <span className="sr-only">Removed: </span>}{l.s}</p>)}</div>}</Load> : <Markdown text={doc.body} plainLinks />}
        <p className="mt-10 border-t pt-4 text-sm text-muted">Digital Demons LLC, Wyoming, USA. {doc.versions.length > 1 ? `${doc.versions.length} versions are kept here.` : 'This is the first version.'}</p></article>
      {heads.length > 2 && <nav aria-label="Contents" className="max-lg:hidden print:hidden"><div className="sticky top-24"><p className="mb-2 text-xs font-medium text-muted">On this page</p><ul className="flex flex-col gap-1.5 text-sm">{heads.map((h) => <li key={h}><a href={`#${slug(h)}`} className="inline-block min-h-6 hover:text-brand">{h}</a></li>)}</ul></div></nav>}
    </div>
  );
}
