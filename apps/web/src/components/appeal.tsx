'use client';
import { fmtDate } from '@agentut/shared';
import { api, Button, Card, Empty, Facts, Head, Load, Note, Status, TextArea, useAct, useApi, ButtonLink } from '@agentut/ui';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export const appealHref = (about: 'review' | 'agent' | 'supplier' | 'content', id: string) => `/support/appeal?about=${about}&id=${id}`;
/** One appeal of a decision of Agentut. It is free, and another employee answers it. */
export function Appeal({ about, id }: { about?: string; id?: string }) {
  const q = useApi(about && id ? `/v1/appeals?about=${encodeURIComponent(about)}&id=${encodeURIComponent(id)}` : null); const [text, setText] = useState(''); const { act, busy, error } = useAct(); const router = useRouter();
  if (!about || !id) return <><Head back={{ href: '/support', label: 'Requests' }} title="Appeal a decision" /><Empty icon="shield" text="Choose the decision first" about="Open the message about the decision and press Appeal." action={{ label: 'Requests', href: '/support' }} /></>;
  return <><Head back={{ href: '/support', label: 'Requests' }} title="Appeal a decision" about="It is free. An employee who did not make the decision answers in 5 working days." />
    <Load q={q}>{(d: any) => <div className="flex max-w-2xl flex-col gap-6"><Card className="flex flex-col gap-3"><h2 className="font-semibold">{d.title}</h2><Facts items={[['Decision', d.what], ['Date', fmtDate(d.decided_at)]]} /><p className="text-sm"><b className="font-medium">Reason:</b> {d.reason ?? 'It is in the message about the decision'}</p></Card>
      {d.appeal ? <Note tone="info" title={`You sent the appeal ${d.appeal.number}`} action={<ButtonLink size="md" look="quiet" href={`/support/${d.appeal.id}`}>Open</ButtonLink>}><Status of={d.appeal.decision ?? d.appeal.step} /></Note>
        : !d.can_appeal ? <Note tone="info" title="This decision is no longer in force">There is nothing to appeal.</Note>
          : <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('send', async () => { const c = await api.post('/v1/appeals', { about, id, text: text.trim() }); router.replace(`/support/${c.id}`); }, { quiet: true }); }}><TextArea label="Why is the decision wrong?" required rows={6} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} error={error?.fields.text} help="Tell the facts that were not taken into account. You can appeal once." />{error && !Object.keys(error.fields).length && <Note tone="danger">{error.message}</Note>}<Button type="submit" className="self-start" busy={busy === 'send'} disabled={text.trim().length < 10}>Send appeal</Button></form>}</div>}</Load></>;
}
