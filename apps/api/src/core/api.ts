import { applyDecorators, Catch, HttpCode, Injectable, RequestMapping, RequestMethod, SetMetadata, type ArgumentsHost, type CallHandler, type CanActivate, type ExceptionFilter, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { orgLevel, redact, staffCan, supplierCan, type OrgRight, type StaffRight, type SupplierRight } from '@agentut/shared';
import { z } from 'zod';
import { Audit } from './audit.js';
import { Clock, MIN } from './clock.js';
import { config } from './config.js';
import type { Ctx, SupplierMembership } from './context.js';
import { fingerprint } from './crypto.js';
import { Db } from './db.js';
import { ApiError, bad, conflict, forbidden, notFound, reauth, tooMany, unauthorized } from './errors.js';
import { SessionReader } from './session.js';

export type Access = 'public' | 'user' | 'webhook' | `org:${OrgRight | 'member'}` | `supplier:${SupplierRight}` | `staff:${StaffRight | 'any'}`;
export interface ApiOptions {
  m: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; path: string; access: Access; summary: string;
  params?: z.ZodObject; query?: z.ZodType; body?: z.ZodType; status?: number;
  /** Money and runs need an Idempotency-Key header. */
  idempotent?: boolean;
  /** Needs a sign-in within the last 10 minutes. */
  reauth?: boolean;
  /** Requests per minute for one caller. */
  limit?: number;
  /** Not part of public documentation. */
  hidden?: boolean;
  raw?: boolean;
}
export const API_META = 'agentut:api';
export const ROUTES: ApiOptions[] = [];
export function Api(o: ApiOptions) {
  ROUTES.push(o);
  const m = { GET: RequestMethod.GET, POST: RequestMethod.POST, PUT: RequestMethod.PUT, PATCH: RequestMethod.PATCH, DELETE: RequestMethod.DELETE }[o.m];
  return applyDecorators(RequestMapping({ path: o.path, method: m }), SetMetadata(API_META, o), HttpCode(o.status ?? 200));
}
export const uuid = z.string().uuid();
export const idParams = z.object({ id: uuid });
export const page = z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) });
/** Cursor pages over (time, id): stable while new rows arrive. */
export const cursorOf = (r: { created_at: Date; id: string } | undefined) => (r ? Buffer.from(JSON.stringify([r.created_at.toISOString(), r.id])).toString('base64url') : null);
export function readCursor(c?: string): [string | null, string | null] {
  if (!c) return [null, null];
  try { const [t, id] = JSON.parse(Buffer.from(c, 'base64url').toString()); if (Number.isNaN(Date.parse(t)) || !uuid.safeParse(id).success) throw 0; return [t, id]; } catch { throw bad('bad_cursor', 'This page link is not valid'); }
}

const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(key: string, perMinute: number) {
  const now = Date.now(); let b = buckets.get(key);
  if (!b || b.reset < now) { b = { n: 0, reset: now + 60_000 }; buckets.set(key, b); if (buckets.size > 100_000) for (const [k, v] of buckets) if (v.reset < now) buckets.delete(k); }
  if (++b.n > perMinute) throw tooMany('Too many requests. Wait a minute and try again', Math.ceil((b.reset - now) / 1000));
}
export const resetRateLimits = () => buckets.clear();

