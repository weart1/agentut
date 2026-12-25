import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import * as Passkeys from 'react-native-passkeys';
import { client, load } from '../lib/core';
import { deviceKey, system } from '../lib/device';
import { Button, Field, Note, Sheet, T, useAct } from './index';

/** Face ID or a fingerprint first. Without them a passkey, the authenticator app or a code from the email (APP-2). */
async function withKey() {
  if (!(await deviceKey.exists())) return false; const { id, challenge } = await client.post('/v1/auth/reauth/start', { method: 'device' });
  const signature = await deviceKey.sign(`agentut-reauth:${challenge}`, 'Confirm it’s you'); if (!signature) return false; await client.post('/v1/auth/reauth', { method: 'device', id, signature }); return true;
}
export function Confirm({ done }: { done: (ok: boolean) => void }) {
  const [open, setOpen] = useState(false); const [mfa, setMfa] = useState(false); const [has, setHas] = useState(false); const [sent, setSent] = useState<{ dev_code?: string } | null>(null); const [code, setCode] = useState(''); const { act, busy, error } = useAct();
  const face = useCallback(async () => { if (await withKey()) done(true); else { setHas(await deviceKey.exists()); setOpen(true); } }, [done]);
  useEffect(() => { void load('/v1/me').then((m) => setMfa(!!m.mfa)).catch(() => {}); void face().catch(() => setOpen(true)); }, [face]);
  const passkey = () => act('passkey', async () => { const o = await client.post('/v1/auth/reauth/start', { method: 'passkey' }); const response = await Passkeys.get(o.options); if (!response) throw new Error('The passkey was not used'); await client.post('/v1/auth/reauth', { method: 'passkey', id: o.id, response }); done(true); }, { quiet: true });
  const check = () => act('check', async () => { await client.post('/v1/auth/reauth', { method: mfa ? 'totp' : 'email', code: code.trim() }); done(true); }, { quiet: true });
  return <Sheet open={open} title="Confirm it’s you" close={() => done(false)}>
    <T c="muted">This action is important, so we check that the phone is in your hands.</T>{error && <Note tone="danger" title={error.message} />}
    {has && <Button wide icon="lock" title={system === 'ios' ? 'Use Face ID or Touch ID' : 'Use a fingerprint or face'} busy={busy === 'face'} onPress={() => act('face', face, { quiet: true })} />}
    {Passkeys.isSupported() && <Button wide look="quiet" icon="key" title="Use a passkey" busy={busy === 'passkey'} onPress={passkey} />}
    {mfa || sent ? <View style={{ gap: 12 }}><Field label={mfa ? 'Code from your authenticator app' : 'Code from the email'} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={7} value={code} onChangeText={setCode} help={sent?.dev_code ? `Development code: ${sent.dev_code}` : undefined} /><Button wide title="Confirm" busy={busy === 'check'} disabled={code.replace(/\D/g, '').length !== 6} onPress={check} /></View>
      : <Button wide look="quiet" icon="mail" title="Send me a code by email" busy={busy === 'send'} onPress={() => act('send', async () => setSent(await client.post('/v1/auth/reauth/start', { method: 'email' })), { quiet: true })} />}
  </Sheet>;
}
