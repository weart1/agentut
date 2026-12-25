import 'reflect-metadata';
import { createHash, generateKeyPairSync, randomBytes, webcrypto } from 'node:crypto';
import { BasicConstraintsExtension, Extension, X509CertificateGenerator } from '@peculiar/x509';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/core/config.js';
import { APPLE_ATTEST_ROOT, checkApple, Integrity } from '../src/modules/integrity.js';
import { useKit, type Person } from './kit.js';

const k = useKit(); const APP = 'TEAM123456.com.agentut.app'; const alg = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }; const sha = (v: string | Uint8Array) => createHash('sha256').update(v).digest(); const real = globalThis.fetch;
const pair = () => webcrypto.subtle.generateKey(alg, true, ['sign', 'verify']) as Promise<CryptoKeyPair>; const day = (n: number) => new Date(Date.now() + n * 86_400_000);
/** An Apple of our own: a root, a certificate under it and a phone whose key it confirms. */
async function apple() {
  const [r, m] = await Promise.all([pair(), pair()]);
  const root = await X509CertificateGenerator.createSelfSigned({ name: 'CN=Root', notBefore: day(-9), notAfter: day(900), keys: r, signingAlgorithm: alg, extensions: [new BasicConstraintsExtension(true, undefined, true)] }, webcrypto as any);
  const mid = await X509CertificateGenerator.create({ subject: 'CN=Apple App Attestation CA 1', issuer: root.subject, notBefore: day(-9), notAfter: day(900), signingKey: r.privateKey, publicKey: m.publicKey, signingAlgorithm: alg, extensions: [new BasicConstraintsExtension(true, 0, true)] }, webcrypto as any);
  return { root: root.toString('pem'), async phone(challenge: string, o: { app?: string; kind?: string; until?: Date } = {}) {
    const p = await pair(); const point = Buffer.from(await webcrypto.subtle.exportKey('raw', p.publicKey)); const id = sha(point); const cose = isoCBOR.encode(new Map<any, any>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(point.subarray(1, 33))], [-3, new Uint8Array(point.subarray(33))]]));
    const data = Buffer.concat([sha(o.app ?? APP), Buffer.from([0x40]), Buffer.alloc(4), Buffer.concat([Buffer.from(o.kind ?? 'appattest'), Buffer.alloc(16)]).subarray(0, 16), Buffer.from([0, 32]), id, cose]); const nonce = sha(Buffer.concat([data, sha(challenge)]));
    const leaf = await X509CertificateGenerator.create({ subject: 'CN=key', issuer: mid.subject, notBefore: day(-1), notAfter: o.until ?? day(3), signingKey: m.privateKey, publicKey: p.publicKey, signingAlgorithm: alg, extensions: [new Extension('1.2.840.113635.100.8.2', false, Buffer.concat([Buffer.from('3024a1220420', 'hex'), nonce]))] }, webcrypto as any);
    return { key_id: id.toString('base64'), attestation: Buffer.from(isoCBOR.encode(new Map<any, any>([['fmt', 'apple-appattest'], ['attStmt', new Map<any, any>([['x5c', [leaf, mid].map((c) => new Uint8Array(c.rawData))], ['receipt', new Uint8Array(3)]])], ['authData', new Uint8Array(data)]]))).toString('base64') };
  } };
}
/** A supplier with money and a second step who uses the app on a phone. */
async function phone(platform: string) { const s = await k.supplier(); const p = await k.sign(s.user, 'app', platform); p.supplierId = s.supplier.id; return { s, p }; }
const check = async (p: Person, proof: (c: { challenge: string; project: string | null }) => unknown = () => ({}), broken = false) => { const c = await p.post('/v1/auth/device/check', {}); return p.post('/v1/auth/device/check/finish', { id: c.id, broken, ...(await proof(c) as object) }); };
const out = async (p: Person) => (await p.no('POST', '/v1/supplier/payouts', {})).code; const NOTHING = 'too_small'; // the wallet is empty, so an allowed request stops at the sum
const had = { ...config }; afterEach(() => { Object.assign(config, { APPLE_APP_ID: had.APPLE_APP_ID, GOOGLE_PLAY_KEY: had.GOOGLE_PLAY_KEY, GOOGLE_CLOUD_PROJECT: had.GOOGLE_CLOUD_PROJECT }); vi.unstubAllGlobals(); });

