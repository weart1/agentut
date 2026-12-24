import { MyAgent } from '@/components/my-agents';

export const metadata = { title: 'Agent' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <MyAgent id={(await params).id} />; }
