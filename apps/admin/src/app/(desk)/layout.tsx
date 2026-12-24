import type { ReactNode } from 'react';
import { Desk } from '@/components/frame';

export default function Layout({ children }: { children: ReactNode }) { return <Desk>{children}</Desk>; }
