import { Order } from '@/components/money';
export const metadata = { title: 'Order' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Order id={(await params).id} />; }
