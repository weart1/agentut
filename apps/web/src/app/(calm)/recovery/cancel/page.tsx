import { CancelRecovery } from '@/components/sign-in';

export const metadata = { title: 'Stop the recovery', robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) { return <CancelRecovery token={(await searchParams).token ?? ''} />; }
