import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { signedIn } from '@/lib/server';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = { metadataBase: new URL(process.env.WEB_URL ?? 'http://localhost:3000'), title: { default: 'Agentut: AI agents for your tasks', template: '%s | Agentut' }, description: 'Hand off routine work to checked AI agents. See what each agent can access before you pay.', openGraph: { siteName: 'Agentut', type: 'website', locale: 'en_US' } };
export const viewport: Viewport = { themeColor: '#ffffff', width: 'device-width', initialScale: 1 };
export const dynamic = 'force-dynamic';
export default async function Root({ children }: { children: ReactNode }) {
  return <html lang="en"><body className="flex flex-col"><a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-ctl focus:bg-page focus:p-3">Skip to the content</a><Providers signed={await signedIn()}>{children}</Providers></body></html>;
}
