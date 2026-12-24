import { ErrorBox } from '@agentut/ui';
import type { Metadata } from 'next';
import { AgentPage } from '@/components/agent-page';
import { CompareProvider } from '@/components/agents';
import { load, must } from '@/lib/server';

type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const { data: a } = await load(`/v1/agents/${encodeURIComponent((await params).slug)}`); return a ? { title: `${a.name}: ${a.tagline}`, description: a.description.slice(0, 155), alternates: { canonical: `/agents/${a.slug}` } } : { title: 'Agent' }; }
export default async function Page({ params }: P) {
  const a = await must(`/v1/agents/${encodeURIComponent((await params).slug)}`); if (!a) return <ErrorBox />;
  const ld = { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: a.name, description: a.tagline, applicationCategory: a.category_name, operatingSystem: 'Web', ...(a.price.cents !== null ? { offers: { '@type': 'Offer', price: (a.price.cents / 100).toFixed(2), priceCurrency: 'USD' } } : {}), ...(a.rating ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: a.rating, reviewCount: a.reviews_count } } : {}) };
  return <CompareProvider><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} /><AgentPage a={a} /></CompareProvider>;
}
