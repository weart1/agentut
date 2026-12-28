import { Controller, Injectable, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Api, rateLimit, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Clock, DAY } from '../core/clock.js';
import { config } from '../core/config.js';
import { ContentStore, ownerOf } from '../core/content.js';
import { C, type Ctx, In } from '../core/context.js';
import { sha256, token } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { ApiError, bad, conflict, notFound } from '../core/errors.js';
import { SessionReader } from '../core/session.js';
import { Connectors, ServiceError, type McpTool } from './connectors.js';
import { Installs } from './installs.js';
import { clean, keep, type KeptTool, toolView } from './mcp-tools.js';
import { Runs } from './runs.js';

const DONE = ['succeeded', 'failed', 'cancelled', 'stopped', 'waiting_approval', 'waiting_device'];
@Injectable()
export class Mcp {
  constructor(private readonly db: Db, private readonly runs: Runs, private readonly content: ContentStore) {}

  // ---- out: agents of a person as tools of another program ----
  /** A company decides itself which programs reach its agents, so keys open only the agents a person bought for themselves. */
  async agents(user: string, ids: string[]) {
    const used = new Set<string>(); return (await this.db.s.q("select i.id, coalesce(i.name, a.name) as name, a.slug, a.tagline from installations i join agents a on a.id = i.agent_id where i.user_id = $1 and i.org_id is null and i.id = any($2) and i.removed_at is null and i.status = 'active' and a.status <> 'suspended' and a.format <> 'local' order by i.created_at", [user, ids])).map((x) => { let tool = `ask_${clean(x.slug, 40)}`; for (let n = 2; used.has(tool); n++) tool = `ask_${clean(x.slug, 37)}_${n}`; used.add(tool); return { ...x, tool }; });
  }
  async answer(user: string, id: string, ids: string[], waitMs = 45_000) {
    const end = Date.now() + waitMs; let r: any;
    for (;;) { r = await this.db.s.one('select * from runs where id = $1 and user_id = $2 and installation_id = any($3)', [id, user, ids]); if (!r) throw notFound('This task'); if (DONE.includes(r.status) || Date.now() >= end) break; await new Promise((ok) => setTimeout(ok, 400)); }
    const link = `${config.WORK_URL || config.WEB_URL}/work/${r.installation_id}${r.chat_id ? `?chat=${r.chat_id}` : ''}`; const meta = { task_id: r.id, chat_id: r.chat_id, status: r.status, link }; const say = (text: string, isError = false) => ({ content: [{ type: 'text', text }], structuredContent: meta, ...(isError ? { isError: true } : {}) });
    if (r.status === 'succeeded') return say((await this.content.get(r.region, ownerOf(r), r.output_ref))?.text ?? 'The text of this answer was deleted by the rules of storage');
    if (r.status === 'waiting_approval') { const a = await this.db.s.one("select summary from approvals where run_id = $1 and status = 'pending' order by created_at desc limit 1", [r.id]); return say(`The agent waits for a decision of its owner: ${a?.summary ?? 'an action'}. Only a person can approve it, here: ${link}\nAfter that call get_result with task_id ${r.id}.`); }
    if (['queued', 'running'].includes(r.status)) return say(`The agent is still working. Call get_result with task_id ${r.id} a little later.`);
    return say(r.error_text ?? 'The agent didn’t finish the task', true);
  }
  async handle(ctx: Ctx, key: { id: string; ids: string[] }, m: any): Promise<any> {
    if (m.method === 'initialize') return { protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'agentut', title: 'Agentut', version: '1.0.0' }, instructions: 'Each ask_ tool gives a task to one agent the user bought on Agentut. Send chat_id from an earlier answer to continue the same conversation. Actions that need an approval wait for the user on the site.' };
    if (m.method === 'ping') return {};
    const agents = ['tools/list', 'tools/call'].includes(m.method) ? await this.agents(ctx.userId, key.ids) : [];
    if (m.method === 'tools/list') return { tools: [...agents.map((a) => ({ name: a.tool, title: a.name, description: `${a.name}. ${a.tagline ?? ''} Gives the agent a task and returns its answer.`, inputSchema: { type: 'object', properties: { task: { type: 'string', description: 'What the agent has to do, in plain words' }, chat_id: { type: 'string', description: 'Optional. Continues an earlier conversation' } }, required: ['task'] }, annotations: { readOnlyHint: false, openWorldHint: true } })), { name: 'get_result', title: 'Get a result', description: 'Returns the answer of a task that was still running or waited for an approval.', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] }, annotations: { readOnlyHint: true } }] };
    if (m.method !== 'tools/call') throw new RpcError(-32601, 'This method is not supported');
    const name = m.params?.name; const args = m.params?.arguments ?? {};
    try {
      if (name === 'get_result') { const p = z.object({ task_id: uuid }).safeParse(args); if (!p.success) throw bad('invalid_input', 'Send task_id from an earlier answer'); return await this.answer(ctx.userId, p.data.task_id, key.ids); }
      const a = agents.find((x) => x.tool === name); if (!a) throw new RpcError(-32602, 'This tool does not exist or the agent is not ready');
      const p = z.object({ task: z.string().trim().min(1).max(5000), chat_id: uuid.optional() }).safeParse(args); if (!p.success) throw bad('invalid_input', 'Send a task of up to 5,000 characters');
      const r = await this.runs.start({ user: { id: ctx.userId, region: ctx.region }, installationId: a.id, task: p.data.task, trigger: 'mcp', chat: p.data.chat_id ?? 'new' }); return await this.answer(ctx.userId, r.id, key.ids);
    } catch (e) { if (e instanceof ApiError) return { content: [{ type: 'text', text: e.message }], isError: true }; throw e; }
  }
}
const VERSIONS = ['2025-06-18', '2025-03-26', '2025-11-25'];
class RpcError extends Error { constructor(public readonly code: number, message: string) { super(message); } }
const keyView = (k: any) => ({ id: k.id, name: k.name, prefix: k.prefix, installation_ids: k.installation_ids, expires_at: k.expires_at, last_used_at: k.last_used_at, created_at: k.created_at });

