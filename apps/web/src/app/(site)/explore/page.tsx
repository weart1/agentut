import { CompareProvider } from '@/components/agents';
import { Catalog } from '@/components/catalog';
import { load } from '@/lib/server';

export async function generateMetadata({ searchParams }: { searchParams: Promise<Record<string, string>> }) { const { q } = await searchParams; return { title: q ? `${q.slice(0, 60)}: agents` : 'Explore AI agents', description: 'Checked AI agents for home and business with clear prices and access.', ...(q ? { robots: { index: false } } : {}) }; }
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams; const s = new URLSearchParams(Object.entries(sp).filter(([, v]) => typeof v === 'string' && v)).toString(); const path = `/v1/agents${s ? `?${s}` : ''}`; const { data } = await load(path);
  return <div className="wrap"><CompareProvider><Catalog first={data ?? undefined} initial={path} title={sp.q ? `Results for “${sp.q}”` : 'Explore agents'} /></CompareProvider></div>;
}
