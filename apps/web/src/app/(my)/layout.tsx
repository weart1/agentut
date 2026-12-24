import type { ReactNode } from 'react';
import { MyCabinet } from '@/components/my-cabinet';
import { BottomBar, Header } from '@/components/shell';

export const metadata = { robots: { index: false } };
export default function My({ children }: { children: ReactNode }) { return <><Header /><MyCabinet>{children}</MyCabinet><BottomBar /></>; }
