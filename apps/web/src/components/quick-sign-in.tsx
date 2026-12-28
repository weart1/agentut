'use client';
import { Button, cn, deviceId, query, useApi } from '@agentut/ui';
import { useState } from 'react';

const WAYS = [['google', 'Google'], ['github', 'GitHub'], ['apple', 'Apple']] as const;
export type Way = (typeof WAYS)[number][0];
export const isWay = (v?: string): v is Way => WAYS.some(([id]) => id === v);
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };
export interface Newcomer { country?: string; referrer?: string }
export const goBy = (way: Way, next: string, who: Newcomer = {}) => location.assign(`/api/v1/auth/oauth/${way}/start${query({ device_id: deviceId(), next, country: who.country, ref: who.referrer, timezone: zone() })}`);
/** One press instead of a code. A way without keys of the platform is hidden; the demo shows it and says what is missing. */
export function QuickSignIn({ next, who, short, className }: { next: string; who?: Newcomer; short?: boolean; className?: string }) {
  const m = useApi('/v1/auth/methods').data; const [off, setOff] = useState<string | null>(null); const [busy, setBusy] = useState<Way | null>(null);
  const list = WAYS.filter(([id]) => m?.[id] || (m?.dev && id !== 'apple')); if (!list.length) return null;
  return <div className={cn('flex flex-col gap-2', className)}><div className={cn('grid gap-3', short && 'grid-cols-2')}>{list.map(([id, name]) => <Button key={id} look={id === 'apple' ? 'quiet' : id} size={short ? 'md' : undefined} wide busy={busy === id} aria-label={`Continue with ${name}`} onClick={() => { if (!m[id]) { setOff(name); return; } setBusy(id); goBy(id, next, who); }}>{id !== 'apple' && <img src={`/logos/${id === 'github' ? 'github-white' : id}.svg`} alt="" className="size-5" />}{short ? name : `Continue with ${name}`}</Button>)}</div>
    {off && <p role="status" className="text-sm text-muted">Sign-in with {off} is not connected on this server yet. Use your email for now.</p>}</div>;
}
export const Or = () => <p className="flex items-center gap-3 text-xs text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or</p>;
