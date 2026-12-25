import { AppealCard } from '@/components/money';
export const metadata = { title: 'Appeal' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <AppealCard id={(await params).id} />; }
