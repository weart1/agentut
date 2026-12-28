import { Controller, Injectable } from '@nestjs/common';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { COUNTRY_MAP, regionOf } from '@agentut/shared';
import { z } from 'zod';
import { Api, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Clock, HOUR, MIN } from '../core/clock.js';
import { config, isProd } from '../core/config.js';
import { ipCountry } from '../core/country.js';
import { C, In, Req, Res, type Ctx } from '../core/context.js';
import { base32, digits, sha256, signedBy, token, totpOk } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { bad, forbidden, tooMany, unauthorized } from '../core/errors.js';
import { Notify } from '../core/notify.js';
import { cookieNames, cookieOptions, DEVICE, dropCookies, SessionReader, sharedHost, siteCookie, type Audience, type Device, type IssuedTokens } from '../core/session.js';
import { Vault } from '../core/vault.js';
import { randomBytes } from 'node:crypto';

const email = z.string().trim().toLowerCase().email().max(254);
const device = z.object({ id: z.string().min(8).max(100), name: z.string().max(100).default('Browser'), platform: z.enum(['web', 'ios', 'android', 'macos', 'windows']).default('web') });
const aud = z.enum(['app', 'staff']).default('app');
type DeviceIn = z.infer<typeof device>;

@Injectable()
export class AuthService {
  constructor(private readonly db: Db, private readonly sessions: SessionReader, private readonly notify: Notify, private readonly vault: Vault, private readonly clock: Clock, private readonly audit: Audit) {}

  readonly rp = () => { const u = new URL(config.WEB_URL); return { id: u.hostname, origins: [config.WEB_URL, ...(config.WORK_URL ? [config.WORK_URL] : []), config.ADMIN_URL, ...(config.ANDROID_PASSKEY_ORIGIN ? [config.ANDROID_PASSKEY_ORIGIN] : [])] }; };

  /** After five failures the pause is 15 minutes and doubles every time. */
  async throttle(key: string) {
    const r = await this.db.s.one('select * from auth_throttle where key = $1', [key]);
    if (r?.blocked_until && r.blocked_until > this.clock.now()) throw tooMany('Too many attempts. Try again in a few minutes', Math.ceil((r.blocked_until - this.clock.ms()) / 1000));
  }
  async failed(key: string) {
    const r = await this.db.s.one('insert into auth_throttle (key, failures) values ($1, 1) on conflict (key) do update set failures = auth_throttle.failures + 1, updated_at = app_now() returning failures', [key]);
    if (r!.failures % 5 === 0) await this.db.s.q('update auth_throttle set blocked_until = app_now() + make_interval(mins => $2) where key = $1', [key, 15 * 2 ** (r!.failures / 5 - 1)]);
  }
  async passed(key: string) { await this.db.s.q('delete from auth_throttle where key = $1', [key]); }

  async sendCode(address: string, purpose: string): Promise<string> {
    const code = digits(6);
    await this.db.s.q('update email_codes set used_at = app_now() where email = $1 and purpose = $2 and used_at is null', [address, purpose]);
    await this.db.s.insert('email_codes', { email: address, purpose, code_hash: sha256(`${address}:${code}`), expires_at: this.clock.in(10 * MIN) });
    await this.notify.mail(address, `${code} is your Agentut code`, `Enter ${code} to continue. The code works for 10 minutes.\n\nIf this wasn’t you, ignore this email.`);
    return code;
  }
  async checkCode(address: string, purpose: string, code: string) {
    const key = `code:${address}`;
    await this.throttle(key);
    const r = await this.db.s.one('select * from email_codes where email = $1 and purpose = $2 and used_at is null and expires_at > app_now() order by created_at desc limit 1', [address, purpose]);
    if (!r || r.code_hash !== sha256(`${address}:${code}`)) { await this.failed(key); throw bad('wrong_code', 'This code is wrong or has expired'); }
    const used = await this.db.s.exec('update email_codes set used_at = app_now() where id = $1 and used_at is null', [r.id]);
    if (!used) throw bad('wrong_code', 'This code is wrong or has expired');
    await this.passed(key);
  }

