import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Browser, Locator, Page } from '@playwright/test';
import { quiet, signIn, WEB } from '../lib';

/** Films the real screens: a pointer, slow typing, and nothing of the loading. The words go next to the picture, not into it. */
export const SIZES = { wide: { width: 960, height: 600, scale: 1.5 }, tall: { width: 390, height: 640, scale: 2 } } as const; export type Size = keyof typeof SIZES;
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url)); const PUBLIC = here('../../../apps/web/public/clips/'); const LIST = here('../../../apps/web/src/content/clips.json'); const PARTS = here('../.clips/');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Film {
  private frames: { t: number; data: Buffer }[] = []; private skipped = 0; private began = 0; private rolling = false; private cdp: any; private at = { x: 0, y: 0 }; private steps: { t: number; text: string }[] = []; private cover = 0;
  constructor(readonly page: Page, readonly size: Size) {}
  private now() { return (performance.now() - this.began - this.skipped) / 1000; }
  async start() {
    this.cdp = await this.page.context().newCDPSession(this.page); this.cdp.on('Page.screencastFrame', (f: any) => { void this.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); if (this.rolling) this.frames.push({ t: this.now(), data: Buffer.from(f.data, 'base64') }); });
    const s = SIZES[this.size]; this.at = { x: s.width * 0.6, y: s.height * 0.75 }; await this.pointer(0); this.began = performance.now(); await this.still(); this.rolling = true; await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: s.width * s.scale, maxHeight: s.height * s.scale });
  }
  private async still() { this.frames.push({ t: Math.max(0, this.now()), data: await this.page.screenshot({ type: 'jpeg', quality: 92 }) }); }
  /** Work that nobody needs to see: loading, payment processing, preparation. */
  async cut(work: () => Promise<unknown>) { this.rolling = false; const t = performance.now(); await work(); await this.page.waitForLoadState('networkidle').catch(() => {}); await this.pointer(0); await wait(350); const shot = await this.page.screenshot({ type: 'jpeg', quality: 92 }); this.skipped += performance.now() - t; this.frames.push({ t: this.now(), data: shot }); this.rolling = true; }
  say(text: string) { this.steps.push({ t: Math.round(this.now() * 10) / 10, text }); }
  hold = (ms: number) => wait(ms);
  poster() { this.cover = this.now(); }
  /** The pointer lives in the top layer, above dialogs. */
  private async pointer(ms: number, press = false) {
    await this.page.evaluate(({ x, y, ms, press, touch }) => {
      let e = document.getElementById('film-pointer'); if (!e) { e = document.createElement('div'); e.id = 'film-pointer'; e.setAttribute('popover', 'manual'); e.setAttribute('aria-hidden', 'true'); Object.assign(e.style, { position: 'fixed', inset: 'auto', left: '0', top: '0', margin: '0', padding: '0', border: '0', background: 'none', overflow: 'visible', pointerEvents: 'none', width: '0', height: '0' });
        const dot = document.createElement('div'); Object.assign(dot.style, { position: 'absolute', left: '-22px', top: '-22px', width: '44px', height: '44px', borderRadius: '50%', background: 'rgba(20,83,255,.28)', transform: `scale(${touch ? 0.7 : 0})` }); e.append(dot);
        if (!touch) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); Object.assign(s.style, { position: 'absolute', left: '-4px', top: '-3px', width: '30px', height: '30px', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.35))' }); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M3 2l7 18 2.6-7.4L20 10z'); p.setAttribute('fill', '#0b1230'); p.setAttribute('stroke', '#fff'); p.setAttribute('stroke-width', '1.6'); p.setAttribute('stroke-linejoin', 'round'); s.append(p); e.append(s); }
        document.documentElement.append(e); }
      try { if (e.matches(':popover-open')) e.hidePopover(); e.showPopover(); } catch { /* an old engine */ }
      e.animate([{ transform: e.style.transform || `translate(${x}px,${y}px)` }, { transform: `translate(${x}px,${y}px)` }], { duration: ms, easing: 'cubic-bezier(.3,0,.2,1)', fill: 'none' }); e.style.transform = `translate(${x}px,${y}px)`;
      if (press) (e.firstChild as HTMLElement).animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 450, easing: 'ease-out' });
    }, { ...this.at, ms, press, touch: this.size === 'tall' });
  }
  async show(l: Locator, where: ScrollLogicalPosition = 'center') { await l.first().evaluate((e, block) => e.scrollIntoView({ behavior: 'smooth', block }), where); await wait(750); }
  async move(l: Locator) { const e = l.first(); await e.waitFor(); const box = (await e.boundingBox())!; const v = SIZES[this.size]; if (box.y < 60 || box.y + Math.min(box.height, 200) > v.height - 70) await this.show(e); const b = (await e.boundingBox())!; this.at = { x: b.x + Math.min(b.width * 0.55, b.width - 8), y: b.y + Math.min(b.height * 0.6, 60) }; await this.pointer(650); await wait(750); }
  /** `after` is what must be on the screen: the way there is cut out when it is long. */
  async click(l: Locator, after?: Locator) { await this.move(l); await this.pointer(0, true); await wait(180); if (after) await this.cut(async () => { await l.first().click(); await after.first().waitFor({ timeout: 40_000 }); }); else await l.first().click(); await this.pointer(0); await wait(650); }
  async type(l: Locator, text: string) { await this.move(l); await l.first().click(); await l.first().pressSequentially(text, { delay: 38 }); await wait(450); }
  async choose(l: Locator, value: string | { label: string } | { index: number }) { await this.move(l); await this.pointer(0, true); await l.first().selectOption(value); await wait(600); }
  async end(id: string, title: string) {
    await wait(1600); this.rolling = false; const s = Math.round(this.now() * 10) / 10; await this.cdp.send('Page.stopScreencast').catch(() => {}); const dir = `${PARTS}${id}-${this.size}/`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); mkdirSync(PUBLIC, { recursive: true });
    const f = this.frames.sort((a, b) => a.t - b.t); let list = 'ffconcat version 1.0\n'; f.forEach((x, i) => { writeFileSync(`${dir}${i}.jpg`, x.data); list += `file ${i}.jpg\nduration ${Math.max(0.01, (f[i + 1]?.t ?? s) - x.t).toFixed(3)}\n`; }); writeFileSync(`${dir}list.txt`, `${list}file ${f.length - 1}.jpg\n`);
    const { width, height, scale } = SIZES[this.size]; const fit = `scale=${width * scale}:${height * scale}:flags=lanczos`; const out = `${PUBLIC}${id}-${this.size}`;
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-i', `${dir}list.txt`, '-vf', `${fit},fps=24,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '29', '-tune', 'animation', '-movflags', '+faststart', '-an', `${out}.mp4`]);
    const best = f.filter((x) => x.t <= this.cover + 0.05).length - 1; execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${dir}${Math.max(0, best)}.jpg`, '-vf', fit, '-quality', '78', `${out}.webp`]);
    writeFileSync(`${PARTS}${id}-${this.size}.json`, JSON.stringify({ id, size: this.size, title, seconds: s, steps: this.steps })); rmSync(dir, { recursive: true, force: true });
    const all: Record<string, any> = {}; for (const n of readdirSync(PARTS).filter((x) => x.endsWith('.json')).sort()) { const p = JSON.parse(readFileSync(PARTS + n, 'utf8')); const c = (all[p.id] ??= { title: p.title, steps: p.steps.map((x: any) => x.text) }); c[p.size] = { seconds: p.seconds, at: p.steps.map((x: any) => x.t) }; } writeFileSync(LIST, `${JSON.stringify(all, null, 1)}\n`);
  }
}
export async function studio(browser: Browser, size: Size, who: string, state?: string) {
  const { width, height, scale } = SIZES[size]; const c = await browser.newContext({ baseURL: WEB, viewport: { width, height }, deviceScaleFactor: scale, hasTouch: size === 'tall', reducedMotion: 'no-preference', timezoneId: 'America/New_York', locale: 'en-US', ...(state ? { storageState: state } : {}) }); await quiet(c);
  // The local address and the note of the practice model would only confuse in a lesson.
  await c.addInitScript(() => { const tidy = () => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.nodeValue!.includes('http://localhost:3000')) n.nodeValue = n.nodeValue!.replaceAll('http://localhost:3000', 'https://agentut.site'); if (n.nodeValue!.startsWith('Made by the practice model')) (n.parentElement!.closest('p') ?? n.parentElement!).style.display = 'none'; } }; addEventListener('DOMContentLoaded', () => new MutationObserver(tidy).observe(document.body, { childList: true, subtree: true })); });
  if (!state) await signIn(c, who); return new Film(await c.newPage(), size);
}
