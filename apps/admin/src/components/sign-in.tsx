'use client';
import { api, Button, deviceInfo, Input, Note, useAct, useApi } from '@agentut/ui';
import { startAuthentication } from '@simplewebauthn/browser';
import { useState } from 'react';

/** Employees sign in with a hardware key. A code from the email works only on a development stand. */
export function SignIn({ next }: { next: string }) {
  const m = useApi('/v1/auth/methods'); const { act, busy, error } = useAct(); const [email, setEmail] = useState(''); const [code, setCode] = useState(''); const [ticket, setTicket] = useState<string | null>(null); const [sent, setSent] = useState<{ dev_code?: string } | null>(null);
  const enter = (r: any) => { if (r.mfa_required) { setTicket(r.ticket); setCode(''); } else location.assign(next); };
  const key = () => act('key', async () => { const o = await api.post('/v1/auth/passkey/options', { audience: 'staff' }); let response; try { response = await startAuthentication({ optionsJSON: o.options }); } catch { throw new Error('The key was not used. Try again'); } enter(await api.post('/v1/auth/passkey/verify', { id: o.id, response, device: deviceInfo(), audience: 'staff' })); }, { quiet: true });
  const step = () => act('step', async () => { if (ticket) return enter(await api.post('/v1/auth/mfa', { ticket, code: code.trim() })); if (sent) return enter(await api.post('/v1/auth/email/verify', { email, code: code.trim(), device: deviceInfo(), audience: 'staff' })); setSent(await api.post('/v1/auth/email/start', { email, audience: 'staff' })); }, { quiet: true });
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-5 p-6"><h1 className="text-title font-bold">Agentut console</h1><p className="text-sm text-muted">For employees. Every sign-in and every action is written to the log.</p>
      <Button icon="key" onClick={key} busy={busy === 'key'}>Use a security key</Button>
      {m.data?.dev && <><Note tone="warning">Development stand: a code from the email also works here.</Note><form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void step(); }}>
        {ticket ? <Input label="Code from your authenticator app" autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required /> : sent ? <Input label="Code from the email" autoFocus autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} help={sent.dev_code ? `Development code: ${sent.dev_code}` : undefined} required /> : <Input label="Work email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}
        <Button look="quiet" type="submit" busy={busy === 'step'}>Continue</Button></form></>}
      {error && <p role="alert" className="text-sm text-danger">{error.message}</p>}</main>
  );
}
