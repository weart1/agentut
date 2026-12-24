import { Suspense } from 'react';
import { Compare } from '@/components/compare';

export const metadata = { title: 'Compare agents' };
export default function Page() { return <div className="wrap"><Suspense><Compare /></Suspense></div>; }
