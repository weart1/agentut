import { TestPay } from '@/components/test-pay';

export const metadata = { title: 'Payment', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ session: string }> }) { return <TestPay session={(await params).session} />; }
