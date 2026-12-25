import { OpenHere } from '@/components/device';

export const metadata = { title: 'Continue in the browser', robots: { index: false }, referrer: 'no-referrer' as const };
export default async function Page({ searchParams }: { searchParams: Promise<{ ticket?: string }> }) { return <OpenHere ticket={(await searchParams).ticket ?? ''} />; }
