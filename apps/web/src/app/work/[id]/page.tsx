import { Suspense } from 'react';
import { Work } from '@/components/work';

export default async function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <Suspense><Work key={id} id={id} /></Suspense>; }
