import { Controller, Injectable, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { cleanText } from '../core/clean.js';
import { z } from 'zod';
import { Api, rateLimit, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Clock, DAY, HOUR, MIN } from '../core/clock.js';
import { config } from '../core/config.js';
import { C, type Ctx, In } from '../core/context.js';
import { hmac, safeEqual, sha256, token } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { ApiError, bad, conflict, forbidden, notFound } from '../core/errors.js';
import { supplierCan } from '@agentut/shared';

export type ProgramKind = 'agents' | 'studio';
/** The two addresses of our MCP server: agents a person bought, and the workshop of a supplier. */
export const ADDRESS: Record<ProgramKind, string> = { agents: `${config.WEB_URL}/api/v1/mcp`, studio: `${config.WEB_URL}/api/v1/mcp/supplier` };
export const RESOURCE = (k: ProgramKind) => ADDRESS[k].replace(config.WEB_URL, `${config.WEB_URL}/.well-known/oauth-protected-resource`);
/** Only programs whose own address can't be taken by a web page: a server with https, this computer, or a known editor. */
const APPS = ['cursor:', 'vscode:', 'vscode-insiders:', 'windsurf:', 'claude:']; const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
function backOk(v: string) { if (v.length > 400 || !URL.canParse(v)) return false; const u = new URL(v); return !u.hash && !u.username && !u.password && (u.protocol === 'https:' || APPS.includes(u.protocol) || (u.protocol === 'http:' && LOCAL.includes(u.hostname))); }
/** A program on a computer takes a free port each time, so only the port may differ (RFC 8252). */
function sameBack(a: string, b: string) { if (a === b) return true; const x = new URL(a); const y = new URL(b); if (x.protocol !== 'http:' || !LOCAL.includes(x.hostname)) return false; x.port = y.port; return x.href === y.href; }
const placeOf = (back: string) => { const u = new URL(back); return u.protocol === 'https:' ? u.hostname : u.protocol === 'http:' ? 'computer' : u.protocol.slice(0, -1); };
const sign = (body: string) => hmac(config.JWT_SECRET, `oauth-client:${body}`).slice(0, 40);
class OAuthError extends Error { constructor(public readonly code: string, message: string) { super(message); } }

const asked = { client_id: z.string().min(1).max(4000), redirect_uri: z.string().min(1).max(400), response_type: z.string().max(20).default('code'), code_challenge: z.string().max(200).default(''), code_challenge_method: z.string().max(20).default(''), state: z.string().max(2000).optional(), scope: z.string().max(500).optional(), resource: z.string().max(400).optional() };
type Asked = z.infer<z.ZodObject<typeof asked>>;
const view = (p: any) => ({ id: p.id, kind: p.kind, name: p.name, place: p.place, installation_ids: p.installation_ids, all_agents: p.all_agents, supplier_id: p.supplier_id, may_change: p.scopes.includes('code') || p.scopes.includes('listing'), last_used_at: p.last_used_at, created_at: p.created_at });

@Injectable()
export class Programs {
  constructor(private readonly db: Db, private readonly clock: Clock, private readonly audit: Audit) {}

  /** The number of a program holds its own description with our signature, so strangers can't fill a table with registrations. */
  register(b: any) {
    const r = z.object({ redirect_uris: z.array(z.string()).min(1).max(5), client_name: z.string().optional() }).safeParse(b); if (!r.success || !r.data.redirect_uris.every(backOk)) throw new OAuthError('invalid_redirect_uri', 'Send one to five addresses: https, or http on localhost');
    const name = cleanText(r.data.client_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'A program'; const body = Buffer.from(JSON.stringify([name, r.data.redirect_uris])).toString('base64url');
    return { client_id: `agtc_${body}.${sign(body)}`, client_id_issued_at: Math.floor(this.clock.ms() / 1000), client_name: name, redirect_uris: r.data.redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
  }
  private client(id: string): { name: string; backs: string[] } | null { const m = /^agtc_([\w-]+)\.([0-9a-f]{40})$/.exec(id); if (!m || !safeEqual(sign(m[1]!), m[2]!)) return null; const [name, backs] = JSON.parse(Buffer.from(m[1]!, 'base64url').toString()); return { name, backs }; }
  /** Checks a request before anything is shown. Until the address of return is trusted, nobody is sent to it. */
  check(q: Asked) {
    const c = this.client(q.client_id); if (!c) throw bad('program', 'We don’t know this program. Connect it again from the start'); if (!backOk(q.redirect_uri) || !c.backs.some((b) => sameBack(b, q.redirect_uri))) throw bad('program', 'The program asks to return to an address it did not name before');
    if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(q.code_challenge)) throw bad('program', 'This program signs in without the protection we need (PKCE). Update it'); const want = q.resource?.replace(/\/+$/, ''); const scopes = q.scope?.split(' ') ?? [];
    const kind = want ? (Object.keys(ADDRESS) as ProgramKind[]).find((k) => ADDRESS[k] === want) : scopes.includes('studio') ? 'studio' : 'agents'; if (!kind) throw bad('program', 'The program asks for an address that is not ours'); return { ...c, kind, place: placeOf(q.redirect_uri) };
  }
  back(q: Asked, more: Record<string, string>) { const u = new URL(q.redirect_uri); for (const [k, v] of Object.entries({ ...more, ...(q.state !== undefined ? { state: q.state } : {}), iss: config.WEB_URL })) u.searchParams.set(k, v); return u.href; }

  async allow(ctx: Ctx, b: Asked & { installation_ids: string[]; all_agents: boolean; supplier_id?: string; may_change: boolean }) {
    const p = this.check(b); let row: Record<string, unknown>;
    if (p.kind === 'agents') {
      const ids = [...new Set(b.installation_ids)]; if (!ids.length && !b.all_agents) throw bad('invalid_input', 'Choose at least one agent'); const ok = await this.db.tenant(ctx, (t) => t.q("select i.id from installations i join agents a on a.id = i.agent_id where i.id = any($1) and i.user_id = $2 and i.org_id is null and i.removed_at is null and a.format <> 'local'", [ids, ctx.userId])); if (ok.length !== ids.length) throw notFound('This agent');
      row = { installation_ids: ids, all_agents: b.all_agents };
    } else {
      const m = ctx.suppliers.find((s) => s.id === b.supplier_id); if (!m) throw notFound('This supplier account'); const rights = b.may_change ? (['code', 'listing'] as const).filter((r) => supplierCan(m.role, r, m.granted)) : []; if (b.may_change && !rights.length) throw forbidden('Your role in this team doesn’t allow changes'); row = { supplier_id: m.id, scopes: ['view', ...rights] };
    }
    if ((await this.list(ctx.userId)).length >= 20) throw conflict('limit', 'You have 20 connected programs. Disconnect one first'); const code = token(32);
    return this.db.service(async (t) => {
      const x = await t.insert('mcp_programs', { user_id: ctx.userId, kind: p.kind, name: p.name, place: p.place, client_hash: sha256(b.client_id), redirect_uri: b.redirect_uri, challenge: b.code_challenge, code_hash: sha256(code), code_expires_at: this.clock.in(5 * MIN), ...row });
      await this.audit.log(ctx, { action: 'mcp.program.allow', object: ['program', x.id], ...(x.supplier_id ? { supplier: x.supplier_id } : {}), after: { name: p.name, place: p.place, kind: p.kind, agents: x.all_agents ? 'all' : x.installation_ids, scopes: x.scopes } }, t); return { to: this.back(b, { code }) };
    });
  }
  /** Only programs that still can come in: a finished sign-in and a live token. */
  list(user: string) { return this.db.s.q("select p.* from mcp_programs p where p.user_id = $1 and p.revoked_at is null and exists (select 1 from mcp_tokens k where k.program_id = p.id and k.used_at is null and k.expires_at > app_now()) order by p.created_at desc", [user]); }
  async close(id: string) { return this.db.service(async (t) => { const n = await t.exec('update mcp_programs set revoked_at = app_now() where id = $1 and revoked_at is null', [id]); await t.q('delete from mcp_tokens where program_id = $1', [id]); return n; }); }

  private async pair(t: Tx, p: any) {
    const access = `agta_${token(32)}`; const refresh = `agtr_${token(48)}`; await t.insert('mcp_tokens', { hash: sha256(access), program_id: p.id, kind: 'access', expires_at: this.clock.in(HOUR) }, ''); await t.insert('mcp_tokens', { hash: sha256(refresh), program_id: p.id, kind: 'refresh', expires_at: this.clock.in(90 * DAY) }, '');
    return { access_token: access, token_type: 'Bearer', expires_in: HOUR / 1000, refresh_token: refresh, scope: p.kind };
  }
  async exchange(b: any) {
    const s = (k: string) => (typeof b?.[k] === 'string' ? (b[k] as string) : ''); const gone = () => new OAuthError('invalid_grant', 'This sign-in is no longer valid. Connect again'); if (!this.client(s('client_id'))) throw new OAuthError('invalid_client', 'We don’t know this program'); const client = sha256(s('client_id')); let burnt: string | null = null; let out: any = null;
    const kindOk = (p: any) => { const r = s('resource').replace(/\/+$/, ''); if (r && r !== ADDRESS[p.kind as ProgramKind]) throw new OAuthError('invalid_target', 'This sign-in is for another address'); };
    if (s('grant_type') === 'authorization_code') await this.db.service(async (t) => {
      const p = await t.one('select * from mcp_programs where code_hash = $1 for update', [sha256(s('code'))]); if (!p || p.client_hash !== client) return; if (p.code_used_at) { burnt = p.id; return; }
      if (p.revoked_at || p.code_expires_at <= this.clock.now() || p.redirect_uri !== s('redirect_uri') || createHash('sha256').update(s('code_verifier')).digest('base64url') !== p.challenge) return; kindOk(p); await t.q('update mcp_programs set code_used_at = app_now() where id = $1', [p.id]); out = await this.pair(t, p);
    });
    else if (s('grant_type') === 'refresh_token') await this.db.service(async (t) => {
      const k = await t.one("select * from mcp_tokens where hash = $1 and kind = 'refresh' and expires_at > app_now() for update", [sha256(s('refresh_token'))]); if (!k) return; const p = await t.one('select * from mcp_programs where id = $1 and revoked_at is null', [k.program_id]); if (!p || p.client_hash !== client) return; kindOk(p);
      // Several windows of one program share a token and may ask in the same moment. Later than that it is a stolen copy.
      if (k.used_at && this.clock.ms() - k.used_at.getTime() > MIN) { burnt = p.id; return; } if (!k.used_at) await t.q('update mcp_tokens set used_at = app_now() where hash = $1', [k.hash]); out = await this.pair(t, p);
    });
    else throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
    if (burnt) { const p = await this.db.s.one('select user_id, name from mcp_programs where id = $1', [burnt]); if (await this.close(burnt)) await this.audit.security('mcp_token_reused', 'high', { user: p!.user_id, details: { program: burnt, name: p!.name }, action: 'program disconnected' }); }
    if (!out) throw gone(); return out;
  }
  async revoke(raw: string) { const k = await this.db.s.one('select program_id from mcp_tokens where hash = $1', [sha256(raw)]); if (k) await this.close(k.program_id); }
}

@Controller()
export class ProgramsController {
  constructor(private readonly db: Db, private readonly programs: Programs, private readonly audit: Audit) {}
  private async say(req: Request, res: Response, f: () => unknown, status = 200) {
    try { rateLimit(`oauth:${req.ip}`, 60); res.status(status).json(await f()); }
    catch (e) { if (e instanceof OAuthError) { res.status(e.code === 'invalid_client' ? 401 : 400).json({ error: e.code, error_description: e.message }); return; } if (e instanceof ApiError) { res.status(e.status).json({ error: e.status === 429 ? 'temporarily_unavailable' : 'invalid_request', error_description: e.message }); return; } throw e; }
  }
  @Api({ m: 'GET', path: '/v1/oauth/server', access: 'webhook', summary: 'How programs sign in to the MCP server (RFC 8414). Open it at /.well-known/oauth-authorization-server of the site' })
  server() { const w = config.WEB_URL; return { issuer: w, authorization_endpoint: `${w}/connect`, token_endpoint: `${w}/api/v1/oauth/token`, registration_endpoint: `${w}/api/v1/oauth/register`, revocation_endpoint: `${w}/api/v1/oauth/revoke`, response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: ['agents', 'studio'], authorization_response_iss_parameter_supported: true, service_documentation: `${w}/docs/claude-code` }; }
  @Api({ m: 'GET', path: '/v1/oauth/resource/:kind', access: 'webhook', summary: 'What an address of the MCP server is (RFC 9728): agents or studio' })
  resource(@In() i: any) { const k = i.params.kind as ProgramKind; if (!Object.hasOwn(ADDRESS, k)) throw notFound(); return { resource: ADDRESS[k], authorization_servers: [config.WEB_URL], scopes_supported: [k], bearer_methods_supported: ['header'], resource_name: k === 'studio' ? 'Agentut for suppliers' : 'Agentut' }; }
  @Api({ m: 'POST', path: '/v1/oauth/register', access: 'webhook', raw: true, summary: 'A program introduces itself (RFC 7591). It gets no access by this' })
  register(@Req() req: Request, @Res() res: Response) { return this.say(req, res, () => this.programs.register(req.body), 201); }
  @Api({ m: 'POST', path: '/v1/oauth/token', access: 'webhook', raw: true, summary: 'Exchange a code or a refresh token. PKCE is required' })
  token(@Req() req: Request, @Res() res: Response) { return this.say(req, res, () => this.programs.exchange(req.body)); }
  @Api({ m: 'POST', path: '/v1/oauth/revoke', access: 'webhook', raw: true, summary: 'A program gives its access back (RFC 7009)' })
  revoke(@Req() req: Request, @Res() res: Response) { return this.say(req, res, async () => { if (typeof req.body?.token === 'string') await this.programs.revoke(req.body.token); return {}; }); }

  @Api({ m: 'GET', path: '/v1/oauth/request', access: 'user', limit: 60, summary: 'Which program asks, and what the person can give it', query: z.object(asked) })
  async ask(@C() ctx: Ctx, @In() i: any) {
    const p = this.programs.check(i.query); const agents = p.kind === 'agents' ? await this.db.tenant(ctx, (t) => t.q("select i.id, coalesce(i.name, a.name) as name, a.icon, a.cover, a.cover_url, a.tagline from installations i join agents a on a.id = i.agent_id where i.user_id = $1 and i.org_id is null and i.removed_at is null and a.format <> 'local' order by i.created_at", [ctx.userId])) : [];
    return { name: p.name, place: p.place, kind: p.kind, email: ctx.email, agents, suppliers: p.kind === 'studio' ? ctx.suppliers.map((s) => ({ id: s.id, name: s.name, may_change: supplierCan(s.role, 'code', s.granted) || supplierCan(s.role, 'listing', s.granted) })) : [], refuse: this.programs.back(i.query, { error: 'access_denied' }) };
  }
  @Api({ m: 'POST', path: '/v1/oauth/allow', access: 'user', limit: 20, reauth: true, summary: 'Let a program in with chosen rights', body: z.strictObject({ ...asked, installation_ids: z.array(uuid).max(100).default([]), all_agents: z.boolean().default(false), supplier_id: uuid.optional(), may_change: z.boolean().default(false) }) })
  allow(@C() ctx: Ctx, @In() i: any) { return this.programs.allow(ctx, i.body); }
  @Api({ m: 'GET', path: '/v1/mcp/programs', access: 'user', summary: 'Programs I let in, and the addresses for them' })
  async list(@C() ctx: Ctx) { return { addresses: ADDRESS, items: (await this.programs.list(ctx.userId)).map(view) }; }
  @Api({ m: 'DELETE', path: '/v1/mcp/programs/:id', access: 'user', summary: 'Disconnect a program at once' })
  async drop(@C() ctx: Ctx, @In() i: any) { const p = await this.db.s.one('select id, supplier_id from mcp_programs where id = $1 and user_id = $2 and revoked_at is null', [i.params.id, ctx.userId]); if (!p || !(await this.programs.close(p.id))) throw notFound('This program'); await this.audit.log(ctx, { action: 'mcp.program.revoke', object: ['program', p.id], ...(p.supplier_id ? { supplier: p.supplier_id } : {}) }); return { ok: true }; }
}
