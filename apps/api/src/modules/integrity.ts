import { createHash, X509Certificate } from 'node:crypto';
import { Controller, Injectable } from '@nestjs/common';
import { decodeAttestationObject, parseAuthenticatorData } from '@simplewebauthn/server/helpers';
import { z } from 'zod';
import { Api } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { config } from '../core/config.js';
import { C, type Ctx, In } from '../core/context.js';
import { token } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { ApiError, bad } from '../core/errors.js';
import { Clock } from '../core/clock.js';
import { googleToken } from '../core/google.js';
import { AuthService } from './auth.js';

const sha256Bytes = (v: string | Uint8Array) => createHash('sha256').update(v).digest();
/** Apple App Attestation Root CA, https://www.apple.com/certificateauthority/private/ */
export const APPLE_ATTEST_ROOT = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;
/** The extension 1.2.840.113635.100.8.2 of the certificate, up to the 32 bytes of the nonce. */
const NONCE = Buffer.from('06092a864886f76364080204263024a1220420', 'hex');
const WORK = Buffer.concat([Buffer.from('appattest'), Buffer.alloc(7)]); const TRY = Buffer.from('appattestdevelop');

/**
 * Apple App Attest: Apple itself says that the key was made in the secure chip of a real device by our app.
 * The steps are those of "Validating apps that connect to your server". Returns nothing and throws a short reason.
 */