@Controller()
export class McpController {
  constructor(private readonly db: Db, private readonly mcp: Mcp, private readonly ins: Installs, private readonly connectors: Connectors, private readonly sessions: SessionReader, private readonly clock: Clock, private readonly audit: Audit) {}

  // ---- in ----
  @Api({ m: 'PUT', path: '/v1/installations/:id/mcp/:connectionId', access: 'user', limit: 60, summary: 'Give an agent the tools of a connected MCP server, choose them or read the list again', body: z.strictObject({ tools: z.array(z.strictObject({ name: z.string().max(200), on: z.boolean(), ask: z.boolean() })).max(60).optional() }) })
  async give(@C() ctx: Ctx, @In() i: any) {
    const x = await this.ins.own(ctx, i.params.id, this.db.s); const c = await this.db.s.one("select * from connections where id = $1 and user_id = $2 and provider in ('mcp','api') and status <> 'revoked' and org_id is not distinct from $3", [i.params.connectionId, ctx.userId, x.org_id]); if (!c) throw notFound('This server');
    const old = await this.db.s.one('select * from agent_mcp where installation_id = $1 and connection_id = $2', [x.id, c.id]); let tools: KeptTool[]; let slug = old?.slug;
    if (i.body.tools) { if (!old) throw notFound('This server'); const w = new Map<string, any>(i.body.tools.map((t: any) => [t.name, t])); tools = (old.tools as KeptTool[]).map((t) => { const n = w.get(t.name); return n ? { ...t, on: n.on, ask: n.ask || !t.read } : t; }); }
    else {
      if (!old) { const all = await this.db.s.q('select slug from agent_mcp where installation_id = $1', [x.id]); if (all.length >= 5) throw conflict('limit', 'An agent can use up to five MCP servers'); const base = clean(c.account.split('/')[0].replace(/^(mcp|api|www)\./, '').split('.')[0], 14) || 'server'; slug = base; for (let n = 2; all.some((s) => s.slug === slug); n++) slug = `${base}${n}`; }
      let found: McpTool[]; try { found = await this.connectors.mcpTools(c); } catch (e) { if (e instanceof ServiceError) throw conflict('service', e.message); throw e; } tools = keep(slug, found, old?.tools ?? null);
    }
    await this.db.service(async (t) => { await t.q('insert into agent_mcp (installation_id, connection_id, user_id, slug, tools) values ($1,$2,$3,$4,$5) on conflict (installation_id, connection_id) do update set tools = excluded.tools, checked_at = case when $6 then app_now() else agent_mcp.checked_at end', [x.id, c.id, ctx.userId, slug, JSON.stringify(tools), !i.body.tools]); await this.audit.log(ctx, { action: 'mcp.tools', object: ['installation', x.id], org: x.org_id, after: { server: c.account, on: tools.filter((t) => t.on).map((t) => t.name) } }, t); });
    return { tools: tools.map(toolView) };
  }
  @Api({ m: 'DELETE', path: '/v1/installations/:id/mcp/:connectionId', access: 'user', summary: 'Take an MCP server away from an agent' })
  async take(@C() ctx: Ctx, @In() i: any) { const x = await this.ins.own(ctx, i.params.id, this.db.s); if (!(await this.db.s.exec('delete from agent_mcp where installation_id = $1 and connection_id = $2', [x.id, i.params.connectionId]))) throw notFound('This server'); await this.audit.log(ctx, { action: 'mcp.remove', object: ['installation', x.id], org: x.org_id }); return { ok: true }; }

