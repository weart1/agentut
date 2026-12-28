'use client';
import { api, Button, Check, cn, Dialog, newKey } from '@agentut/ui';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useMe } from '@/lib/me';

const KEY = 'agt_consent';
type Choice = { analytics: boolean; marketing: boolean; at: string };
export const readChoice = (): Choice | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
/** Events without names or texts. In Europe they wait for a yes, elsewhere they stop after a no. */
export function track(event: 'agent_view' | 'search' | 'checkout_start' | 'grant_accept' | 'setup_done', agent?: string) {
  const c = readChoice(); const eu = Intl.DateTimeFormat().resolvedOptions().timeZone.startsWith('Europe/'); if (c ? !c.analytics : eu) return;
  let id = localStorage.getItem('agt_anon'); if (!id) { id = newKey(); localStorage.setItem('agt_anon', id); }
  void api.post('/v1/events', { event, agent_id: agent, anon_id: id }).catch(() => {});
}
/** Asks once. “Reject” has the same size as “Accept”, and nothing optional is stored before the answer (EU-5). */
export function CookieChoice() {
  const { me } = useMe(); const path = usePathname(); const [show, setShow] = useState(false); const [more, setMore] = useState(false); const [c, setC] = useState({ analytics: false, marketing: false });
  useEffect(() => { setShow(!readChoice()); const open = () => { const v = readChoice(); if (v) setC(v); setMore(true); }; addEventListener('agentut:cookies', open); return () => removeEventListener('agentut:cookies', open); }, []);
  const save = (v: { analytics: boolean; marketing: boolean }) => { localStorage.setItem(KEY, JSON.stringify({ ...v, at: new Date().toISOString() })); if (!v.analytics) localStorage.removeItem('agt_anon'); setShow(false); setMore(false); if (me) for (const kind of ['analytics', 'marketing'] as const) void api.post('/v1/me/consents', { kind, granted: v[kind] }).catch(() => {}); };
  return (
    <>
      {show && !more && <section aria-label="Cookies" className={cn('fixed inset-x-3 z-30 rounded-card border bg-page p-4 shadow-pop sm:max-w-md', path.startsWith('/work') ? 'top-28 sm:left-auto sm:right-4' : 'bottom-20 sm:bottom-4 sm:left-4 sm:right-auto')}><p className="text-sm">We use cookies that keep you signed in and your cart safe. With your permission we also count visits to improve the site.</p><div className="mt-3 grid grid-cols-2 gap-2"><Button look="soft" size="md" onClick={() => save({ analytics: false, marketing: false })}>Reject</Button><Button look="soft" size="md" onClick={() => save({ analytics: true, marketing: false })}>Accept</Button></div><button type="button" onClick={() => setMore(true)} className="mt-2 min-h-6 text-sm text-brand">Choose what to allow</button></section>}
      <Dialog open={more} onClose={() => setMore(false)} title="Cookie settings"><div className="flex flex-col gap-1"><Check label={<><b>Necessary.</b> Sign-in, safety and payment. The site doesn’t work without them.</>} checked disabled readOnly /><Check label={<><b>Visit counts.</b> Which pages help people, without names and texts.</>} checked={c.analytics} onChange={(e) => setC({ ...c, analytics: e.target.checked })} /><Check label={<><b>Marketing.</b> Which ad brought you here.</>} checked={c.marketing} onChange={(e) => setC({ ...c, marketing: e.target.checked })} /><div className="mt-3 grid grid-cols-2 gap-2"><Button look="quiet" onClick={() => save({ analytics: false, marketing: false })}>Reject all</Button><Button onClick={() => save(c)}>Save my choice</Button></div></div></Dialog>
    </>
  );
}
export const CookieLink = () => <button type="button" onClick={() => dispatchEvent(new Event('agentut:cookies'))} className="min-h-6 text-left hover:text-brand">Cookie settings</button>;
