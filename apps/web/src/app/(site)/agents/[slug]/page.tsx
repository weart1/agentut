import { ErrorBox } from '@agentut/ui';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { AgentPage } from '@/components/agent-page';
import { CompareProvider } from '@/components/agents';
import { load, must } from '@/lib/server';

type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { data: a } = await load(`/v1/agents/${encodeURIComponent((await params).slug)}${await cameFrom()}`); return a ? { title: `${a.name}: ${a.tagline}`, description: a.description.slice(0, 155), alternates: { canonical: `/agents/${a.slug}` } } : { title: 'Agent' }; }
/** Where the person came from, for the statistics of the supplier. Only the kind of the page and the search words. */
async function cameFrom() { const h = await headers(); const r = h.get('referer'); if (!r) return '?source=direct'; try { const u = new URL(r); if (u.host !== h.get('host')) return '?source=other%20site'; const kind = u.pathname === '/' ? 'home' : /^\/(search|explore|categories|suppliers|compare)/.exec(u.pathname)?.[1]; const q = u.searchParams.get('q'); return `?source=${({ categories: 'category', suppliers: 'supplier' } as Record<string, string>)[kind ?? ''] ?? kind ?? 'direct'}${q ? `&q=${encodeURIComponent(q.slice(0, 120))}` : ''}`; } catch { return ''; } }
export default async function Page({ params }: P) {
  const a = await must(`/v1/agents/${encodeURIComponent((await params).slug)}${await cameFrom()}`); if (!a) return <ErrorBox />;
  const ld = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: a.name, description: a.tagline, applicationCategory: a.category_name, operatingSystem: 'Web', ...(a.price.cents !== null ? { offers: { '@type': 'Offer', price: (a.price.cents / 100).toFixed(2), priceCurrency: 'USD' } } : {}), ...(a.rating ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: a.rating, reviewCount: a.reviews_count } } : {}) };
  return <CompareProvider><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} /><AgentPage a={a} /></CompareProvider>;
}
