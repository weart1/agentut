import { Order } from '@/components/money';

export const metadata = { title: 'Order' };
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paid?: string }> }) { return <Order id={(await params).id} paid={(await searchParams).paid === '1'} />; }
