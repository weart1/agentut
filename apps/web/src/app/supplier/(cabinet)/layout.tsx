import type { ReactNode } from 'react';
import { SupplierCabinet } from '@/components/supplier-shell';

export default function Layout({ children }: { children: ReactNode }) { return <SupplierCabinet>{children}</SupplierCabinet>; }
