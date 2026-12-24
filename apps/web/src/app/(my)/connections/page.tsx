import { Connections } from '@/components/control';

export const metadata = { title: 'Connections' };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { return <Connections back={await searchParams} />; }
