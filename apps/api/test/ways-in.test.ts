import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { createServer } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { HOUR } from '../src/core/clock.js';
import { config } from '../src/core/config.js';
import { socialProviders } from '../src/modules/auth.js';
import { useKit } from './kit.js';

const k = useKit(); const sha = (b: Buffer | string) => createHash('sha256').update(b).digest(); const origin = config.WEB_URL; const device = (id: string) => ({ id, name: 'Laptop', platform: 'macos' });
/** A passkey made in software: the same messages a phone or a hardware key would send. */
function passkey(rp: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }); const jwk = publicKey.export({ format: 'jwk' }); const id = randomBytes(32); let count = 0;
  const head = (flags: number) => { const c = Buffer.alloc(4); c.writeUInt32BE(++count); return Buffer.concat([sha(rp), Buffer.from([flags]), c]); };
  const client = (type: string, challenge: string, from: string) => Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false })); const b = (x: Buffer) => x.toString('base64url');
  return {
    create(o: any, from = origin) { const cose = Buffer.from(isoCBOR.encode(new Map<number, any>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x!, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y!, 'base64url'))]]) as any)); const len = Buffer.alloc(2); len.writeUInt16BE(id.length); const auth = Buffer.concat([head(0x5d), Buffer.alloc(16), len, id, cose]); const att = Buffer.from(isoCBOR.encode(new Map<string, any>([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(auth)]]) as any)); return { id: b(id), rawId: b(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b(client('webauthn.create', o.challenge, from)), attestationObject: b(att), transports: ['internal'] } }; },
    get(o: any, from = origin) { const c = client('webauthn.get', o.challenge, from); const a = head(0x1d); return { id: b(id), rawId: b(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b(c), authenticatorData: b(a), signature: b(sign('sha256', Buffer.concat([a, sha(c)]), privateKey)) } }; },
  };
}
describe('ways to sign in', () => {
  it('ACC-1: a passkey is added once and signs in without a code; another site gets nothing', async () => {
    const p = await k.person(); const o = await p.post('/v1/me/passkeys/options'); const key = passkey(o.options.rp.id); expect((await p.no('POST', '/v1/me/passkeys', { id: o.id, response: key.create(o.options, 'https://agentut.evil.example') })).status).toBe(400);
    const o2 = await p.post('/v1/me/passkeys/options'); await p.post('/v1/me/passkeys', { id: o2.id, name: 'My laptop', response: key.create(o2.options) }); expect((await p.get('/v1/me/security')).passkeys).toMatchObject([{ name: 'My laptop' }]);
    const g = k.guest(); const s = await g.post('/v1/auth/passkey/options'); const answer = key.get(s.options); const r = await g.post('/v1/auth/passkey/verify', { id: s.id, response: answer, device: device('device-key-1') }); g.token = r.access_token; expect((await g.get('/v1/me')).id).toBe(p.id);
    expect((await k.guest().no('POST', '/v1/auth/passkey/verify', { id: s.id, response: answer, device: device('device-key-1') })).status).toBeGreaterThanOrEqual(400); const t = await g.post('/v1/auth/passkey/options'); expect((await k.guest().no('POST', '/v1/auth/passkey/verify', { id: t.id, response: key.get(t.options, 'https://agentut.evil.example'), device: device('device-key-1') })).status).toBe(401); const u = await g.post('/v1/auth/passkey/options'); expect((await k.guest().no('POST', '/v1/auth/passkey/verify', { id: u.id, response: passkey(o.options.rp.id).get(u.options), device: device('device-key-1') })).status).toBe(401);
  });
  it.each(['google', 'apple'] as const)('ACC-1: %s signs in, and an unconfirmed address opens nothing', async (name) => {
    const { publicKey, privateKey } = await generateKeyPair('RS256'); const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }; let nonce = ''; let claims: any = {};
    const idp = createServer((q, r) => void (async () => { r.setHeader('content-type', 'application/json'); if (q.url === '/jwks') return r.end(JSON.stringify({ keys: [jwk] })); r.end(JSON.stringify({ id_token: await new SignJWT({ nonce, ...claims }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(`https://${name}.test.example`).setAudience('client-1').setIssuedAt().setExpirationTime('5m').sign(privateKey) })); })()); await new Promise<void>((ok) => idp.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${(idp.address() as any).port}`;
    const real = { ...socialProviders[name] }; Object.assign(socialProviders[name], { id: 'client-1', secret: 'secret', token: `${base}/token`, jwks: `${base}/jwks`, issuer: [`https://${name}.test.example`] });
    const go = async (c: any) => { claims = c; const s = await k.guest().call('GET', `/v1/auth/oauth/${name}/start?device_id=device-social-1`); const to = new URL(s.headers.get('location')!); nonce = to.searchParams.get('nonce')!; const cookie = s.headers.getSetCookie().map((x) => x.split(';')[0]).join('; '); return name === 'apple' ? k.guest().call('POST', `/v1/auth/oauth/${name}/callback`, `code=abc&state=${to.searchParams.get('state')}`, { cookie, 'content-type': 'application/x-www-form-urlencoded', origin: 'https://appleid.apple.com' }) : k.guest().call('GET', `/v1/auth/oauth/${name}/callback?code=abc&state=${to.searchParams.get('state')}`, undefined, { cookie }); };
    const entered = (r: any) => r.headers.getSetCookie().some((c: string) => c.startsWith('agt_at='));
    try { expect((await k.guest().get('/v1/auth/methods'))[name]).toBe(true); const come = await go({ sub: 'person-1', email: `${name}@test.example`, email_verified: true, name: 'Sam' }); expect([come.status, come.headers.get('location'), entered(come)]).toEqual([302, `${origin}/onboarding?next=%2Fapp`, true]); const u = await k.db.s.one('select id from users where email = $1', [`${name}@test.example`]); expect(u).toBeTruthy(); expect(entered(await go({ sub: 'person-1', email: `${name}@test.example`, email_verified: true }))).toBe(true); expect(await k.db.s.q('select 1 from identities where user_id = $1', [u!.id])).toHaveLength(1);
      expect(entered(await go({ sub: 'person-2', email: `${name}@test.example`, email_verified: false }))).toBe(false); } finally { Object.assign(socialProviders[name], real); idp.close(); }
  });
  it('ACC-1: GitHub signs in by its confirmed main address, and a foreign address opens nothing', async () => {
    let user: any = { id: 77, login: 'sam', name: null }; let emails: any[] = []; const seen: string[] = [];
    const hub = createServer((q, r) => { seen.push(`${q.method} ${q.url} ${q.headers.authorization ?? ''}`); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(q.url === '/token' ? { access_token: 'gho_1' } : q.url === '/user' ? user : emails)); }); await new Promise<void>((ok) => hub.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${(hub.address() as any).port}`;
    const real = { ...socialProviders.github }; const go = async (q = '') => { const s = await k.guest().call('GET', `/v1/auth/oauth/github/start?device_id=device-social-2${q}`); const to = new URL(s.headers.get('location')!); const cookie = s.headers.getSetCookie().map((x) => x.split(';')[0]).join('; '); return { to, r: await k.guest().call('GET', `/v1/auth/oauth/github/callback?code=abc&state=${to.searchParams.get('state')}`, undefined, { cookie }) }; }; const entered = (r: any) => r.headers.getSetCookie().some((c: string) => c.startsWith('agt_at='));
    const none = await k.guest().call('GET', '/v1/auth/oauth/github/start?device_id=device-social-2'); expect(none.headers.get('location')).toContain('/sign-in?error=');
    try {
      Object.assign(socialProviders.github, { id: 'client-2', secret: 'secret', token: `${base}/token`, api: base }); expect((await k.guest().get('/v1/auth/methods')).github).toBe(true);
      emails = [{ email: 'other@test.example', primary: false, verified: true }, { email: 'Hub@test.example', primary: true, verified: true }]; const a = await go('&country=DE&next=/supplier/new'); expect(a.to.searchParams.get('scope')).toBe('read:user user:email'); expect([a.r.headers.get('location'), entered(a.r)]).toEqual([`${origin}/supplier/new`, true]); expect(seen).toContain('GET /user/emails Bearer gho_1');
      const u = await k.db.s.one("select * from users where email = 'hub@test.example'"); expect(u).toMatchObject({ name: 'sam', country: 'DE', region: 'eu' }); expect(await k.db.s.q('select 1 from consents where user_id = $1', [u!.id])).toHaveLength(1); const owner = await k.person();
      user = { id: 78, login: 'thief' }; emails = [{ email: owner.user.email, primary: true, verified: false }]; expect(entered((await go()).r)).toBe(false); emails = [{ email: owner.user.email, primary: false, verified: true }]; expect(entered((await go()).r)).toBe(false); expect(await k.db.s.q("select 1 from identities where subject = '78'")).toHaveLength(0);
    } finally { Object.assign(socialProviders.github, real); hub.close(); }
  });
  it('ACC-3: a person sees every device and ends one of them from another', async () => {
    const p = await k.person(); const phone = await k.sign(p.user, 'app', 'ios'); const list = (await p.get('/v1/me/security')).sessions; expect(list.length).toBeGreaterThanOrEqual(2); const other = list.find((x: any) => !x.current && x.platform === 'ios'); await p.del(`/v1/me/sessions/${other.id}`); expect((await phone.no('GET', '/v1/me')).status).toBe(401); await p.get('/v1/me');
    const stranger = await k.person(); expect((await stranger.no('DELETE', `/v1/me/sessions/${list.find((x: any) => x.current).id}`)).status).toBe(404); const third = await k.sign(p.user); await p.post('/v1/me/sign-out-everywhere', { keep_this: true }); expect((await third.no('GET', '/v1/me')).status).toBe(401); await p.get('/v1/me');
  });
  it('ACC-4: recovery waits 72 hours, the old address is told and can cancel it', async () => {
    const p = await k.person({ mfa: true }); const g = k.guest(); const mail = p.user.email; const next = 'new-address@test.example'; const ask = () => g.post('/v1/auth/recovery', { email: mail, new_email: next }); const link = async () => /token=([\w-]+)/.exec((await k.db.s.one("select * from outbox where recipient = $1 and body like '%recover your account%' order by created_at desc limit 1", [mail]))!.body)![1];
    await ask(); await k.work(); const first = await link(); expect((await g.no('POST', '/v1/auth/recovery/finish', { email: next, code: (await g.post('/v1/auth/email/start', { email: next })).dev_code, device: device('device-new-1') })).code).toBe('not_ready'); await g.post('/v1/auth/recovery/cancel', { token: first }); await k.travel(73 * HOUR); expect((await g.no('POST', '/v1/auth/recovery/finish', { email: next, code: (await g.post('/v1/auth/email/start', { email: next })).dev_code, device: device('device-new-1') })).code).toBe('not_ready');
    await ask(); await k.travel(73 * HOUR); await k.renew(p); const r = await g.post('/v1/auth/recovery/finish', { email: next, code: (await g.post('/v1/auth/email/start', { email: next })).dev_code, device: device('device-new-1') }); expect((await p.no('GET', '/v1/me')).status).toBe(401); g.token = r.access_token; const me = await g.get('/v1/me'); expect(me).toMatchObject({ id: p.id, email: next }); const u = await k.db.s.one('select payouts_blocked_until > app_now() as held from users where id = $1', [p.id]); expect(u!.held).toBe(true);
    // the answer never tells whether an account exists
    expect(await g.post('/v1/auth/recovery', { email: 'nobody-here@test.example' })).toEqual(await k.guest().post('/v1/auth/recovery', { email: next }));
  });
});
