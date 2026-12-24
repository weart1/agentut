import { ReviewCard } from '@/components/review';
export const metadata = { title: 'Agent check' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <ReviewCard id={(await params).id} />; }