function parse(s: z.ZodType, v: unknown, where: string) {
  const r = s.safeParse(v);
  if (r.success) return r.data;
  const fields = Object.fromEntries(r.error.issues.map((i) => [i.path.join('.') || where, i.message]));
  if (where === 'address') throw notFound();
  throw bad('invalid_input', Object.values(fields)[0] ?? 'Check the highlighted fields', { fields });
}
const autoParams = (path: string): z.ZodObject => z.object(Object.fromEntries([...path.matchAll(/:(\w+)/g)].map((m) => [m[1], /id$/i.test(m[1]) ? uuid : z.string().max(200)])));
const inputOf = (o: ApiOptions, x: { params?: unknown; query?: unknown; body?: unknown }) => ({ params: parse(o.params ?? autoParams(o.path), x.params ?? {}, 'address'), query: o.query ? parse(o.query, x.query ?? {}, 'query') : {}, body: o.body ? parse(o.body, x.body ?? {}, 'body') : undefined });
/** The role of the person and, for a key or a connected program, its own rights. */
function supplierMay(ctx: Ctx, s: SupplierMembership, right: string) {
  if (!supplierCan(s.role, right as SupplierRight, s.granted)) throw forbidden('Your role in this team doesn’t allow this');
  if (ctx.apiKey && !ctx.apiKey.scopes.includes(right) && right !== 'view') throw forbidden('This API key doesn’t have the right it needs');
}
/** Calls a supplier method from inside, for tools of connected programs. The same rights, limits and checks of the input as over the network. */
export async function invoke(ctx: Ctx, on: object, method: string, x: { params?: unknown; query?: unknown; body?: unknown }): Promise<unknown> {
  const f = (on as Record<string, unknown>)[method] as (c: Ctx, i: unknown) => Promise<unknown>; const o = Reflect.getMetadata(API_META, f) as ApiOptions | undefined;
  if (!o?.access.startsWith('supplier:') || o.reauth || !ctx.supplier) throw forbidden(); supplierMay(ctx, ctx.supplier, o.access.slice(9)); if (o.limit) rateLimit(`${ctx.userId}:${o.m} ${o.path}`, o.limit);
  return f.call(on, ctx, inputOf(o, x));
}

