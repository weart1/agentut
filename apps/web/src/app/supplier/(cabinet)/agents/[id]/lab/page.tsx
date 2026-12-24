import { Lab } from '@/components/lab';

export const metadata = { title: 'Lab' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Lab id={(await params).id} />; }
