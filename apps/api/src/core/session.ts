import { Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { randomUUID } from 'node:crypto';
import { SUPPLIER_MATRIX, type Region, type StaffRole } from '@agentut/shared';
import { Clock, DAY, HOUR, MIN } from './clock.js';
import { config, isProd } from './config.js';
import type { Ctx } from './context.js';
import { sha256, token } from './crypto.js';
import { Db } from './db.js';
import { forbidden, unauthorized } from './errors.js';

const key = new TextEncoder().encode(config.JWT_SECRET);
export type Audience = 'app' | 'staff';
/** Session table from tab 10. A company may shorten the idle time. */
const access = (minutes: number) => (config.DEV_LOGIN && config.DEV_ACCESS_MINUTES ? config.DEV_ACCESS_MINUTES : minutes) * MIN;
export const SESSION_RULES = {
  buyer: { access: access(10), idle: 30 * DAY, total: 90 * DAY },
  professional: { access: access(10), idle: 7 * DAY, total: 30 * DAY },
  staff: { access: access(5), idle: 30 * MIN, total: 12 * HOUR },
};
export interface Device { id: string; name: string; platform: string; ip: string; country?: string | null }
export interface IssuedTokens { access: string; refresh: string; accessTtl: number; refreshTtl: number; sessionId: string; deviceId: string }
/** The host that the site and the workspace share, when the workspace has an address of its own. */
export const sharedHost = () => { if (!config.WORK_URL) return null; const site = new URL(config.WEB_URL).hostname; if (!new URL(config.WORK_URL).hostname.endsWith(`.${site}`)) throw new Error('WORK_URL must be a subdomain of WEB_URL'); return site; };
// Shared cookies have names of their own: a browser would send an old one of the same name next to the new one.
export const cookieNames = (a: Audience) => (a === 'staff' ? { at: 'agt_staff_at', rt: 'agt_staff_rt' } : sharedHost() ? { at: 'agt_all_at', rt: 'agt_all_rt' } : { at: 'agt_at', rt: 'agt_rt' });
/** The browser keeps an own number of the device for every host, so with two hosts the number travels here. */
export const DEVICE = 'agt_all_device';
export const cookieOptions = (maxAge: number, path = '/') => ({ httpOnly: true, secure: isProd, sameSite: 'lax' as const, path, maxAge });
/** Cookies of a person. With two hosts both of them read these; cookies of the staff never leave the console. */
export const siteCookie = (maxAge: number) => { const domain = sharedHost(); return { ...cookieOptions(maxAge), ...(domain ? { domain, secure: isProd || config.WEB_URL.startsWith('https:') } : {}) }; };
export function dropCookies(res: Response, a: Audience) { const n = cookieNames(a); const domain = a === 'app' ? sharedHost() : null; for (const c of [n.at, n.rt]) res.clearCookie(c, { path: '/', ...(domain ? { domain } : {}) }); }

@Injectable()
export class SessionReader {
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  private async rules(userId: string, aud: Audience) {
    if (aud === 'staff') return SESSION_RULES.staff;
    const r = await this.db.s.one(`select exists (select 1 from supplier_members where user_id = $1) or exists (select 1 from org_members where user_id = $1 and status = 'active') as pro, (select min(s.session_hours) from org_security s join org_members m on m.org_id = s.org_id where m.user_id = $1 and m.status = 'active') as hours`, [userId]);
    const base = r!.pro ? SESSION_RULES.professional : SESSION_RULES.buyer;
    return r!.hours ? { ...base, idle: Math.min(base.idle, r!.hours * HOUR) } : base;
  }
  private access(userId: string, sid: string, aud: Audience, ttl: number) {
    const now = Math.floor(this.clock.ms() / 1000);
    return new SignJWT({ sid }).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setAudience(aud).setIssuer('agentut').setIssuedAt(now).setExpirationTime(now + ttl / 1000).setJti(randomUUID()).sign(key);
  }
  async issue(userId: string, aud: Audience, d: Device): Promise<IssuedTokens> {
    const r = await this.rules(userId, aud); const refresh = token(48); const now = this.clock.ms();
    const s = await this.db.s.insert('sessions', { user_id: userId, audience: aud, refresh_hash: sha256(refresh), device_id: d.id, device_name: d.name.slice(0, 100), platform: d.platform, ip: d.ip, country: d.country, reauth_at: new Date(now), idle_expires_at: new Date(now + r.idle), expires_at: new Date(now + r.total) });
    return { access: await this.access(userId, s.id, aud, r.access), refresh, accessTtl: r.access, refreshTtl: r.idle, sessionId: s.id, deviceId: s.device_id };
  }
  /** The refresh token works once. If an old one shows up, someone copied it: the whole chain is closed. */
  async rotate(refresh: string, deviceId: string, aud: Audience, retry = true): Promise<IssuedTokens> {
    const hash = sha256(refresh);
    const s = await this.db.s.one('select * from sessions where refresh_hash = $1 or twin_hash = $1 or $1 = any(prev_hashes)', [hash]); const current = s?.refresh_hash === hash || s?.twin_hash === hash;
    if (!s || s.audience !== aud || s.revoked_at) throw unauthorized('Your session has ended. Sign in again');
    // The answer with the new token could be lost on the way. The same device may ask once more within 30 seconds, and only with the last token.
    const again = !current && s.prev_hashes[0] === hash && s.device_id === deviceId && s.rotated_at && this.clock.ms() - s.rotated_at.getTime() < 30_000;
    if ((!current && !again) || s.device_id !== deviceId) {
      await this.revoke(s.id, !current ? 'refresh_reused' : 'device_changed');
      await this.db.s.insert('security_events', { kind: 'refresh_reused', severity: 'high', user_id: s.user_id, details: { session: s.id }, action_taken: 'session closed' }, '');
      throw unauthorized('Your session has ended. Sign in again');
    }
    const now = this.clock.now();
    if (s.idle_expires_at < now || s.expires_at < now) { await this.revoke(s.id, 'expired'); throw unauthorized('Your session has ended. Sign in again'); }
    const r = await this.rules(s.user_id, aud); const next = token(48);
    const n = await this.db.s.exec('update sessions set refresh_hash = $2, twin_hash = case when $5 then refresh_hash end, prev_hashes = (case when $5 then prev_hashes || array_remove(array[twin_hash], null) else array_remove(array[$6, refresh_hash, twin_hash], null) || prev_hashes end)[1:50], rotated_at = case when $5 then rotated_at else app_now() end, idle_expires_at = least(expires_at, $3), last_seen_at = app_now() where id = $1 and refresh_hash = $4 and revoked_at is null', [s.id, sha256(next), new Date(now.getTime() + r.idle), s.refresh_hash, !!again, hash]);
    // The site and the workspace can ask in the same moment. The second one asks again by the rule above.
    if (!n) { if (retry) return this.rotate(refresh, deviceId, aud, false); throw unauthorized('Your session has ended. Sign in again'); }
    return { access: await this.access(s.user_id, s.id, aud, r.access), refresh: next, accessTtl: r.access, refreshTtl: r.idle, sessionId: s.id, deviceId: s.device_id };
  }
  async revoke(id: string, reason: string) { await this.db.s.q('update sessions set revoked_at = app_now(), revoke_reason = $2 where id = $1 and revoked_at is null', [id, reason]); await this.db.s.q('delete from push_tokens where session_id = $1', [id]); }
  async revokeAll(userId: string, reason: string, except?: string | null) {
    await this.db.s.q('delete from push_tokens where user_id = $1 and session_id is distinct from $2', [userId, except ?? null]);
    return this.db.s.exec('update sessions set revoked_at = app_now(), revoke_reason = $2 where user_id = $1 and revoked_at is null and id is distinct from $3', [userId, reason, except ?? null]);
  }

  async read(req: Request, aud: Audience): Promise<Ctx | null> {
    const bearer = /^Bearer (.+)$/.exec(req.header('authorization') ?? '')?.[1];
    if (bearer?.startsWith('agtk_') && aud === 'app') return this.apiKey(bearer, req);
    const cookie = (req as any).cookies?.[cookieNames(aud).at];
    const raw = bearer ?? cookie;
    if (!raw) return null;
    return this.fromToken(raw, aud, { ip: req.ip ?? '', requestId: (req as any).requestId });
  }
  async fromToken(raw: string, aud: Audience, meta: { ip: string; requestId: string }): Promise<Ctx | null> {
    let c: { sub?: string; sid?: unknown };
    try { c = (await jwtVerify(raw, key, { audience: aud, issuer: 'agentut', currentDate: this.clock.now() })).payload; } catch { return null; }
    return this.load(c.sub!, String(c.sid), aud, meta);
  }
  /** For live connections that outlive an access token: the session itself is checked again. */
  bySession(userId: string, sid: string | null) { return sid ? this.load(userId, sid, 'app', { ip: '', requestId: '' }) : Promise.resolve(null); }
  private async load(userId: string, sid: string | null, aud: Audience, meta: { ip: string; requestId: string }): Promise<Ctx | null> {
    const u = await this.db.s.one(`select u.*, s.id as sid, s.reauth_at, s.platform, s.device_id,
        coalesce((select json_agg(json_build_object('id', o.id, 'role', coalesce(cr.base, m.role), 'department_id', m.department_id, 'overrides', cr.overrides, 'plan', o.plan, 'name', o.name, 'region', o.region, 'require_mfa', coalesce(os.require_mfa, false)) order by m.created_at) from org_members m join orgs o on o.id = m.org_id left join org_security os on os.org_id = o.id left join org_roles cr on cr.id = m.custom_role_id where m.user_id = u.id and m.status = 'active' and o.status <> 'closed'), '[]') as orgs,
        coalesce((select json_agg(json_build_object('id', p.id, 'role', m.role, 'granted', m.granted, 'name', p.name, 'slug', p.slug, 'plan', p.plan, 'status', p.status) order by m.created_at) from supplier_members m join suppliers p on p.id = m.supplier_id where m.user_id = u.id), '[]') as suppliers,
        (select json_agg(allowed_ips) from org_security x join org_members m on m.org_id = x.org_id where m.user_id = u.id and m.status = 'active' and cardinality(x.allowed_ips) > 0) as ip_rules,
        (select st.roles from staff st where st.user_id = u.id and st.active) as staff_roles,
        exists (select 1 from passkeys k where k.user_id = u.id) as has_passkey
      from users u left join sessions s on s.id = $2 and s.user_id = u.id where u.id = $1 and u.status in ('active','deleting') and ($2::uuid is null or (s.revoked_at is null and s.expires_at > app_now() and s.audience = $3))`, [userId, sid, aud]);
    if (!u) return null;
    if (aud === 'staff' && !u.staff_roles) return null;
    if (u.ip_rules && meta.ip && !(u.ip_rules as string[][]).every((l) => l.includes(meta.ip))) throw forbidden('Your company allows sign-in only from its own network');
    return { userId: u.id, email: u.email, name: u.name, country: u.country, region: u.region as Region, timezone: u.timezone, mfa: u.totp_enabled || u.has_passkey, sessionId: sid, audience: aud, platform: u.platform ?? 'web', deviceId: u.device_id, reauthAt: u.reauth_at ? u.reauth_at.getTime() : null, orgs: aud === 'staff' ? [] : u.orgs, suppliers: aud === 'staff' ? [] : u.suppliers, staff: u.staff_roles && aud === 'staff' ? { roles: u.staff_roles as StaffRole[] } : undefined, ...meta };
  }
  /** A key of a person for other programs. It opens only the MCP address, never the rest of the API. */
  async byMcpKey(raw: string, req: Request): Promise<{ id: string; ids: string[]; ctx: Ctx } | null> {
    const k = await this.db.s.one('update mcp_keys set last_used_at = app_now() where key_hash = $1 and revoked_at is null and expires_at > app_now() returning *', [sha256(raw)]); if (!k) return null;
    const ctx = await this.load(k.user_id, null, 'app', { ip: req.ip ?? '', requestId: (req as any).requestId }); return ctx ? { id: k.id, ids: k.installation_ids, ctx } : null;
  }
  /** A program the person let in on the sign-in page. Its token works only at the address it was given for. */
  async byProgram(raw: string, kind: 'agents' | 'studio', req: Request): Promise<{ id: string; ids: string[] | null; ctx: Ctx } | null> {
    const p = await this.db.s.one("select p.* from mcp_tokens k join mcp_programs p on p.id = k.program_id where k.hash = $1 and k.kind = 'access' and k.expires_at > app_now() and p.revoked_at is null and p.kind = $2", [sha256(raw), kind]); if (!p) return null;
    const ctx = await this.load(p.user_id, null, 'app', { ip: req.ip ?? '', requestId: (req as any).requestId }); if (!ctx) return null; const m = kind === 'studio' ? ctx.suppliers.find((s) => s.id === p.supplier_id) : undefined; if (kind === 'studio' && !m) return null;
    await this.db.s.q("update mcp_programs set last_used_at = app_now() where id = $1 and (last_used_at is null or last_used_at < app_now() - interval '1 minute')", [p.id]);
    return { id: p.id, ids: p.all_agents ? null : p.installation_ids, ctx: m ? { ...ctx, orgs: [], suppliers: [m], supplier: m, apiKey: { id: p.id, scopes: p.scopes } } : ctx };
  }
  /** A key of a supplier opens the workshop too, for computers without a browser. */
  async bySupplierKey(raw: string, req: Request): Promise<{ id: string; ids: null; ctx: Ctx } | null> { const ctx = await this.apiKey(raw, req); return ctx ? { id: ctx.apiKey!.id, ids: null, ctx: { ...ctx, supplier: ctx.suppliers[0] } } : null; }
  private async apiKey(raw: string, req: Request): Promise<Ctx | null> {
    const k = await this.db.s.one('update supplier_api_keys set last_used_at = app_now() where key_hash = $1 and revoked_at is null and expires_at > app_now() returning *', [sha256(raw)]);
    if (!k) return null;
    const ctx = await this.load(k.created_by, null, 'app', { ip: req.ip ?? '', requestId: (req as any).requestId });
    if (!ctx) return null;
    const m = ctx.suppliers.find((s) => s.id === k.supplier_id);
    if (!m) return null;
    // The key may never do more than the person who made it.
    const scopes = (k.scopes as string[]).filter((s) => s in SUPPLIER_MATRIX);
    return { ...ctx, orgs: [], suppliers: [m], apiKey: { id: k.id, scopes } };
  }
}
