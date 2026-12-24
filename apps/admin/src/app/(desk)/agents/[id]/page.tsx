import { Agent } from '@/components/safety';
export const metadata = { title: 'Agent' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Agent id={(await params).id} />; }
