import type { ReactNode } from 'react';
import { BottomBar, Header } from '@/components/shell';

export const metadata = { robots: { index: false } };
export default function Layout({ children }: { children: ReactNode }) { return <><Header />{children}<BottomBar /></>; }
