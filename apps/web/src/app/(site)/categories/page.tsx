import { ErrorBox, Icon } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { load } from '@/lib/server';

export const metadata = { title: 'Categories' };
export default async function Page() {
  const { data } = await load('/v1/categories'); if (!data) return <ErrorBox />;
  return <div className="wrap flex flex-col gap-10"><h1 className="text-title font-bold">Categories</h1>{([['personal', 'For your day'], ['business', 'For business']] as const).map(([k, t]) => <section key={k} aria-label={t}><h2 className="mb-4 text-block font-bold">{t}</h2><ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{data.items.filter((c: any) => c.kind === k).map((c: any) => <li key={c.slug}><Link href={`/categories/${c.slug}`} className="flex h-full gap-3 rounded-card border p-4 hover:bg-panel"><span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-brand"><Icon name={c.icon} size={22} /></span><span className="min-w-0"><b className="block">{c.name}</b><span className="block text-sm text-muted">{c.tasks.slice(0, 3).join(', ')}</span><span className="num mt-1 block text-xs text-muted">{c.agents} {c.agents === 1 ? 'agent' : 'agents'}</span></span></Link></li>)}</ul></section>)}</div>;
}
