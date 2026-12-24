'use client';
import { api, Button, Check, Dialog, Empty, Input, Select, TextArea, useAct } from '@agentut/ui';
import { useState } from 'react';
import { useMe } from '@/lib/me';

export const REASONS = [['fraud', 'Fraud or asking to pay outside the platform'], ['malware', 'Harmful or dangerous behavior'], ['privacy', 'It uses personal data wrongly'], ['illegal', 'Illegal content or service'], ['copyright', 'It copies somebody’s work'], ['threat', 'Threats'], ['hate', 'Hate'], ['adult', 'Adult content'], ['misleading', 'The description is misleading'], ['other', 'Something else']].map(([value, label]) => ({ value, label }));
/** A report works without an account. The answer explains the decision and how to object. */
export function ReportForm({ type, id, onDone }: { type: string; id: string; onDone?: () => void }) {
  const { me } = useMe(); const [reason, setReason] = useState('fraud'); const [detail, setDetail] = useState(''); const [email, setEmail] = useState(''); const [ok, setOk] = useState(false); const [done, setDone] = useState<any>(null); const { act, busy, error } = useAct();
  if (done) return <Empty icon="check" text={`Thank you. We got your report${done.number ? ` ${done.number}` : ''}.`} about="A person will look at it. We’ll write to you about the decision and how to object to it." action={onDone && { label: 'Close', run: onDone }} />;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('report', async () => setDone(await api.post('/v1/reports', { target_type: type, target_id: id, reason, detail, good_faith: true, ...(!me && email ? { email } : {}) })), { quiet: true }); }}>
      <Select label="What is wrong?" value={reason} onChange={(e) => setReason(e.target.value)} options={REASONS} /><TextArea label="What happened?" value={detail} onChange={(e) => setDetail(e.target.value)} required minLength={10} maxLength={4000} help="Tell us where you saw it and why it breaks the rules" error={error?.fields.detail} />
      {!me && <Input label="Email" type="email" optional value={email} onChange={(e) => setEmail(e.target.value)} help="So that we can tell you about the decision" />}<Check label="I believe that this report is true and complete" checked={ok} onChange={(e) => setOk(e.target.checked)} required />
      {error && !error.fields.detail && <p role="alert" className="text-sm text-danger">{error.message}</p>}<Button type="submit" disabled={!ok} busy={busy === 'report'}>Send report</Button>
    </form>
  );
}
export function ReportButton({ type, id, name, look = 'text' }: { type: string; id: string; name?: string; look?: 'text' | 'quiet' }) { const [open, setOpen] = useState(false); return <><Button look={look} size="md" icon="flag" onClick={() => setOpen(true)}>Report{name ? ` ${name}` : ''}</Button><Dialog open={open} onClose={() => setOpen(false)} title="Report a problem"><ReportForm type={type} id={id} onDone={() => setOpen(false)} /></Dialog></>; }
