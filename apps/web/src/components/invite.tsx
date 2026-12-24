'use client';
import { api, Button, ButtonLink, Empty, Load, Note, useAct, useApi } from '@agentut/ui';
import { signInUrl, useMe } from '@/lib/me';

export function OrgInvite({ token }: { token: string }) {
  const q = useApi(`/v1/invites/org/${token}`); const { me } = useMe(); const { act, busy, error } = useAct(); const wrong = me && q.data && me.email.toLowerCase() !== q.data.email.toLowerCase();
  return <div className="mx-auto max-w-md">{q.error?.status === 404 ? <Empty icon="mail" text="This invitation doesn’t work any more" about="It was used, cancelled or has expired. Ask your company for a new one." /> : <Load q={q}>{(v: any) => <div className="flex flex-col gap-5"><h1 className="text-title font-bold">{v.name} invites you</h1><p>{v.invited_by ?? 'A colleague'} invites you to work with AI agents of {v.name} on Agentut. Your role: <b>{v.role_name}</b>.</p><p className="text-sm text-muted">The company sees which agents you use and approves some of their actions. It doesn’t see your personal agents.</p>{wrong && <Note tone="warning">This invitation was sent to {v.email}, but you are signed in as {me.email}.</Note>}{error && <Note tone="danger">{error.message}</Note>}{me ? <Button busy={busy === 'join'} disabled={!!wrong} onClick={() => act('join', async () => { await api.post(`/v1/invites/org/${token}`); location.assign('/company'); }, { quiet: true })}>Join {v.name}</Button> : <ButtonLink href={`${signInUrl(`/invite/${token}`)}&email=${encodeURIComponent(v.email)}`}>Sign in to join</ButtonLink>}</div>}</Load>}</div>;
}
export function SupplierInvite({ token }: { token: string }) {
  const { me } = useMe(); const { act, busy, error } = useAct();
  return <div className="mx-auto flex max-w-md flex-col gap-5"><h1 className="text-title font-bold">You are invited to a supplier team</h1><p>You will work with agents, buyers or money of the supplier, as your role allows. The invitation works only for the email it was sent to.</p>{error && <Note tone="danger">{error.message}</Note>}{me ? <Button busy={busy === 'join'} onClick={() => act('join', async () => { await api.post(`/v1/invites/supplier/${token}`); location.assign('/supplier'); }, { quiet: true })}>Join the team</Button> : <ButtonLink href={signInUrl(`/invite/supplier/${token}`)}>Sign in to join</ButtonLink>}</div>;
}
