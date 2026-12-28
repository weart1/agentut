import { Icon, Note } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { notFound } from 'next/navigation';
import { BundleCard, CompareProvider } from '@/components/agents';
import { Catalog } from '@/components/catalog';
import { load } from '@/lib/server';

type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string>> };
const find = async (slug: string) => (await load('/v1/categories')).data?.items.find((c: any) => c.slug === slug);
export async function generateMetadata({ params }: P) { const c = await find((await params).slug); return c ? { title: `${c.name}: AI agents`, description: `AI agents for ${c.name.toLowerCase()}: ${c.tasks.join(', ').toLowerCase()}.` } : {}; }
const faq = (c: any): [string, string][] => [
  [`What can agents for ${c.name.toLowerCase()} do?`, `They help with tasks such as: ${c.tasks.join(', ').toLowerCase()}. The page of each agent lists examples and what it can’t do.`],
  ['Can an agent act without asking me?', 'It reads what you allowed. Messages to new people, payments, deletions and bulk changes always wait for your approval.'],
  ['Which services does it need?', c.connections.length ? `Usually: ${c.connections.map((x: string) => ({ mail: 'email', shop: 'your online store', crm: 'your CRM', calendar: 'your calendar', files: 'your files', chat: 'your messenger', sheets: 'spreadsheets', helpdesk: 'your help desk', accounting: 'your accounting', payments: 'payments', web: 'the web', social: 'social networks' }[x] ?? x)).join(', ')}. You see the full list before you pay.` : 'Many of them work without any connection. You see the full list before you pay.'],
  ['What if the agent doesn’t suit me?', 'Cancel at any time. You can ask for a refund in the first days, and a task that failed because of the agent is not charged.'],
  ['Who sees my data?', 'Only the agents you chose. Suppliers see the number of runs and errors, not the content of your tasks, unless you share it in a message.'],
  ...(c.sensitive ? [['Are there special rules here?', c.rule ?? 'Yes. This area works with sensitive data, so agents here pass an extended check.'] as [string, string]] : []),
];
export default async function Page({ params, searchParams }: P) {
  const { slug } = await params; const sp = await searchParams; const c = await find(slug); if (!c) notFound(); const s = new URLSearchParams(Object.entries(sp).filter(([, v]) => typeof v === 'string' && v)); const p = new URLSearchParams(s); p.set('category', slug); const q: Record<string, string> = {}; for (const [k, v] of s) q[k] = v;
  const [{ data }, sets] = await Promise.all([load(`/v1/agents?${p}`), load(`/v1/bundles?category=${slug}`)]);
  return (
    <div className="wrap flex flex-col gap-10"><nav aria-label="Breadcrumbs" className="-mb-6 text-sm text-muted"><Link href="/categories" className="hover:text-ink">Categories</Link> / {c.name}</nav>
      <header className="flex flex-col gap-4 rounded-hero bg-accent p-6 sm:flex-row sm:items-center sm:p-8"><span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-page text-brand"><Icon name={c.icon} size={32} /></span><div><p className="text-title font-bold">{c.name}</p><ul className="mt-2 flex flex-wrap gap-2">{c.tasks.map((t: string) => <li key={t}><Link href={`/search?category=${slug}&q=${encodeURIComponent(t)}`} className="inline-flex h-9 items-center rounded-full bg-page px-4 text-sm hover:text-brand">{t}</Link></li>)}</ul></div></header>
      {c.rule && <Note tone="warning" title="A rule of this category">{c.rule}</Note>}
      {sets.data?.items.length > 0 && <section aria-labelledby="sets"><h2 id="sets" className="mb-4 text-block font-bold">Ready sets</h2><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{sets.data.items.map((b: any) => <BundleCard key={b.slug} b={b} />)}</div></section>}
      <CompareProvider><Catalog first={data ?? undefined} initial={`/v1/agents?${p}`} fixed={{ category: slug }} title={`Agents for ${c.name.toLowerCase()}`} /></CompareProvider>
      <section aria-labelledby="faq" className="max-w-3xl"><h2 id="faq" className="mb-4 text-block font-bold">Questions and answers</h2>{faq(c).map(([a, b]) => <details key={a} className="group border-b py-1"><summary className="flex min-h-11 items-center justify-between gap-4 font-medium">{a}<Icon name="down" size={20} className="transition-transform group-open:rotate-180" /></summary><p className="pb-4 text-sm text-muted">{b}</p></details>)}</section>
    </div>
  );
}
