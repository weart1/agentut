'use client';
import { COMMISSION_LADDER, HOLD_DAYS, HOLD_DAYS_NEW, PLATFORMS, usd, usdShort } from '@agentut/shared';
import { cn, Icon, Link, useApi } from '@agentut/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keepApply, keepFrom, readApply, readFrom } from '@/lib/apply';
import { useMe } from '@/lib/me';
import { ServiceIcon } from './connect';
import { track } from './cookies';
import { Glass } from './glass';
import { Film, Reading, Rise, Running } from './landing';
import { income } from './sell';
import { Logo } from './shell';

const PILL = 'inline-flex items-center justify-center gap-2 rounded-full text-center font-semibold transition-transform duration-200 hover:scale-[1.03] active:scale-[0.98]';
const LOOK = { brand: 'bg-brand text-page hover:bg-brand-dark', ink: 'bg-ink text-page', white: 'bg-page text-ink' }; const SIZE = { md: 'min-h-11 px-5 text-sm', xl: 'min-h-14 px-7 text-block sm:min-h-16 sm:px-9' };
/** Every button leads to the same place: the import. Who has no shop yet makes it on the way, and the choice waits in this tab. */
function Go({ spot, way = 'server', platform, look = 'brand', size = 'xl', className, children = 'Import your agent' }: { /** Which button it is, for the count. */ spot: string; way?: 'server' | 'file' | 'here'; platform?: string; look?: keyof typeof LOOK; size?: keyof typeof SIZE; className?: string; children?: ReactNode }) {
  const { me } = useMe(); const goal = `/supplier/agents/new?way=${way}${platform ? `&platform=${platform}` : ''}`; const shop = me?.suppliers[0];
  return <Link href={shop ? `${goal}&s=${shop.id}` : me ? '/supplier/new' : '/sign-up?next=%2Fsupplier%2Fnew'} className={cn(PILL, LOOK[look], SIZE[size], className)} onClick={() => { track('landing_press', undefined, { page: 'creators', ...readFrom(), spot }); if (!shop) keepApply({ ...readApply(), next: goal }); }}>{children}</Link>;
}
const H2 = ({ children, className }: { children: ReactNode; className?: string }) => <h2 className={cn('text-balance text-giant font-semibold tracking-tight', className)}>{children}</h2>;

const STEPS: [string, string, string, string][] = [
  ['connect', 'Paste its address', 'We look at the server, find its functions and fill in the draft of the page. No server? Upload a skill, your instructions or an export of the workflow.', 'bg-accent'],
  ['check', 'Pass the check', 'Programs test it on your own examples. A person looks at the first version of every agent on a server, that takes up to 7 days. You see each note.', 'bg-warning-bg'],
  ['price', 'Name your price', 'A month, a pack of runs or free. Change it whenever you like. We show what is left for you before you save it.', 'bg-tag-pink-bg'],
];
const FAQ: [string, string][] = [
  ['Do I have to move my agent?', 'No. It stays in n8n, Dify, Langflow, on AWS or on your own server. We call its address and show the answer to the buyer.'],
  ['Can buyers see my prompts or code?', 'No. They see the description, the access and the settings that you opened.'],
  ['How long is the check?', 'An agent on a server gets a full check by a person before the first sale, up to 7 days. An agent that is made here and only reads data is checked by programs in minutes.'],
  ['What if my server goes down?', 'The buyer does not pay for a failed run. You get a message, after an hour sales stop, and they open by themselves when the server is back.'],
  ['Do I need a company?', 'No. You can sell as a person from 18 years. For paid agents we need an identity check and a bank account in the same name. Free agents need neither.'],
  ['Will you bring me buyers?', 'People find agents by task in our catalog, and you get a page to share. We can’t promise a number of sales.'],
];
const Bubble = ({ mine, children, wait }: { mine?: boolean; children: ReactNode; wait: string }) => <span className={cn('max-w-4/5 motion-safe:animate-turns rounded-card px-4 py-2.5 text-sm', mine ? 'self-end bg-brand text-page' : 'self-start bg-page')} style={{ animationDelay: wait }}>{children}</span>;
const Tile = ({ title, text, className, children }: { title: string; text: string; className: string; children: ReactNode }) => <Rise className={cn('flex min-h-80 flex-col justify-between gap-8 overflow-hidden rounded-hero p-6 sm:p-8', className)}><div aria-hidden className="flex flex-1 flex-col justify-center gap-2.5">{children}</div><div><h3 className="text-title font-semibold tracking-tight">{title}</h3><p className="mt-2">{text}</p></div></Rise>;

