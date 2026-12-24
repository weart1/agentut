import { ApiProvider, Offline, OverlayProvider } from '@agentut/ui';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { FormProvider } from '@/components/frame';
import './globals.css';

export const metadata: Metadata = { title: { default: 'Agentut console', template: '%s | Agentut console' }, robots: { index: false, follow: false } };
export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1 };
export const dynamic = 'force-dynamic';
export default function Root({ children }: { children: ReactNode }) {
  return <html lang="en"><body><a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-ctl focus:bg-page focus:p-3">Skip to the content</a><OverlayProvider><ApiProvider audience="staff"><FormProvider><Offline />{children}</FormProvider></ApiProvider></OverlayProvider></body></html>;
}
