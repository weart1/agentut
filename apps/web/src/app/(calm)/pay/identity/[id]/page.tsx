import { TestIdentity } from '@/components/test-pay';

export const metadata = { title: 'Identity check', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <TestIdentity id={(await params).id} />; }
