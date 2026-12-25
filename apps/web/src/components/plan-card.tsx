'use client';
import { fmtDate, PLAN_MAP, planPrice, priceLabel, usd, type PlanId } from '@agentut/shared';
import { api, Button, ButtonLink, Card, Dialog, Input, Note, Radios, Status, useAct, useToast } from '@agentut/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

const RELOAD = ['/v1/subscriptions', '/billing', '/v1/supplier/profile', '/v1/me'];
/** The address of the page of the payment system where another card is typed. */
export const newCard = (id: string) => api.post(`/v1/subscriptions/${id}/card`).then((r: { url: string }) => location.assign(r.url));
export const tryAgain = (id: string) => api.post(`/v1/subscriptions/${id}/pay`);

/** The person came back from the page where the card is changed: what is still open is paid at once. */
export function CardChanged() {
  const { act } = useAct(); const toast = useToast(); const once = useRef(false);
  useEffect(() => { const u = new URL(location.href); const id = u.searchParams.get('card'); if (!id || once.current) return; once.current = true; u.searchParams.delete('card'); history.replaceState(null, '', u); void act('card', async () => { const r = await tryAgain(id); toast({ text: r.charged ? 'The payment went through' : 'The next payment uses the card you chose' }); }, { reload: RELOAD }); }, [act, toast]);
  return null;
}

