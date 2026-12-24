import { AgentAdmin } from '@/components/supplier-agent';

export const metadata = { title: 'Agent' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <AgentAdmin id={(await params).id} />; }
