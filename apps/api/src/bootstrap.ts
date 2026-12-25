import 'reflect-metadata';
import type { INestApplication, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { allowedOrigins } from './core/api.js';
import { config, isProd } from './core/config.js';
import { measure } from './core/telemetry.js';
import { Chat } from './modules/chat.js';

const BIG = /^\/v1\/(runs$|conversations\/[\w-]+\/files|supplier\/agents\/[\w-]+\/package|media|orgs\/[\w-]+\/knowledge|installations\/[\w-]+\/files|supplier\/|cases)/;
/** Requests made with a cookie have to come from our own pages (SEC: cross-site requests). Bearer tokens carry no such risk. */
export function crossSite(req: Request, res: Response, next: NextFunction) {
  const origin = req.header('origin'); const allowed = allowedOrigins();
  if (origin && allowed.has(origin)) { res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'Origin'); if (!origin.includes('tauri')) res.setHeader('access-control-allow-credentials', 'true'); }
  if (req.method === 'OPTIONS') { res.setHeader('access-control-allow-methods', 'GET,POST,PUT,PATCH,DELETE'); res.setHeader('access-control-allow-headers', 'authorization,content-type,idempotency-key,x-agentut-csrf,x-supplier-id'); res.setHeader('access-control-max-age', '600'); res.status(204).end(); return; }
  const cookies = (req as any).cookies ?? {}; const byCookie = !req.header('authorization') && Object.keys(cookies).some((k) => k.startsWith('agt_') && k !== 'agt_sso');
  // Apple and SAML bring the person back with a form of their own site. Both are protected by a one-time state and a signature.
  const free = req.path.startsWith('/webhooks/') || req.path.startsWith('/scim/') || req.path.startsWith('/v1/auth/sso/saml/') || req.path === '/v1/auth/oauth/apple/callback';
  if (byCookie && !free && !['GET', 'HEAD'].includes(req.method) && (req.header('x-agentut-csrf') !== '1' || (origin && !allowed.has(origin)))) { res.status(403).json({ error: { code: 'cross_site', message: 'This request came from another site', request_id: (req as any).requestId } }); return; }
  next();
}
export async function createApp(module: Type, opts: { quiet?: boolean } = {}): Promise<INestApplication> {
  const server = express(); server.disable('x-powered-by'); server.set('trust proxy', config.TRUST_PROXY === 'private' ? 'loopback, linklocal, uniquelocal' : config.TRUST_PROXY); server.set('query parser', 'simple');
  server.use((req: any, res: Response, next: NextFunction) => {
    const sent = req.header('x-request-id'); req.requestId = sent && /^[\w-]{8,64}$/.test(sent) ? sent : randomUUID(); res.setHeader('x-request-id', req.requestId);
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-frame-options', 'DENY'); res.setHeader('cache-control', 'no-store'); res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'"); if (isProd) res.setHeader('strict-transport-security', 'max-age=63072000; includeSubDomains; preload');
    const from = Date.now(); res.on('finish', () => { const route = req.route?.path && typeof req.route.path === 'string' ? req.route.path : 'unknown'; measure.request(req.method, route, res.statusCode, Date.now() - from); measure.requestSpan(req.method, route, res.statusCode, from); }); next();
  });
  server.use(cookieParser()); server.use(crossSite);
  const keep = (req: any, _r: unknown, buf: Buffer) => { req.rawBody = buf; };
  const small = express.json({ limit: '1mb', verify: keep, type: ['application/json', 'application/scim+json'] }); const large = express.json({ limit: '40mb', verify: keep });
  server.use((req, res, next) => (BIG.test(req.path) ? large : small)(req, res, next)); server.use(express.urlencoded({ extended: false, limit: '1mb' }));
  const app = await NestFactory.create(module, new ExpressAdapter(server), { bodyParser: false, logger: opts.quiet ? ['error'] : ['error', 'warn', 'log'] }); app.enableShutdownHooks();
  return app;
}
/** The live connection of chats uses the same address as the API. */
export function attachSocket(app: INestApplication) {
  const chat = app.get(Chat); (app.getHttpServer() as Server).on('upgrade', (req, socket, head) => { void chat.upgrade(req, socket as any, head); });
}
