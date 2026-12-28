'use client';
import { Button, Chip, cn, Dialog, Icon } from '@agentut/ui';
import { useEffect, useRef, useState } from 'react';
import lessons from '@/content/clips.json';

type Take = { seconds: number; at: number[] };
export type Lesson = keyof typeof lessons;
const SIZE = { wide: [960, 600], tall: [390, 640] } as const;
/**
 * A short silent lesson filmed on the real screens (tests/e2e/clips). It plays by itself only in sight and never for people
 * who asked for less motion or save traffic. The steps are text, so the lesson is clear without the picture too.
 */
export function Clip({ id, narrow, className }: { id: Lesson; /** The steps go under the picture. */ narrow?: boolean; className?: string }) {
  const x = lessons[id]; const [size, setSize] = useState<'wide' | 'tall'>('wide'); const [load, setLoad] = useState(false); const [on, setOn] = useState(false); const [step, setStep] = useState(0); const v = useRef<HTMLVideoElement>(null); const box = useRef<HTMLDivElement>(null); const stopped = useRef(false); const calm = useRef(true); const jump = useRef<number | null>(null); const take: Take = x[size];
  useEffect(() => {
    const phone = matchMedia('(max-width: 639px)'); const fit = () => setSize(phone.matches ? 'tall' : 'wide'); fit(); phone.addEventListener('change', fit); calm.current = matchMedia('(prefers-reduced-motion: reduce)').matches || !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    const see = new IntersectionObserver(([e]) => { const p = v.current; if (!p || !e) return; if (!e.isIntersecting) p.pause(); else if (!calm.current && !stopped.current) { setLoad(true); requestAnimationFrame(() => void p.play().catch(() => {})); } }, { threshold: 0.6 }); if (box.current) see.observe(box.current);
    return () => { phone.removeEventListener('change', fit); see.disconnect(); };
  }, []);
  const play = () => { stopped.current = false; setLoad(true); requestAnimationFrame(() => void v.current?.play().catch(() => {})); };
  const go = (n: number) => { setStep(n); const p = v.current; if (!p) return; if (p.readyState > 0) p.currentTime = take.at[n]! + 0.05; else jump.current = take.at[n]! + 0.05; play(); };
  const [w, h] = SIZE[size]; const src = `/clips/${id}-${size}`;
  return <figure aria-label={x.title} className={cn('grid items-start gap-4', !narrow && 'lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-6', className)}>
    <div ref={box} className="relative mx-auto w-full max-w-72 overflow-hidden rounded-card border bg-panel sm:max-w-none"><video ref={v} key={src} width={w} height={h} poster={`${src}.webp`} src={load ? `${src}.mp4` : undefined} muted loop playsInline preload="none" tabIndex={-1} aria-hidden className="block h-auto w-full" onPlay={() => setOn(true)} onPause={() => setOn(false)} onLoadedMetadata={(e) => { if (jump.current !== null) { e.currentTarget.currentTime = jump.current; jump.current = null; } }} onTimeUpdate={(e) => { const t = e.currentTarget.currentTime; setStep(Math.max(0, take.at.filter((s) => s <= t).length - 1)); }} />
      <button type="button" aria-label={`${on ? 'Pause' : 'Play'}: ${x.title}`} onClick={() => { if (on) { stopped.current = true; v.current?.pause(); } else play(); }} className={cn('absolute flex items-center justify-center rounded-full bg-ink text-page', on ? 'bottom-2 right-2 size-11 opacity-60 hover:opacity-100 focus-visible:opacity-100' : 'inset-0 m-auto size-14')}><Icon name={on ? 'pause' : 'play'} size={on ? 18 : 26} /></button></div>
    <figcaption><p className="mb-2 font-semibold">{x.title}</p><ol className="flex flex-col">{x.steps.map((t, n) => <li key={t}><button type="button" aria-current={n === step ? 'step' : undefined} onClick={() => go(n)} className={cn('flex min-h-11 w-full items-start gap-3 rounded-ctl px-2 py-2 text-left text-sm', n === step ? 'bg-accent' : 'text-muted hover:bg-panel')}><span aria-hidden className={cn('num flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold', n === step ? 'bg-brand text-page' : 'bg-panel text-ink')}>{n + 1}</span><span className="pt-0.5">{t}</span></button></li>)}</ol></figcaption></figure>;
}
/** Several lessons in one place. */
export function Clips({ ids }: { ids: Lesson[] }) {
  const [id, setId] = useState(ids[0]!);
  return <div className="flex flex-col gap-4"><div role="group" aria-label="Lessons" className="flex flex-wrap gap-2">{ids.map((x) => <Chip key={x} on={x === id} onClick={() => setId(x)}>{lessons[x].title}</Chip>)}</div><Clip key={id} id={id} /></div>;
}
/** A quiet button next to the place where the lesson helps. */
export function ShowHow({ id, className }: { id: Lesson; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><Button look="text" icon="play" className={cn('min-h-11!', className)} onClick={() => setOpen(true)}>Show me how</Button><Dialog open={open} onClose={() => setOpen(false)} title="How it works" wide><Clip id={id} narrow /></Dialog></>;
}
