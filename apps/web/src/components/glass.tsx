'use client';
import { cn } from '@agentut/ui';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** Only the engine of Chrome and Edge bends what lies behind an element. Others say they can and draw nothing, so we ask for the engine. */
const bends = () => !!(navigator as { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands.some((b) => b.brand === 'Chromium');
/**
 * How far the light moves in every point of a piece of glass with a round edge. The middle is flat and moves nothing;
 * the edge is a convex curve, and by the law of Snell a ray that enters there comes from closer to the middle.
 * Red keeps the way along x and green along y, 128 means "stays".
 */
function lens(w: number, h: number, edge: number): { map: string; far: number } {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!; const img = g.createImageData(w, h); const r = Math.min(w, h) / 2; const dx = new Float32Array(w * h), dy = new Float32Array(w * h); let far = 0.001;
  const height = (t: number) => (1 - (1 - t) ** 4) ** 0.25; const bend = (t: number) => { const slope = (height(Math.min(1, t + 0.01)) - height(Math.max(0, t - 0.01))) / 0.02; const a = Math.atan(slope); return Math.tan(a - Math.asin(Math.sin(a) / 1.5)) * (height(t) + 0.35) * edge * Math.min(1, t * 6) ** 0.5 * 0.8; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const cx = Math.min(w - r, Math.max(r, x + 0.5)); const cy = Math.min(h - r, Math.max(r, y + 0.5)); const vx = cx - x - 0.5, vy = cy - y - 0.5; const d = Math.hypot(vx, vy); const deep = r - d; if (deep <= 0 || deep >= edge || !d) continue; const m = bend(deep / edge); const i = y * w + x; dx[i] = (vx / d) * m; dy[i] = (vy / d) * m; far = Math.max(far, m); }
  for (let i = 0; i < w * h; i++) img.data.set([Math.round(127.5 + (dx[i]! / far) * 127.5), Math.round(127.5 + (dy[i]! / far) * 127.5), 128, 255], i * 4);
  g.putImageData(img, 0, 0); return { map: c.toDataURL(), far: far * 2 };
}
/** A capsule or a circle of glass over what moves behind it. It is for controls, never for long text. */
export function Glass({ children, className, clear, edge = 16 }: { children?: ReactNode; className?: string; /** Without frost: only for a lens that has no words on it. */ clear?: boolean; /** Width of the round edge. */ edge?: number }) {
  const box = useRef<HTMLDivElement>(null); const id = `glass${useId().replace(/\W/g, '')}`; const [f, setF] = useState<{ w: number; h: number; map: string; far: number } | null>(null);
  useEffect(() => { const e = box.current; if (!e || !bends() || (!clear && !matchMedia('(hover: hover)').matches)) return; /* on phones the wide pieces stay plain frost, it is lighter */ let wait = 0; const see = new ResizeObserver(() => { clearTimeout(wait); wait = window.setTimeout(() => { const [w, h] = [e.offsetWidth, e.offsetHeight]; if (w && h) setF((old) => (old?.w === w && old.h === h ? old : { w, h, ...lens(w, h, Math.min(edge, h / 2)) })); }, 60); }); see.observe(e); return () => { clearTimeout(wait); see.disconnect(); }; }, [edge, clear]);
  return <div ref={box} className={cn('isolate rounded-full', !/\b(absolute|fixed|sticky)\b/.test(className ?? '') && 'relative', className)}>
    {f && <svg aria-hidden width="0" height="0" className="absolute"><filter id={id} x="0" y="0" width={f.w} height={f.h} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" colorInterpolationFilters="sRGB"><feImage href={f.map} x="0" y="0" width={f.w} height={f.h} preserveAspectRatio="none" result="map" /><feGaussianBlur in="map" stdDeviation="1.5" result="soft" /><feDisplacementMap in="SourceGraphic" in2="soft" scale={f.far} xChannelSelector="R" yChannelSelector="G" result="bent" /><feGaussianBlur in="bent" stdDeviation="0.5" /></filter></svg>}
    <span aria-hidden className={cn('absolute inset-0 -z-10 rounded-full', clear ? 'glass-clear' : 'glass')} style={f ? { backdropFilter: `blur(${clear ? 0 : 3}px) url(#${id}) saturate(1.6)` } : undefined} />{children}</div>;
}
