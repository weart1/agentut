import { AgentSettings } from '@/components/control';

export const metadata = { title: 'Agent settings' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <AgentSettings id={(await params).id} />; }
