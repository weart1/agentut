import { Suspense } from 'react';
import { DeviceSignIn } from '@/components/device';

export const metadata = { title: 'Sign in to the app', robots: { index: false } };
export default function Page() { return <Suspense><DeviceSignIn /></Suspense>; }
