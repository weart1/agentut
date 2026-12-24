'use client';
import { ApiProvider, Offline, OverlayProvider } from '@agentut/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { LiveProvider } from '@/lib/live';
import { SignedProvider } from '@/lib/me';
import { CookieChoice } from './cookies';

export function Providers({ signed: first, children }: { signed: boolean; children: ReactNode }) {
  const [signed, setSigned] = useState(first); useEffect(() => setSigned(first), [first]);
  return <OverlayProvider><ApiProvider><SignedProvider signed={signed}><LiveProvider><Offline />{children}<CookieChoice /></LiveProvider></SignedProvider></ApiProvider></OverlayProvider>;
}
