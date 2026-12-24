import { SupplierInvite } from '@/components/invite';

export const metadata = { title: 'Invitation', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ token: string }> }) { return <SupplierInvite token={(await params).token} />; }
