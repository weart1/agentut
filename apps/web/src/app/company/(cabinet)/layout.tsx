import type { ReactNode } from 'react';
import { CompanyCabinet } from '@/components/company-shell';

export default function Layout({ children }: { children: ReactNode }) { return <CompanyCabinet>{children}</CompanyCabinet>; }
