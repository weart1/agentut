import { Incident } from '@/components/safety';
export const metadata = { title: 'Incident' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Incident id={(await params).id} />; }