/** A plan of the platform that is paid for: the price, the next charge, and what to do when the card is declined. */
export function PlanCard({ s }: { s: any }) {
  const { act, busy } = useAct(); const [change, setChange] = useState(false); const [end, setEnd] = useState(false); const late = !!s.past_due_since; const buy = `/checkout?platform=${s.plan}&period=${s.period}&seats=${s.seats}&extend=1${s.org_id ? `&org=${s.org_id}` : ''}${s.supplier_id ? `&supplier=${s.supplier_id}` : ''}`;
  return <Card className="flex flex-col gap-3"><div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p className="font-semibold">Agentut {s.name}</p>{s.org_id && <p className="text-sm text-muted">{Math.max(s.seats, PLAN_MAP.get(s.plan as PlanId)!.includedSeats)} people</p>}</div><Status of={s.status} /></div>
    <p className="num text-block font-bold">{priceLabel('subscription', s.price_cents, s.period)}</p>
    <p className="text-sm text-muted">{s.status === 'past_due' ? 'The last payment did not go through. Everything works for 7 days while we try again.' : s.status === 'paused' ? 'The plan is paused because the payment did not go through. Your data stays.' : s.cancel_at_period_end ? `Works until ${fmtDate(s.period_end)}, then ends. No more charges.` : s.prepaid ? `Paid until ${fmtDate(s.period_end)}. It does not renew by itself.` : `Next charge ${fmtDate(s.period_end)}`}</p>
    {s.next && <p className="text-sm">From {fmtDate(s.period_end)}: {s.next.name}, {priceLabel('subscription', planPrice(s.next.plan, s.next.seats, s.next.period) ?? 0, s.next.period)}{s.org_id ? `, ${Math.max(s.next.seats, PLAN_MAP.get(s.next.plan as PlanId)!.includedSeats)} people` : ''}</p>}
    <div className="mt-auto flex flex-wrap gap-2">
      {late ? <><Button size="md" busy={busy === 'card'} onClick={() => act('card', () => newCard(s.id))}>Change card</Button><Button size="md" look="quiet" busy={busy === 'pay'} onClick={() => act('pay', () => tryAgain(s.id), { done: 'The payment went through', reload: RELOAD })}>Try again</Button></>
        : s.cancel_at_period_end ? <Button size="md" look="soft" busy={busy === 'keep'} onClick={() => act('keep', () => api.post(`/v1/subscriptions/${s.id}/resume`), { done: 'The plan goes on', reload: RELOAD })}>Keep plan</Button>
        : <>{s.prepaid && <ButtonLink size="md" href={buy}>Pay for the next {s.period}</ButtonLink>}<Button size="md" look="quiet" onClick={() => setChange(true)}>Change plan</Button>{!s.prepaid && <Button size="md" look="quiet" busy={busy === 'card'} onClick={() => act('card', () => newCard(s.id))}>Change card</Button>}</>}
      {!s.cancel_at_period_end && !s.prepaid && <Button size="md" look="text" className="min-h-11" onClick={() => setEnd(true)}>Cancel</Button>}</div>
    <Dialog open={end} onClose={() => setEnd(false)} title={`Cancel ${s.name}?`}><p className="text-sm">{late ? 'The plan ends at once.' : `The plan works until ${fmtDate(s.period_end)}.`} {s.org_id ? 'After that the agents of the company wait until you choose a plan. People, settings and data stay.' : s.supplier_id ? 'After that you have the free supplier plan. Your agents stay on sale.' : 'After that you have the free plan: 3 active schedules and a log of 30 days.'}</p><div className="mt-5 flex flex-wrap gap-3"><Button busy={busy === 'end'} onClick={() => act('end', async () => { await api.post(`/v1/subscriptions/${s.id}/cancel`, {}); setEnd(false); }, { done: 'Cancelled. No more charges', reload: RELOAD })}>Cancel plan</Button><Button look="quiet" onClick={() => setEnd(false)}>Keep it</Button></div></Dialog>
    <Dialog open={change} onClose={() => setChange(false)} title="Change plan">{change && <ChangePlatform s={s} done={() => setChange(false)} />}</Dialog></Card>;
}
function ChangePlatform({ s, done }: { s: any; done: () => void }) {
  const [plan, setPlan] = useState<PlanId>(s.next?.plan ?? s.plan); const [period, setPeriod] = useState<'month' | 'year'>(s.next?.period ?? s.period); const [seats, setSeats] = useState<number>(s.next?.seats ?? s.seats); const [see, setSee] = useState<any>(null); const { act, busy, error } = useAct(); const router = useRouter();
  const set = <T,>(f: (v: T) => void) => (v: T) => { f(v); setSee(null); }; const body = { plan, period, ...(s.org_id ? { seats } : {}) }; const price = (id: PlanId) => priceLabel('subscription', planPrice(id, seats, period) ?? 0, period);
  return <div className="flex flex-col gap-4">{s.org_id && <><Radios legend="Plan" name="plan" value={plan} onChange={set(setPlan) as (v: string) => void} options={(['team', 'business'] as const).map((id) => ({ value: id, label: `${PLAN_MAP.get(id)!.name}, ${price(id)}`, about: `${PLAN_MAP.get(id)!.includedSeats} people included, then ${usd(PLAN_MAP.get(id)!.extraSeat)} each` }))} /><Input label="People" type="number" min={1} max={5000} value={seats} onChange={(e) => set(setSeats)(Math.max(1, Number(e.target.value) || 1))} /></>}
    <Radios legend="Charge" name="period" value={period} onChange={set(setPeriod) as (v: string) => void} options={(['month', 'year'] as const).map((p) => ({ value: p, label: `${p === 'month' ? 'Monthly' : 'Yearly'}, ${priceLabel('subscription', planPrice(plan, seats, p) ?? 0, p)}`, about: p === 'year' ? 'Two months free' : undefined }))} />{error && <Note tone="danger">{error.message}</Note>}
    {see ? <><Note title={see.when === 'now' ? `Pay ${usd(see.pay_now_cents)} now` : `Starts ${fmtDate(s.period_end)}`}>{see.when === 'now' ? `The rest of the paid period is counted. Then ${usd(see.then_cents)} every ${period}. Tax is on the next page.` : `You keep the current plan until then. After that ${usd(see.then_cents)} every ${period}, plus tax.`}</Note>
      <Button busy={busy === 'go'} onClick={() => act('go', async () => { if (see.order) router.push(`/checkout?platform=${plan}&seats=${seats}&period=${period}&up=1${s.org_id ? `&org=${s.org_id}` : ''}${s.supplier_id ? `&supplier=${s.supplier_id}` : ''}`); else { await api.post(`/v1/subscriptions/${s.id}/plan`, { ...body, apply: true }); done(); } }, { quiet: true, reload: RELOAD })}>{see.when === 'now' ? 'Go to payment' : 'Change plan'}</Button></>
      : <Button disabled={!s.next && plan === s.plan && period === s.period && seats === s.seats} busy={busy === 'see'} onClick={() => act('see', async () => setSee(await api.post(`/v1/subscriptions/${s.id}/plan`, body)), { quiet: true })}>See what changes</Button>}</div>;
}
