import { Clip } from '@/components/clip';
import { Markdown, slug as id } from '@agentut/ui';
import type { Metadata } from 'next';
import { Link } from '@agentut/ui';
import { notFound } from 'next/navigation';
import api from '../../../../../../../docs/api/openapi.json';
import { DOCS } from '@/content/docs';

type P = { params: Promise<{ slug: string }> };
export const generateStaticParams = () => DOCS.map(({ slug }) => ({ slug }));
export async function generateMetadata({ params }: P): Promise<Metadata> { const { slug } = await params; const d = DOCS.find((x) => x.slug === slug); return d ? { title: `${d.title}, developer docs`, description: d.about, alternates: { canonical: `/docs/${d.slug}` } } : {}; }
/** The list of methods is made from the description that the API itself produces. */
function Methods() {
  const groups = new Map<string, { m: string; path: string; text: string; open: boolean }[]>(); for (const [path, all] of Object.entries(api.paths as Record<string, Record<string, any>>)) for (const [m, x] of Object.entries(all)) { const g = x.tags?.[0] ?? 'Other'; groups.set(g, [...(groups.get(g) ?? []), { m: m.toUpperCase(), path, text: x.summary, open: (x.security ?? []).some((s: object) => !Object.keys(s).length) }]); }
  return <div className="flex flex-col gap-6"><Markdown text={'The address is `https://api.agentut.com`. Send `Authorization: Bearer <key>`: a key of a supplier from **Team and keys** or an access token of a person.\n\n- Amounts are whole US cents.\n- Lists return `items` and `next_cursor`.\n- Send `Idempotency-Key` with everything that creates or pays. The same key never does it twice.\n- An error is `{ "error": { "code", "message", "request_id", "details" } }`. The code doesn’t change, the text can.\n- Error 429 means too often: wait for the number of seconds in `Retry-After`.'} />
    {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([g, list]) => <section key={g}><h2 id={id(g)} className="mb-2 text-block font-bold">{g}</h2><ul className="divide-y rounded-card border">{list.map((x) => <li key={x.m + x.path} className="grid gap-x-4 px-4 py-3 text-sm lg:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)]"><b className="num text-brand">{x.m}</b><code className="break-all">{x.path}</code><span className="text-muted">{x.text}{x.open ? '. Open to everyone' : ''}</span></li>)}</ul></section>)}</div>;
}
export default async function Page({ params }: P) {
  const { slug } = await params; const n = DOCS.findIndex((x) => x.slug === slug); const d = DOCS[n]; if (!d) notFound(); const heads = [...d.body.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!); const next = DOCS[n + 1];
  return <div className="wrap grid gap-8 lg:grid-cols-[14rem_minmax(0,1fr)]"><nav aria-label="Developer docs"><details className="rounded-ctl bg-panel lg:hidden"><summary className="flex min-h-12 cursor-pointer items-center px-4 font-medium">{d.title}</summary><Links now={slug} /></details><div className="sticky top-24 max-lg:hidden"><Links now={slug} /></div></nav>
    <article className="min-w-0 max-w-3xl"><h1 className="text-title font-bold">{d.title}</h1><p className="mb-6 mt-1 text-muted">{d.about}</p>{heads.length > 3 && <ul className="mb-6 flex flex-wrap gap-x-4 gap-y-1 text-sm">{heads.map((h) => <li key={h}><a href={`#${id(h)}`} className="inline-block min-h-6 text-brand hover:underline">{h}</a></li>)}</ul>}{d.clip && <Clip id={d.clip} narrow className="mb-8" />}{slug === 'api' ? <Methods /> : <Markdown text={d.body} />}{next && <p className="mt-10 border-t pt-4">Next: <Link href={`/docs/${next.slug}`} className="font-medium text-brand hover:underline">{next.title}</Link></p>}</article></div>;
}
const Links = ({ now }: { now: string }) => <ul className="flex flex-col gap-0.5">{DOCS.map((d) => <li key={d.slug}><Link href={`/docs/${d.slug}`} aria-current={d.slug === now ? 'page' : undefined} className={`flex min-h-10 items-center rounded-ctl px-3 text-sm ${d.slug === now ? 'bg-accent font-semibold text-violet' : 'hover:bg-panel'}`}>{d.title}</Link></li>)}</ul>;
