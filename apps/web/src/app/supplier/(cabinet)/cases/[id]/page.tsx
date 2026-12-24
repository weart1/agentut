import { SupplierCase } from '@/components/supplier-care';

export const metadata = { title: 'Dispute' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <SupplierCase id={(await params).id} />; }
