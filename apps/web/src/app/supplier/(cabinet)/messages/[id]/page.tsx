import { SupplierMessages } from '@/components/supplier-settings';

export const metadata = { title: 'Conversation' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <SupplierMessages id={(await params).id} />; }
