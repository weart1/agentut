import { SupplierProject } from '@/components/supplier-settings';

export const metadata = { title: 'Project' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <SupplierProject id={(await params).id} />; }
