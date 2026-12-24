import { Setup } from '@/components/setup';

export const metadata = { title: 'Set up an agent', robots: { index: false } };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) { return <Setup id={(await params).id} q={await searchParams} />; }
