import { Project } from '@/components/chat';

export const metadata = { title: 'Custom work' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Project id={(await params).id} />; }
