import { Company } from '@/components/market';
export const metadata = { title: 'Company' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Company id={(await params).id} />; }
