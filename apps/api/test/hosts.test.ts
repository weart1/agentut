import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowedOrigins } from '../src/core/api.js';
import { config } from '../src/core/config.js';
import { sharedHost } from '../src/core/session.js';
import { useKit } from './kit.js';

const k = useKit(); const was = { web: config.WEB_URL, work: config.WORK_URL }; const device = { id: 'device-web-1', name: 'Browser', platform: 'web' };
beforeAll(() => { config.WEB_URL = 'https://agentut.example'; config.WORK_URL = 'https://app.agentut.example'; }); afterAll(() => { config.WEB_URL = was.web; config.WORK_URL = was.work; });
let base = ''; const post = (path: string, body: unknown, jar: Record<string, string> = {}, origin = 'https://app.agentut.example') => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-agentut-csrf': '1', 'idempotency-key': crypto.randomUUID(), origin, cookie: Object.entries(jar).map(([a, b]) => `${a}=${b}`).join('; ') }, body: JSON.stringify(body) });
const read = (r: Response) => r.headers.getSetCookie(); const jarOf = (l: string[]) => Object.fromEntries(l.map((c) => c.split(';')[0]!.split('=') as [string, string]));

describe('one sign-in for the site and the workspace', () => {
  it('both hosts read the session, a refresh from the other host works, and signing out ends both', async () => {
    base = k.url; const s = await (await post('/v1/auth/email/start', { email: 'two@test.example' })).json(); const r = await post('/v1/auth/email/verify', { email: 'two@test.example', code: s.dev_code ?? s.code, device }); const set = read(r); expect(set.map((c) => c.split('=')[0])).toEqual(['agt_all_at', 'agt_all_rt', 'agt_all_device']);
    for (const c of set) { expect(c).toContain('Domain=agentut.example'); expect(c).toContain('HttpOnly'); expect(c).toContain('Secure'); expect(c).toContain('SameSite=Lax'); }
    // The other host has a number of the device of its own; the shared one counts. Two hosts may ask in the same moment.
    const jar = jarOf(set); const two = await Promise.all([1, 2].map((n) => post('/v1/auth/refresh', { device_id: `other-host-${n}`, audience: 'app' }, jar))); expect(two.map((x) => x.status)).toEqual([200, 200]);
    // The answers come in any order, so the browser may keep either of them. When one is used, the other is dead.
    const [a] = two.map((x) => jarOf(read(x))); const last = await post('/v1/auth/refresh', { device_id: 'x-other', audience: 'app' }, { ...jar, ...a }); const next = jarOf(read(last)); expect(last.status).toBe(200); expect(next.agt_all_rt).toBeTruthy(); const out = await post('/v1/auth/logout', { audience: 'app' }, { ...jar, ...next }); expect(read(out).filter((c) => /Domain=agentut\.example/.test(c) && /1970/.test(c))).toHaveLength(2); expect((await fetch(`${base}/v1/me`, { headers: { cookie: `agt_all_at=${next.agt_all_at}` } })).status).toBe(401);
  });
  it('of two answers that came together only one works after the other was used', async () => {
    const s = await (await post('/v1/auth/email/start', { email: 'twin@test.example' })).json(); const jar = jarOf(read(await post('/v1/auth/email/verify', { email: 'twin@test.example', code: s.dev_code ?? s.code, device }))); const body = { device_id: 'x-other', audience: 'app' }; const [a, b] = (await Promise.all([1, 2].map(() => post('/v1/auth/refresh', body, jar)))).map((x) => jarOf(read(x)));
    await k.travel(60_000); expect((await post('/v1/auth/refresh', body, { ...jar, ...b })).status).toBe(200); await k.travel(60_000); expect((await post('/v1/auth/refresh', body, { ...jar, ...a })).status).toBe(401);
  });
  it('a request from any other address is refused, and the workspace must be a subdomain', async () => {
    expect((await post('/v1/auth/logout', { audience: 'app' }, { agt_all_at: 'x' }, 'https://evil.agentut.example')).status).toBe(403); expect(allowedOrigins().has('https://app.agentut.example')).toBe(true); config.WORK_URL = 'https://app.other.example'; try { expect(() => sharedHost()).toThrow('subdomain'); } finally { config.WORK_URL = 'https://app.agentut.example'; }
  });
});
