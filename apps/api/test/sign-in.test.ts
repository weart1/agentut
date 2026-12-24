import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { useKit } from './kit.js';

const k = useKit(); const device = { id: 'device-one-1', name: 'Phone', platform: 'ios' };
const totp = (secret: string, ms: number) => { const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of secret) bits += a.indexOf(c).toString(2).padStart(5, '0'); const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))); const t = Buffer.alloc(8); t.writeBigUInt64BE(BigInt(Math.floor(ms / 30_000))); const h = createHmac('sha1', key).update(t).digest(); const o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); };
const enter = async (email: string, d = device) => { const g = k.guest(); const s = await g.post('/v1/auth/email/start', { email }); return g.post('/v1/auth/email/verify', { email, code: s.dev_code ?? s.code, device: d }); };

describe('sign-in', () => {
  it('creates an account with a code from the email; a code works once', async () => {
    const g = k.guest(); const s = await g.post('/v1/auth/email/start', { email: 'new@test.example' }); const code = s.dev_code ?? s.code; const r = await g.post('/v1/auth/email/verify', { email: 'new@test.example', code, device }); expect(r.access_token).toBeTruthy(); expect((await g.no('POST', '/v1/auth/email/verify', { email: 'new@test.example', code, device })).status).toBe(400);
    g.token = r.access_token; const me = await g.get('/v1/me'); expect(me.email ?? me.user?.email).toBe('new@test.example');
  });
  it('answers the same for known and unknown addresses', async () => { const a = await k.guest().post('/v1/auth/email/start', { email: 'new@test.example' }); const b = await k.guest().post('/v1/auth/email/start', { email: 'nobody@test.example' }); expect(Object.keys(a)).toEqual(Object.keys(b)); });
  it('closes the way after wrong codes', async () => { const g = k.guest(); await g.post('/v1/auth/email/start', { email: 'brute@test.example' }); const codes = []; for (let i = 0; i < 8; i++) codes.push((await g.no('POST', '/v1/auth/email/verify', { email: 'brute@test.example', code: '000000', device })).status); expect(codes.at(-1)).toBe(429); });
  it('SEC-9: a stolen refresh token is useless and closes the whole session', async () => {
    const a = await enter('victim@test.example'); const g = k.guest(); const fresh = await g.post('/v1/auth/refresh', { refresh_token: a.refresh_token, device_id: device.id }); expect(fresh.refresh_token).not.toBe(a.refresh_token);
    expect((await g.no('POST', '/v1/auth/refresh', { refresh_token: a.refresh_token, device_id: 'device-two-2' })).status).toBe(401); expect((await g.no('POST', '/v1/auth/refresh', { refresh_token: fresh.refresh_token, device_id: device.id })).status).toBe(401); g.token = fresh.access_token; expect((await g.no('GET', '/v1/me')).status).toBe(401);
    expect(await k.db.s.one("select 1 from security_events where kind = 'refresh_reused'")).toBeTruthy();
  });
  it('asks for the second step when it is on', async () => {
    const p = await k.person({ email: 'two@test.example' }); const s = await p.post('/v1/me/totp/start'); const on = await p.post('/v1/me/totp', { id: s.id, code: totp(s.secret, k.clock.ms()) }); expect(on.recovery_codes ?? on.codes).toHaveLength(10); await k.travel(60_000);
    const first = await enter('two@test.example', { ...device, id: 'device-three-3' }); expect(first.access_token).toBeUndefined(); expect(first.mfa_required).toBe(true); const done = await k.guest().post('/v1/auth/mfa', { ticket: first.ticket, code: totp(s.secret, k.clock.ms()) }); expect(done.access_token).toBeTruthy();
  });
  it('keeps browser tokens in cookies that scripts cannot read and refuses requests of other sites', async () => {
    const g = k.guest(); const s = await g.post('/v1/auth/email/start', { email: 'web@test.example' }); const r = await g.call('POST', '/v1/auth/email/verify', { email: 'web@test.example', code: s.dev_code ?? s.code, device: { id: 'browser-one-1', name: 'Browser', platform: 'web' } }); expect(r.body.access_token).toBeUndefined(); const set = r.headers.getSetCookie(); expect(set).toHaveLength(2); for (const c of set) expect(c).toMatch(/HttpOnly/);
    const cookie = set.map((c) => c.split(';')[0]).join('; '); expect((await g.call('GET', '/v1/me', undefined, { cookie })).status).toBe(200); const bad = await g.no('PATCH', '/v1/me', { name: 'Mallory' }, { cookie, origin: 'https://evil.example' }); expect(bad.code).toBe('cross_site'); expect((await g.no('PATCH', '/v1/me', { name: 'Mallory' }, { cookie })).code).toBe('cross_site'); expect((await g.call('PATCH', '/v1/me', { name: 'Ann' }, { cookie, origin: 'http://localhost:3000', 'x-agentut-csrf': '1' })).status).toBe(200);
  });
  it('an access token lives ten minutes', async () => { const p = await k.person(); await p.get('/v1/me'); await k.travel(11 * 60_000); expect((await p.no('GET', '/v1/me')).status).toBe(401); });
  it('an app token does not open the console, and a removed employee loses access at once', async () => { const p = await k.person(); expect((await p.no('GET', '/v1/staff/me')).status).toBe(401); const e = await k.employee('support'); await e.get('/v1/staff/me'); await k.db.s.q('update staff set active = false where user_id = $1', [e.id]); expect((await e.no('GET', '/v1/staff/me')).status).toBeGreaterThanOrEqual(401); });
  it('an app signs in through the browser, once, and only after the person agrees', async () => {
    const g = k.guest(); const d = { id: 'mac-studio-1', name: 'MacBook of Kim', platform: 'macos' }; const s = await g.post('/v1/auth/device/start', { device: d }); expect(s.url).toContain(`/device?code=${s.code}`); expect(await g.post('/v1/auth/device/token', { id: s.id, secret: s.secret })).toEqual({ pending: true }); expect((await g.no('POST', '/v1/auth/device/token', { id: s.id, secret: 'guess' })).code).toBe('expired');
    const p = await k.person(); expect(await p.get(`/v1/auth/device/${s.code}`)).toMatchObject({ name: 'MacBook of Kim', platform: 'macos' }); await p.post('/v1/auth/device/decision', { code: s.code, allow: true }); const t = await g.post('/v1/auth/device/token', { id: s.id, secret: s.secret }); g.token = t.access_token; expect((await g.get('/v1/me')).id).toBe(p.id); expect((await k.guest().no('POST', '/v1/auth/device/token', { id: s.id, secret: s.secret })).status).toBe(403);
    const x = await k.guest().post('/v1/auth/device/start', { device: d }); await p.post('/v1/auth/device/decision', { code: x.code, allow: false }); expect((await k.guest().no('POST', '/v1/auth/device/token', { id: x.id, secret: x.secret })).message).toBe('This sign-in was refused');
  });
  it('APP-2: an app proves with the key of the device that the owner agreed right now', async () => {
    const p = await k.person(); const app = await k.sign(p.user, 'app', 'ios'); const { publicKey, privateKey } = generateKeyPairSync('ed25519'); const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'); expect((await p.no('POST', '/v1/auth/device-key', { public_key: raw })).code).toBe('not_available'); await app.post('/v1/auth/device-key', { public_key: raw }); await k.travel(5 * 60_000);
    const c = await app.post('/v1/auth/reauth/start', { method: 'device' }); const other = generateKeyPairSync('ed25519').privateKey; const by = (key: typeof other, value: string) => sign(null, Buffer.from(`agentut-reauth:${value}`), key).toString('base64url'); expect((await app.no('POST', '/v1/auth/reauth', { method: 'device', id: c.id, signature: by(other, c.challenge) })).status).toBe(401); expect((await app.no('POST', '/v1/auth/reauth', { method: 'device', id: c.id, signature: by(privateKey, c.challenge) })).code).toBe('expired');
    const n = await app.post('/v1/auth/reauth/start', { method: 'device' }); await app.post('/v1/auth/reauth', { method: 'device', id: n.id, signature: by(privateKey, n.challenge) }); expect((await k.db.s.one('select reauth_at from sessions where user_id = $1 and platform = $2', [p.id, 'ios']))!.reauth_at.getTime()).toBeGreaterThan(k.clock.ms() - 5000);
  });
});
