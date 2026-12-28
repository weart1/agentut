'use client';
import { api, Button, deviceInfo, ButtonLink, Fail, Icon, Input, Note, useAct, useApi } from '@agentut/ui';
import { usePathname, useSearchParams } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { useEffect, useState } from 'react';

const SYSTEM: Record<string, string> = { ios: 'iPhone or iPad', android: 'Android phone', macos: 'Mac', windows: 'Windows computer' };
/** An app opened the browser to sign in (D-01, P-02). The person sees which device asks and agrees or refuses. */
export function DeviceSignIn() {
  const p = useSearchParams(); const by = p.get('with'); const path = usePathname(); const router = useRouter(); const [code, setCode] = useState(p.get('code')?.toUpperCase() ?? ''); const [ask, setAsk] = useState(p.get('code')?.toUpperCase() ?? ''); const [done, setDone] = useState<'in' | 'no' | null>(null); const me = useApi('/v1/me'); const q = useApi(ask && me.data ? `/v1/auth/device/${encodeURIComponent(ask)}` : null, { shouldRetryOnError: false, revalidateOnFocus: false }); const { act, busy, error } = useAct();
  const out = (me.error as Fail | undefined)?.status === 401; useEffect(() => { if (out) router.replace(`/sign-in?next=${encodeURIComponent(`${path}${code ? `?code=${code}` : ''}`)}${by ? `&with=${by}` : ''}`); }, [out, router, path, code, by]);
  if (!me.data) return <p role="status" className="text-muted">Loading</p>;
  if (done) return <div className="flex max-w-md flex-col gap-4"><Icon name={done === 'in' ? 'ok' : 'ban'} size={40} className={done === 'in' ? 'text-success' : 'text-muted'} /><h1 className="text-title font-bold">{done === 'in' ? 'You are signed in' : 'Sign-in refused'}</h1><p>{done === 'in' ? 'Go back to the app. You can close this page.' : 'The app did not get access. If you did not start this, check your devices.'}</p>{done === 'no' && <ButtonLink look="quiet" href="/app/profile">See my devices</ButtonLink>}</div>;
  const decide = (allow: boolean) => act(allow ? 'yes' : 'no', async () => { await api.post('/v1/auth/device/decision', { code: ask, allow }); setDone(allow ? 'in' : 'no'); }, { quiet: true });
  return <div className="flex max-w-md flex-col gap-5"><h1 className="text-title font-bold">Sign in to the app</h1>
    {q.data ? <><p className="flex items-center gap-3 rounded-card border p-4"><Icon name={['ios', 'android'].includes(q.data.platform) ? 'phone' : 'laptop'} /><span><b className="block">{q.data.name}</b><span className="text-sm text-muted">{SYSTEM[q.data.platform]}</span></span></p><p>This device will get access to the account <b>{q.data.email}</b>.</p><Note tone="warning">Agree only if you started this on your own device a minute ago and it shows the code <b className="num">{ask}</b>.</Note>{error && <Note tone="danger">{error.message}</Note>}<div className="grid grid-cols-2 gap-3"><Button busy={busy === 'yes'} onClick={() => decide(true)}>Sign in</Button><Button look="quiet" busy={busy === 'no'} onClick={() => decide(false)}>It’s not me</Button></div></>
      : <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setAsk(code.trim()); void q.mutate(); }}><Input label="Code from the app" required value={code} maxLength={9} autoComplete="off" onChange={(e) => { const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); setCode(v.length > 4 ? `${v.slice(0, 4)}-${v.slice(4)}` : v); }} help="Eight letters and digits" error={q.error?.message} /><Button type="submit" disabled={code.length < 9} busy={!!ask && q.isLoading}>Continue</Button></form>}</div>;
}

/** The app opened this page for its own person. The address is shown first, so a foreign link can't sign anybody in unnoticed. */
export function OpenHere({ ticket }: { ticket: string }) {
  const [who, setWho] = useState<{ email: string; next: string } | null>(null); const [bad, setBad] = useState<string | null>(null); const { act, busy, error } = useAct(); const me = useApi('/v1/me', { shouldRetryOnError: false });
  useEffect(() => { history.replaceState(null, '', '/open'); api.post('/v1/auth/browser/check', { ticket }).then(setWho).catch((e: Fail) => setBad(e.message)); }, [ticket]);
  if (bad) return <div className="flex max-w-md flex-col gap-4"><h1 className="text-title font-bold">This link has expired</h1><p>{bad}.</p></div>;
  if (!who) return <p role="status" className="text-muted">Loading</p>;
  const same = me.data?.email === who.email;
  return <div className="flex max-w-md flex-col gap-5"><h1 className="text-title font-bold">Continue in the browser</h1><p>The Agentut app opens this page for <b>{who.email}</b>.</p>{me.data && !same && <Note tone="warning">You are signed in here as {me.data.email}. This changes the account in this browser.</Note>}{!same && <p className="text-sm text-muted">Go on only if this is your address and you came here from the app.</p>}{error && <Note tone="danger">{error.message}</Note>}
    <Button busy={busy === 'go'} onClick={() => act('go', async () => { if (!same) await api.post('/v1/auth/browser/finish', { ticket, device: deviceInfo() }); location.replace(who.next); }, { quiet: true })}>Continue</Button></div>;
}
/** The last page of a visit that began in the app. */
export function BackToApp({ q }: { q: Record<string, string | undefined> }) {
  const { to = '/', ...rest } = q; const path = /^\/[\w\-/]*$/.test(to) ? to : '/'; const more = new URLSearchParams(Object.entries(rest).filter((x): x is [string, string] => !!x[1])).toString(); const link = `agentut:/${path}${more ? `?${more}` : ''}`;
  useEffect(() => { location.href = link; }, [link]);
  return <div className="flex max-w-md flex-col gap-5"><h1 className="text-title font-bold">Go back to the app</h1><p>If it did not open by itself, use the button.</p><a className="inline-flex min-h-12 items-center justify-center rounded-ctl bg-brand px-5 font-semibold text-page hover:bg-brand-dark" href={link}>Open the app</a></div>;
}
