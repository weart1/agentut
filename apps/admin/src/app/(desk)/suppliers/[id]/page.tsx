import { Supplier } from '@/components/market';
export const metadata = { title: 'Supplier' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Supplier id={(await params).id} />; }
