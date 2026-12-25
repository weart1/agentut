'use client';
import { usd } from '@agentut/shared';
import { api, Button, Card, ErrorBox, Facts, Input, Load, Note, setSupplier, useAct, useApi } from '@agentut/ui';
import { useState } from 'react';

/** Stands in for the page of the payment system on a test server. It takes no real card and is closed when real payments are on. */
export function TestPay({ session }: { session: string }) {
  const q = useApi(`/v1/sandbox-pay/${session}`); const [card, setCard] = useState('4242 4242 4242 4242'); const { act, busy, error } = useAct();
  const go = (action: string) => act(action, async () => { const r = await api.post(`/v1/sandbox-pay/${session}`, { action, card: card.replace(/\D/g, '') }); if (q.data.method === 'setup') { location.assign(q.data.back); return; } await q.mutate(); if (r.state === 'paid' || r.state === 'processing') location.assign(`/orders/${q.data.order_id}?paid=1`); }, { quiet: true });
  if (q.error) return <ErrorBox error={q.error} retry={() => q.mutate()} />;
  return <Load q={q}>{(d: any) => <div className="mx-auto flex max-w-md flex-col gap-5"><Note tone="warning" title="Test payment page">No money moves here. Never type a real card.</Note>{d.method === 'setup' ? <NewCard card={card} setCard={setCard} busy={busy === 'pay'} error={error?.message} save={() => go('pay')} back={d.back} /> : <><h1 className="text-title font-bold">Pay {usd(d.amount_cents)}</h1><Card><Facts items={[['For', d.title], ['Order', d.order_number], ['Tax', usd(d.tax_cents)], d.period && ['Renews', `every ${d.period}`], ['Seller', 'Digital Demons LLC']]} /></Card>
    {d.state === 'paid' ? <Note tone="success" title="This payment is done" action={<Button size="md" onClick={() => location.assign(`/orders/${d.order_id}`)}>Open the order</Button>}>You can close this page.</Note> : <>{d.state === 'failed' && <Note tone="danger" title="The card was declined">Nothing was charged. Try another card.</Note>}
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void go('pay'); }}>{d.method === 'crypto' ? <p className="text-sm">The test wallet sends the exact sum in USDC.</p> : <Input label="Test card" inputMode="numeric" value={card} onChange={(e) => setCard(e.target.value)} className="num" help="4000 0000 0000 0002 is declined. 4000 0000 0000 0341 pays once and fails at renewal." error={error?.message} />}<Button type="submit" busy={busy === 'pay'}>Pay {usd(d.amount_cents)}</Button></form>
      <div className="flex flex-wrap gap-3"><Button look="quiet" size="md" busy={busy === 'delay'} onClick={() => go('delay')}>Confirm later</Button><Button look="quiet" size="md" onClick={() => location.assign(`/checkout?order=${d.order_id}`)}>Close without paying</Button></div></>}</>}</div>}</Load>;
}
function NewCard({ card, setCard, busy, error, save, back }: { card: string; setCard: (v: string) => void; busy: boolean; error?: string; save: () => void; back: string }) {
  return <><h1 className="text-title font-bold">Another card</h1><form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}><Input label="Test card" inputMode="numeric" value={card} onChange={(e) => setCard(e.target.value)} className="num" error={error} /><Button type="submit" busy={busy}>Save card</Button><Button look="quiet" onClick={() => location.assign(back.split('?')[0]!)}>Back without changes</Button></form></>;
}
export function TestIdentity({ id }: { id: string }) {
  const { act, busy, error } = useAct(); const go = (result: string) => act(result, async () => { setSupplier(id); await api.post('/v1/supplier/verification/sandbox', { result }); location.assign(`/supplier/settings?s=${id}`); }, { quiet: true });
  return <div className="mx-auto flex max-w-md flex-col gap-5"><Note tone="warning" title="Test identity check">On a real server this is the page of the payment partner. It asks for a document, a bank account and a tax form. Agentut never sees the document.</Note><h1 className="text-title font-bold">Confirm your identity</h1>{error && <Note tone="danger">{error.message}</Note>}<Button busy={busy === 'verified'} onClick={() => go('verified')}>Everything is right</Button><Button look="quiet" busy={busy === 'action_needed'} onClick={() => go('action_needed')}>A document is missing</Button></div>;
}