/** Agents from everywhere ride through one piece of glass. */
const Belt = () => <div aria-hidden className="relative -mx-6 -my-6 flex h-60 items-center self-stretch overflow-hidden"><div className="flex w-max motion-safe:animate-belt">{[0, 1, 2, 3].map((n) => <div key={n} className="flex shrink-0 gap-8 pr-8">{PLATFORMS.slice(0, 10).map((p) => <ServiceIcon key={p.id} id={p.id} size={64} />)}</div>)}</div><Glass clear edge={46} className="absolute inset-0 m-auto size-36" /></div>;

export function Creators() {
  const ways = useApi('/v1/auth/methods'); const soon = ways.data?.payments === false; const { me } = useMe(); const hero = useRef<HTMLDivElement>(null); const end = useRef<HTMLElement>(null); const [bar, setBar] = useState(false); const [price, setPrice] = useState(24); const [buyers, setBuyers] = useState(40); const r = income(price * 100, buyers, 0.1);
  useEffect(() => { const q = new URLSearchParams(location.search); const raw = q.get('utm_source') ?? undefined; const from = { page: 'creators' as const, ...(raw && /^[\w .-]{1,60}$/.test(raw) ? { source: raw } : {}) }; keepFrom(from); track('landing_view', undefined, from); }, []);
  useEffect(() => { const seen = new Map<Element, boolean>(); const see = new IntersectionObserver((list) => { for (const x of list) seen.set(x.target, x.isIntersecting); setBar(![...seen.values()].some(Boolean)); }); if (hero.current) see.observe(hero.current); if (end.current) see.observe(end.current); return () => see.disconnect(); }, []);
  const range = (label: string, v: number, set: (n: number) => void, min: number, max: number, text: string) => <label className="flex flex-col gap-3"><span className="flex items-baseline justify-between"><span>{label}</span><span className="text-price font-semibold">{text}</span></span><input type="range" min={min} max={max} value={v} onChange={(e) => set(Number(e.target.value))} className="h-8 w-full accent-brand" /></label>;
  return <>
    <header className="wrap sticky top-3 z-20 mt-3"><Glass edge={22} className="flex items-center justify-between gap-3 py-2 pl-4 pr-2"><Logo /><div className="flex items-center gap-1 sm:gap-3">{me === null && <Link href="/sign-in?next=%2Fsupplier" className="flex min-h-11 items-center px-3 text-sm font-medium hover:underline">Sign in</Link>}<Go spot="top" look="ink" size="md" className="max-sm:hidden" /></div></Glass></header>
    <main id="main" className="flex flex-1 flex-col gap-24 pb-4 sm:gap-40">
      <section className="wrap flex flex-col items-center pt-10 text-center sm:pt-16"><h1 className="max-w-6xl text-balance text-mega font-semibold tracking-tighter">You built the agent. <br className="max-sm:hidden" />We bring the checkout.</h1><p className="mt-6 max-w-2xl text-balance text-lead text-muted">Paste the address of your agent. We take the payments, taxes, refunds and passwords of buyers.</p>
        <div ref={hero} className="mt-8 flex flex-wrap items-center justify-center gap-3"><Go spot="hero" /><a href="#how" className={cn(PILL, 'bg-panel', SIZE.xl)}>See how it works</a></div><p className="mt-4 text-sm text-muted">{soon ? 'Free to join. Free agents can go live now, paid sales open soon.' : 'Free to join. You pay a commission only when you sell.'}</p>
        <Film voice name="main" about="A drawn film. You built an agent, then comes the rest: clients, invoices, taxes, refunds. You paste its address, name a price, and many buyers use one agent." size={[1440, 810]} tall={[720, 900]} className="mt-10 w-full rounded-hero sm:mt-14" /></section>

      <section className="wrap"><Rise><H2 className="mx-auto max-w-4xl text-center">Where does your agent live?</H2><p className="mx-auto mt-4 max-w-xl text-center text-lead text-muted">Choose it and go straight to the right form.</p></Rise>
        <ul className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{PLATFORMS.map((p) => <li key={p.id}><Go spot={`live-${p.id}`} platform={p.id} className="h-full w-full flex-col items-start! gap-6! rounded-head! bg-panel! p-5! text-left! text-ink! hover:bg-accent! sm:p-6!"><ServiceIcon id={p.id} size={48} /><span className="flex w-full items-center justify-between gap-2 text-base sm:text-block">{p.name}<Icon name="right" size={20} className="shrink-0" /></span></Go></li>)}</ul>
        <p className="mt-6 text-center">No server at all? <Go spot="live-file" way="file" className="min-h-6! gap-0! px-0! text-base! bg-page! text-brand! underline sm:min-h-6!">Upload a file</Go></p></section>

      <section className="wrap"><Reading className="mx-auto max-w-5xl text-balance text-giant font-semibold tracking-tight" text="Building it was the good part. Then you look for clients, set it up for each one, send invoices, wait for the money, count the taxes and answer at night. You didn’t start for that." /></section>

      <section id="how" className="wrap scroll-mt-24"><Rise><H2 className="mx-auto max-w-4xl text-center">From an address to a product in three steps</H2></Rise>
        <ol className="mt-12 flex flex-col gap-5">{STEPS.map(([id, t, d, c], i) => <li key={id} className="lg:sticky lg:top-28"><div className={cn('grid items-center gap-6 overflow-hidden rounded-hero lg:grid-cols-2', c)}><div className="flex flex-col items-start gap-4 p-6 pt-8 sm:p-12"><span className="num flex size-11 items-center justify-center rounded-full bg-ink font-semibold text-page">{i + 1}</span><h3 className="text-giant font-semibold tracking-tight">{t}</h3><p className="max-w-md text-lead">{d}</p>{i === 0 && <Go spot="step-1" look="ink" className="mt-2" />}</div><Film name={id} about={`${t}. ${d}`} size={[960, 720]} /></div></li>)}</ol></section>

      <section className="wrap"><Rise><H2 className="max-w-4xl">You make the agent. We take the rest.</H2></Rise>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Tile className="bg-tag-blue-bg lg:col-span-2" title="Payments and renewals" text="Cards, receipts, subscriptions and refunds. We are the seller for the buyer, so bank disputes come to us.">{[['Order Desk, a month', '$19.00', '0s'], ['Order Desk, a month', '$19.00', '0.5s'], ['Pack of 200 runs', '$12.00', '1s']].map(([a, b, w]) => <span key={w} className="flex max-w-md motion-safe:animate-turns items-center gap-3 rounded-card bg-page px-4 py-3 text-sm" style={{ animationDelay: w }}><span className="flex size-8 items-center justify-center rounded-full bg-success-bg text-success"><Icon name="check" size={18} /></span>{a}<b className="num ml-auto font-semibold">{b}</b></span>)}</Tile>
          <Tile className="bg-warning-bg" title="Taxes" text="US sales tax and VAT are counted and paid by us. Your own income tax stays with you."><span className="flex motion-safe:animate-bob gap-2 text-giant font-semibold"><span>%</span><Icon name="right" size={56} /><Icon name="receipt" size={56} /></span></Tile>
          <Tile className="bg-tag-pink-bg" title="Passwords of buyers" text="They connect mail and other services with us. Your server never gets a password."><span className="flex motion-safe:animate-bob items-center gap-3"><ServiceIcon id="google" service="mail" size={56} /><ServiceIcon id="slack" size={56} /><ServiceIcon id="hubspot" size={56} /><Icon name="lock" size={36} /></span></Tile>
          <Tile className="bg-accent" title="Talk to buyers" text="One chat for questions and custom work. Files and history stay in one place."><Bubble wait="0s">Can it read PDF orders too?</Bubble><Bubble mine wait="0.7s">Yes, from today. Try it</Bubble></Tile>
          <Tile className="bg-success-bg" title="A bad night" text="Your server is silent? Buyers don’t pay for failed runs. Sales stop and open again by themselves."><span className="flex items-center gap-3 self-start rounded-card bg-page px-4 py-3 text-sm font-medium"><span className="size-3 motion-safe:animate-pulse rounded-full bg-success" />Your server answers again</span></Tile>
        </div></section>

      <section className="wrap"><Rise className="grid gap-10 rounded-hero bg-panel p-6 sm:p-12 lg:grid-cols-2 lg:gap-16"><div className="flex flex-col gap-8"><div><H2>What is left for you?</H2><p className="mt-4 text-lead text-muted">Move the sliders.</p></div>{range('Price a month', price, setPrice, 3, 200, `$${price}`)}{range('Buyers', buyers, setBuyers, 1, 1000, buyers.toLocaleString('en-US'))}<Go spot="count" look="ink" className="self-start max-lg:hidden" /></div>
        <div className="flex flex-col rounded-head bg-page p-6 sm:p-10"><p className="text-muted">Estimate for one month</p><p className="mt-1 text-giant font-semibold tracking-tight"><Running value={r.net} show={(n) => usd(n)} /></p><dl className="mt-6 flex flex-col gap-3">{([['Sales', r.gross], ['Payment fee, 2.9% + $0.30', -r.fee], ['Runs and models, 10% of the price', -r.runs], [`Commission, ${r.bps / 100}%`, -r.cut]] as [string, number][]).map(([n, c]) => <div key={n} className="flex justify-between gap-4 border-t pt-3"><dt>{n}</dt><dd className="whitespace-nowrap tabular-nums">{usd(c)}</dd></div>)}</dl><p className="mt-6 text-sm text-muted">This is an estimate, not a promise of income. Taxes of your country are not included.</p></div></Rise></section>

      <section className="wrap"><Rise><H2 className="max-w-4xl">Plain talk about money</H2></Rise><div className="mt-10 grid gap-4 lg:grid-cols-3">{[['10%', 'Commission on your first $10,000', `Then ${COMMISSION_LADDER.slice(1).map((l) => `${l.bps / 100}% from ${usdShort(l.from)}`).join(', ')}. We count it after the payment fee and the cost of runs.`], [`${HOLD_DAYS_NEW} days`, 'Until a new shop can take the money', `In this time buyers can ask for a refund. Later it is ${HOLD_DAYS} days. Payouts go out every week.`], ['$0', 'To join and to publish', 'No monthly fee for a shop. No sales, no commission.']].map(([n, t, d]) => <Rise key={n} className="rounded-hero border p-6 sm:p-8"><p className="text-giant font-semibold tracking-tight text-brand">{n}</p><h3 className="mt-6 text-block font-semibold">{t}</h3><p className="mt-2 text-muted">{d}</p></Rise>)}</div></section>

      <section className="wrap"><div className="grid items-center overflow-hidden rounded-hero bg-ink text-page lg:grid-cols-2"><div className="flex flex-col items-start gap-6 p-6 pt-10 sm:p-12"><H2>Your agent stays yours</H2><ul className="flex flex-col gap-4 text-lead">{['It works where it works now', 'Buyers never see your prompts or code', 'Your key is encrypted and goes only to your address', 'Leave when you want, the agent leaves with you'].map((x) => <li key={x} className="flex gap-3"><Icon name="check" size={24} className="mt-1 shrink-0" />{x}</li>)}</ul><Go spot="yours" look="white" className="mt-2" /></div><Film name="keys" about="A drawn film. The task of a buyer goes through Agentut to your server, the password stops at Agentut, the answer comes back to the buyer." size={[960, 800]} /></div></section>

      <section className="wrap grid gap-8 lg:grid-cols-[2fr_3fr]"><H2>Questions</H2><div>{FAQ.map(([q, a]) => <details key={q} className="group border-b"><summary className="flex min-h-16 items-center justify-between gap-4 py-4 text-lead font-medium">{q}<Icon name="plus" size={24} className="shrink-0 transition-transform group-open:rotate-45" /></summary><p className="max-w-2xl pb-6 text-muted">{a}</p></details>)}</div></section>

      <section ref={end} className="wrap"><div className="flex flex-col items-center gap-8 rounded-hero gradient-hero px-6 py-16 text-center text-page sm:py-24"><Belt /><h2 className="max-w-4xl text-balance text-mega font-semibold tracking-tighter">Put it on sale.</h2><p className="max-w-xl text-lead">The draft takes a few minutes. Nothing is public until you say so.</p><div className="flex flex-wrap justify-center gap-3"><Go spot="end" look="white" /><Go spot="end-here" way="here" className="border border-page bg-brand-dark/0!">Make a new one here</Go></div></div></section>
    </main>
    <footer className="wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-6 text-sm text-muted max-sm:pb-28"><p>Digital Demons LLC</p><nav aria-label="Legal" className="flex flex-wrap gap-x-5">{[['/sell', 'All about selling'], ['/docs', 'Docs'], ['/legal/terms', 'Terms'], ['/legal/privacy', 'Privacy']].map(([h, t]) => <Link key={h} href={h!} className="flex min-h-11 items-center hover:text-ink hover:underline">{t}</Link>)}</nav></footer>
    <div inert={!bar} className={cn('fixed inset-x-3 bottom-3 z-20 transition-transform duration-300 sm:hidden', bar ? 'translate-y-0' : 'translate-y-28')}><Glass edge={14} className="p-1.5"><Go spot="bar" className="w-full" /></Glass></div>
  </>;
}
