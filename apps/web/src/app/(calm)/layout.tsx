import type { ReactNode } from 'react';
import { Logo } from '@/components/shell';

export default function Calm({ children }: { children: ReactNode }) { return <><header className="wrap flex items-center justify-between py-3"><Logo /><a href="/help" className="flex min-h-11 items-center text-sm text-muted hover:text-ink">Help</a></header><main id="main" className="wrap flex-1 pb-16 pt-4">{children}</main></>; }
