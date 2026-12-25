import { BackToApp } from '@/components/device';

export const metadata = { title: 'Back to the app', robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { return <BackToApp q={await searchParams} />; }
