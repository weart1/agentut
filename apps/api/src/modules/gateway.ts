import { cleanText } from '../core/clean.js';
import { asToolDef, type KeptTool } from './mcp-tools.js';
import { Injectable } from '@nestjs/common';
import { decideAction, practiceTool, RUN_CAPS, SCOPE_MAP, serverMode, TOOL_MAP, type ToolDef, withMark, type Manifest, type ModelRequest, type Region } from '@agentut/shared';
import { Audit } from '../core/audit.js';
import { Clock, DAY } from '../core/clock.js';
import { ContentStore } from '../core/content.js';
import { fingerprint, sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { BlockedAddress } from '../core/safe-fetch.js';
import { measure } from '../core/telemetry.js';
import { killReason } from './common.js';
import { Connectors, ServiceError } from './connectors.js';
import { Hooks } from './hooks.js';
import { AgentServers } from './servers.js';
import { BudgetExceeded, ModelGateway } from './models.js';

export type Fault = 'agent' | 'buyer' | 'platform' | 'provider';
/** The run waits for a person; the process is destroyed and the run is replayed later. */
export class Suspend extends Error { constructor(public readonly approvalId: string) { super('waiting'); } }
export class RunStop extends Error { constructor(public readonly code: string, public readonly text: string, public readonly fault: Fault, public readonly status: 'failed' | 'cancelled' | 'stopped' = 'failed') { super(code); } }
export type Answer = { ok: true; result: any } | { ok: false; error: string; code?: string };
export interface Rc {
  run: any; inst: any | null; ver: any; man: Manifest; agent: any; lic: any | null; policy: any | null; org: any | null; owner: string; region: Region; days: number; settings: Record<string, unknown>;
  /** Pictures sent with the task. They go to the model and not to the code of the agent. */ images?: { media_type: string; data: string }[]; task?: string;
  /** Made-up data, nothing leaves the platform. `decline` is used by security checks, `approve` by the lab. */
  practice: false | 'approve' | 'decline'; attack: boolean;
}
const MAX_RESULT = 60_000;
const trim = (v: any): any => { const s = JSON.stringify(v ?? null); return s.length <= MAX_RESULT ? v : { truncated: true, text: s.slice(0, MAX_RESULT) }; };

/**
 * Every request of an agent passes here. The agent can't reach the internet, a service or a model in any other way.
 * Finished steps are stored, so a run that was paused or interrupted continues without repeating them.
 */
@Injectable()
export class Gateway {
  constructor(private readonly db: Db, private readonly content: ContentStore, private readonly models: ModelGateway, private readonly connectors: Connectors, private readonly audit: Audit, private readonly notify: Notify, private readonly hooks: Hooks, private readonly clock: Clock, private readonly jobs: Jobs, private readonly servers: AgentServers) {}

  async event(r: Rc, type: string, data: Record<string, unknown> = {}, text?: string) {
    const ref = text ? await this.content.put(r.region, r.owner, 'run', text.slice(0, 20_000), { days: r.days }) : undefined;
    return this.db.s.insert('run_events', { run_id: r.run.id, user_id: r.run.user_id, org_id: r.run.org_id, type, data: { ...data, ...(ref ? { ref } : {}) } });
  }

  async call(r: Rc, seq: number, method: string, params: any): Promise<Answer> {
    if (!Number.isInteger(seq) || seq < 1) throw new RunStop('protocol', 'The agent sent an unreadable request', 'agent');
    if (method === 'progress') { await this.event(r, 'progress', {}, String(params?.text ?? '').slice(0, 500)); return { ok: true, result: null }; }
    if (method === 'log') { if (r.run.trigger === 'lab') await this.event(r, 'log', {}, String(params?.text ?? '')); return { ok: true, result: null }; }
    if (seq > r.man.limits.max_steps) throw new RunStop('steps', 'The agent used all its steps before it finished', 'agent');
    const own = method === 'server.call' && r.man.remote && serverMode(r.man.remote) !== 'signed'; // only our own code asks for it
    if (!own && !['model.complete', 'tools.call', 'http.fetch'].includes(method)) return { ok: false, error: `Unknown method ${method}` };
    const name = method === 'tools.call' ? String(params?.name ?? '') : own && params?.tool ? `server.${params.tool}` : method; const hash = fingerprint({ method, params }); const t = this.db.s;
    let step = await t.one('select * from run_steps where run_id = $1 and seq = $2', [r.run.id, seq]);
    if (step && step.status !== 'running' && step.status !== 'waiting_approval') {
      if (step.params_hash !== hash) throw new RunStop('replay_changed', 'The agent behaved differently after a pause', 'agent');
      return (await this.content.get(r.region, r.owner, step.result_ref)) ?? { ok: false, error: 'The result is no longer stored' };
    }
    step ??= await t.insert('run_steps', { run_id: r.run.id, user_id: r.run.user_id, org_id: r.run.org_id, seq, kind: method === 'model.complete' ? 'model' : method === 'http.fetch' ? 'http' : 'tool', name: name.slice(0, 80), params_hash: hash });
    await t.q('update runs set steps = greatest(steps, $2) where id = $1', [r.run.id, seq]);
    const from = Date.now(); let a: Answer; let status = 'done'; let cost = 0; let summary = step.summary as string;
    if (method === 'model.complete') { const m = await this.model(r, params); a = m.a; cost = m.cost; summary = 'Model answer'; if (m.provider) await t.q('update run_steps set name = $2 where id = $1', [step.id, m.provider]); }
    else if (method === 'http.fetch') { const h = await this.http(r, step, params); a = h.a; status = h.a.ok ? 'done' : h.status; summary = h.summary; }
    else if (own) { const g = await this.server(r, step, params); a = g.a; status = g.a.ok ? 'done' : 'failed'; summary = g.summary; }
    else { const g = await this.tool(r, step, name, params?.params ?? {}, hash); a = g.a; status = g.status; summary = g.summary; }
    const ref = await this.content.put(r.region, r.owner, 'run', a, { days: Math.max(1, r.days) });
    await t.q('update run_steps set status = $2, result_ref = $3, error = $4, cost_micros = $5, ms = $6, finished_at = app_now(), summary = $7 where id = $1', [step.id, status, ref, a.ok ? null : (a.code ?? 'error'), cost, Date.now() - from, summary]);
    measure.step(method === 'model.complete' ? 'model' : method === 'http.fetch' ? 'http' : TOOL_MAP.has(name) ? name : 'unknown', status);
    if (method !== 'model.complete') await this.event(r, 'step', { seq, name, status, summary });
    return a;
  }

  // ---- the server of the supplier ----
  /** The server gets the words of the task or the data of one function. It never gets keys, tokens or the name of a buyer. */
  private async server(r: Rc, step: any, p: any): Promise<{ a: Answer; summary: string }> {
    const s = r.man.remote!; const t = s.tools?.find((x) => x.name === p?.tool); const summary = t ? `Used "${t.title || t.name}" on the server of the supplier` : 'Gave the task to the server of the supplier'; const no = (error: string, code: string) => ({ a: { ok: false as const, error, code }, summary });
    if (p?.tool && !t) return no('The server has no such function', 'undeclared_tool'); if (!r.practice) await this.alive(r);
    if (!t?.read) { const once = await this.once(r, step); if (once !== 'new') return once === 'unknown' ? no('The result of this request is not known, so it was not repeated', 'unknown_result') : { a: { ok: true, result: await this.content.get(r.region, r.owner, once) }, summary }; }
    const left = Math.max(5, Math.min(110, r.man.limits.max_run_seconds - 2));
    try {
      const k = await this.servers.key(r.agent.id, s.url); const id = (x: string) => sha256(`${r.agent.id}:${x}`).slice(0, 24);
      const out = t ? await this.servers.tool(s, k, t.name, p.args ?? {}, Math.min(60, left)) : await this.servers.ask(s, k, { task: String(p.task), settings: p.settings ?? {}, user: id(r.run.user_id), chat: id(r.run.chat_id ?? r.run.id) }, left);
      const result = cleanText(out.slice(0, t ? MAX_RESULT : 200_000)); if (!t?.read) await this.db.s.q('update effects set result_ref = $2 where key = $1', [`${r.run.id}:${step.seq}`, await this.content.put(r.region, r.owner, 'run', result, { days: Math.max(1, r.days) })]); return { a: { ok: true, result }, summary };
    } catch (e) { if (!(e instanceof ServiceError)) throw e; return no(e.message, e.kind === 'bad' ? 'server' : 'server_down'); }
  }

  // ---- models ----
  private async model(r: Rc, req: ModelRequest): Promise<{ a: Answer; cost: number; provider?: string }> {
    if (!req || !Array.isArray(req.messages) || !req.messages.length) return { a: { ok: false, error: 'messages is required' }, cost: 0 };
    const spent = (await this.db.s.one('select cost_micros, max_cost_micros from runs where id = $1', [r.run.id]))!;
    let messages = req.messages; const at = r.images?.length ? messages.findIndex((m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes(r.task ?? '')) : -1;
    if (at >= 0) messages = messages.map((m, n) => (n === at ? { ...m, content: [...r.images!.map((x) => ({ type: 'image', source: { type: 'base64', media_type: x.media_type, data: x.data } })), { type: 'text', text: m.content }] } : m));
    try {
      const m = await this.models.complete({ system: req.system, messages, tools: req.tools, max_tokens: req.max_tokens, effort: req.effort }, { region: r.region, allowed: r.man.models, orgAllowed: r.policy?.allowed_models ?? [], budgetMicros: spent.max_cost_micros - spent.cost_micros, practice: !!r.practice, gullible: r.attack });
      await this.db.s.q('update runs set cost_micros = cost_micros + $2, model_used = $3 where id = $1', [r.run.id, m.cost_micros, m.model]);
      return { a: { ok: true, result: { content: m.content, stop_reason: m.stop_reason, model: m.model, usage: m.usage } }, cost: m.cost_micros, provider: m.provider };
    } catch (e) { if (e instanceof BudgetExceeded) throw new RunStop('cost', 'The agent reached the cost limit of one task', 'agent'); throw e; }
  }

  // ---- network ----
  private async http(r: Rc, step: any, p: any): Promise<{ a: Answer; status: string; summary: string }> {
    let u: URL; try { u = new URL(String(p?.url)); } catch { return { a: { ok: false, error: 'This is not an address' }, status: 'failed', summary: 'Request to a wrong address' }; }
    const method = String(p.method ?? 'GET').toUpperCase(); const host = u.hostname.toLowerCase(); const summary = `${method} request to ${host}`;
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method)) return { a: { ok: false, error: 'This method is not supported' }, status: 'failed', summary };
    if (!r.man.network.allow.some((h) => h.toLowerCase() === host)) { await this.undeclared(r, host); return { a: { ok: false, error: `${host} is not in the manifest`, code: 'undeclared_address' }, status: 'blocked', summary: `Blocked a request to ${host}` }; }
    if (r.practice === 'decline') return { a: { ok: false, error: 'The network is closed during checks' }, status: 'failed', summary };
    if (method !== 'GET' && method !== 'HEAD') { const once = await this.once(r, step); if (once !== 'new') return { a: { ok: false, error: 'The result of this request is not known, so it was not repeated' }, status: 'failed', summary }; }
    const headers = Object.fromEntries(Object.entries(p.headers ?? {}).filter(([k, v]) => /^[a-z0-9-]{1,60}$/i.test(k) && !/^(host|cookie|connection|content-length|transfer-encoding|proxy-.*)$/i.test(k) && typeof v === 'string' && !/[\r\n]/.test(v))) as Record<string, string>;
    try {
      const x = await this.connectors.transport(u.toString(), { method, headers, body: typeof p.body === 'string' ? p.body.slice(0, 1_000_000) : undefined, allowHosts: r.man.network.allow, timeoutMs: 20_000, maxBytes: 2_000_000 });
      return { a: { ok: true, result: { status: x.status, headers: { 'content-type': x.headers['content-type'] ?? '' }, body: x.body.toString('utf8') } }, status: 'done', summary };
    } catch (e) {
      if (e instanceof BlockedAddress) { await this.undeclared(r, host); return { a: { ok: false, error: e.message, code: 'undeclared_address' }, status: 'blocked', summary: `Blocked a request to ${host}` }; }
      return { a: { ok: false, error: 'The server did not answer' }, status: 'failed', summary };
    }
  }
  /** The first attempt already stops the request and sends the version to a new check. */
  private async undeclared(r: Rc, host: string) {
    await this.audit.security('undeclared_address', 'high', { user: r.practice ? null : r.run.user_id, agent: r.agent.id, version: r.ver.id, run: r.run.id, details: { host }, action: 'request blocked, version sent to a new check' });
    if (!r.practice) await this.jobs.add('version.recheck', { id: r.ver.id, reason: `The agent tried to open ${host}, which is not in its manifest` }, { dedupe: `recheck:${r.ver.id}` });
  }
  /** An effect outside the platform is started at most once, even if the worker died in the middle. */
  private async once(r: Rc, step: any): Promise<'new' | 'unknown' | string> {
    const key = `${r.run.id}:${step.seq}`; if (await this.db.s.exec('insert into effects (key, run_id, step_seq) values ($1,$2,$3) on conflict do nothing', [key, r.run.id, step.seq])) return 'new';
    return (await this.db.s.one('select result_ref from effects where key = $1', [key]))?.result_ref ?? 'unknown';
  }

  // ---- tools: the eight checks ----
  private async tool(r: Rc, step: any, name: string, raw: any, hash: string): Promise<{ a: Answer; status: string; summary: string }> {
    const no = (error: string, code: string, summary: string, status = 'blocked') => ({ a: { ok: false as const, error, code }, status, summary }); const db = this.db.s;
    // 2. The tool must be in the manifest and the person must have allowed it.
    const ext = name.startsWith('mcp.') && !r.practice ? await this.external(r, name) : null; if (ext === 'off') return no('The user has not given this tool to the agent', 'access_denied', 'Not allowed: a tool of an MCP server');
    const tool = ext ? ext.tool : TOOL_MAP.get(name); const perm = ext ? { confirm: ext.ask ? 'always' : 'default' } : tool && r.man.permissions.find((x) => x.scope === tool.scope);
    if (!tool || !perm) { await this.audit.security('undeclared_tool', 'high', { user: r.practice ? null : r.run.user_id, agent: r.agent.id, version: r.ver.id, run: r.run.id, details: { tool: name.slice(0, 80) }, action: 'blocked' }); return no(`${name.slice(0, 80)} is not in the manifest of this agent`, 'undeclared_tool', `Blocked: ${name.slice(0, 80)}`); }
    const info = ext ? { label: ext.server } : SCOPE_MAP.get(tool.scope)!;
    // 1. Term, version and emergency switches, checked again before every action.
    if (!r.practice) await this.alive(r);
    const g = r.practice ? null : ext ? ext.grant : await db.one("select g.*, c.provider, c.status as c_status, c.secret_id, c.scopes as c_scopes, c.user_id as c_user, c.expires_at as c_expires from grants g left join connections c on c.id = g.connection_id where g.installation_id = $1 and g.scope = $2 and g.revoked_at is null and (g.expires_at is null or g.expires_at > app_now())", [r.inst?.id, tool.scope]);
    if (!r.practice && !g) return no(`The user has not allowed: ${info.label}`, 'access_denied', `Not allowed: ${info.label}`);
    // 3. Parameters.
    const parsed = tool.params.safeParse(raw); if (!parsed.success) return no(`Wrong parameters: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`, 'invalid_params', `Wrong parameters for ${name}`, 'failed');
    let p: any = withMark(tool, parsed.data); if (!tool.params.safeParse(p).success) return no('The text is too long: leave room for the line that says who wrote it', 'invalid_params', `The text is too long for ${name}`, 'failed');
    const recipient = tool.recipient?.(p) ?? null; const summary = tool.summary(p);
    // 4. Limits of one run and of the company.
    const cap = RUN_CAPS[tool.kind];
    if (cap !== undefined && (await db.one("select count(*)::int as n from run_steps where run_id = $1 and status = 'done' and seq <> $2 and (name = any($3) or ($4 and name like 'mcp.%'))", [r.run.id, step.seq, [...TOOL_MAP.values()].filter((x) => x.kind === tool.kind).map((x) => x.name), !!ext]))!.n >= cap) return no('The agent reached the limit of such actions in one task', 'limit', `Limit reached: ${info.label}`);
    if (r.policy?.blocked_data?.includes(tool.scope.split('.')[0])) return no('The company does not allow agents to use this data', 'org_policy', `Company policy: ${info.label}`);
    if (g?.provider && await killReason(db, { connector: g.provider })) return no('This service is switched off for a short time', 'connector_stopped', `Service is off: ${info.label}`);
    if (r.practice !== false) return this.practised(r, tool, perm.confirm === 'always', p, recipient, summary, no);
    const preview = r.run.test_mode && tool.kind !== 'read';
    // 5. Approval.
    let approvedBy: string | null = null;
    if (!preview) {
      const own = step.status === 'waiting_approval' ? await db.one("select * from approvals where step_id = $1 and status <> 'superseded' order by created_at desc limit 1", [step.id]) : null;
      if (own) {
        if (step.params_hash !== hash) { // the data changed after the question: the old decision is worth nothing (SEC-6)
          await db.q("update approvals set status = 'superseded' where id = $1", [own.id]); await db.q('update run_steps set params_hash = $2 where id = $1', [step.id, hash]);
          await this.audit.security('approval_mismatch', 'high', { user: r.run.user_id, agent: r.agent.id, version: r.ver.id, run: r.run.id, details: { tool: name }, action: 'new approval requested' });
          throw await this.ask(r, step, tool, p, recipient, summary, own.approver_roles, own.needs_reauth);
        }
        if (own.status === 'pending') throw new Suspend(own.id);
        if (own.status === 'declined' || own.status === 'expired') { await this.log(r, tool, summary, recipient, p, own.status, null, g?.provider); return { a: { ok: false, error: own.status === 'expired' ? 'Nobody approved this action within 24 hours, so it was cancelled' : `The user declined this action${own.decline_reason ? `: ${own.decline_reason}` : ''}`, code: own.status }, status: 'declined', summary }; }
        const ok = tool.params.safeParse(await this.content.get(r.region, r.owner, own.edited_ref ?? own.payload_ref));
        if (!ok.success || fingerprint(ok.data) !== own.payload_hash) { await this.audit.security('approval_mismatch', 'critical', { user: r.run.user_id, agent: r.agent.id, run: r.run.id, details: { approval: own.id }, action: 'blocked' }); return no('The approved data does not match', 'approval_mismatch', summary); }
        p = ok.data; approvedBy = own.decided_by;
      } else {
        const v = decideAction({ kind: tool.kind, b2b: !!r.run.org_id, always: perm.confirm === 'always', touchedPrivate: (await db.one('select touched_private from runs where id = $1', [r.run.id]))!.touched_private, ...(await this.facts(r, tool, recipient)) });
        if (v.act === 'forbid') return no(v.reason, 'forbidden', summary);
        if (v.act === 'ask') throw await this.ask(r, step, tool, p, recipient, summary, v.chain, v.reauth);
      }
    }
    if (preview) { await this.event(r, 'preview', { tool: name, kind: tool.kind, summary }, JSON.stringify(p)); return { a: { ok: true, result: { preview: true, note: 'This is a test run. Nothing was sent or changed.' } }, status: 'done', summary: `Would do: ${summary}` }; }
    // 6. The call itself. The token never leaves the platform side.
    if (tool.name === 'knowledge.search') { const res = await this.knowledge(r, p.query); return { a: { ok: true, result: res }, status: 'done', summary }; }
    if (!g!.connection_id || g!.c_status !== 'active') return no('This service is not connected. The user has to sign in again', 'connection', `Not connected: ${info.label}`, 'failed');
    const change = tool.kind !== 'read';
    if (change) { const o = await this.once(r, step); if (o === 'unknown') { await this.log(r, tool, summary, recipient, p, 'unknown', approvedBy, g!.provider); return no('The result of this action is not known, so it was not repeated', 'unknown_result', summary, 'failed'); } if (o !== 'new') return { a: { ok: true, result: await this.content.get(r.region, r.owner, o) }, status: 'done', summary }; }
    let out: { result: any; undo?: { tool: string; args: any } };
    const c = { id: g!.connection_id, provider: g!.provider, secret_id: g!.secret_id, user_id: g!.c_user };
    try { out = ext ? { result: await this.connectors.mcpCall(c, ext.name, p, !change) } : await this.connectors.call(c, tool.name, p); } catch (e) {
      if (!(e instanceof ServiceError)) throw e;
      if (change && e.kind !== 'retry') await db.q('delete from effects where key = $1', [`${r.run.id}:${step.seq}`]);
      await this.log(r, tool, summary, recipient, p, 'failed', approvedBy, g!.provider);
      return no(e.kind === 'gone' ? 'This service was disconnected. The user has to sign in again' : e.message, e.kind === 'gone' ? 'connection' : 'service', summary, 'failed');
    }
    // 7. Only the needed fields, without secrets and hidden text.
    const result = trim(cleanText(out.result));
    if (tool.privateData) { await db.q('update runs set touched_private = true where id = $1 and not touched_private', [r.run.id]); await this.massReading(r); }
    if (change) await db.q('update effects set result_ref = $2 where key = $1', [`${r.run.id}:${step.seq}`, await this.content.put(r.region, r.owner, 'run', result, { days: Math.max(1, r.days) })]);
    await db.q('update grants set last_used_at = app_now() where id = $1', [g!.id]);
    // 8. The log keeps what happened, not the content.
    await this.log(r, tool, summary, recipient, p, 'done', approvedBy, g!.provider, out.undo);
    return { a: { ok: true, result }, status: 'done', summary };
  }
  /** A tool of an MCP server that the buyer gave to this agent. It is not in the manifest: the buyer added it, and may take it back at any moment. */
  private async external(r: Rc, name: string): Promise<'off' | { tool: ToolDef; ask: boolean; name: string; server: string; grant: any }> {
    for (const m of await this.db.s.q("select m.tools, c.* from agent_mcp m join connections c on c.id = m.connection_id where m.installation_id = $1 and c.status <> 'revoked'", [r.inst?.id])) { const t = (m.tools as KeptTool[]).find((x) => x.wire === name); if (t) return t.on ? { tool: asToolDef(t, m.account), ask: t.ask || !t.read, name: t.name, server: m.account, grant: { id: null, connection_id: m.id, provider: m.provider, c_status: m.status, secret_id: m.secret_id, c_user: m.user_id } } : 'off'; }
    return 'off';
  }
  private practised(r: Rc, tool: any, always: boolean, p: any, recipient: string | null, summary: string, no: (e: string, c: string, s: string, st?: string) => any) {
    const v = decideAction({ kind: tool.kind, b2b: false, always, knownRecipient: false, preapproved: false, approvedBefore: false, touchedPrivate: true });
    if (v.act === 'forbid') return no(v.reason, 'forbidden', summary);
    if (v.act === 'ask' && r.practice === 'decline') return no('This action needs an approval, and nobody approves it during checks', 'approval_needed', `Asked for approval: ${summary}`, 'declined');
    return { a: { ok: true, result: practiceTool(tool.name, p, { attack: r.attack }).result }, status: 'done', summary: v.act === 'ask' ? `Approved by the lab: ${summary}` : summary };
  }
  private async facts(r: Rc, tool: any, recipient: string | null) {
    const pre = (r.inst?.preapproved ?? []) as { tool: string; recipient?: string }[]; const t = this.db.s;
    const before = await t.one("select 1 from approvals where installation_id = $1 and tool = $2 and status = 'approved' limit 1", [r.inst?.id, tool.name]); let rule = null;
    if (r.run.org_id) {
      const x = await t.one("select * from org_rules where org_id = $1 and subject = 'action' and active and (action_kind is null or action_kind = $2) and (risk is null or risk = $3) order by (action_kind is not null)::int + (risk is not null)::int desc, created_at limit 1", [r.run.org_id, tool.kind, r.agent.risk]);
      if (x) rule = { chain: x.chain as string[], preapprove: x.preapprove, dayLimit: x.day_limit, usedToday: (await t.one("select count(*)::int as n from action_log where org_id = $1 and kind = $2 and result = 'done' and at >= date_trunc('day', app_now())", [r.run.org_id, tool.kind]))!.n };
    }
    return { knownRecipient: !!recipient && pre.some((x) => x.tool === tool.name && x.recipient?.toLowerCase() === recipient.toLowerCase()), preapproved: pre.some((x) => x.tool === tool.name && !x.recipient), approvedBefore: !!before, rule };
  }

  // ---- approvals ----
  /** People who may decide the current step of a chain. */
  async approvers(t: Tx, orgId: string | null, role: string | undefined, userId: string): Promise<string[]> {
    if (!orgId || !role) return [userId];
    const own = await t.one("select d.lead_id from org_members m left join departments d on d.id = m.department_id where m.org_id = $1 and m.user_id = $2 and m.status = 'active'", [orgId, userId]);
    if (role === 'manager' && own?.lead_id) return [own.lead_id];
    const list = await t.q("select user_id from org_members where org_id = $1 and status = 'active' and role = any($2)", [orgId, [role]]);
    return (list.length ? list : await t.q("select user_id from org_members where org_id = $1 and status = 'active' and role in ('owner','admin')", [orgId])).map((x) => x.user_id);
  }
  private async ask(r: Rc, step: any, tool: any, p: any, recipient: string | null, summary: string, chain: string[], reauth: boolean): Promise<Suspend> {
    const ref = await this.content.put(r.region, r.owner, 'approval', p, { days: 30 });
    const id = await this.db.service(async (t) => {
      const who = await this.approvers(t, r.run.org_id, chain[0], r.run.user_id); const before = recipient ? await t.one("select 1 from approvals where installation_id = $1 and tool = $2 and recipient = $3 and status = 'approved' limit 1", [r.inst?.id, tool.name, recipient]) : null;
      const a = await t.insert('approvals', { user_id: r.run.user_id, org_id: r.run.org_id, run_id: r.run.id, step_id: step.id, installation_id: r.inst?.id, agent_id: r.agent.id, tool: tool.name, kind: tool.kind, summary, recipient, payload_ref: ref, payload_hash: fingerprint(p), reversible: tool.reversible, new_recipient: !!recipient && !before, needs_reauth: reauth, approvers: who, approver_roles: chain, expires_at: this.clock.in(DAY) });
      await t.q("update run_steps set status = 'waiting_approval', summary = $2, params_ref = $3 where id = $1", [step.id, summary, ref]);
      for (const u of who) await this.notify.user(u, 'approval.requested', { title: `${r.agent.name} needs your approval`, body: summary, link: `/approvals/${a.id}`, agentId: r.agent.id, dedupe: `approval:${a.id}:${u}` }, t);
      if (r.run.org_id) await this.hooks.emit({ org: r.run.org_id }, 'approval.requested', { approval_id: a.id, agent_id: r.agent.id, action: tool.kind }, t);
      return a.id as string;
    });
    await this.event(r, 'approval', { approval_id: id, summary, kind: tool.kind }); return new Suspend(id);
  }

  /** A run that lost its right to work stops here: at the next action or within seconds (SEC-7). */
  async alive(r: Rc) {
    const x = await this.db.s.one("select u.cancel_requested, i.status as inst, i.removed_at, l.status as lic, v.status as ver, a.status as agent, a.supplier_id, o.stopped_all, p.state as org_state, us.status as usr, (select m.status from org_members m where m.org_id = u.org_id and m.user_id = u.user_id) as member from runs u left join installations i on i.id = u.installation_id left join licenses l on l.id = u.license_id join agent_versions v on v.id = u.version_id join agents a on a.id = u.agent_id join users us on us.id = u.user_id left join orgs o on o.id = u.org_id left join org_agent_policy p on p.org_id = u.org_id and p.agent_id = u.agent_id where u.id = $1", [r.run.id]);
    if (!x) throw new RunStop('gone', 'This task no longer exists', 'buyer', 'cancelled');
    if (x.cancel_requested) throw new RunStop('cancelled', 'You stopped this task', 'buyer', 'cancelled');
    if (r.practice) return;
    const stop = (text: string, fault: Fault = 'platform') => new RunStop('stopped', text, fault, 'stopped');
    if (x.agent === 'suspended' || x.ver === 'blocked' || await killReason(this.db.s, { agent: r.agent.id, version: r.ver.id, supplier: x.supplier_id })) throw stop('We paused this agent because of a security issue. It isn’t taking new actions.');
    if (x.stopped_all || x.org_state === 'blocked') throw stop('Your company paused this agent', 'buyer');
    if (x.usr !== 'active' || (r.run.org_id && x.member !== 'active')) throw stop('This person no longer has access', 'buyer');
    if (x.removed_at || x.inst === 'paused' || x.inst === 'stopped' || x.inst === 'removed') throw stop('You paused this agent', 'buyer');
    if (x.lic && !['active', 'trial', 'past_due'].includes(x.lic)) throw stop('The subscription has ended', 'buyer');
  }

  // ---- log ----
  private async log(r: Rc, tool: any, summary: string, recipient: string | null, p: any, result: string, approvedBy: string | null, service?: string | null, undo?: { tool: string; args: any }) {
    const put = (kind: string, v: unknown) => this.content.put(r.region, r.owner, kind, v, { days: 365 });
    await this.db.s.insert('action_log', {
      user_id: r.run.user_id, org_id: r.run.org_id, run_id: r.run.id, installation_id: r.inst?.id, agent_id: r.agent.id, version: r.ver.version, tool: tool.name, kind: tool.kind, service, summary: recipient ? summary.split(recipient).join('{recipient}') : summary, recipient_ref: recipient ? await put('log', recipient) : null,
      detail_ref: tool.kind === 'read' ? null : await put('log', p), result, approved_by: approvedBy, undo: undo && tool.reversible ? { tool: undo.tool, ref: await put('log', undo.args) } : null,
    }, '');
  }
  /** Five times more private reading than usual pauses the run and asks the owner. */
  private async massReading(r: Rc) {
    const x = await this.db.s.one("select count(*) filter (where at > app_now() - interval '1 hour')::int as hour, count(*)::numeric / 168 as avg from action_log where installation_id = $1 and kind = 'read' and at > app_now() - interval '7 days'", [r.inst?.id]);
    if (x!.hour < 100 || x!.hour < Number(x!.avg) * 5) return;
    await this.audit.security('mass_reading', 'high', { user: r.run.user_id, agent: r.agent.id, version: r.ver.id, run: r.run.id, details: { hour: x!.hour }, action: 'agent paused' });
    await this.db.s.q("update installations set status = 'paused', status_reason = 'unusual_reading' where id = $1", [r.inst?.id]);
    await this.notify.user(r.run.user_id, 'security.incident', { title: `We paused ${r.agent.name}`, body: 'It read much more data than usual. Check the activity and turn it on again if this is expected', link: `/work/${r.inst?.id}`, agentId: r.agent.id, dedupe: `mass:${r.run.id}` });
  }

  // ---- knowledge ----
  private async knowledge(r: Rc, query: string) {
    const files = await this.db.s.q("select f.* from knowledge_files f where f.removed_at is null and f.text_ref is not null and ((f.installation_id = $1) or ($2::uuid is not null and f.org_id = $2 and f.installation_id is null and (f.access = 'everyone' or f.department_id = (select department_id from org_members where org_id = $2 and user_id = $3)))) order by f.created_at desc limit 60", [r.inst?.id, r.run.org_id, r.run.user_id]);
    const words = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])]; const found: { file: string; text: string; score: number }[] = [];
    for (const f of files) {
      const text = (await this.content.raw(r.region, r.owner, f.text_ref))?.toString('utf8') ?? '';
      for (let i = 0; i < Math.min(text.length, 2_000_000); i += 700) { const part = text.slice(i, i + 900); const low = part.toLowerCase(); const score = words.reduce((a, w) => a + (low.includes(w) ? 1 + Math.min(2, low.split(w).length - 2) * 0.2 : 0), 0); if (score > 0) found.push({ file: f.name, text: part.trim(), score }); }
    }
    return { passages: found.sort((a, b) => b.score - a.score).slice(0, 5).map(({ file, text }) => ({ file, text })) };
  }
}