  async findOrCreate(address: string, p: { name?: string; country?: string; timezone?: string; referrer?: string } = {}) {
    let u = await this.db.s.one('select * from users where lower(email) = $1 and status <> $2', [address, 'deleted']);
    if (u) return { user: u, created: false };
    const country = p.country && COUNTRY_MAP.has(p.country) ? p.country : 'US';
    const ref = p.referrer && uuid.safeParse(p.referrer).success ? await this.db.s.one('select id from users where id = $1', [p.referrer]) : null;
    u = await this.db.s.insert('users', { email: address, name: p.name ?? address.split('@')[0], country, region: regionOf(country), timezone: p.timezone ?? 'America/New_York', referred_by: ref?.id });
    if (ref) await this.db.s.insert('referrals', { referrer: ref.id, friend: u!.id }, 'on conflict do nothing');
    return { user: u!, created: true };
  }
  /** Common end of every way to sign in. Email and social sign-in need the second factor when it is on. */
  async finish(user: any, a: Audience, d: DeviceIn, req: Request, strong: boolean, sso = false): Promise<{ mfa: string } | IssuedTokens> {
    if (user.status === 'restricted') throw forbidden(`Your account is restricted: ${user.status_reason ?? 'contact support'}`);
    if (a === 'app' && !sso) { // the owner keeps an emergency way in
      const e = await this.db.s.one("select o.name from org_security s join orgs o on o.id = s.org_id join org_members m on m.org_id = o.id where m.user_id = $1 and m.status = 'active' and m.role <> 'owner' and s.sso_enforced", [user.id]);
      if (e) throw forbidden(`${e.name} asks you to sign in through the company`);
    }
    if (a === 'staff') {
      const s = await this.db.s.one('select * from staff where user_id = $1 and active', [user.id]);
      if (!s) throw unauthorized('We couldn’t sign you in');
      if (!strong && !config.DEV_LOGIN) throw forbidden('Employees sign in with a hardware key');
    }
    if (!strong && user.totp_enabled) {
      const t = token(); await this.db.s.insert('auth_challenges', { user_id: user.id, kind: 'mfa', value: sha256(t), data: { a, d }, expires_at: this.clock.in(10 * MIN) });
      return { mfa: t };
    }
    const country = ipCountry(req); const abroad = !!country && !!(await this.db.s.one('select 1 where exists (select 1 from sessions where user_id = $1 and country is not null) and not exists (select 1 from sessions where user_id = $1 and country = $2)', [user.id, country]));
    const known = await this.db.s.one('select count(*)::int as n, count(*) filter (where device_id = $2)::int as same from sessions where user_id = $1', [user.id, d.id]);
    const dev: Device = { ...d, ip: req.ip ?? '', country };
    const t = await this.sessions.issue(user.id, a, dev);
    if (known!.n > 0 && known!.same === 0) await this.notify.user(user.id, 'login.new_device', { body: `${d.name} signed in to your account. If this wasn’t you, sign out everywhere.`, link: '/app/profile' });
    await this.db.s.q("update users set last_login_at = app_now(), last_login_country = coalesce($2, last_login_country), new_country_at = case when $3 then app_now() else new_country_at end, new_country = case when $3 then $2 else new_country end, status = case when status = 'deleting' then 'active' else status end, delete_at = null where id = $1", [user.id, country, abroad]);
    await this.db.s.q('update org_members set last_seen_at = app_now() where user_id = $1', [user.id]); await this.db.s.q('update supplier_members set last_seen_at = app_now() where user_id = $1', [user.id]);
    await this.audit.log({ userId: user.id, audience: a, ip: req.ip } as Ctx, { action: 'account.sign_in', object: ['session', t.sessionId] });
    return t;
  }
  respond(res: Response, a: Audience, t: IssuedTokens, platform: string, extra: Record<string, unknown> = {}) {
    const n = cookieNames(a);
    // A browser never sees the tokens; native apps keep them in the system key store.
    if (platform === 'web') { const o = a === 'app' ? siteCookie : cookieOptions; res.cookie(n.at, t.access, o(t.accessTtl)); res.cookie(n.rt, t.refresh, o(t.refreshTtl)); if (a === 'app' && sharedHost()) res.cookie(DEVICE, t.deviceId, o(t.refreshTtl)); return { ok: true, ...extra }; }
    return { ok: true, access_token: t.access, refresh_token: t.refresh, expires_in: t.accessTtl / 1000, ...extra };
  }
  async challenge(kind: string, value: string, userId: string | null, data: Record<string, unknown> = {}, life = 10 * MIN) { return (await this.db.s.insert('auth_challenges', { kind, value, user_id: userId ?? undefined, data, expires_at: this.clock.in(life) })).id as string; }
  async take(kind: string, by: { id?: string; value?: string }) {
    const r = await this.db.s.one('update auth_challenges set used_at = app_now() where kind = $1 and ($2::uuid is null or id = $2) and ($3::text is null or value = $3) and used_at is null and expires_at > app_now() returning *', [kind, by.id ?? null, by.value ?? null]);
    if (!r) throw bad('expired', 'This step has expired. Start again');
    return r;
  }
  async checkTotp(userId: string, code: string) {
    await this.throttle(`totp:${userId}`);
    const u = await this.db.s.one('select totp_secret_id from users where id = $1', [userId]);
    const ok = /^\d{6}$/.test(code) && u?.totp_secret_id && totpOk(await this.vault.get(u.totp_secret_id), code, this.clock.ms());
    if (ok) { // one code works once
      const n = await this.db.s.exec("insert into idempotency_keys (scope, key, request_hash) values ($1, $2, 'totp') on conflict do nothing", [`totp:${userId}`, `${code}:${Math.floor(this.clock.ms() / 90_000)}`]);
      if (n) { await this.passed(`totp:${userId}`); return; }
    }
    const h = sha256(`${userId}:${code.replace(/\W/g, '').toLowerCase()}`);
    if (await this.db.s.exec('update recovery_codes set used_at = app_now() where user_id = $1 and code_hash = $2 and used_at is null', [userId, h])) { await this.passed(`totp:${userId}`); return; }
    await this.failed(`totp:${userId}`);
    throw bad('wrong_code', 'This code is wrong or was already used');
  }
  async makeRecoveryCodes(userId: string): Promise<string[]> {
    const codes = Array.from({ length: 10 }, () => randomBytes(5).toString('hex'));
    await this.db.s.q('delete from recovery_codes where user_id = $1', [userId]);
    for (const c of codes) await this.db.s.insert('recovery_codes', { user_id: userId, code_hash: sha256(`${userId}:${c}`) });
    return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
  }
}

