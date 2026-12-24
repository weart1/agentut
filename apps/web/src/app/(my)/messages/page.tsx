import { Messages } from '@/components/chat';

export const metadata = { title: 'Messages' };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { const { agent, supplier, order, text } = await searchParams; return <Messages start={{ agent, supplier, order, text }} />; }