/** Access is denied unless a route states who may use it. Rights are checked here, on the server, for every request. */
@Injectable()
export class ApiGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly sessions: SessionReader, private readonly audit: Audit, private readonly clock: Clock) {}
  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const o = this.reflector.get<ApiOptions | undefined>(API_META, ec.getHandler());
    const req = ec.switchToHttp().getRequest<Request & { ctx: Ctx | null; input: any; requestId: string }>();
    if (!o) throw forbidden();
    const staffRoute = o.access.startsWith('staff:');
    const ctx = o.access === 'webhook' ? null : await this.sessions.read(req, staffRoute ? 'staff' : 'app');
    req.ctx = ctx;
    const who = ctx?.userId || req.ip || 'unknown';
    if (process.env.NODE_ENV !== 'test' || o.limit) rateLimit(`${who}:${o.limit ? `${o.m} ${o.path}` : 'all'}`, o.limit ?? 600);
    if (o.access !== 'public' && o.access !== 'webhook') {
      if (!ctx?.userId) throw unauthorized();
      await this.check(o, ctx, req);
    }
    req.input = inputOf(o, req);
    if (o.reauth && !(ctx?.reauthAt && this.clock.ms() - ctx.reauthAt < 10 * MIN)) throw reauth();
    return true;
  }
  private async check(o: ApiOptions, ctx: Ctx, req: Request) {
    const [area, right] = o.access.split(':') as [string, string];
    if (area === 'org') {
      const id = req.params.orgId as string; const m = ctx.orgs.find((x) => x.id === id);
      if (!m) { await this.foreign(ctx, 'org', id); throw notFound('This company'); }
      if (m.require_mfa && !ctx.mfa && !(o.m === 'GET' && o.path === '/v1/orgs/:orgId')) throw new ApiError(403, 'mfa_required', 'Your company requires two-step sign-in. Turn it on in Profile');
      const level = right === 'member' ? 'own' : orgLevel(m.role, right as OrgRight, m.overrides);
      if (level === 'none' || (level === 'read' && o.m !== 'GET')) throw forbidden('Your role in this company doesn’t allow this');
      ctx.org = { ...m, level };
    } else if (area === 'supplier') {
      const wanted = req.header('x-supplier-id'); const s = wanted ? ctx.suppliers.find((x) => x.id === wanted) : ctx.suppliers[0];
      if (!s) { if (wanted) await this.foreign(ctx, 'supplier', wanted); throw forbidden('Create a supplier profile first'); }
      supplierMay(ctx, s, right); ctx.supplier = s;
    } else if (area === 'staff') {
      if (!ctx.staff || (right !== 'any' && !staffCan(ctx.staff.roles, right as StaffRight))) throw forbidden('Your role doesn’t include this');
    }
    if (ctx.apiKey && area !== 'supplier') throw forbidden('API keys work only with supplier methods');
  }
  /** Five attempts to open other people's objects within a minute close the session. */
  private readonly misses = new Map<string, [string, number][]>();
  async foreign(ctx: Ctx, type: string, id: string) {
    const now = Date.now(); const list = (this.misses.get(ctx.userId) ?? []).filter(([x, t]) => now - t < 60_000 && x !== id); list.push([id, now]); this.misses.set(ctx.userId, list);
    if (list.length >= 5) { this.misses.delete(ctx.userId); await this.audit.security('foreign_object', 'high', { user: ctx.userId, details: { type, id }, action: 'session closed' }); if (ctx.sessionId) await this.sessions.revoke(ctx.sessionId, 'suspicious_access'); }
  }
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector, private readonly db: Db) {}
  intercept(ec: ExecutionContext, next: CallHandler): Observable<any> {
    const o = this.reflector.get<ApiOptions | undefined>(API_META, ec.getHandler());
    if (!o?.idempotent) return next.handle();
    return from(this.once(ec, next, o));
  }
  private async once(ec: ExecutionContext, next: CallHandler, o: ApiOptions): Promise<any> {
    const req = ec.switchToHttp().getRequest(); const key = req.header('idempotency-key');
    if (!key || key.length < 8 || key.length > 200) throw bad('idempotency_key_required', 'Send an Idempotency-Key header of 8 to 200 characters');
    const scope = `${req.ctx.userId}:${o.m} ${req.path}`; const hash = fingerprint(req.input);
    const mine = await this.db.s.exec('insert into idempotency_keys (scope, key, request_hash) values ($1, $2, $3) on conflict do nothing', [scope, key, hash]);
    if (!mine) {
      for (let i = 0; i < 100; i++) {
        const row = await this.db.s.one('select request_hash, status, response from idempotency_keys where scope = $1 and key = $2', [scope, key]);
        if (!row) return this.once(ec, next, o); // the first attempt failed, this one may go
        if (row.request_hash !== hash) throw conflict('idempotency_key_reused', 'This key was already used with different data');
        if (row.status) return row.response;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw conflict('in_progress', 'The first request is still being processed');
    }
    try {
      const out = await lastValueFrom(next.handle());
      await this.db.s.q('update idempotency_keys set status = 200, response = $3 where scope = $1 and key = $2', [scope, key, JSON.stringify(out ?? null)]);
      return out;
    } catch (e) { await this.db.s.q('delete from idempotency_keys where scope = $1 and key = $2', [scope, key]); throw e; }
  }
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(e: any, host: ArgumentsHost) {
    const http = host.switchToHttp(); const res = http.getResponse<Response>(); const req = http.getRequest<Request & { requestId: string }>();
    const id = req.requestId ?? randomUUID();
    if (res.headersSent) { res.end(); return; }
    if (e instanceof ApiError) { if (e.details?.retry_after) res.setHeader('retry-after', String(e.details.retry_after)); res.status(e.status).json({ error: { code: e.code, message: e.message, request_id: id, ...(e.details ? { details: e.details } : {}) } }); return; }
    if (typeof e?.getStatus === 'function' && e.getStatus() < 500) { const s = e.getStatus(); res.status(s).json({ error: { code: s === 404 ? 'not_found' : 'bad_request', message: s === 404 ? 'This address does not exist' : 'We could not read this request', request_id: id } }); return; }
    if (e?.type === 'entity.too.large') { res.status(413).json({ error: { code: 'too_large', message: 'This file or request is too large', request_id: id } }); return; }
    if (e?.type === 'entity.parse.failed') { res.status(400).json({ error: { code: 'bad_request', message: 'We could not read this request', request_id: id } }); return; }
    if (e?.code === '42501') { res.status(404).json({ error: { code: 'not_found', message: 'This page or item was not found', request_id: id } }); return; }
    if (e?.code === '23505') { res.status(409).json({ error: { code: 'already_exists', message: 'This already exists', request_id: id } }); return; }
    console.error(JSON.stringify({ level: 'error', request_id: id, path: req.path, message: redact(String(e?.message ?? e)), stack: redact(String(e?.stack ?? '')).split('\n').slice(1, 6) }));
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on our side. Your data is safe', request_id: id } });
  }
}
export const allowedOrigins = () => new Set([config.WEB_URL, ...(config.WORK_URL ? [config.WORK_URL] : []), config.ADMIN_URL, 'tauri://localhost', 'https://tauri.localhost']);
