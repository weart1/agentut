'use client';
import { useAddress } from '@agentut/ui';
import { useRouter as useNext } from 'next/navigation';
import { useMemo } from 'react';

/** The router of the framework. A page on the other host opens with a full load. */
export function useRouter() {
  const r = useNext(); const at = useAddress();
  return useMemo(() => ({ ...r, push: ((to, o) => { const a = at(to); if (a === to) r.push(to, o); else location.assign(a); }) as typeof r.push, replace: ((to, o) => { const a = at(to); if (a === to) r.replace(to, o); else location.replace(a); }) as typeof r.replace }), [r, at]);
}
