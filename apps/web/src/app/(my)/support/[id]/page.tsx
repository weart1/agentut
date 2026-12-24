import { Case } from '@/components/chat';

export const metadata = { title: 'Request' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Case id={(await params).id} />; }
