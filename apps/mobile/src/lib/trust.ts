import { useSyncExternalStore } from 'react';
import { client } from './core';
import { brokenPhone, proveApp } from './device';

/** What the server knows about this phone and the app on it. It decides about payouts, the app only shows it. */
export type Trust = 'genuine' | 'changed' | 'broken' | 'unknown';
let now: Trust = 'unknown'; const watchers = new Set<() => void>(); let going: Promise<Trust> | null = null; const set = (t: Trust) => { if (t !== now) { now = t; watchers.forEach((f) => f()); } return t; };
export const useTrust = () => useSyncExternalStore((f) => { watchers.add(f); return () => void watchers.delete(f); }, () => now, () => now);
export const forgetTrust = () => { now = 'unknown'; };
/** After the sign-in, at the wallet and right before a payout: the server takes only a fresh answer. */
export function checkPhone(): Promise<Trust> {
  return going ??= (async () => {
    const broken = await brokenPhone(); if (broken) set('broken'); // the warning does not wait for the network
    try { const c = await client.post('/v1/auth/device/check'); const proof = c.wanted ? await proveApp(c.challenge, c.project) : {}; return set((await client.post('/v1/auth/device/check/finish', { id: c.id, broken, ...proof })).trust); } catch { return now; }
  })().finally(() => { going = null; });
}
