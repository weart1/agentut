import { Messages } from '@/components/chat';

export const metadata = { title: 'Messages' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Messages id={(await params).id} />; }
