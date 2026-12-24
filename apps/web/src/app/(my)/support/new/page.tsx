import { NewCase } from '@/components/chat';

export const metadata = { title: 'New request' };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { return <NewCase q={await searchParams} />; }