interface Provider { authorize: string; token: string; jwks: string; api?: string; issuer: string[]; id?: string; secret?: string; scope: string }
export const socialProviders: Record<string, Provider> = {
  google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', jwks: 'https://www.googleapis.com/oauth2/v3/certs', issuer: ['https://accounts.google.com', 'accounts.google.com'], id: config.GOOGLE_CLIENT_ID, secret: config.GOOGLE_CLIENT_SECRET, scope: 'openid email profile' },
  apple: { authorize: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token', jwks: 'https://appleid.apple.com/auth/keys', issuer: ['https://appleid.apple.com'], id: config.APPLE_CLIENT_ID, secret: config.APPLE_CLIENT_SECRET, scope: 'openid email' },
  /** GitHub gives no signed answer about the person, so its API is asked. */
  github: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', api: 'https://api.github.com', jwks: '', issuer: [], id: config.GITHUB_CLIENT_ID, secret: config.GITHUB_CLIENT_SECRET, scope: 'read:user user:email' },
};

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly db: Db, private readonly sessions: SessionReader, private readonly notify: Notify, private readonly clock: Clock, private readonly audit: Audit, private readonly vault: Vault) {}

  @Api({ m: 'GET', path: '/v1/auth/methods', access: 'public', summary: 'Ways to sign in that are switched on' })
  methods() { const p = socialProviders; return { passkey: true, email: true, google: !!p.google.id, apple: !!p.apple.id, github: !!p.github.id, sso: true, dev: config.DEV_LOGIN, payments: config.PAYMENT_MODE !== 'off' }; }

  @Api({ m: 'POST', path: '/v1/auth/email/start', access: 'public', limit: 20, summary: 'Send a sign-in code. The answer is the same for known and unknown addresses', body: z.object({ email, audience: aud }) })
  async start(@In() i: { body: { email: string; audience: Audience } }) {
    await this.auth.throttle(`code:${i.body.email}`);
    const code = await this.auth.sendCode(i.body.email, 'login');
    return { sent: true, expires_in: 600, ...(config.DEV_LOGIN && !isProd ? { dev_code: code } : {}) };
  }
  @Api({ m: 'POST', path: '/v1/auth/email/verify', access: 'public', limit: 30, summary: 'Sign in or create an account with the code', body: z.object({ email, code: z.string().regex(/^\d{6}$/, 'Enter the 6 digits from the email'), device, audience: aud, country: z.string().length(2).optional(), timezone: z.string().max(60).optional(), referrer: z.string().max(60).optional(), adult: z.boolean().optional() }) })
  async verify(@In() i: any, @Req() req: Request, @Res() res: Response) {
    const b = i.body; await this.auth.checkCode(b.email, 'login', b.code);
    const { user, created } = await this.auth.findOrCreate(b.email, b);
    if (created) await this.db.s.insert('consents', { user_id: user.id, kind: 'terms_and_age', granted: true, version: '1.0', meta: { adult: b.adult === true } });
    return this.done(user, b.audience, b.device, req, res, false, { created });
  }
  private async done(user: any, a: Audience, d: DeviceIn, req: Request, res: Response, strong: boolean, extra: Record<string, unknown> = {}) {
    const r = await this.auth.finish(user, a, d, req, strong);
    const out = 'mfa' in r ? { mfa_required: true, ticket: r.mfa } : this.auth.respond(res, a, r, d.platform, extra);
    res.json(out);
  }
  @Api({ m: 'POST', path: '/v1/auth/mfa', access: 'public', limit: 20, summary: 'Second step with an authenticator or recovery code', body: z.object({ ticket: z.string(), code: z.string().min(6).max(20) }) })
  async mfa(@In() i: any, @Req() req: Request, @Res() res: Response) {
    const c = await this.db.s.one("select * from auth_challenges where kind = 'mfa' and value = $1 and used_at is null and expires_at > app_now()", [sha256(i.body.ticket)]);
    if (!c) throw bad('expired', 'This step has expired. Start again');
    await this.auth.checkTotp(c.user_id, i.body.code); await this.auth.take('mfa', { id: c.id });
    const u = await this.db.s.one('select * from users where id = $1', [c.user_id]);
    await this.done(u, c.data.a, c.data.d, req, res, true);
  }
  @Api({ m: 'POST', path: '/v1/auth/passkey/options', access: 'public', summary: 'Start signing in with a passkey' })
  async pkOptions() {
    const o = await generateAuthenticationOptions({ rpID: this.auth.rp().id, userVerification: 'required' });
    return { id: await this.auth.challenge('passkey_login', o.challenge, null), options: o };
  }
  @Api({ m: 'POST', path: '/v1/auth/passkey/verify', access: 'public', limit: 30, summary: 'Finish signing in with a passkey', body: z.object({ id: uuid, response: z.record(z.string(), z.any()), device, audience: aud }) })
  async pkVerify(@In() i: any, @Req() req: Request, @Res() res: Response) {
    const { key } = await this.assertPasskey(i.body.id, 'passkey_login', i.body.response);
    if (i.body.audience === 'staff' && !key.hardware) throw forbidden('Employees sign in with a hardware key');
    await this.done(await this.db.s.one('select * from users where id = $1', [key.user_id]), i.body.audience, i.body.device, req, res, true);
  }
  private async assertPasskey(id: string, kind: string, response: any) {
    const c = await this.auth.take(kind, { id });
    const key = await this.db.s.one('select * from passkeys where credential_id = $1', [String(response.id)]);
    if (!key) throw unauthorized('We don’t know this passkey');
    const v = await verifyAuthenticationResponse({ response, expectedChallenge: c.value, expectedOrigin: this.auth.rp().origins, expectedRPID: this.auth.rp().id, credential: { id: key.credential_id, publicKey: new Uint8Array(key.public_key), counter: key.counter, transports: key.transports }, requireUserVerification: true }).catch(() => null);
    if (!v?.verified) throw unauthorized('We couldn’t check this passkey');
    await this.db.s.q('update passkeys set counter = $2, last_used_at = app_now() where id = $1', [key.id, v.authenticationInfo.newCounter]);
    return { key };
  }
  @Api({ m: 'POST', path: '/v1/me/passkeys/options', access: 'user', summary: 'Start adding a passkey', body: z.object({ hardware: z.boolean().default(false) }) })
  async addOptions(@C() ctx: Ctx, @In() i: any) {
    const mine = await this.db.s.q('select credential_id, transports from passkeys where user_id = $1', [ctx.userId]);
    if (mine.length) this.fresh(ctx);
    const o = await generateRegistrationOptions({ rpID: this.auth.rp().id, rpName: 'Agentut', userName: ctx.email, userDisplayName: ctx.name, userID: new TextEncoder().encode(ctx.userId), excludeCredentials: mine.map((k) => ({ id: k.credential_id, transports: k.transports })), authenticatorSelection: { residentKey: 'required', userVerification: 'required', ...(i.body.hardware ? { authenticatorAttachment: 'cross-platform' as const } : {}) } });
    return { id: await this.auth.challenge('passkey_add', o.challenge, ctx.userId, { hardware: i.body.hardware }), options: o };
  }
  @Api({ m: 'POST', path: '/v1/me/passkeys', access: 'user', summary: 'Save a passkey', body: z.object({ id: uuid, name: z.string().trim().min(1).max(60).default('Passkey'), response: z.record(z.string(), z.any()) }) })
  async add(@C() ctx: Ctx, @In() i: any) {
    const c = await this.auth.take('passkey_add', { id: i.body.id });
    if (c.user_id !== ctx.userId) throw forbidden();
    const v = await verifyRegistrationResponse({ response: i.body.response, expectedChallenge: c.value, expectedOrigin: this.auth.rp().origins, expectedRPID: this.auth.rp().id, requireUserVerification: true }).catch(() => null);
    if (!v?.verified || !v.registrationInfo) throw bad('passkey_failed', 'We couldn’t save this passkey. Try again');
    const k = v.registrationInfo.credential;
    const row = await this.db.s.insert('passkeys', { user_id: ctx.userId, credential_id: k.id, public_key: Buffer.from(k.publicKey), counter: k.counter, transports: k.transports ?? [], name: i.body.name, hardware: c.data.hardware === true && v.registrationInfo.credentialDeviceType === 'singleDevice' });
    await this.notify.user(ctx.userId, 'account.changed', { body: 'A passkey was added to your account.', link: '/app/profile' });
    return { id: row.id, name: row.name, created_at: row.created_at };
  }
  fresh(ctx: Ctx) { if (!ctx.reauthAt || this.clock.ms() - ctx.reauthAt > 10 * MIN) throw forbidden('Confirm it’s you to continue'); }

  @Api({ m: 'POST', path: '/v1/auth/refresh', access: 'public', limit: 60, summary: 'Get a new access token. A refresh token works once', body: z.object({ refresh_token: z.string().optional(), device_id: z.string().max(100), audience: aud }) })
  async refresh(@In() i: any, @Req() req: any, @Res() res: Response) {
    const a: Audience = i.body.audience; const n = cookieNames(a); const native = !!i.body.refresh_token; const raw = i.body.refresh_token ?? req.cookies?.[n.rt];
    if (!raw) throw unauthorized();
    try { const t = await this.sessions.rotate(raw, (!native && a === 'app' && sharedHost() && req.cookies?.[DEVICE]) || i.body.device_id, a); res.json(this.auth.respond(res, a, t, native ? 'native' : 'web')); }
    catch (e) { dropCookies(res, a); throw e; }
  }
  @Api({ m: 'POST', path: '/v1/auth/logout', access: 'public', summary: 'Sign out on this device', body: z.object({ audience: aud }) })
  async logout(@C() ctx: Ctx | null, @In() i: any, @Res() res: Response) {
    if (ctx?.sessionId) await this.sessions.revoke(ctx.sessionId, 'signed_out');
    dropCookies(res, i.body.audience); res.json({ ok: true });
  }

  @Api({ m: 'POST', path: '/v1/auth/device-key', access: 'user', summary: 'Keep the public key of this device. The private key stays behind Face ID, a fingerprint or a code', body: z.strictObject({ public_key: z.string().regex(/^[A-Za-z0-9+/_-]{43}=?$/, 'An Ed25519 key in base64') }) })
  async deviceKey(@C() ctx: Ctx, @In() i: any) { this.fresh(ctx); if (ctx.platform === 'web') throw bad('not_available', 'Only the apps keep a key of the device'); const key = Buffer.from(i.body.public_key, 'base64url'); await this.db.s.q('update sessions set device_key = $2, reauth_at = null where id = $1', [ctx.sessionId, key]); await this.audit.log(ctx, { action: 'account.device_key', object: ['session', ctx.sessionId!] }); return { ok: true }; }

  // ---- an app opens a page of the site for the same person: a service to connect, a payment, the full cabinet ----
  @Api({ m: 'POST', path: '/v1/auth/browser/start', access: 'user', limit: 30, summary: 'Open a page of the site from the app without signing in again', body: z.strictObject({ next: z.string().max(300) }) })
  async browserStart(@C() ctx: Ctx, @In() i: any) { if (ctx.platform === 'web') throw bad('not_available', 'Only the apps open the site this way'); const ticket = token(); await this.auth.challenge('browser_login', sha256(ticket), ctx.userId, { next: safeNext(i.body.next) ?? '/app/agents', session: ctx.sessionId }, MIN); return { url: `${config.WEB_URL}/open?ticket=${ticket}`, expires_in: 60 }; }
  /** The page shows whose account it is, so a link sent by a stranger can't quietly sign a person in to a foreign account. */
  @Api({ m: 'POST', path: '/v1/auth/browser/check', access: 'public', limit: 30, summary: 'Whose account the app wants to open', body: z.strictObject({ ticket: z.string().max(100) }) })
  async browserCheck(@In() i: any) { const c = await this.db.s.one("select c.data, u.email from auth_challenges c join users u on u.id = c.user_id where c.kind = 'browser_login' and c.value = $1 and c.used_at is null and c.expires_at > app_now()", [sha256(i.body.ticket)]); if (!c) throw bad('expired', 'This link worked for one minute. Open the page from the app again'); return { email: c.email, next: c.data.next }; }
  @Api({ m: 'POST', path: '/v1/auth/browser/finish', access: 'public', limit: 30, summary: 'Continue in the browser', body: z.strictObject({ ticket: z.string().max(100), device }) })
  async browserFinish(@In() i: any, @Req() req: Request, @Res() res: Response) {
    if (i.body.device.platform !== 'web') throw bad('invalid_input', 'This step works in a browser'); const c = await this.auth.take('browser_login', { value: sha256(i.body.ticket) }); const from = await this.db.s.one('select trust, trust_at from sessions where id = $1 and revoked_at is null', [c.data.session]); if (!from) throw bad('expired', 'The app was signed out');
    const user = await this.db.s.one('select * from users where id = $1', [c.user_id]); const out = await this.auth.finish(user, 'app', i.body.device, req, true, true); if ('mfa' in out) throw unauthorized();
    await this.db.s.q('update sessions set reauth_at = null, trust = $2, trust_at = $3 where id = $1', [out.sessionId, from.trust === 'broken' ? 'broken' : null, from.trust === 'broken' ? from.trust_at : null]); // a payment or a new key still needs a passkey or a code
    res.json(this.auth.respond(res, 'app', out, 'web', { next: c.data.next }));
  }

  // ---- an app signs in through the browser: a passkey, Apple, Google and the company sign-in work there the same way ----
  @Api({ m: 'POST', path: '/v1/auth/device/start', access: 'public', limit: 60, status: 201, summary: 'An app asks to sign in through the browser', body: z.object({ device: device.extend({ platform: z.enum(['ios', 'android', 'macos', 'windows']) }) }) })
  async deviceStart(@In() i: any) {
    const secret = token(); const code = userCode(); const id = await this.auth.challenge('device_login', sha256(secret), null, { d: i.body.device, code });
    return { id, secret, code, url: `${config.WEB_URL}/device?code=${code}`, expires_in: 600, interval: 2 };
  }
  private async deviceAsk(ctx: Ctx, code: string) {
    await this.auth.throttle(`device:${ctx.userId}`); const r = await this.db.s.one("select * from auth_challenges where kind = 'device_login' and data->>'code' = $1 and used_at is null and expires_at > app_now() and user_id is null", [code.toUpperCase()]);
    if (!r) { await this.auth.failed(`device:${ctx.userId}`); throw bad('expired', 'This code is wrong or has expired. Start again in the app'); } await this.auth.passed(`device:${ctx.userId}`); return r;
  }
  @Api({ m: 'GET', path: '/v1/auth/device/:code', access: 'user', limit: 20, summary: 'The app that asks to sign in' })
  async deviceLook(@C() ctx: Ctx, @In() i: any) { const r = await this.deviceAsk(ctx, String(i.params.code)); return { name: r.data.d.name, platform: r.data.d.platform, email: ctx.email }; }
  @Api({ m: 'POST', path: '/v1/auth/device/decision', access: 'user', limit: 20, summary: 'Let the app in or refuse', body: z.strictObject({ code: z.string().min(8).max(12), allow: z.boolean() }) })
  async deviceDecide(@C() ctx: Ctx, @In() i: any) { const r = await this.deviceAsk(ctx, i.body.code); await this.db.s.q(i.body.allow ? 'update auth_challenges set user_id = $2 where id = $1 and user_id is null' : 'update auth_challenges set used_at = app_now() where id = $1 and $2::uuid is not null', [r.id, ctx.userId]); await this.audit.log(ctx, { action: i.body.allow ? 'account.device_allowed' : 'account.device_refused', object: ['device', r.data.d.id] }); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/auth/device/token', access: 'public', limit: 400, summary: 'The app takes its session after the person agreed', body: z.object({ id: uuid, secret: z.string().max(200) }) })
  async deviceToken(@In() i: any, @Req() req: any, @Res() res: Response) {
    const r = await this.db.s.one("select * from auth_challenges where id = $1 and kind = 'device_login' and value = $2 and expires_at > app_now()", [i.body.id, sha256(i.body.secret)]); if (!r) throw bad('expired', 'This sign-in has expired. Start again'); if (r.used_at) throw forbidden('This sign-in was refused'); if (!r.user_id) return res.json({ pending: true });
    await this.auth.take('device_login', { id: r.id }); const out = await this.auth.finish(await this.db.s.one('select * from users where id = $1', [r.user_id]), 'app', r.data.d, req, true, true); if ('mfa' in out) throw unauthorized(); res.json(this.auth.respond(res, 'app', out, r.data.d.platform));
  }

  @Api({ m: 'POST', path: '/v1/auth/reauth/start', access: 'user', summary: 'Start confirming it’s you', body: z.object({ method: z.enum(['passkey', 'email', 'totp', 'device']) }) })
  async reauthStart(@C() ctx: Ctx, @In() i: any) {
    if (i.body.method === 'passkey') {
      const keys = await this.db.s.q('select credential_id, transports from passkeys where user_id = $1', [ctx.userId]);
      const o = await generateAuthenticationOptions({ rpID: this.auth.rp().id, userVerification: 'required', allowCredentials: keys.map((k) => ({ id: k.credential_id, transports: k.transports })) });
      return { id: await this.auth.challenge('passkey_reauth', o.challenge, ctx.userId), options: o };
    }
    if (i.body.method === 'totp') return { ok: true };
    if (i.body.method === 'device') { if (!(await this.db.s.one('select 1 from sessions where id = $1 and device_key is not null', [ctx.sessionId]))) throw bad('no_key', 'This device has no key yet. Confirm another way'); const value = token(); return { id: await this.auth.challenge('device_reauth', value, ctx.userId), challenge: value }; }
    if (ctx.mfa) throw forbidden('Use your passkey or authenticator app');
    const code = await this.auth.sendCode(ctx.email, 'reauth');
    return { sent: true, ...(config.DEV_LOGIN && !isProd ? { dev_code: code } : {}) };
  }
  @Api({ m: 'POST', path: '/v1/auth/reauth', access: 'user', limit: 20, summary: 'Confirm it’s you before a sensitive action', body: z.object({ method: z.enum(['passkey', 'email', 'totp', 'device']), code: z.string().max(20).optional(), id: uuid.optional(), signature: z.string().max(200).optional(), response: z.record(z.string(), z.any()).optional() }) })
  async reauthDo(@C() ctx: Ctx, @In() i: any) {
    const b = i.body;
    if (b.method === 'passkey') { const { key } = await this.assertPasskey(b.id, 'passkey_reauth', b.response ?? {}); if (key.user_id !== ctx.userId) throw forbidden(); }
    else if (b.method === 'totp') await this.auth.checkTotp(ctx.userId, b.code ?? '');
    else if (b.method === 'device') { const c = await this.auth.take('device_reauth', { id: b.id ?? '00000000-0000-0000-0000-000000000000' }); const s = await this.db.s.one('select device_key from sessions where id = $1', [ctx.sessionId]); if (c.user_id !== ctx.userId || !s?.device_key || !signedBy(s.device_key, `agentut-reauth:${c.value}`, b.signature ?? '')) throw unauthorized('We couldn’t check the key of this device'); }
    else { if (ctx.mfa) throw forbidden('Use your passkey or authenticator app'); await this.auth.checkCode(ctx.email, 'reauth', b.code ?? ''); }
    await this.db.s.q('update sessions set reauth_at = app_now() where id = $1', [ctx.sessionId]);
    return { ok: true, valid_for: 600 };
  }

  @Api({ m: 'POST', path: '/v1/me/totp/start', access: 'user', reauth: true, summary: 'Start turning on an authenticator app' })
  async totpStart(@C() ctx: Ctx) {
    const secret = base32(randomBytes(20)); const id = await this.vault.put(`user:${ctx.userId}`, 'totp', secret);
    return { id: await this.auth.challenge('totp_setup', id, ctx.userId), secret, uri: `otpauth://totp/Agentut:${encodeURIComponent(ctx.email)}?secret=${secret}&issuer=Agentut` };
  }
  @Api({ m: 'POST', path: '/v1/me/totp', access: 'user', reauth: true, summary: 'Turn on an authenticator app', body: z.object({ id: uuid, code: z.string().regex(/^\d{6}$/) }) })
  async totpOn(@C() ctx: Ctx, @In() i: any) {
    const c = await this.db.s.one("select * from auth_challenges where id = $1 and kind = 'totp_setup' and user_id = $2 and used_at is null and expires_at > app_now()", [i.body.id, ctx.userId]);
    if (!c) throw bad('expired', 'This step has expired. Start again');
    if (!totpOk(await this.vault.get(c.value), i.body.code, this.clock.ms())) throw bad('wrong_code', 'This code is wrong. Check the time on your phone');
    await this.auth.take('totp_setup', { id: c.id });
    await this.db.s.q('update users set totp_secret_id = $2, totp_enabled = true where id = $1', [ctx.userId, c.value]);
    await this.notify.user(ctx.userId, 'account.changed', { body: 'Two-step sign-in is on.', link: '/app/profile' });
    return { ok: true, recovery_codes: await this.auth.makeRecoveryCodes(ctx.userId) };
  }
  @Api({ m: 'POST', path: '/v1/me/recovery-codes', access: 'user', reauth: true, summary: 'Make new recovery codes' })
  async codes(@C() ctx: Ctx) { return { recovery_codes: await this.auth.makeRecoveryCodes(ctx.userId) }; }

  // Recovery without a second device waits 72 hours; every old contact can cancel it.
  @Api({ m: 'POST', path: '/v1/auth/recovery', access: 'public', limit: 5, summary: 'Ask to recover an account', body: z.object({ email, new_email: email.optional() }) })
  async recovery(@In() i: any) {
    const u = await this.db.s.one("select * from users where lower(email) = $1 and status = 'active'", [i.body.email]);
    if (u && !(await this.db.s.one("select 1 from recovery_requests where user_id = $1 and status = 'waiting'", [u.id]))) {
      const cancel = token();
      await this.db.s.insert('recovery_requests', { user_id: u.id, cancel_token_hash: sha256(cancel), new_email: i.body.new_email, ready_at: this.clock.in(72 * HOUR) });
      await this.notify.user(u.id, 'account.recovery', { body: 'Someone asked to recover your account. If this wasn’t you, cancel it.', link: `/recovery/cancel?token=${cancel}`, emailBody: `Someone asked to recover your account. It will be possible in 72 hours.\n\nIf this wasn’t you, cancel it: ${config.WEB_URL}/recovery/cancel?token=${cancel}` });
    }
    return { ok: true, message: 'If this account exists, recovery opens in 72 hours. We wrote to every contact we have' };
  }
  @Api({ m: 'POST', path: '/v1/auth/recovery/cancel', access: 'public', limit: 20, summary: 'Cancel a recovery request', body: z.object({ token: z.string() }) })
  async recoveryCancel(@In() i: any) { const n = await this.db.s.exec("update recovery_requests set status = 'cancelled' where cancel_token_hash = $1 and status = 'waiting'", [sha256(i.body.token)]); if (!n) throw bad('expired', 'This request is already closed'); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/auth/recovery/finish', access: 'public', limit: 10, summary: 'Finish recovery after 72 hours', body: z.object({ email, code: z.string().regex(/^\d{6}$/), device }) })
  async recoveryFinish(@In() i: any, @Req() req: Request, @Res() res: Response) {
    const r = await this.db.s.one("select r.*, u.email from recovery_requests r join users u on u.id = r.user_id where r.status = 'waiting' and r.ready_at <= app_now() and (lower(u.email) = $1 or lower(r.new_email) = $1)", [i.body.email]);
    await this.auth.checkCode(i.body.email, 'login', i.body.code);
    if (!r) throw bad('not_ready', 'Recovery isn’t open yet. It takes 72 hours');
    if (await this.db.s.one("select 1 from supplier_members m join suppliers s on s.id = m.supplier_id where m.user_id = $1 and m.role = 'owner' and s.verification = 'verified'", [r.user_id])) await this.db.s.q("update suppliers set verification = 'action_needed', verification_note = 'Confirm your identity again after account recovery' where id in (select supplier_id from supplier_members where user_id = $1 and role = 'owner')", [r.user_id]);
    await this.sessions.revokeAll(r.user_id, 'recovered');
    await this.db.s.q('update users set totp_enabled = false, totp_secret_id = null, email = $2, payouts_blocked_until = $3 where id = $1', [r.user_id, i.body.email, this.clock.in(72 * HOUR)]);
    await this.db.s.q('delete from passkeys where user_id = $1', [r.user_id]);
    await this.db.s.q("update recovery_requests set status = 'done' where id = $1", [r.id]);
    await this.done(await this.db.s.one('select * from users where id = $1', [r.user_id]), 'app', i.body.device, req, res, true, { recovered: true });
  }

  @Api({ m: 'GET', path: '/v1/auth/oauth/:provider/start', access: 'public', summary: 'Go to Google, GitHub or Apple to sign in', query: z.object({ device_id: z.string().min(8).max(100), next: z.string().max(300).optional(), country: z.string().length(2).optional(), timezone: z.string().max(60).optional(), ref: z.string().max(60).optional() }), hidden: true })
  async oauthStart(@In() i: any, @Req() req: Request, @Res() res: Response) {
    const p = socialProviders[i.params.provider];
    if (!p) throw bad('not_available', 'There is no such way to sign in'); if (!p.id) { res.redirect(`${config.WEB_URL}/sign-in?error=${encodeURIComponent('This way to sign in is not connected yet. Use your email')}`); return; }
    const nonce = token(16); const id = await this.auth.challenge('oauth_login', nonce, null, { provider: i.params.provider, device_id: i.query.device_id, next: safeNext(i.query.next), who: { country: i.query.country ?? ipCountry(req) ?? undefined, timezone: i.query.timezone, referrer: i.query.ref } });
    res.cookie('agt_oauth', id, { ...cookieOptions(10 * MIN), sameSite: i.params.provider === 'apple' ? 'none' : 'lax', secure: isProd || i.params.provider === 'apple' });
    const u = new URL(p.authorize);
    for (const [k, v] of Object.entries({ client_id: p.id, redirect_uri: `${config.WEB_URL}/api/v1/auth/oauth/${i.params.provider}/callback`, response_type: 'code', scope: p.scope, state: id, nonce, ...(i.params.provider === 'apple' ? { response_mode: 'form_post' } : {}) })) u.searchParams.set(k, v);
    res.redirect(u.toString());
  }
  @Api({ m: 'GET', path: '/v1/auth/oauth/:provider/callback', access: 'public', summary: 'Return from Google', hidden: true, query: z.record(z.string(), z.any()) })
  oauthBack(@In() i: any, @Req() req: any, @Res() res: Response) { return this.oauthFinish(i.params.provider, i.query, req, res); }
  @Api({ m: 'POST', path: '/v1/auth/oauth/:provider/callback', access: 'public', summary: 'Return from Apple', hidden: true, body: z.record(z.string(), z.any()) })
  oauthPost(@In() i: any, @Req() req: any, @Res() res: Response) { return this.oauthFinish(i.params.provider, i.body, req, res); }
  /** Only the main address that GitHub has confirmed counts: anyone can add a foreign one to a profile. */
  private async github(api: string, token: string) {
    const get = async (path: string) => { const r = await fetch(api + path, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'Agentut' }, signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`GitHub answered ${r.status}`); return r.json() as Promise<any>; };
    const [u, list] = await Promise.all([get('/user'), get('/user/emails')]); const main = (list as any[]).find((x) => x.primary && x.verified); return { sub: u.id ? String(u.id) : undefined, name: u.name || u.login, email: main?.email, email_verified: !!main };
  }
  private async oauthFinish(name: string, q: any, req: any, res: Response) {
    const p = socialProviders[name]; const fail = (m: string) => res.redirect(`${config.WEB_URL}/sign-in?error=${encodeURIComponent(m)}`);
    if (!p?.id || !q.state || q.state !== req.cookies?.agt_oauth) return fail('This sign-in has expired. Start again');
    if (q.error || !q.code) return fail('Sign-in was cancelled');
    try {
      const c = await this.auth.take('oauth_login', { id: q.state });
      const r = await fetch(p.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, signal: AbortSignal.timeout(15_000), body: new URLSearchParams({ grant_type: 'authorization_code', code: q.code, client_id: p.id, client_secret: p.secret!, redirect_uri: `${config.WEB_URL}/api/v1/auth/oauth/${name}/callback` }) });
      const t = await r.json() as any;
      const payload: Record<string, any> = p.api ? { nonce: c.value, ...(await this.github(p.api, t.access_token)) } : (await jwtVerify(t.id_token, createRemoteJWKSet(new URL(p.jwks)), { issuer: p.issuer, audience: p.id })).payload;
      if (c.data.provider !== name || payload.nonce !== c.value || !payload.sub || !payload.email || payload.email_verified === false || payload.email_verified === 'false') return fail('We couldn’t confirm your email');
      const linked = await this.db.s.one('select u.* from identities i join users u on u.id = i.user_id where i.provider = $1 and i.subject = $2', [name, payload.sub]);
      const { user, created } = linked ? { user: linked, created: false } : await this.auth.findOrCreate(String(payload.email).toLowerCase(), { ...c.data.who, name: (payload.name as string) || undefined });
      if (created) await this.db.s.insert('consents', { user_id: user.id, kind: 'terms_and_age', granted: true, version: '1.0', meta: { adult: true, by: name } }); // the sentence next to the button
      if (!linked) await this.db.s.insert('identities', { user_id: user.id, provider: name, subject: payload.sub, email: payload.email });
      const out = await this.auth.finish(user, 'app', { id: c.data.device_id, name: String(req.header('user-agent') ?? 'Browser').slice(0, 60), platform: 'web' }, req, false);
      if ('mfa' in out) return res.redirect(`${config.WEB_URL}/sign-in?ticket=${out.mfa}`);
      this.auth.respond(res, 'app', out, 'web'); const to = c.data.next ?? '/app'; res.redirect(`${config.WEB_URL}${created && !to.startsWith('/supplier/') ? `/onboarding?next=${encodeURIComponent(to)}` : to}`);
    } catch { fail('We couldn’t sign you in. Try again'); }
  }
}
/** Eight letters without look-alikes: a person reads them from one screen and types on another. */
const userCode = () => { const abc = 'BCDFGHJKMPQRTVWXY2346789'; const s = [...randomBytes(8)].map((b) => abc[b % abc.length]).join(''); return `${s.slice(0, 4)}-${s.slice(4)}`; };
export const safeNext = (n?: string): string | undefined => (n && /^\/(?![/\\])[\w\-./?=&%#]*$/.test(n) ? n : undefined);