describe('the device and the app on it', () => {
  it('Apple: only a statement about our app, this key and this question counts', async () => {
    const a = await apple(); const q = randomBytes(16).toString('hex'); const good = await a.phone(q); const ask = (s: { key_id: string; attestation: string }, challenge = q, o: any = {}) => () => checkApple({ attestation: s.attestation, keyId: s.key_id, challenge }, { app: APP, root: a.root, ...o }); expect(ask(good)).not.toThrow();
    expect(ask(good, 'another')).toThrow('another question'); expect(ask(good, q, { app: 'TEAM123456.com.other.app' })).toThrow('another app'); expect(ask({ ...good, key_id: sha('x').toString('base64') })).toThrow('another key'); expect(ask(good, q, { root: APPLE_ATTEST_ROOT })).toThrow('do not lead to Apple'); expect(ask(good, q, { root: (await apple()).root })).toThrow('do not lead to Apple');
    expect(ask(await a.phone(q, { until: day(-0.5) }))).toThrow('do not lead to Apple'); const trial = await a.phone(q, { kind: 'appattestdevelop' }); expect(ask(trial)).toThrow('not the app from the shop'); expect(ask(trial, q, { development: true })).not.toThrow(); expect(ask({ ...good, attestation: 'AAAA' })).toThrow();
  });
  it('a phone without protection can’t take money out, and neither can a page of the site that it opens', async () => {
    const { s, p } = await phone('android'); expect(await out(p)).toBe(NOTHING); expect(await check(p, undefined, true)).toEqual({ trust: 'broken' }); expect(await out(p)).toBe('broken_device'); expect((await p.no('PATCH', '/v1/supplier/payout-settings', { bank_last4: '4444' })).code).toBe('broken_device'); expect((await p.get('/v1/supplier/balance')).available).toBe(0);
    const { url } = await p.post('/v1/auth/browser/start', { next: '/supplier/wallet' }); const r = await k.guest().call('POST', '/v1/auth/browser/finish', { ticket: url.split('ticket=')[1], device: { id: 'browser-of-the-phone', name: 'Browser', platform: 'web' } }); expect(r.status).toBe(200);
    expect((await k.db.s.one("select trust from sessions where user_id = $1 and platform = 'web' order by created_at desc limit 1", [s.user.id]))!.trust).toBe('broken'); expect(await out(s)).toBe(NOTHING); // the computer of the same person works as before
    expect(await k.db.s.one("select severity from security_events where kind = 'broken_device' and user_id = $1", [s.user.id])).toMatchObject({ severity: 'medium' }); expect((await s.no('POST', '/v1/auth/device/check', {})).code).toBe('not_available'); expect(await check(p)).toEqual({ trust: 'unknown' }); expect(await out(p)).toBe(NOTHING);
  });
  it('with the settings of Apple payouts wait for a fresh answer of Apple', async () => {
    const a = await apple(); k.get(Integrity).root = a.root; config.APPLE_APP_ID = APP; const { p } = await phone('ios'); expect(await out(p)).toBe('unknown_app');
    expect(await check(p, async (c) => ({ apple: await a.phone(c.challenge) }))).toEqual({ trust: 'genuine' }); expect(await out(p)).toBe(NOTHING); await k.db.s.q("update sessions set trust_at = trust_at - interval '11 minutes' where user_id = $1", [p.user.id]); expect(await out(p)).toBe('unknown_app');
    expect(await check(p, async () => ({ apple: await a.phone('an old question') }))).toEqual({ trust: 'changed' }); expect(await out(p)).toBe('unknown_app'); const c = await p.post('/v1/auth/device/check', {}); const proof = { id: c.id, broken: false, apple: await a.phone(c.challenge) }; await p.post('/v1/auth/device/check/finish', proof); expect((await p.no('POST', '/v1/auth/device/check/finish', proof)).code).toBe('expired');
    const other = await phone('ios'); const mine = await p.post('/v1/auth/device/check', {}); expect((await other.p.no('POST', '/v1/auth/device/check/finish', { id: mine.id, broken: false })).code).toBe('expired');
  });
  it('Google opens the token of Play Integrity, and its words decide', async () => {
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }); Object.assign(config, { GOOGLE_PLAY_KEY: Buffer.from(JSON.stringify({ client_email: 'play@test.example', private_key: key })).toString('base64'), GOOGLE_CLOUD_PROJECT: '123456' });
    let say: (hash: string) => any = () => ({}); let hash = ''; let status = 200; const seen: string[] = [];
    vi.stubGlobal('fetch', async (u: any, o: any) => { const url = String(u); if (!url.includes('googleapis.com')) return real(u, o); seen.push(url); if (url.includes('oauth2')) return Response.json({ access_token: 'g-token', expires_in: 3600 }); expect(o.headers.authorization).toBe('Bearer g-token'); return Response.json({ tokenPayloadExternal: say(hash) }, { status }); });
    const words = (o: any = {}) => (h: string) => ({ requestDetails: { requestPackageName: 'com.agentut.app', requestHash: h, timestampMillis: String(Date.now()), ...o.request }, appIntegrity: { appRecognitionVerdict: o.app ?? 'PLAY_RECOGNIZED' }, deviceIntegrity: { deviceRecognitionVerdict: o.device ?? ['MEETS_DEVICE_INTEGRITY'] } });
    const { p } = await phone('android'); const ask = () => check(p, (c) => { hash = c.challenge; expect(c.project).toBe('123456'); return { google: { token: 't' } }; }); expect(await out(p)).toBe('unknown_app');
    say = words(); expect(await ask()).toEqual({ trust: 'genuine' }); expect(await out(p)).toBe(NOTHING); expect(seen.at(-1)).toContain('/com.agentut.app:decodeIntegrityToken');
    for (const [o, trust] of [[{ device: ['MEETS_BASIC_INTEGRITY'] }, 'broken'], [{ app: 'UNRECOGNIZED_VERSION' }, 'changed'], [{ request: { requestHash: 'x' } }, 'changed'], [{ request: { timestampMillis: '1' } }, 'changed'], [{ request: { requestPackageName: 'com.fake' } }, 'changed']] as const) { say = words(o); expect(await ask()).toEqual({ trust }); }
    status = 503; expect(await ask()).toEqual({ trust: 'unknown' }); expect(await out(p)).toBe('unknown_app'); expect(seen.filter((x) => x.includes('oauth2'))).toHaveLength(1);
  });
});