export function checkApple(p: { attestation: string; keyId: string; challenge: string }, o: { app: string; root?: string; development?: boolean }, now = new Date()) {
  const no = (why: string): never => { throw new Error(why); };
  const d = decodeAttestationObject(new Uint8Array(Buffer.from(p.attestation, 'base64'))) as any; if (d.get('fmt') !== 'apple-appattest') no('another kind of statement');
  const data = Buffer.from(d.get('authData')); const chain = ((d.get('attStmt').get('x5c') ?? []) as Uint8Array[]).map((c) => new X509Certificate(c)); const root = new X509Certificate(o.root ?? APPLE_ATTEST_ROOT); if (chain.length < 2) no('no certificates');
  for (const [n, c] of chain.entries()) { const up = chain[n + 1] ?? root; if (!c.checkIssued(up) || !c.verify(up.publicKey) || (n > 0 && !c.ca) || new Date(c.validFrom) > now || new Date(c.validTo) < now) no('the certificates do not lead to Apple'); }
  const nonce = sha256Bytes(Buffer.concat([data, sha256Bytes(p.challenge)])); if (!chain[0]!.raw.includes(Buffer.concat([NONCE, nonce]))) no('made for another question');
  const jwk = chain[0]!.publicKey.export({ format: 'jwk' }); const id = Buffer.from(p.keyId, 'base64'); if (!sha256Bytes(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')])).equals(id)) no('another key');
  const a = parseAuthenticatorData(new Uint8Array(data)); if (!Buffer.from(a.rpIdHash).equals(sha256Bytes(o.app))) no('another app'); if (a.counter !== 0) no('the key was used before');
  const kind = data.subarray(37, 53); if (!kind.equals(WORK) && !(o.development && kind.equals(TRY))) no('not the app from the shop'); if (!a.credentialID || !Buffer.from(a.credentialID).equals(id)) no('another key');
}
/** Google Play Integrity: Google opens the token and says what it saw. */
export async function checkGoogle(p: { token: string; challenge: string }, app: string, now = Date.now()): Promise<'genuine' | 'changed' | 'broken'> {
  const r = await fetch(`https://playintegrity.googleapis.com/v1/${encodeURIComponent(app)}:decodeIntegrityToken`, { method: 'POST', headers: { authorization: `Bearer ${await googleToken('https://www.googleapis.com/auth/playintegrity')}`, 'content-type': 'application/json' }, body: JSON.stringify({ integrity_token: p.token }), signal: AbortSignal.timeout(10_000) });
  if (r.status === 400) return 'changed'; if (!r.ok) throw new Error(`Google answered ${r.status}`); const v = (await r.json() as any).tokenPayloadExternal; const q = v?.requestDetails;
  if (q?.requestPackageName !== app || q.requestHash !== p.challenge || Math.abs(now - Number(q.timestampMillis)) > 5 * 60_000 || v.appIntegrity?.appRecognitionVerdict !== 'PLAY_RECOGNIZED') return 'changed';
  return (v.deviceIntegrity?.deviceRecognitionVerdict ?? []).includes('MEETS_DEVICE_INTEGRITY') ? 'genuine' : 'broken';
}

@Injectable()
export class Integrity {
  constructor(private readonly db: Db, private readonly clock: Clock) {}
  /** The certificate Apple signs with. A test puts its own one here. */
  root = APPLE_ATTEST_ROOT;
  /** Can the server ask Apple or Google about this kind of phone? */
  asks(platform: string | undefined) { return platform === 'ios' ? !!config.APPLE_APP_ID : platform === 'android' ? !!(config.GOOGLE_PLAY_KEY && config.GOOGLE_CLOUD_PROJECT) : false; }
  /**
   * Money leaves the platform only from a device that keeps its protection. A browser can't be asked about itself: it has a second step
   * and a fresh confirmation. A page of the site that an app has opened remembers what is known about that device.
   */
  async needSound(ctx: Ctx) {
    const s = await this.db.s.one('select trust, trust_at from sessions where id = $1', [ctx.sessionId]);
    if (s?.trust === 'broken') throw new ApiError(403, 'broken_device', 'The protection of this device is removed, so payouts are closed on it. Use another device');
    if (s?.trust === 'changed' || (this.asks(ctx.platform) && (s?.trust !== 'genuine' || this.clock.ms() - s.trust_at.getTime() > 10 * 60_000))) throw new ApiError(403, 'unknown_app', 'We couldn’t check that this is the app from the store. Update the app or use the site');
  }
}

@Controller()
export class IntegrityController {
  constructor(private readonly db: Db, private readonly auth: AuthService, private readonly audit: Audit, private readonly integrity: Integrity) {}
  @Api({ m: 'POST', path: '/v1/auth/device/check', access: 'user', limit: 20, summary: 'Start the check of the device and of the app on it' })
  async start(@C() ctx: Ctx) { if (ctx.platform === 'web') throw bad('not_available', 'Only the apps are checked'); const value = token(); return { id: await this.auth.challenge('device_check', value, ctx.userId, { session: ctx.sessionId }), challenge: value, wanted: this.integrity.asks(ctx.platform), project: ctx.platform === 'android' ? (config.GOOGLE_CLOUD_PROJECT ?? null) : null }; }
  @Api({ m: 'POST', path: '/v1/auth/device/check/finish', access: 'user', limit: 20, summary: 'Send what the device, Apple or Google say', body: z.strictObject({ id: z.uuid(), broken: z.boolean(), apple: z.strictObject({ key_id: z.string().max(100), attestation: z.string().max(20_000) }).optional(), google: z.strictObject({ token: z.string().max(20_000) }).optional() }) })
  async finish(@C() ctx: Ctx, @In() i: any) {
    const b = i.body; const c = await this.auth.take('device_check', { id: b.id }); if (c.user_id !== ctx.userId || c.data.session !== ctx.sessionId) throw bad('expired', 'This step has expired. Start again');
    let trust: string = 'unknown'; let why = '';
    try {
      if (ctx.platform === 'ios' && b.apple && config.APPLE_APP_ID) { try { checkApple({ attestation: b.apple.attestation, keyId: b.apple.key_id, challenge: c.value }, { app: config.APPLE_APP_ID, root: this.integrity.root, development: config.NODE_ENV !== 'production' }); trust = 'genuine'; } catch (e) { trust = 'changed'; why = (e as Error).message; } }
      if (ctx.platform === 'android' && b.google && this.integrity.asks('android')) trust = await checkGoogle({ token: b.google.token, challenge: c.value }, config.APPLE_BUNDLE_ID);
    } catch (e) { why = (e as Error).message; } // Google did not answer: nothing is known, and payouts wait
    if (b.broken) trust = 'broken'; // a device may lie that it is sound, but nobody lies that it is broken
    const was = (await this.db.s.one('select trust from sessions where id = $1', [ctx.sessionId]))?.trust; await this.db.s.q('update sessions set trust = $2, trust_at = app_now() where id = $1', [ctx.sessionId, trust]);
    if (trust !== was && (trust === 'broken' || trust === 'changed')) await this.audit.security(trust === 'broken' ? 'broken_device' : 'changed_app', 'medium', { user: ctx.userId, details: { platform: ctx.platform, session: ctx.sessionId, why }, action: 'payouts are closed on this device' });
    return { trust };
  }
}
