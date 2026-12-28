import { WorkConnections } from '@/components/work';

export const metadata = { title: 'Connectors' };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { return <WorkConnections back={await searchParams} />; }
