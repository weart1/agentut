'use client';
import { ApiProvider, HostContext, type Hosts, Offline, OverlayProvider } from '@agentut/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { LiveProvider } from '@/lib/live';
import { SignedProvider } from '@/lib/me';
import { CookieChoice } from './cookies';

export function Providers({ signed: first, hosts, children }: { signed: boolean; hosts: Hosts | null; children: ReactNode }) {
  const [signed, setSigned] = useState(first); useEffect(() => setSigned(first), [first]);
  const { site, work, here } = hosts ?? {}; const at = useMemo(() => (site && work && here ? { site, work, here } : null), [site, work, here]);
  return <HostContext.Provider value={at}><OverlayProvider><ApiProvider><SignedProvider signed={signed}><LiveProvider><Offline />{children}<CookieChoice /></LiveProvider></SignedProvider></ApiProvider></OverlayProvider></HostContext.Provider>;
}
