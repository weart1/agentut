import { ErrorBox } from '@agentut/ui';
import { CompareProvider } from '@/components/agents';
import { Home } from '@/components/home';
import { load } from '@/lib/server';

export default async function Page() { const { data } = await load('/v1/storefront'); return data ? <CompareProvider><Home data={data} /></CompareProvider> : <ErrorBox what="The shop is not available right now. Try again in a minute" />; }
