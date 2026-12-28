import { Injectable, type OnModuleInit } from '@nestjs/common';
import { type AgentServer, fillBody, readAnswer, serverMode, type ServerAuth, type ServerTool } from '@agentut/shared';
import { cleanText } from '../core/clean.js';
import { Clock, HOUR, MIN } from '../core/clock.js';
import { fingerprint, sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { BlockedAddress, type SafeOptions, type SafeResponse } from '../core/safe-fetch.js';
import { Vault } from '../core/vault.js';
import { Connectors, type McpTool, ServiceError } from './connectors.js';

export interface ServerKey { auth: ServerAuth; header?: string; token?: string; token_url?: string; client_id?: string; client_secret?: string; scope?: string }
export interface Look { protocol: 'mcp' | 'a2a' | 'http'; url: string; version?: string; name: string; about: string; tools: McpTool[]; /** The function that looks like a whole agent, if there is only one. */ whole: { tool: string; field: string } | null; skills: string[]; examples: string[]; answer: string | null }
export interface Words { task: string; settings: Record<string, unknown>; chat: string; user: string }
/** Sales stopped by the platform for this reason open again by themselves. */
export const SERVER_DOWN = 'The server of this agent does not answer';
const FIELDS = ['task', 'query', 'input', 'prompt', 'question', 'message', 'chatInput', 'text', 'instruction', 'request'];
const hostOf = (url: string) => new URL(url).hostname.toLowerCase(); const plain = (x: unknown, n: number) => String(cleanText(typeof x === 'string' ? x : '')).replace(/\s+/g, ' ').trim().slice(0, n);
const down = (why: string) => new ServiceError(why, 'retry');

/** The field for the words of the task, if the function can work with words alone. */
export function wordsField(schema: any): string | null {
  const p = schema?.properties ?? {}; const must: string[] = Array.isArray(schema?.required) ? schema.required : []; const texts = Object.keys(p).filter((k) => p[k]?.type === 'string' && !p[k].enum);
  if (must.length > 1) return null; if (must.length === 1) return texts.includes(must[0]) ? must[0] : null; return FIELDS.find((f) => texts.includes(f)) ?? (texts.length === 1 ? texts[0] : null);
}

/** Talks to servers of suppliers over MCP, A2A or a plain API, keeps their keys and watches whether they answer. */
@Injectable()
export class AgentServers implements OnModuleInit {
  private readonly tokens = new Map<string, { token: string; until: number }>();
  constructor(private readonly db: Db, private readonly vault: Vault, private readonly con: Connectors, private readonly jobs: Jobs, private readonly notify: Notify, private readonly clock: Clock) {}
  onModuleInit() { this.jobs.every('servers.watch', 600, () => this.watch()); }

  // ---- the key ----
  /** Without a key in the request the old one stays, if the host is the same. */
  async save(t: Tx, a: { id: string; supplier_id: string }, url: string, key?: ServerKey) {
    const host = hostOf(url); const old = await t.one('select * from agent_servers where agent_id = $1 and host = $2 for update', [a.id, host]); if (old && !key) { await t.q('update agent_servers set fails = 0, down_since = null, last_error = null, changed = null, updated_at = app_now() where agent_id = $1 and host = $2', [a.id, host]); return; }
    const secret = key && key.auth !== 'none' ? await this.vault.put(`supplier:${a.supplier_id}`, 'agent_server', JSON.stringify(key)) : null;
    await t.q('insert into agent_servers (agent_id, host, supplier_id, auth, secret_id) values ($1,$2,$3,$4,$5) on conflict (agent_id, host) do update set auth = excluded.auth, secret_id = excluded.secret_id, fails = 0, down_since = null, last_error = null, changed = null, updated_at = app_now()', [a.id, host, a.supplier_id, key?.auth ?? 'none', secret]);
    if (old?.secret_id) t.onCommit(() => void this.vault.remove(old.secret_id).catch(() => {}));
  }
  async key(agentId: string, url: string): Promise<ServerKey> { const x = await this.db.s.one('select secret_id from agent_servers where agent_id = $1 and host = $2', [agentId, hostOf(url)]); return x?.secret_id ? JSON.parse(await this.vault.get(x.secret_id)) : { auth: 'none' }; }
  view(t: Tx, agentId: string, url: string) { return t.one('select host, auth, down_since, checked_at, last_error, changed from agent_servers where agent_id = $1 and host = $2', [agentId, hostOf(url)]); }
  /** The headers with the key. For OAuth we get a short token for ourselves and keep it only in memory. */
  private async headers(k: ServerKey): Promise<Record<string, string>> {
    if (k.auth === 'bearer' && k.token) return { authorization: `Bearer ${k.token}` }; if (k.auth === 'header' && k.token && k.header) return { [k.header.toLowerCase()]: k.token }; if (k.auth !== 'oauth') return {};
    const id = sha256(`${k.token_url}|${k.client_id}|${k.client_secret}|${k.scope ?? ''}`); const hit = this.tokens.get(id); if (hit && hit.until > Date.now()) return { authorization: `Bearer ${hit.token}` };
    const r = await this.send(k.token_url!, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', authorization: `Basic ${Buffer.from(`${encodeURIComponent(k.client_id!)}:${encodeURIComponent(k.client_secret!)}`).toString('base64')}` }, body: new URLSearchParams({ grant_type: 'client_credentials', ...(k.scope ? { scope: k.scope } : {}) }).toString(), timeoutMs: 15_000, maxBytes: 200_000 });
    let j: any = null; try { j = JSON.parse(r.body.toString('utf8')); } catch { /* said below */ } if (r.status >= 500) throw down('The sign-in service of your server does not answer'); if (r.status !== 200 || typeof j?.access_token !== 'string') throw new ServiceError('The sign-in service did not accept the client id and the secret', 'gone');
    if (this.tokens.size > 1000) this.tokens.clear(); this.tokens.set(id, { token: j.access_token, until: Date.now() + Math.max(30, Math.min(3600, Number(j.expires_in) || 300) - 60) * 1000 }); return { authorization: `Bearer ${j.access_token}` };
  }
  private async send(url: string, o: SafeOptions): Promise<SafeResponse> { try { return await this.con.transport(url, { ...o, allowHosts: [hostOf(url)] }); } catch (e) { throw e instanceof BlockedAddress ? new ServiceError('This address is not allowed. Use a public https address with a host name') : down('The server did not answer'); } }
  /** A server that repeats the key in its answer must not show it to anybody. */
  private hide(k: ServerKey, text: string) { for (const s of [k.token, k.client_secret]) if (s && s.length > 5) text = text.split(s).join('[key]'); return text; }
  private bad(r: SafeResponse, k: ServerKey) {
    if (r.status === 401 || r.status === 403) throw new ServiceError(k.auth === 'none' ? 'The server asks for a key' : 'The server did not accept the key', 'gone'); if (r.status === 429 || r.status >= 500) throw down(`The server has an error or is busy (${r.status})`);
    if (r.status >= 300 && r.status < 400) throw new ServiceError('The server sends us to another address. Paste the final address'); if (r.status >= 400) throw new ServiceError(`The server refused the request (${r.status}): ${plain(this.hide(k, r.body.toString('utf8')), 200)}`);
  }

  // ---- one task ----
  /** The whole task goes to the server, its answer is the answer of the agent. */
  async ask(s: AgentServer, k: ServerKey, w: Words, seconds: number): Promise<string> {
    const out = s.protocol === 'mcp' ? readAnswer(await this.tool(s, k, s.tool!, { [s.field!]: w.task }, seconds), 'text/plain') ?? '' : s.protocol === 'a2a' ? await this.a2a(s, k, w, seconds) : await this.http(s, k, w, seconds); if (!out.trim()) throw new ServiceError('The server gave an empty answer'); return out;
  }
  async tool(s: AgentServer, k: ServerKey, name: string, args: unknown, seconds: number): Promise<string> { const r = await this.con.mcpAsk({ url: s.url, headers: await this.headers(k), timeoutMs: seconds * 1000 }, name, args); return this.hide(k, typeof r === 'string' ? r : JSON.stringify(r)); }
  private async http(s: AgentServer, k: ServerKey, w: Words, seconds: number): Promise<string> {
    const r = await this.send(s.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream, text/plain', ...(await this.headers(k)) }, body: JSON.stringify(fillBody(s.body ?? {}, w)), timeoutMs: seconds * 1000, maxBytes: 5_000_000 }); this.bad(r, k);
    const a = readAnswer(r.body.toString('utf8'), r.headers['content-type'] ?? '', s.output); if (a === null) throw new ServiceError(s.output ? `There is nothing at ${s.output} in the answer of the server` : 'We found no words in the answer of the server'); return this.hide(k, a);
  }
  private async a2a(s: AgentServer, k: ServerKey, w: Words, seconds: number): Promise<string> {
    const next = s.version?.startsWith('1'); const end = Date.now() + seconds * 1000; let n = 0; const message = next ? { messageId: crypto.randomUUID(), role: 'ROLE_USER', parts: [{ text: w.task }] } : { kind: 'message', messageId: crypto.randomUUID(), role: 'user', parts: [{ kind: 'text', text: w.task }] };
    const rpc = async (method: string, params: unknown) => { const r = await this.send(s.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...(next ? { 'a2a-version': s.version! } : {}), ...(await this.headers(k)) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }), timeoutMs: Math.max(1000, end - Date.now()), maxBytes: 5_000_000 }); this.bad(r, k); let j: any; try { j = JSON.parse(r.body.toString('utf8')); } catch { throw new ServiceError('This address does not answer as an A2A agent'); } if (j?.error) throw new ServiceError(`The agent says: ${plain(this.hide(k, String(j.error.message ?? 'error')), 200)}`); return j?.result; };
    const said = (parts: any) => (Array.isArray(parts) ? parts : []).map((p: any) => (typeof p?.text === 'string' ? p.text : p?.data !== undefined ? JSON.stringify(p.data, null, 2) : '')).filter(Boolean).join('\n');
    let x = await rpc(next ? 'SendMessage' : 'message/send', { message, ...(next ? {} : { configuration: { blocking: true } }) }); x = x?.message ?? x?.task ?? x;
    for (;;) {
      if (Array.isArray(x?.parts)) return this.hide(k, said(x.parts)); const state = String(x?.status?.state ?? '').toLowerCase().replace(/^task_state_/, '').replace(/_/g, '-'); const last = said(x?.status?.message?.parts);
      if (['completed', 'input-required'].includes(state)) return this.hide(k, (x.artifacts ?? []).map((y: any) => said(y?.parts)).filter(Boolean).join('\n\n') || last || said([...(x.history ?? [])].reverse().find((m: any) => /agent/i.test(m?.role))?.parts)); if (['failed', 'rejected', 'canceled', 'auth-required'].includes(state) || !x?.id) throw new ServiceError(this.hide(k, plain(last, 300)) || 'The agent on the server did not finish the task');
      if (Date.now() + 1500 > end) throw new ServiceError('The agent on the server ran out of time'); await new Promise((ok) => setTimeout(ok, 1500)); x = await rpc(next ? 'GetTask' : 'tasks/get', { id: x.id }); x = x?.task ?? x;
    }
  }

  // ---- the first look ----
  /** Finds out what is behind an address. Only a plain API gets a small task, because it can't tell anything about itself. */
  async look(o: { url: string; protocol: 'auto' | 'mcp' | 'a2a' | 'http'; body?: Record<string, unknown>; output?: string; task?: string }, k: ServerKey): Promise<Look> {
    const why: string[] = []; const card = /\/agent(-card)?\.json$/.test(new URL(o.url).pathname); const empty = { name: '', about: '', tools: [], whole: null, skills: [], examples: [], answer: null };
    if (o.protocol === 'mcp' || (o.protocol === 'auto' && !card)) try {
      const tools = await this.con.mcpList({ url: o.url, headers: await this.headers(k) }); if (!tools.length) throw new ServiceError('The MCP server has no functions'); const one = tools.length === 1 ? wordsField(tools[0].input_schema) : null;
      return { ...empty, protocol: 'mcp', url: o.url, name: tools.length === 1 ? tools[0].title : '', about: tools.length === 1 ? tools[0].description : '', tools, whole: one ? { tool: tools[0].name, field: one } : null, skills: tools.map((t) => `${t.title}: ${t.description}`) };
    } catch (e) { if (o.protocol === 'mcp' || !(e instanceof ServiceError) || e.kind === 'gone') throw e; why.push(e.message); }
    if (o.protocol === 'a2a' || o.protocol === 'auto') try { return { ...empty, ...(await this.card(o.url, k)) }; } catch (e) { if (o.protocol === 'a2a' || !(e instanceof ServiceError)) throw e; why.push(e.message); }
    if (o.protocol === 'auto' && !o.body) throw new ServiceError('This address does not speak MCP or A2A. Choose a plain API and say what to send');
    const answer = await this.ask({ url: o.url, protocol: 'http', body: o.body, output: o.output }, k, { task: o.task || 'Hello! What can you do for me?', settings: {}, chat: 'agentut-check', user: 'agentut-check' }, 60); return { ...empty, protocol: 'http', url: o.url, answer: answer.slice(0, 2000) };
  }
  private async card(url: string, k: ServerKey): Promise<Partial<Look> & { protocol: 'a2a'; url: string }> {
    const u = new URL(url); const root = u.origin; const base = `${root}${u.pathname.replace(/\/+$/, '')}`; const list = /\.json$/.test(u.pathname) ? [url] : [...new Set([`${base}/.well-known/agent-card.json`, `${root}/.well-known/agent-card.json`, `${base}/.well-known/agent.json`, `${root}/.well-known/agent.json`])]; const h = await this.headers(k); let c: any = null; let busy = 0;
    for (const at of list) { let r: SafeResponse; try { r = await this.send(at, { method: 'GET', headers: { accept: 'application/json', ...h }, timeoutMs: 10_000, maxBytes: 1_000_000 }); } catch (e) { if (e instanceof ServiceError && e.kind === 'retry') { busy++; continue; } throw e; } if (r.status === 401 || r.status === 403) this.bad(r, k); if (r.status !== 200) continue; try { const j = JSON.parse(r.body.toString('utf8')); if (typeof j?.name === 'string') { c = j; break; } } catch { /* not a card */ } }
    if (!c) throw busy === list.length ? down('The server did not answer') : new ServiceError('We found no agent card at this address');
    const ways: any[] = [...(Array.isArray(c.supportedInterfaces) ? c.supportedInterfaces : []), ...(typeof c.url === 'string' ? [{ url: c.url, protocolBinding: c.preferredTransport ?? 'JSONRPC', protocolVersion: c.protocolVersion }] : []), ...(Array.isArray(c.additionalInterfaces) ? c.additionalInterfaces : [])]; const way = ways.find((w) => typeof w?.url === 'string' && /^jsonrpc$/i.test(w.protocolBinding ?? w.transport ?? ''));
    if (!way) throw new ServiceError('The agent does not offer A2A over JSON-RPC'); let to: URL; try { to = new URL(way.url); } catch { throw new ServiceError('The card of the agent has a wrong address'); } if (to.protocol !== 'https:' || to.hostname !== u.hostname) throw new ServiceError(`The card leads to ${plain(to.hostname, 100)}. Paste an address on that host, so the key goes only where you want`);
    const skills = (Array.isArray(c.skills) ? c.skills : []).slice(0, 20); return { protocol: 'a2a', url: to.toString(), version: plain(way.protocolVersion ?? c.protocolVersion ?? '0.3', 10) || '0.3', name: plain(c.name, 60), about: plain(c.description, 1000), skills: skills.map((x: any) => `${plain(x?.name, 80)}: ${plain(x?.description, 300)}`), examples: skills.flatMap((x: any) => (Array.isArray(x?.examples) ? x.examples : [])).map((x: unknown) => plain(x, 400)).filter(Boolean).slice(0, 8) };
  }

  // ---- is it still there ----
  private async pulse(s: AgentServer, k: ServerKey): Promise<string | null> {
    if (s.protocol === 'mcp' && serverMode(s) !== 'signed') {
      const now = await this.con.mcpList({ url: s.url, headers: await this.headers(k) }); const old: Pick<ServerTool, 'name' | 'input_schema'>[] = s.tools ?? [];
      const lost = [...old.map((t) => t.name), ...(s.tool ? [s.tool] : [])].filter((n) => !now.some((x) => x.name === n)); if (lost.length) return `The function ${lost[0]} is not on your server any more`; const other = old.find((t) => fingerprint(t.input_schema) !== fingerprint(now.find((x) => x.name === t.name)!.input_schema)); return other ? `The function ${other.name} takes other data now` : null;
    }
    // Others can't be asked without giving them a task. Any answer means that the server is there; "not found" for a simple look is fine.
    const r = await this.send(s.url, { method: 'GET', headers: { accept: '*/*' }, timeoutMs: 15_000, maxBytes: 5_000_000 }); if ([502, 503, 504].includes(r.status) || r.status >= 520) throw down(`The server has an error (${r.status})`); return null;
  }
  /** Every ten minutes. After an hour of silence sales stop, so nobody buys what does not work; they open again with the server. */
  async watch() {
    const list = await this.db.s.q("select a.id, a.name, a.supplier_id, a.status, a.status_reason, v.id as version, v.manifest->'remote' as remote from agents a join agent_versions v on v.id = a.live_version_id left join agent_servers x on x.agent_id = a.id and x.host = lower(split_part(split_part(v.manifest->'remote'->>'url', '/', 3), ':', 1)) where a.format = 'remote' and v.manifest ? 'remote' and (a.status = 'selling' or (a.status = 'sales_stopped' and a.status_reason = $1)) order by x.checked_at nulls first limit 500", [SERVER_DOWN]);
    const one = async (a: any) => { const s = a.remote as AgentServer; let error: string | null = null; let changed: string | null = null; try { changed = await this.pulse(s, await this.key(a.id, s.url)); } catch (e) { if (!(e instanceof ServiceError)) throw e; error = e.message; } await this.note(a, s, error, changed); };
    for (let n = 0; n < list.length; n += 10) await Promise.all(list.slice(n, n + 10).map((a) => one(a).catch((e) => console.error('server watch failed', a.id, (e as Error).message))));
  }
  private async note(a: any, s: AgentServer, error: string | null, changed: string | null) {
    await this.db.service(async (t) => {
      const host = hostOf(s.url); await t.q('insert into agent_servers (agent_id, host, supplier_id) values ($1,$2,$3) on conflict do nothing', [a.id, host, a.supplier_id]); const old = (await t.one('select * from agent_servers where agent_id = $1 and host = $2 for update', [a.id, host]))!; const now = this.clock.now(); const since: Date | null = error ? old.down_since ?? now : null;
      await t.q('update agent_servers set checked_at = $3, fails = $4, down_since = $5, last_error = $6, changed = $7 where agent_id = $1 and host = $2', [a.id, host, now, error ? old.fails + 1 : 0, since, error, error ? old.changed : changed]);
      const tell = async (title: string, body: string, key: string) => { for (const m of await t.q("select user_id from supplier_members where supplier_id = $1 and role in ('owner','developer')", [a.supplier_id])) await this.notify.user(m.user_id, 'agent.server', { title, body, link: `/supplier/agents/${a.id}`, dedupe: `server:${a.id}:${key}:${m.user_id}` }, t); };
      if (error && old.fails === 1) await tell(`The server of ${a.name} does not answer`, `${error}. Buyers don’t pay for tasks that fail. If it is still down in an hour, we stop sales`, `down:${since!.toISOString()}`);
      if (error && a.status === 'selling' && now.getTime() - since!.getTime() >= HOUR - MIN) { await t.q("update agents set status = 'sales_stopped', status_reason = $2, updated_at = app_now() where id = $1 and status = 'selling'", [a.id, SERVER_DOWN]); await tell(`Sales of ${a.name} are stopped`, 'Its server has not answered for an hour. Sales open again by themselves when the server is back', `stop:${since!.toISOString()}`); }
      if (!error && a.status === 'sales_stopped') { await t.q("update agents set status = 'selling', status_reason = null, updated_at = app_now() where id = $1 and status = 'sales_stopped' and status_reason = $2", [a.id, SERVER_DOWN]); await tell(`${a.name} is on sale again`, 'Its server answers', `up:${old.down_since?.toISOString() ?? now.toISOString()}`); }
      if (changed && changed !== old.changed) await tell(`Your server has changed: ${a.name}`, `${changed}. Read the server again in step 2 and send a new version`, `changed:${sha256(changed).slice(0, 12)}`);
    });
  }
}
