import { CompanyConnections } from '@/components/company-work';

export const metadata = { title: 'Connections' };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { return <CompanyConnections back={await searchParams} />; }
