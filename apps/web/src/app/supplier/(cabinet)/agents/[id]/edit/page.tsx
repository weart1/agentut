import { Wizard } from '@/components/wizard';

export const metadata = { title: 'Agent draft' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Wizard id={(await params).id} />; }
