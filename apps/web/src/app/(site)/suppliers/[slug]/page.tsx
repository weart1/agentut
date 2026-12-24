import { ErrorBox } from '@agentut/ui';
import { CompareProvider } from '@/components/agents';
import { SupplierPage } from '@/components/supplier-page';
import { load, must } from '@/lib/server';

type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P) { const { data: s } = await load(`/v1/suppliers/${encodeURIComponent((await params).slug)}`); return s ? { title: `${s.name}: supplier of AI agents`, description: s.about?.slice(0, 155) } : {}; }
export default async function Page({ params }: P) { const s = await must(`/v1/suppliers/${encodeURIComponent((await params).slug)}`); return s ? <CompareProvider><SupplierPage s={s} /></CompareProvider> : <ErrorBox />; }
