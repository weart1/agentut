import { Suspense } from 'react';
import { LetIn } from '@/components/programs';

export const metadata = { title: 'Connect a program', robots: { index: false } };
export default function Page() { return <Suspense><LetIn /></Suspense>; }
