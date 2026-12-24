import type { ReactNode } from 'react';
import { Footer } from '@/components/footer';
import { BottomBar, Header } from '@/components/shell';

export default function Site({ children }: { children: ReactNode }) { return <><Header /><main id="main" className="flex-1 pt-4 sm:pt-6">{children}</main><Footer /><BottomBar /></>; }
