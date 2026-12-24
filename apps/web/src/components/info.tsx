'use client';
import { api, Button, Dialog, Empty, Input, Select, TextArea, useAct } from '@agentut/ui';
import { useState } from 'react';
import { useMe } from '@/lib/me';

const TOPICS = [['sales', 'Agentut for my company'], ['support', 'Help with my account'], ['vulnerability', 'I found a vulnerability'], ['accessibility', 'Something is hard to use'], ['legal', 'A legal question']] as const; type Topic = (typeof TOPICS)[number][0];
/** A letter to Agentut. No account is needed; the answer comes by email. */
export function ContactForm({ topic: first = 'support', text: start = '' }: { topic?: Topic; text?: string }) {
  const { me } = useMe(); const [topic, setTopic] = useState<string>(first); const [f, setF] = useState({ email: '', name: '', company: '', text: start }); const [done, setDone] = useState<string | null>(null); const { act, busy, error } = useAct(); const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  if (done) return <Empty icon="check" text={`Thank you. Your letter has the number ${done}.`} about="We answer by email within one business day." />;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void act('send', async () => setDone((await api.post('/v1/contact', { topic, email: f.email || me?.email, name: f.name || me?.name || '', company: f.company, text: f.text })).number), { quiet: true }); }}>
      <Select label="About" value={topic} onChange={(e) => setTopic(e.target.value)} options={TOPICS.map(([value, label]) => ({ value, label }))} />
      <div className="grid gap-4 sm:grid-cols-2"><Input label="Email" type="email" required value={f.email} onChange={on('email')} placeholder={me?.email} error={error?.fields.email} autoComplete="email" /><Input label="Name" optional value={f.name} onChange={on('name')} autoComplete="name" /></div>
      {topic === 'sales' && <Input label="Company" value={f.company} onChange={on('company')} autoComplete="organization" />}
      <TextArea label="Message" required minLength={10} maxLength={4000} value={f.text} onChange={on('text')} error={error?.fields.text} help={topic === 'vulnerability' ? 'Tell us the steps to repeat it. Please don’t open data of other people.' : 'Don’t send passwords, keys or card numbers.'} />
      {error && !Object.keys(error.fields).length && <p role="alert" className="text-sm text-danger">{error.message}</p>}<Button type="submit" busy={busy === 'send'}>Send</Button>
    </form>
  );
}
export function ContactButton({ topic, label, look = 'soft', text }: { topic: Topic; label: string; look?: 'soft' | 'main' | 'quiet' | 'white'; text?: string }) { const [open, setOpen] = useState(false); return <><Button look={look} onClick={() => setOpen(true)}>{label}</Button><Dialog open={open} onClose={() => setOpen(false)} title={label}><ContactForm topic={topic} text={text} /></Dialog></>; }
