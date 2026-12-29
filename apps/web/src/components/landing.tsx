'use client';
import { cn, Icon } from '@agentut/ui';
import { Glass } from './glass';
import { useEffect, useRef, useState, type ReactNode } from 'react';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const saves = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
/** Comes up when it is reached. Without scripts and for people who asked for less motion it is simply there. */
export function Rise({ children, className, wait = 0 }: { children: ReactNode; className?: string; wait?: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const e = box.current; if (!e || calm() || e.getBoundingClientRect().top < innerHeight * 0.9) return; e.style.opacity = '0'; e.style.transform = 'translateY(48px)'; const see = new IntersectionObserver(([x]) => { if (!x?.isIntersecting) return; see.disconnect(); e.style.transition = `opacity 0.7s ease-out ${wait}ms, transform 0.9s cubic-bezier(0.16, 1, 0.3, 1) ${wait}ms`; e.style.opacity = ''; e.style.transform = ''; }, { rootMargin: '0px 0px -8% 0px' }); see.observe(e); return () => { see.disconnect(); e.style.opacity = ''; e.style.transform = ''; }; }, [wait]);
  return <div ref={box} className={className}>{children}</div>;
}
/** A long thought whose words get their colour while the page moves. */
export function Reading({ text, className }: { text: string; className?: string }) {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => { const e = box.current; if (!e || calm()) return; const all = [...e.children] as HTMLElement[]; let wait = 0; const paint = () => { wait = 0; const r = e.getBoundingClientRect(); const k = (innerHeight * 0.85 - r.top) / (r.height + innerHeight * 0.35); all.forEach((w, i) => { w.style.opacity = String(Math.min(1, Math.max(0.16, (k * (all.length + 4) - i) / 4))); }); }; const move = () => { wait ||= requestAnimationFrame(paint); }; for (const w of all) w.style.transition = 'opacity 0.2s linear'; paint(); addEventListener('scroll', move, { passive: true }); addEventListener('resize', move); return () => { cancelAnimationFrame(wait); removeEventListener('scroll', move); removeEventListener('resize', move); for (const w of all) w.style.opacity = ''; }; }, []);
  return <p ref={box} className={className}>{text.split(' ').map((w, i) => <span key={i}>{w} </span>)}</p>;
}
/** A drawn film (apps/web/film). It plays in sight without sound; a person can stop it, and turn the sound on if it has one. */
export function Film({ name, about, size, tall, voice, className }: { name: string; about: string; size: [number, number]; /** There is another cut for phones. */ tall?: [number, number]; voice?: boolean; className?: string }) {
  const v = useRef<HTMLVideoElement>(null); const stopped = useRef(false); const [on, setOn] = useState(false); const [loud, setLoud] = useState(false); const [phone, setPhone] = useState(false); const [load, setLoad] = useState(false);
  useEffect(() => { const q = matchMedia('(max-width: 640px)'); const fit = () => setPhone(q.matches); fit(); q.addEventListener('change', fit); return () => q.removeEventListener('change', fit); }, []);
  useEffect(() => { const e = v.current; if (!e) return; const see = new IntersectionObserver(([x]) => { if (!x?.isIntersecting) return e.pause(); if (stopped.current || calm() || saves()) return; setLoad(true); requestAnimationFrame(() => void e.play().catch(() => {})); }, { threshold: 0.35 }); see.observe(e); return () => see.disconnect(); }, [phone]);
  const src = `/film/${tall ? `${name}-${phone ? 'tall' : 'wide'}` : name}`; const [w, h] = tall && phone ? tall : size; const play = () => { stopped.current = false; setLoad(true); requestAnimationFrame(() => void v.current?.play().catch(() => {})); };
  const button = 'flex min-h-11 items-center justify-center gap-2 rounded-full text-sm font-medium text-ink hover:bg-page/50';
  return <figure aria-label={about} className={cn('relative overflow-hidden', className)}><video ref={v} key={src} width={w} height={h} poster={`${src}.webp`} src={load ? `${src}.mp4` : undefined} muted={!loud} loop playsInline preload="none" tabIndex={-1} aria-hidden className="block h-auto w-full" onPlay={() => setOn(true)} onPause={() => setOn(false)} />
    <div className={`absolute right-3 flex gap-2 sm:bottom-5 sm:right-5 ${voice ? 'max-sm:top-3' : 'max-sm:bottom-3'}`}>{voice && <Glass><button type="button" aria-pressed={loud} className={cn(button, 'px-4')} onClick={() => { const e = v.current; if (!loud) { if (e?.readyState) e.currentTime = 0; play(); } setLoud(!loud); }}><Icon name={loud ? 'mute' : 'play'} size={18} />{loud ? 'Sound off' : 'Play with sound'}</button></Glass>}<Glass><button type="button" aria-label={`${on ? 'Pause' : 'Play'} the film`} className={cn(button, 'w-11')} onClick={() => { if (on) { stopped.current = true; v.current?.pause(); } else play(); }}><Icon name={on ? 'pause' : 'play'} size={18} /></button></Glass></div></figure>;
}
/** A number that runs to its new value. */
export function Running({ value, show }: { value: number; show: (n: number) => string }) {
  const [n, setN] = useState(value); const now = useRef(value);
  useEffect(() => { if (calm()) { now.current = value; setN(value); return; } const from = now.current; const t0 = performance.now(); let id = 0; const step = (t: number) => { const k = Math.min(1, (t - t0) / 450); now.current = Math.round(from + (value - from) * (1 - (1 - k) ** 3)); setN(now.current); if (k < 1) id = requestAnimationFrame(step); }; id = requestAnimationFrame(step); return () => cancelAnimationFrame(id); }, [value]);
  return <><span aria-hidden>{show(n)}</span><span className="sr-only" aria-live="polite">{show(value)}</span></>;
}
