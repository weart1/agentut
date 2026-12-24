import { RunPage } from '@/components/my-agents';

export const metadata = { title: 'Task' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <RunPage id={(await params).id} />; }
