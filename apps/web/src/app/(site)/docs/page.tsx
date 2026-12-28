import { Icon } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { DOCS } from '@/content/docs';

export const metadata = { title: 'Developer docs', description: 'How to build, test and sell an agent on Agentut: quick start, manifest, SDK, webhooks and API.' };
export default function Page() {
  return <div className="wrap flex flex-col gap-8"><header><h1 className="text-title font-bold">Developer docs</h1><p className="mt-2 max-w-2xl">Build an agent with or without code, test it against attacks and send it to the checks.</p></header>
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{DOCS.map((d) => <li key={d.slug}><Link href={`/docs/${d.slug}`} className="flex h-full items-start gap-4 rounded-card border p-5 hover:border-ink"><Icon name={d.icon} size={28} className="text-brand" /><span><b className="block text-block">{d.title}</b><span className="text-sm text-muted">{d.about}</span></span></Link></li>)}</ul></div>;
}
