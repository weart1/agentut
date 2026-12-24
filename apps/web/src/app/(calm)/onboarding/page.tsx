import { Onboarding } from '@/components/onboarding';

export const metadata = { title: 'First steps', robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) { return <Onboarding next={(await searchParams).next} />; }
