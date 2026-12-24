import { Checkout, type Buy } from '@/components/checkout';

export const metadata = { title: 'Checkout', robots: { index: false } };
export default async function Page({ searchParams }: { searchParams: Promise<Buy> }) { return <Checkout q={await searchParams} />; }