  // ---- out ----
  @Api({ m: 'GET', path: '/v1/mcp/keys', access: 'user', summary: 'Keys that open my agents to other programs' })
  async keys(@C() ctx: Ctx) { return { address: `${config.WEB_URL}/api/v1/mcp`, items: (await this.db.tenant(ctx, (t) => t.q('select * from mcp_keys where user_id = $1 and revoked_at is null and expires_at > app_now() order by created_at desc', [ctx.userId]))).map(keyView) }; }
  @Api({ m: 'POST', path: '/v1/mcp/keys', access: 'user', status: 201, limit: 20, reauth: true, summary: 'Create a key for chosen agents. It is shown once', body: z.strictObject({ name: z.string().trim().min(1).max(60), installation_ids: z.array(uuid).min(1).max(50), days: z.number().int().min(1).max(365).default(90) }) })
  async create(@C() ctx: Ctx, @In() i: any) {
    const ids = [...new Set<string>(i.body.installation_ids)]; const ok = await this.db.tenant(ctx, (t) => t.q("select i.id from installations i join agents a on a.id = i.agent_id where i.id = any($1) and i.user_id = $2 and i.org_id is null and i.removed_at is null and a.format <> 'local'", [ids, ctx.userId])); if (ok.length !== ids.length) throw notFound('This agent');
    if ((await this.db.s.one('select count(*)::int as n from mcp_keys where user_id = $1 and revoked_at is null and expires_at > app_now()', [ctx.userId]))!.n >= 20) throw conflict('limit', 'You have 20 keys. Remove one first');
    const raw = `agtm_${token(32)}`; const k = await this.db.s.insert('mcp_keys', { user_id: ctx.userId, name: i.body.name, prefix: raw.slice(0, 11), key_hash: sha256(raw), installation_ids: ids, expires_at: this.clock.in(i.body.days * DAY) }); await this.audit.log(ctx, { action: 'mcp.key.create', object: ['key', k.id], after: { agents: ids } }); return { ...keyView(k), address: `${config.WEB_URL}/api/v1/mcp`, key: raw };
  }
  @Api({ m: 'DELETE', path: '/v1/mcp/keys/:id', access: 'user', summary: 'Close a key at once' })
  async drop(@C() ctx: Ctx, @In() i: any) { if (!(await this.db.tenant(ctx, (t) => t.exec('update mcp_keys set revoked_at = app_now() where id = $1 and user_id = $2 and revoked_at is null', [i.params.id, ctx.userId])))) throw notFound('This key'); await this.audit.log(ctx, { action: 'mcp.key.revoke', object: ['key', i.params.id] }); return { ok: true }; }

  /** The MCP server itself: Streamable HTTP without sessions, one answer for one request. The key comes only in the header. */
  @Api({ m: 'POST', path: '/v1/mcp', access: 'webhook', raw: true, summary: 'MCP server with the agents of a person. Send the key as a bearer token' })
  async serve(@Req() req: Request, @Res() res: Response) {
    const got = /^Bearer (agtm_[\w-]{20,100})$/i.exec(req.header('authorization') ?? ''); rateLimit(`mcp:${got ? sha256(got[1]) : req.ip}`, 120);
    const k = got ? await this.sessions.byMcpKey(got[1], req) : null; if (!k) { res.setHeader('www-authenticate', 'Bearer realm="agentut"'); res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'This key is not valid. Create a new one on Agentut' } }); return; }
    const m = req.body; if (Array.isArray(m) || m?.jsonrpc !== '2.0' || typeof m.method !== 'string') { res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send one JSON-RPC message' } }); return; }
    if (m.id === undefined || m.id === null) { res.status(202).end(); return; }
    try { res.json({ jsonrpc: '2.0', id: m.id, result: await this.mcp.handle(k.ctx, { id: k.id, ids: k.ids }, m) }); }
    catch (e) { if (!(e instanceof RpcError)) console.error('mcp', (e as Error).message); res.json({ jsonrpc: '2.0', id: m.id, error: e instanceof RpcError ? { code: e.code, message: e.message } : { code: -32603, message: 'Something went wrong on our side' } }); }
  }
  @Api({ m: 'GET', path: '/v1/mcp', access: 'webhook', raw: true, hidden: true, summary: 'This server opens no stream' })
  stream(@Res() res: Response) { res.setHeader('allow', 'POST'); res.status(405).end(); }
}
