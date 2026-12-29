import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';

export const WEB = process.env.WEB_URL ?? 'http://localhost:3000'; export const ADMIN = process.env.ADMIN_URL ?? 'http://localhost:3003';
export const demo = (name: string) => `${name}@demo.agentut.example`;
const SECRET = 'JBSWY3DPEHPK3PXP';
/** The code of the authenticator app for the demo accounts. */
export function totp(at = Date.now(), secret = SECRET) { const bits = [...secret].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join(''); const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))); const n = Buffer.alloc(8); n.writeBigUInt64BE(BigInt(Math.floor(at / 30_000))); const h = createHmac('sha1', key).update(n).digest(); const o = h[19]! & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0'); }
/** Signs in through the API of the site. The sign-in screens have their own test. */
export async function signIn(c: BrowserContext, email: string, o: { base?: string; audience?: 'app' | 'staff' } = {}) {
  const base = o.base ?? WEB; const audience = o.audience ?? 'app'; const device = { id: randomUUID(), name: 'Browser test', platform: 'web' }; const post = async (u: string, data: unknown) => { const r = await c.request.post(`${base}/api${u}`, { data, headers: { 'x-agentut-csrf': '1', 'idempotency-key': randomUUID() } }); expect(r.ok(), `${u}: ${r.status()} ${await r.text()}`).toBeTruthy(); return r.json(); };
  const s = await post('/v1/auth/email/start', { email, audience }); const r = await post('/v1/auth/email/verify', { email, code: s.dev_code, audience, device, country: 'US', timezone: 'America/New_York', adult: true }); if (r.mfa_required) await post('/v1/auth/mfa', { ticket: r.ticket, code: totp() });
}
export async function open(browser: Browser, email: string | null, o: { base?: string; audience?: 'app' | 'staff'; width?: number } = {}): Promise<Page> { const w = o.width ?? 1440; const c = await browser.newContext({ baseURL: o.base ?? WEB, viewport: { width: w, height: w < 700 ? 844 : 900 }, reducedMotion: 'reduce', timezoneId: 'America/New_York' }); await quiet(c); if (email) await signIn(c, email, o); return c.newPage(); }
export const stateFile = (who: string) => `.auth/${who}.json`;
/** Opens a context of an account that `auth.setup.ts` signed in. */
export async function saved(browser: Browser, who: string | null, o: { base?: string; width?: number } = {}) { const w = o.width ?? 1440; const c = await browser.newContext({ baseURL: o.base ?? WEB, viewport: { width: w, height: w < 700 ? 844 : 900 }, reducedMotion: 'reduce', timezoneId: 'America/New_York', ...(who ? { storageState: stateFile(who) } : {}) }); await quiet(c); return c; }
/** The cookie notice is answered once, so it doesn't cover the page. */
export const quiet = (c: BrowserContext) => c.addInitScript(() => { localStorage.setItem('agt_consent', JSON.stringify({ analytics: false, marketing: false, at: '' })); });
export const fresh = () => `e2e-${randomUUID().slice(0, 12)}@demo.agentut.example`;
export async function call(p: Page | BrowserContext, method: string, path: string, data?: unknown, base = WEB) { const c = 'request' in p ? p.request : (p as BrowserContext).request; const r = await c.fetch(`${base}/api${path}`, { method, data, headers: { 'x-agentut-csrf': '1', 'idempotency-key': randomUUID() } }); const body = await r.json().catch(() => null); if (!r.ok()) throw new Error(`${method} ${path}: ${r.status()} ${JSON.stringify(body)}`); return body; }
