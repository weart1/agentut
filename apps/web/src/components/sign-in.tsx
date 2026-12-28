'use client';
import { COUNTRIES } from '@agentut/shared';
import { A, api, Button, Check, deviceId, deviceInfo, Icon, Input, Note, Select, useAct, useApi } from '@agentut/ui';
import { startAuthentication } from '@simplewebauthn/browser';
import { useRouter } from '@/lib/router';
import { useEffect, useRef, useState } from 'react';
import { readApply } from '@/lib/apply';
import { safeNext } from '@/lib/me';
import { goBy, isWay, Or, QuickSignIn } from './quick-sign-in';

const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'America/New_York'; } };
/** B-14. The page says the same for a known and an unknown address. */
export function SignIn({ next, ticket: given, error: from, fresh, referrer, email: known, by }: { next?: string; ticket?: string; error?: string; fresh?: boolean; referrer?: string; email?: string; /** The way chosen in an app: the page does not ask again. */ by?: string }) {
  const [step, setStep] = useState<'email' | 'code' | 'mfa' | 'sso'>(given ? 'mfa' : by === 'sso' ? 'sso' : 'email'); const [email, setEmail] = useState(known ?? ''); const [code, setCode] = useState(''); const [ticket, setTicket] = useState(given ?? ''); const [dev, setDev] = useState<string | null>(null); const [country, setCountry] = useState('US'); const [adult, setAdult] = useState(false); const [wait, setWait] = useState(0);
  const methods = useApi('/v1/auth/methods'); const { act, busy, error, setError } = useAct(); const router = useRouter(); const to = safeNext(next);
  useEffect(() => { if (!wait) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  // A full load is needed: the server then knows who is signed in.
  const enter = (r: any) => { if (r.mfa_required) { setTicket(r.ticket); setCode(''); setStep('mfa'); return; } location.assign(r.created && !to.startsWith('/supplier/') ? `/onboarding?next=${encodeURIComponent(to)}` : to); };
  const send = () => act('send', async () => { const r = await api.post('/v1/auth/email/start', { email }); setDev(r.dev_code ?? null); setCode(''); setStep('code'); setWait(30); }, { quiet: true });
  const verify = () => act('verify', async () => enter(await api.post('/v1/auth/email/verify', { email, code: code.replace(/\D/g, ''), device: deviceInfo(), country, timezone: zone(), adult, ...(referrer ? { referrer } : {}) })), { quiet: true });
  const mfa = () => act('mfa', async () => enter(await api.post('/v1/auth/mfa', { ticket, code: code.trim() })), { quiet: true });
  const key = () => act('key', async () => { const o = await api.post('/v1/auth/passkey/options'); let response; try { response = await startAuthentication({ optionsJSON: o.options }); } catch { throw new Error('The passkey was not used. Try again or sign in with email'); } enter(await api.post('/v1/auth/passkey/verify', { id: o.id, response, device: deviceInfo() })); }, { quiet: true });
  const who = fresh ? { country, referrer } : undefined; const back = () => { setStep('email'); setError(null); setCode(''); }; const m = methods.data;
  useEffect(() => { const a = fresh && !known && readApply().email; if (a) setEmail(a); }, [fresh, known]);
  const started = useRef(false); useEffect(() => { if (started.current || from || !m || !isWay(by) || !m[by]) return; started.current = true; goBy(by, to); }, [m, by, from]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-5">
      <h1 className="text-title font-bold">{step === 'code' ? 'Check your email' : step === 'mfa' ? 'Second step' : step === 'sso' ? 'Sign in with your company' : fresh ? 'Create an account' : 'Sign in'}</h1>
      {from && step !== 'mfa' && <Note tone="danger">{from}</Note>}
      {step === 'email' && <>
        <QuickSignIn next={to} who={who} />{(m?.google || m?.github || m?.apple || m?.dev) && <Or />}
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <Input label="Email" type="email" required autoComplete="email webauthn" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} error={busy ? null : error?.fields.email ?? (error && error.code !== 'app' ? error.message : null)} />
          {fresh && <><Select label="Country" value={country} onChange={(e) => setCountry(e.target.value)} options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))} help="It decides where your data is stored and which tax you pay." /><Check required checked={adult} onChange={(e) => setAdult(e.target.checked)} label="I am 18 or older" /></>}
          <Button type="submit" busy={busy === 'send'}>Continue with email</Button></form>
        <Button look="quiet" icon="key" onClick={key} busy={busy === 'key'}>Use a passkey</Button>{error?.code === 'app' && <p role="alert" className="text-sm text-danger">{error.message}</p>}
        <div className="flex flex-wrap justify-between gap-x-4 text-sm"><button type="button" className="min-h-11 text-brand" onClick={() => { setStep('sso'); setError(null); }}>Company sign-in (SSO)</button><A className="flex min-h-11 items-center" href="/recovery">I can’t sign in</A></div>
        <p className="text-xs text-muted">By continuing you confirm that you are 18 or older and accept the <A href="/legal/terms">Terms of service</A> and the <A href="/legal/privacy">Privacy policy</A>. {fresh ? <>Have an account? <A href={`/sign-in${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Sign in</A></> : <>New here? <A href={`/sign-up${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Create an account</A></>}</p></>}
      {step === 'code' && <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void verify(); }}>
        <p className="text-sm text-muted">If the address is right, a code is on its way to <b className="text-ink">{email}</b>. It works for 10 minutes.</p>
        <Input label="Code from the email" inputMode="numeric" autoComplete="one-time-code" autoFocus required maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className="num text-block tracking-widest" error={error?.message} help={dev ? `Development code: ${dev}` : undefined} />
        <Button type="submit" busy={busy === 'verify'} disabled={code.replace(/\D/g, '').length !== 6}>Continue</Button>
        <div className="flex flex-wrap justify-between gap-x-4 text-sm"><button type="button" className="min-h-11 text-brand" onClick={back}>Use another email</button><button type="button" className="min-h-11 text-brand disabled:text-muted" disabled={wait > 0 || !!busy} onClick={send}>{wait > 0 ? `Send again in ${wait} s` : 'Send the code again'}</button></div></form>}
      {step === 'mfa' && <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void mfa(); }}><p className="text-sm text-muted">Enter the code from your authenticator app or one of your recovery codes.</p><Input label="Code" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} error={error?.message} className="num" /><Button type="submit" busy={busy === 'mfa'} disabled={code.trim().length < 6}>Sign in</Button><button type="button" className="min-h-11 self-start text-sm text-brand" onClick={back}>Start again</button></form>}
      {step === 'sso' && <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); location.assign(`/api/v1/auth/sso/start?email=${encodeURIComponent(email)}&device_id=${deviceId()}&next=${encodeURIComponent(to)}`); }}><Input label="Work email" type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} help="We open the sign-in page of your company." /><Button type="submit">Continue</Button><button type="button" className="min-h-11 self-start text-sm text-brand" onClick={() => { back(); router.refresh(); }}>Other ways to sign in</button></form>}
    </div>
  );
}
/** Recovery takes 72 hours, so the owner of the mailbox has time to stop a stranger. */
export function Recovery() {
  const [f, setF] = useState({ email: '', new_email: '' }); const [step, setStep] = useState<'ask' | 'sent' | 'finish'>('ask'); const [code, setCode] = useState(''); const { act, busy, error } = useAct();
  return <div className="mx-auto flex w-full max-w-md flex-col gap-5"><h1 className="text-title font-bold">Recover an account</h1>
    {step === 'ask' && <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('ask', async () => { await api.post('/v1/auth/recovery', { email: f.email, ...(f.new_email ? { new_email: f.new_email } : {}) }); setStep('sent'); }, { quiet: true }); }}><p className="text-sm text-muted">For your safety this takes 72 hours. We tell every address and device of the account, so a stranger can’t do it unnoticed. Payouts stop for this time.</p><Input label="Email of the account" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={error?.message} /><Input label="New email" optional type="email" value={f.new_email} onChange={(e) => setF({ ...f, new_email: e.target.value })} help="If you can’t open the old mailbox any more" /><Button type="submit" busy={busy === 'ask'}>Start recovery</Button><button type="button" className="min-h-11 self-start text-sm text-brand" onClick={() => setStep('finish')}>I already have a recovery code</button></form>}
    {step === 'sent' && <Note tone="success" title="Request received">If this account exists, a code comes in 72 hours. Remembered how to sign in? Nothing else is needed, the request stops by itself.</Note>}
    {step === 'finish' && <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('fin', async () => { await api.post('/v1/auth/recovery/finish', { email: f.email, code: code.trim(), device: deviceInfo() }); location.assign('/app/profile'); }, { quiet: true }); }}><Input label="Email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /><Input label="Recovery code" required value={code} onChange={(e) => setCode(e.target.value)} error={error?.message} /><Button type="submit" busy={busy === 'fin'}>Sign in</Button></form>}</div>;
}
export function CancelRecovery({ token }: { token: string }) { const [done, setDone] = useState(false); const { act, busy, error } = useAct(); return <div className="mx-auto flex w-full max-w-md flex-col gap-5"><h1 className="text-title font-bold">Stop the recovery</h1>{done ? <Note tone="success" title="The recovery is stopped" action={<A href="/app/profile">Check my devices</A>}>Nobody got into your account. We suggest you look at your devices and add a passkey.</Note> : <><p>Somebody asked to recover your account. If it wasn’t you, stop it now.</p>{error && <Note tone="danger">{error.message}</Note>}<Button look="danger" busy={busy === 'c'} onClick={() => act('c', async () => { await api.post('/v1/auth/recovery/cancel', { token }); setDone(true); }, { quiet: true })}><Icon name="shield" />It wasn’t me, stop it</Button></>}</div>; }
