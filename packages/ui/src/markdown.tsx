import { Fragment, type ReactNode } from 'react';

/** Shows simple Markdown as elements. Text of agents and people never becomes HTML, so it can’t run anything here. */
export function Markdown({ text, plainLinks }: { text: string; plainLinks?: boolean }) {
  const lines = text.replace(/\r/g, '').split('\n'); const out: ReactNode[] = []; let i = 0; const span = (s: string) => inline(s, plainLinks);
  while (i < lines.length) {
    const l = lines[i]; const k = i;
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) { const code: string[] = []; i++; while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]); i++; out.push(<pre key={k} tabIndex={0} className="overflow-x-auto rounded-ctl bg-panel p-4 font-mono text-sm"><code>{code.join('\n')}</code></pre>); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l); if (h) { const T = (['h2', 'h2', 'h3', 'h4'] as const)[h[1].length - 1]; out.push(<T key={k} id={slug(h[2])} className={h[1].length < 3 ? 'mt-4 text-block font-bold' : 'mt-2 font-semibold'}>{span(h[2])}</T>); i++; continue; }
    if (/^\|.*\|\s*$/.test(l) && /^\|?[\s:|-]+\|?$/.test(lines[i + 1] ?? '')) { const row = (s: string) => s.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()); const head = row(l); i += 2; const body: string[][] = []; while (i < lines.length && lines[i].trim().startsWith('|')) body.push(row(lines[i++])); out.push(<div key={k} className="overflow-x-auto" tabIndex={0} role="region" aria-label="Table"><table className="w-full text-sm"><thead><tr>{head.map((c, n) => <th key={n} scope="col" className="border-b bg-panel px-3 py-2 text-left font-medium">{span(c)}</th>)}</tr></thead><tbody>{body.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m} className="border-b px-3 py-2 align-top">{span(c)}</td>)}</tr>)}</tbody></table></div>); continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) { const ol = /^\s*\d+\./.test(l); const items: string[] = []; while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, '')); const L = ol ? 'ol' : 'ul'; out.push(<L key={k} className={`${ol ? 'list-decimal' : 'list-disc'} flex flex-col gap-1 pl-5`}>{items.map((x, n) => <li key={n}>{span(x)}</li>)}</L>); continue; }
    if (l.startsWith('>')) { const q: string[] = []; while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, '')); out.push(<blockquote key={k} className="rounded-ctl bg-panel px-4 py-3">{span(q.join(' '))}</blockquote>); continue; }
    const p = [l]; i++; while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\||>|\s*([-*]|\d+\.)\s+)/.test(lines[i])) p.push(lines[i++]);
    out.push(<p key={k}>{p.map((x, n) => <Fragment key={n}>{n > 0 && <br />}{span(x)}</Fragment>)}</p>);
  }
  return <div className="flex min-w-0 flex-col gap-3">{out}</div>;
}
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function inline(s: string, plain?: boolean): ReactNode[] {
  const re = /(\*\*[^*]+\*\*|`[^`]+`|_[^_\s][^_]*_(?=\W|$)|\[[^\]]+\]\([^)\s]+\)|https?:\/\/[^\s<>"')]+)/g; const out: ReactNode[] = []; let at = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > at) out.push(s.slice(at, m.index)); const t = m[0]; const key = m.index; at = m.index + t.length;
    if (t.startsWith('**')) out.push(<strong key={key}>{t.slice(2, -2)}</strong>); else if (t.startsWith('`')) out.push(<code key={key} className="rounded-tick bg-panel px-1 font-mono text-sm">{t.slice(1, -1)}</code>); else if (t.startsWith('_')) out.push(<em key={key}>{t.slice(1, -1)}</em>);
    else { const l = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t); const href = l ? l[2] : t; const ok = /^(https?:\/\/|\/(?!\/)|#|mailto:)/.test(href); out.push(!ok ? (l?.[1] ?? t) : /^https?:/.test(href) ? <a key={key} href={plain ? href : `/leave?to=${encodeURIComponent(href)}`} target="_blank" rel="noopener noreferrer nofollow" className="text-brand underline">{l?.[1] ?? t}</a> : <a key={key} href={href} className="text-brand underline">{l?.[1] ?? t}</a>); }
  }
  if (at < s.length) out.push(s.slice(at)); return out;
}
