import { extractText } from './extract.js';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CONNECTOR_MAP, marked, practiceTool, SCOPE_MAP, TOOL_MAP } from '@agentut/shared';
import { cleanText } from '../core/clean.js';
import { Clock, DAY, MIN } from '../core/clock.js';
import { config } from '../core/config.js';
import { hmac } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { assertPublicUrl, BlockedAddress, safeFetch, type SafeOptions, type SafeResponse } from '../core/safe-fetch.js';
import { Vault } from '../core/vault.js';

/** `retry` means the service is busy or down; `gone` means the buyer has to sign in again. */
export class ServiceError extends Error { constructor(message: string, public readonly kind: 'retry' | 'gone' | 'bad' = 'bad') { super(message); } }
export interface Secret { access_token?: string; refresh_token?: string; expires_at?: number; token?: string; login?: string; shop?: string; url?: string; signing?: string; /** Only for servers of suppliers. */ headers?: Record<string, string>; timeoutMs?: number }
export interface McpTool { name: string; title: string; description: string; input_schema: any; read: boolean }
export interface OAuthDef { authorize: string; token: string; client: () => { id?: string; secret?: string }; scopes: Record<string, string[]>; base: string[]; extra?: Record<string, string>; revoke?: string }

/** Only the scopes the agent asks for are requested, reading and sending separately. */
export const OAUTH: Record<string, OAuthDef> = {
  google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', client: () => ({ id: config.GOOGLE_CLIENT_ID, secret: config.GOOGLE_CLIENT_SECRET }), base: ['openid', 'email'], extra: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' },
    scopes: { 'mail.read': ['https://www.googleapis.com/auth/gmail.readonly'], 'mail.draft': ['https://www.googleapis.com/auth/gmail.compose'], 'mail.send': ['https://www.googleapis.com/auth/gmail.send'], 'mail.send_bulk': ['https://www.googleapis.com/auth/gmail.send'], 'mail.delete': ['https://www.googleapis.com/auth/gmail.modify'], 'calendar.read': ['https://www.googleapis.com/auth/calendar.events.readonly'], 'calendar.write': ['https://www.googleapis.com/auth/calendar.events'], 'calendar.delete': ['https://www.googleapis.com/auth/calendar.events'], 'files.read': ['https://www.googleapis.com/auth/drive.readonly'], 'files.write': ['https://www.googleapis.com/auth/drive.file'], 'files.delete': ['https://www.googleapis.com/auth/drive.file'] } },
  microsoft: { authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', client: () => ({ id: config.MICROSOFT_CLIENT_ID, secret: config.MICROSOFT_CLIENT_SECRET }), base: ['offline_access', 'User.Read'],
    scopes: { 'mail.read': ['Mail.Read'], 'mail.draft': ['Mail.ReadWrite'], 'mail.send': ['Mail.Send'], 'mail.send_bulk': ['Mail.Send'], 'mail.delete': ['Mail.ReadWrite'], 'calendar.read': ['Calendars.Read'], 'calendar.write': ['Calendars.ReadWrite'], 'calendar.delete': ['Calendars.ReadWrite'], 'files.read': ['Files.Read'], 'files.write': ['Files.ReadWrite'], 'files.delete': ['Files.ReadWrite'] } },
  slack: { authorize: 'https://slack.com/oauth/v2/authorize', token: 'https://slack.com/api/oauth.v2.access', client: () => ({ id: config.SLACK_CLIENT_ID, secret: config.SLACK_CLIENT_SECRET }), base: [], scopes: { 'chat.read': ['channels:history', 'channels:read'], 'chat.send': ['chat:write'], 'social.publish': ['chat:write'] } },
  hubspot: { authorize: 'https://app.hubspot.com/oauth/authorize', token: 'https://api.hubapi.com/oauth/v1/token', client: () => ({ id: config.HUBSPOT_CLIENT_ID, secret: config.HUBSPOT_CLIENT_SECRET }), base: ['oauth'], scopes: { 'crm.read': ['crm.objects.contacts.read'], 'crm.write': ['crm.objects.contacts.write'] } },
  github: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', client: () => ({ id: config.GITHUB_CLIENT_ID, secret: config.GITHUB_CLIENT_SECRET }), base: [], scopes: { 'code.read': ['repo'], 'code.write': ['repo'] } },
};
/** Platform scopes one connection can serve. */
export const scopesOf = (provider: string): string[] => { const s = CONNECTOR_MAP.get(provider)?.services ?? []; return [...SCOPE_MAP.values()].filter((x) => s.includes(x.service)).map((x) => x.scope); };

/** Services where a person signs with a name and a key. */
export const basic = (s: Secret) => ({ authorization: `Basic ${Buffer.from(`${s.login}:${s.token}`).toString('base64')}` });
const b64 = (s: string) => Buffer.from(s).toString('base64url');
/** The largest file an agent can open in a mailbox or a drive. */
const BIG = 15_000_000;
const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'text/html': 'html', 'text/csv': 'csv' };
/** Text of a file from a service. The agent hears plainly when there is nothing to read, so it doesn't guess. */
async function readable(name: string, mime: string, data: Buffer): Promise<{ name: string; text: string; note?: string }> {
  const ext = EXT[mime.split(';')[0]!] ?? (mime.startsWith('text/') ? 'txt' : null); const known = /\.(txt|md|csv|json|ya?ml|log|tsv|xml|html?|docx|xlsx|pdf)$/i.test(name); const { text } = await extractText(known || !ext ? name : `${name}.${ext}`, data);
  return text.trim() ? { name, text: clip(text, 100_000) } : { name, text: '', note: 'This file has no text to read, it can be a scan or a picture. Ask the user to add a photo of it to the chat.' };
}
/** Files attached to a letter in Gmail, also inside its parts. */
const parts = (q: any): any[] => [...(q?.filename && q.body?.attachmentId ? [q] : []), ...(q?.parts ?? []).flatMap(parts)];
const clip = (s: string, n = 4000) => (s.length > n ? `${s.slice(0, n)}…` : s);
const noBreaks = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
export const mime = (to: string, subject: string, body: string, reply?: string) => b64([`To: ${noBreaks(to)}`, `Subject: =?UTF-8?B?${Buffer.from(noBreaks(subject)).toString('base64')}?=`, ...(reply ? [`In-Reply-To: ${noBreaks(reply)}`, `References: ${noBreaks(reply)}`] : []), ...(marked(body) ? ['X-AI-Generated: true'] : []), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(body).toString('base64')].join('\r\n'));

@Injectable()
export class Connectors implements OnModuleInit {
  /** Tests replace the network here; production always goes through safeFetch. */
  transport: (url: string, o: SafeOptions) => Promise<SafeResponse> = safeFetch;
  constructor(private readonly db: Db, private readonly vault: Vault, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify) {}
  onModuleInit() {
    this.jobs.every('connections.expiry', 6 * 3600, async () => {
      for (const c of await this.db.s.q("update connections set reminded_at = app_now() where status = 'active' and expires_at between app_now() and app_now() + interval '7 days' and reminded_at is null returning *")) await this.notify.user(c.user_id, 'connection.expiring', { title: `Your ${CONNECTOR_MAP.get(c.provider)?.name ?? c.provider} connection ends in 7 days`, body: 'Sign in again so your agents can continue', link: '/connections', dedupe: `expiring:${c.id}:${c.expires_at.toISOString()}` });
      for (const c of await this.db.s.q("update connections set status = 'expired' where status = 'active' and expires_at < app_now() returning *")) await this.lost(c);
    });
  }
  /** The connection no longer works: agents that need it wait and the owner is told once. */
  async lost(c: any) {
    await this.db.s.q("update connections set status = 'expired' where id = $1 and status = 'active'", [c.id]);
    await this.db.s.q("update installations set status = 'needs_attention', status_reason = 'connection' where status = 'active' and id in (select installation_id from grants where connection_id = $1 and revoked_at is null)", [c.id]);
    await this.notify.user(c.user_id, 'connection.expiring', { title: `${CONNECTOR_MAP.get(c.provider)?.name ?? c.provider} was disconnected`, body: 'Sign in again so the agent can continue', link: '/connections', dedupe: `lost:${c.id}:${Math.floor(this.clock.ms() / DAY)}` });
  }
  async http(url: string, o: SafeOptions & { json?: unknown; token?: string; hosts: string[]; /** The file as it is, for reading its text. */ raw?: boolean }): Promise<any> {
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'Agentut', ...o.headers }; if (o.token) headers.authorization = `Bearer ${o.token}`;
    const body = o.json !== undefined ? JSON.stringify(o.json) : o.body; if (o.json !== undefined) headers['content-type'] = 'application/json';
    let r: SafeResponse;
    try { r = await this.transport(url, { ...o, headers, body, allowHosts: o.hosts, timeoutMs: 20_000, maxBytes: o.maxBytes ?? 5_000_000 }); } catch (e) { throw new ServiceError(e instanceof BlockedAddress ? 'The address is not allowed' : 'The service is not available', 'retry'); }
    if (r.status === 401) throw new ServiceError('The service asks to sign in again', 'gone');
    if (r.status === 429 || r.status >= 500) throw new ServiceError('The service is busy', 'retry');
    if (r.status >= 400) throw new ServiceError(r.status === 403 ? 'The service did not allow this action' : r.status === 404 ? 'The service did not find this item' : `The service refused the request (${r.status})`);
    if (o.raw) return r.body; const t = r.body.toString('utf8'); if (!t) return {}; try { return JSON.parse(t); } catch { return t; }
  }
  /** The token leaves the vault only here and lives in memory for one call. */
  async secret(c: any): Promise<Secret> {
    const s = JSON.parse(await this.vault.get(c.secret_id)) as Secret;
    if (!s.expires_at || s.expires_at > this.clock.ms() + MIN || !s.refresh_token) return s;
    const d = OAUTH[c.provider]; const cl = d.client();
    try {
      const r = await this.http(d.token, { method: 'POST', hosts: [new URL(d.token).hostname], headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.refresh_token, client_id: cl.id ?? '', client_secret: cl.secret ?? '' }).toString() });
      const n: Secret = { ...s, access_token: r.access_token, refresh_token: r.refresh_token ?? s.refresh_token, expires_at: this.clock.ms() + (r.expires_in ?? 3600) * 1000 };
      await this.vault.replace(c.secret_id, JSON.stringify(n)); return n;
    } catch (e) { if (e instanceof ServiceError && e.kind === 'retry') throw e; throw new ServiceError('The service asks to sign in again', 'gone'); }
  }
  /** Three attempts with a growing pause; only calls that change nothing or were surely not received are repeated. */
  async call(c: any, tool: string, p: any, o: { pause?: number } = {}): Promise<{ result: any; undo?: { tool: string; args: any } }> {
    if (c.provider === 'practice') return practiceTool(tool, p);
    const safe = TOOL_MAP.get(tool)?.kind === 'read'; // taking an action back is not in the catalogue of agents
    for (let n = 1; ; n++) {
      try { const s = await this.secret(c); const r = await this.exec(c, s, tool, p); await this.db.s.q('update connections set last_used_at = app_now() where id = $1', [c.id]); return r; } catch (e) {
        if (e instanceof ServiceError && e.kind === 'gone') await this.lost(c);
        if (!(e instanceof ServiceError) || e.kind !== 'retry' || n >= 3 || !safe) throw e;
        await new Promise((r) => setTimeout(r, (o.pause ?? 1000) * 3 ** (n - 1)));
      }
    }
  }
  private async exec(c: any, s: Secret, tool: string, p: any): Promise<{ result: any; undo?: { tool: string; args: any } }> {
    const token = s.access_token ?? s.token; const one = (r: any, undo?: { tool: string; args: any }) => ({ result: r, ...(undo ? { undo } : {}) });
    switch (c.provider) {
      case 'google': {
        const g = (path: string, o: any = {}) => this.http(path, { token, hosts: ['gmail.googleapis.com', 'www.googleapis.com'], ...o }); const mail = 'https://gmail.googleapis.com/gmail/v1/users/me'; const cal = 'https://www.googleapis.com/calendar/v3/calendars/primary/events'; const drive = 'https://www.googleapis.com/drive/v3/files';
        if (tool === 'mail.search') {
          const l = await g(`${mail}/messages?maxResults=${p.limit}&q=${encodeURIComponent(p.query || 'in:inbox newer_than:7d')}`);
          return one({ messages: await Promise.all((l.messages ?? []).map(async (m: any) => { const x = await g(`${mail}/messages/${m.id}?format=full`); const h = (n: string) => x.payload?.headers?.find((y: any) => y.name.toLowerCase() === n)?.value ?? ''; const part = (q: any): string => (q?.mimeType === 'text/plain' && q.body?.data ? Buffer.from(q.body.data, 'base64url').toString('utf8') : (q?.parts ?? []).map(part).find(Boolean) ?? ''); const names = parts(x.payload).map((f) => f.filename); return { id: x.id, from: (/<([^>]+)>/.exec(h('from')) ?? [null, h('from')])[1], subject: h('subject'), date: h('date'), text: clip(part(x.payload) || x.snippet || ''), ...(names.length ? { attachments: names } : {}) }; })) });
        }
        if (tool === 'mail.read_attachment') { const at = `${mail}/messages/${encodeURIComponent(p.message_id)}`; const f = parts((await g(`${at}?format=full`)).payload).find((x) => x.filename === p.name); if (!f) throw new ServiceError('This letter has no attachment with this name'); const r = await g(`${at}/attachments/${encodeURIComponent(f.body.attachmentId)}`, { maxBytes: BIG }); return one(await readable(f.filename, f.mimeType, Buffer.from(r.data ?? '', 'base64url'))); }
        if (tool === 'mail.create_draft') { const r = await g(`${mail}/drafts`, { method: 'POST', json: { message: { raw: mime(p.to, p.subject, p.body) } } }); return one({ ok: true, draft_id: r.id }); }
        if (tool === 'mail.send') { const r = await g(`${mail}/messages/send`, { method: 'POST', json: { raw: mime(p.to, p.subject, p.body) } }); return one({ ok: true, id: r.id }); }
        if (tool === 'mail.reply') { const m = await g(`${mail}/messages/${encodeURIComponent(p.message_id)}?format=metadata&metadataHeaders=Message-ID`); const r = await g(`${mail}/messages/send`, { method: 'POST', json: { threadId: m.threadId, raw: mime(p.to, p.subject, p.body, m.payload?.headers?.[0]?.value) } }); return one({ ok: true, id: r.id }); }
        if (tool === 'mail.send_bulk') { const ids: string[] = []; for (const to of p.to) ids.push((await g(`${mail}/messages/send`, { method: 'POST', json: { raw: mime(to, p.subject, p.body) } })).id); return one({ ok: true, sent: ids.length }); }
        if (tool === 'mail.delete') { await g(`${mail}/messages/${encodeURIComponent(p.message_id)}/trash`, { method: 'POST' }); return one({ ok: true }, { tool: 'mail.untrash', args: p }); }
        if (tool === 'mail.untrash') { await g(`${mail}/messages/${encodeURIComponent(p.message_id)}/untrash`, { method: 'POST' }); return one({ ok: true }); }
        if (tool === 'calendar.list_events') { const r = await g(`${cal}?singleEvents=true&orderBy=startTime&maxResults=50&timeMin=${encodeURIComponent(p.from)}&timeMax=${encodeURIComponent(p.to)}`); return one({ events: (r.items ?? []).map((e: any) => ({ id: e.id, title: e.summary ?? 'Busy', start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, place: e.location })) }); }
        if (tool === 'calendar.create_event') { const r = await g(cal, { method: 'POST', json: { summary: p.title, description: p.description, start: { dateTime: p.start }, end: { dateTime: p.end } } }); return one({ ok: true, event_id: r.id }, { tool: 'calendar.delete_event', args: { event_id: r.id, title: p.title } }); }
        if (tool === 'calendar.delete_event') { await g(`${cal}/${encodeURIComponent(p.event_id)}`, { method: 'DELETE' }); return one({ ok: true }); }
        if (tool === 'files.list') { const r = await g(`${drive}?pageSize=30&fields=files(id,name,mimeType,modifiedTime)&q=${encodeURIComponent(`trashed = false${p.query ? ` and name contains '${p.query.replace(/['\\]/g, '\\$&')}'` : ''}`)}`); return one({ files: (r.files ?? []).map((f: any) => ({ id: f.id, name: f.name, modified: f.modifiedTime })) }); }
        if (tool === 'files.read') { const id = encodeURIComponent(p.file_id); const m = await g(`${drive}/${id}?fields=id,name,mimeType`); if (m.mimeType.startsWith('application/vnd.google-apps')) { const b: Buffer = await g(`${drive}/${id}/export?mimeType=${m.mimeType.endsWith('.spreadsheet') ? 'text/csv' : 'text/plain'}`, { raw: true }); return one({ id: m.id, name: m.name, text: clip(b.toString('utf8'), 100_000) }); } return one({ id: m.id, ...(await readable(m.name, m.mimeType, await g(`${drive}/${id}?alt=media`, { raw: true, maxBytes: BIG }))) }); }
        if (tool === 'files.write') { const bd = `agt${Math.random().toString(36).slice(2)}`; const r = await g('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${bd}` }, body: `--${bd}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ name: p.name, mimeType: 'text/plain', description: 'Made by an AI agent' })}\r\n--${bd}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${p.content}\r\n--${bd}--` }); return one({ ok: true, file_id: r.id }, { tool: 'files.delete', args: { file_id: r.id, name: p.name } }); }
        if (tool === 'files.delete' || tool === 'files.restore') { await g(`${drive}/${encodeURIComponent(p.file_id)}`, { method: 'PATCH', json: { trashed: tool === 'files.delete' } }); return one({ ok: true }, tool === 'files.delete' ? { tool: 'files.restore', args: p } : undefined); }
        break;
      }
      case 'microsoft': {
        const g = (path: string, o: any = {}) => this.http(`https://graph.microsoft.com/v1.0/me${path}`, { token, hosts: ['graph.microsoft.com'], ...o }); const msg = (to: string[]) => ({ subject: p.subject, body: { contentType: 'Text', content: p.body }, toRecipients: to.map((address) => ({ emailAddress: { address } })), ...(marked(p.body) ? { internetMessageHeaders: [{ name: 'X-AI-Generated', value: 'true' }] } : {}) }); const id = encodeURIComponent(p.message_id ?? p.event_id ?? p.file_id ?? ''); const files = async (m: string): Promise<any[]> => ((await g(`/messages/${encodeURIComponent(m)}/attachments?$select=id,name,contentType,size,isInline`)).value ?? []).filter((f: any) => !f.isInline);
        if (tool === 'mail.search') { const r = await g(`${p.query ? '' : '/mailFolders/inbox'}/messages?$top=${p.limit}&$select=id,subject,from,receivedDateTime,bodyPreview,body,hasAttachments${p.query ? `&$search=${encodeURIComponent(`"${p.query.replace(/"/g, '')}"`)}` : '&$orderby=receivedDateTime%20desc'}`, { headers: { prefer: 'outlook.body-content-type="text"' } }); return one({ messages: await Promise.all((r.value ?? []).map(async (m: any) => { const names = m.hasAttachments ? (await files(m.id)).map((f) => f.name) : []; return { id: m.id, from: m.from?.emailAddress?.address, subject: m.subject, date: m.receivedDateTime, text: clip(m.body?.content ?? m.bodyPreview ?? ''), ...(names.length ? { attachments: names } : {}) }; })) }); }
        if (tool === 'mail.read_attachment') { const f = (await files(p.message_id)).find((x) => x.name === p.name); if (!f) throw new ServiceError('This letter has no attachment with this name'); const r = await g(`/messages/${id}/attachments/${encodeURIComponent(f.id)}`, { maxBytes: BIG }); return one(await readable(f.name, f.contentType ?? '', Buffer.from(r.contentBytes ?? '', 'base64'))); }
        if (tool === 'mail.create_draft') { const r = await g('/messages', { method: 'POST', json: msg([p.to]) }); return one({ ok: true, draft_id: r.id }); }
        if (tool === 'mail.send') { await g('/sendMail', { method: 'POST', json: { message: msg([p.to]) } }); return one({ ok: true }); }
        if (tool === 'mail.reply') { await g(`/messages/${id}/reply`, { method: 'POST', json: { message: { toRecipients: [{ emailAddress: { address: p.to } }] }, comment: p.body } }); return one({ ok: true }); }
        if (tool === 'mail.send_bulk') { for (const to of p.to) await g('/sendMail', { method: 'POST', json: { message: msg([to]) } }); return one({ ok: true, sent: p.to.length }); }
        if (tool === 'mail.delete') { const r = await g(`/messages/${id}/move`, { method: 'POST', json: { destinationId: 'deleteditems' } }); return one({ ok: true }, { tool: 'mail.untrash', args: { message_id: r.id } }); }
        if (tool === 'mail.untrash') { await g(`/messages/${id}/move`, { method: 'POST', json: { destinationId: 'inbox' } }); return one({ ok: true }); }
        if (tool === 'calendar.list_events') { const r = await g(`/calendarView?$top=50&$orderby=start/dateTime&startDateTime=${encodeURIComponent(p.from)}&endDateTime=${encodeURIComponent(p.to)}`); return one({ events: (r.value ?? []).map((e: any) => ({ id: e.id, title: e.subject, start: `${e.start?.dateTime}Z`, end: `${e.end?.dateTime}Z`, place: e.location?.displayName })) }); }
        if (tool === 'calendar.create_event') { const utc = (x: string) => ({ dateTime: new Date(x).toISOString().slice(0, 19), timeZone: 'UTC' }); const r = await g('/events', { method: 'POST', json: { subject: p.title, body: { contentType: 'Text', content: p.description ?? '' }, start: utc(p.start), end: utc(p.end) } }); return one({ ok: true, event_id: r.id }, { tool: 'calendar.delete_event', args: { event_id: r.id, title: p.title } }); }
        if (tool === 'calendar.delete_event') { await g(`/events/${id}`, { method: 'DELETE' }); return one({ ok: true }); }
        if (tool === 'files.list') { const r = await g(p.query ? `/drive/root/search(q='${encodeURIComponent(p.query.replace(/'/g, "''"))}')?$top=30` : '/drive/root/children?$top=30'); return one({ files: (r.value ?? []).filter((f: any) => f.file).map((f: any) => ({ id: f.id, name: f.name, modified: f.lastModifiedDateTime })) }); }
        if (tool === 'files.read') { const m = await g(`/drive/items/${id}?$select=id,name,@microsoft.graph.downloadUrl`); const u = m['@microsoft.graph.downloadUrl']; return one({ id: m.id, ...(await readable(m.name, '', await this.http(u, { hosts: [new URL(u).hostname], raw: true, maxBytes: BIG }))) }); }
        if (tool === 'files.write') { const r = await g(`/drive/root:/${encodeURIComponent(p.name)}:/content?@microsoft.graph.conflictBehavior=rename`, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: p.content }); return one({ ok: true, file_id: r.id }, { tool: 'files.delete', args: { file_id: r.id, name: p.name } }); }
        if (tool === 'files.delete') { await g(`/drive/items/${id}`, { method: 'DELETE' }); return one({ ok: true }); }
        break;
      }
      case 'slack': {
        const g = async (m: string, json: any) => { const r = await this.http(`https://slack.com/api/${m}`, { method: 'POST', token, hosts: ['slack.com'], json }); if (!r.ok) throw new ServiceError(r.error === 'invalid_auth' || r.error === 'token_revoked' ? 'Slack asks to sign in again' : `Slack: ${String(r.error).replace(/_/g, ' ')}`, ['invalid_auth', 'token_revoked', 'account_inactive'].includes(r.error) ? 'gone' : 'bad'); return r; };
        if (tool === 'chat.list_messages') { const l = await g('conversations.list', { limit: 200, exclude_archived: true }); const ch = (l.channels ?? []).find((x: any) => x.name === p.channel.replace(/^#/, '') || x.id === p.channel); if (!ch) throw new ServiceError(`Channel ${p.channel} was not found`); const r = await g('conversations.history', { channel: ch.id, limit: p.limit }); return one({ messages: (r.messages ?? []).map((m: any) => ({ id: m.ts, user: m.user ?? m.username ?? 'app', text: clip(m.text ?? '', 2000), at: new Date(Number(m.ts) * 1000).toISOString() })) }); }
        if (tool === 'chat.post_message' || tool === 'social.publish_post') { const r = await g('chat.postMessage', { channel: p.channel, text: p.text }); return one({ ok: true, id: r.ts }, { tool: 'chat.delete_message', args: { channel: r.channel, ts: r.ts } }); }
        if (tool === 'chat.delete_message') { await g('chat.delete', { channel: p.channel, ts: p.ts }); return one({ ok: true }); }
        break;
      }
      case 'telegram': {
        const g = async (m: string, json: any) => { const r = await this.http(`https://api.telegram.org/bot${encodeURIComponent(token!).replace(/%3A/g, ':')}/${m}`, { method: 'POST', hosts: ['api.telegram.org'], json }); if (!r.ok) throw new ServiceError('Telegram refused the request'); return r.result; };
        if (tool === 'chat.list_messages') { const r = await g('getUpdates', { limit: p.limit }); return one({ messages: r.filter((x: any) => x.message?.text).map((x: any) => ({ id: String(x.message.message_id), user: x.message.from?.first_name ?? 'User', text: clip(x.message.text, 2000), at: new Date(x.message.date * 1000).toISOString(), channel: String(x.message.chat.id) })) }); }
        if (tool === 'chat.post_message' || tool === 'social.publish_post') { const r = await g('sendMessage', { chat_id: p.channel, text: p.text }); return one({ ok: true, id: String(r.message_id) }, { tool: 'chat.delete_message', args: { channel: p.channel, ts: r.message_id } }); }
        if (tool === 'chat.delete_message') { await g('deleteMessage', { chat_id: p.channel, message_id: p.ts }); return one({ ok: true }); }
        break;
      }
      case 'hubspot': {
        const g = (path: string, o: any = {}) => this.http(`https://api.hubapi.com${path}`, { token, hosts: ['api.hubapi.com'], ...o }); const f = ['firstname', 'lastname', 'email', 'company', 'lifecyclestage', 'phone'];
        if (tool === 'crm.search') { const r = await g('/crm/v3/objects/contacts/search', { method: 'POST', json: { query: p.query, limit: 25, properties: f } }); return one({ records: (r.results ?? []).map((x: any) => ({ id: x.id, name: [x.properties.firstname, x.properties.lastname].filter(Boolean).join(' ') || x.properties.email, fields: Object.fromEntries(Object.entries(x.properties).filter(([k, v]) => f.includes(k) && v)) })) }); }
        if (tool === 'crm.update') { const keys = Object.keys(p.fields); const old = await g(`/crm/v3/objects/contacts/${encodeURIComponent(p.record_id)}?properties=${keys.map(encodeURIComponent).join(',')}`); await g(`/crm/v3/objects/contacts/${encodeURIComponent(p.record_id)}`, { method: 'PATCH', json: { properties: p.fields } }); return one({ ok: true, record_id: p.record_id }, { tool: 'crm.update', args: { record_id: p.record_id, name: p.name, fields: Object.fromEntries(keys.map((k) => [k, old.properties?.[k] ?? ''])) } }); }
        break;
      }
      case 'shopify': {
        const shop = String(s.shop); if (!/^[a-z0-9-]+\.myshopify\.com$/.test(shop)) throw new ServiceError('The store address is not valid'); const g = (path: string, o: any = {}) => this.http(`https://${shop}/admin/api/2026-10${path}`, { hosts: [shop], headers: { 'x-shopify-access-token': token! }, ...o });
        if (tool === 'shop.list_orders') { const r = await g(`/orders.json?limit=50&status=${encodeURIComponent(p.status)}&fields=id,name,customer,financial_status,fulfillment_status,total_price,line_items`); const pr = await g('/products.json?limit=100&fields=title,variants'); return one({ orders: (r.orders ?? []).map((o: any) => ({ id: String(o.id), name: o.name, customer: [o.customer?.first_name, o.customer?.last_name].filter(Boolean).join(' '), status: o.fulfillment_status ?? o.financial_status, total: o.total_price, items: (o.line_items ?? []).map((l: any) => l.title) })), low_stock: (pr.products ?? []).flatMap((x: any) => x.variants.filter((v: any) => v.inventory_management && v.inventory_quantity <= 5).map((v: any) => ({ sku: v.sku, name: x.title, left: v.inventory_quantity }))).slice(0, 20) }); }
        if (tool === 'shop.update_order') { const id = encodeURIComponent(p.order_id); const old = await g(`/orders/${id}.json?fields=note`); await g(`/orders/${id}.json`, { method: 'PUT', json: { order: { id: p.order_id, note: p.note } } }); return one({ ok: true }, { tool: 'shop.update_order', args: { order_id: p.order_id, note: old.order?.note ?? '' } }); }
        break;
      }
      case 'github': {
        if (p.repo && !/^[\w.-]+\/[\w.-]+$/.test(p.repo)) throw new ServiceError('Write the repository as owner/name'); const g = (path: string, o: any = {}) => this.http(`https://api.github.com${path}`, { token, hosts: ['api.github.com'], headers: { accept: 'application/vnd.github+json' }, ...o });
        if (tool === 'code.list_issues') { const r = await g(`/repos/${p.repo}/issues?state=open&per_page=30`); return one({ issues: r.map((i: any) => ({ number: i.number, title: i.title, author: i.user?.login, body: clip(i.body ?? '', 2000), kind: i.pull_request ? 'pull_request' : 'issue' })) }); }
        if (tool === 'code.comment') { const r = await g(`/repos/${p.repo}/issues/${p.number}/comments`, { method: 'POST', json: { body: p.body } }); return one({ ok: true, id: r.id }, { tool: 'code.delete_comment', args: { repo: p.repo, id: r.id } }); }
        if (tool === 'code.delete_comment') { await g(`/repos/${p.repo}/issues/comments/${Number(p.id)}`, { method: 'DELETE' }); return one({ ok: true }); }
        break;
      }
      case 'notion': {
        const g = (path: string, o: any = {}) => this.http(`https://api.notion.com/v1${path}`, { token, hosts: ['api.notion.com'], ...o, headers: { 'notion-version': '2022-06-28' } }); const id = encodeURIComponent(p.file_id ?? '');
        const plain = (x: any): string => (Array.isArray(x) ? x : []).map((t: any) => t.plain_text ?? '').join(''); const name = (x: any) => plain((Object.values(x.properties ?? {}) as any[]).find((y) => y.type === 'title')?.title) || 'Untitled';
        const find = (query: string, size: number) => g('/search', { method: 'POST', json: { query, page_size: size, filter: { property: 'object', value: 'page' }, sort: { direction: 'descending', timestamp: 'last_edited_time' } } });
        if (tool === 'files.list') { const r = await find(p.query, 30); return one({ files: (r.results ?? []).map((x: any) => ({ id: x.id, name: name(x), modified: x.last_edited_time })) }); }
        if (tool === 'files.read') {
          const m = await g(`/pages/${id}`); const lines: string[] = []; let next = ''; let size = 0;
          for (let n = 0; n < 10 && size < 100_000; n++) { const r = await g(`/blocks/${id}/children?page_size=100${next ? `&start_cursor=${encodeURIComponent(next)}` : ''}`); for (const b of r.results ?? []) { const x = b[b.type] ?? {}; const line = b.type === 'child_page' ? x.title ?? '' : plain(x.rich_text); if (line) { lines.push(b.type === 'to_do' ? `[${x.checked ? 'x' : ' '}] ${line}` : line); size += line.length; } } if (!r.has_more) break; next = r.next_cursor; }
          return one({ id: m.id, name: name(m), text: clip(lines.join('\n'), 100_000) });
        }
        if (tool === 'files.write') {
          const home = (await find('', 1)).results?.[0]; if (!home) throw new ServiceError('Share a page of Notion with the connection first'); const parts = p.content.match(/[\s\S]{1,1900}/g) ?? []; if (parts.length > 100) throw new ServiceError('The text is too long for one page of Notion');
          const r = await g('/pages', { method: 'POST', json: { parent: { page_id: home.id }, properties: { title: { title: [{ text: { content: p.name } }] } }, children: parts.map((x: string) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', text: { content: x } }] } })) } }); return one({ ok: true, file_id: r.id }, { tool: 'files.delete', args: { file_id: r.id, name: p.name } });
        }
        if (tool === 'files.delete' || tool === 'files.restore') { await g(`/pages/${id}`, { method: 'PATCH', json: { archived: tool === 'files.delete' } }); return one({ ok: true }, tool === 'files.delete' ? { tool: 'files.restore', args: p } : undefined); }
        break;
      }
      case 'discord': {
        const g = (path: string, o: any = {}) => this.http(`https://discord.com/api/v10${path}`, { hosts: ['discord.com'], headers: { authorization: `Bot ${token}` }, ...o });
        const channel = async (): Promise<string> => { const want = String(p.channel).replace(/^#/, ''); if (/^\d{15,22}$/.test(want)) return want; for (const s of (await g('/users/@me/guilds')).slice(0, 20)) { const c = (await g(`/guilds/${s.id}/channels`)).find((x: any) => x.name === want && [0, 5].includes(x.type)); if (c) return c.id; } throw new ServiceError(`Channel ${p.channel} was not found`); };
        if (tool === 'chat.list_messages') { const c = await channel(); const r = await g(`/channels/${c}/messages?limit=${p.limit}`); return one({ messages: r.map((m: any) => ({ id: m.id, user: m.author?.global_name ?? m.author?.username ?? 'app', text: clip(m.content ?? '', 2000), at: m.timestamp })) }); }
        if (tool === 'chat.post_message' || tool === 'social.publish_post') { if (p.text.length > 2000) throw new ServiceError('A message in Discord can have up to 2,000 characters'); const c = await channel(); const r = await g(`/channels/${c}/messages`, { method: 'POST', json: { content: p.text, allowed_mentions: { parse: [] } } }); return one({ ok: true, id: r.id }, { tool: 'chat.delete_message', args: { channel: c, ts: r.id } }); }
        if (tool === 'chat.delete_message') { await g(`/channels/${encodeURIComponent(p.channel)}/messages/${encodeURIComponent(p.ts)}`, { method: 'DELETE' }); return one({ ok: true }); }
        break;
      }
      case 'jira': {
        const site = String(s.shop); if (!/^[a-z0-9-]+\.atlassian\.net$/.test(site)) throw new ServiceError('The address of Jira is not valid'); const g = (path: string, o: any = {}) => this.http(`https://${site}/rest/api/3${path}`, { hosts: [site], headers: basic(s), ...o });
        const project = String(p.repo ?? '').toUpperCase(); if (!/^[A-Z][A-Z0-9_]{1,20}$/.test(project)) throw new ServiceError('Write the key of the project, for example SHOP'); const text = (x: any): string => (x?.text ?? '') + (x?.content ?? []).map(text).join(x?.type === 'doc' ? '\n' : '');
        if (tool === 'code.list_issues') { const r = await g('/search/jql', { method: 'POST', json: { jql: `project = "${project}" and statusCategory != Done order by updated desc`, maxResults: 30, fields: ['summary', 'description', 'reporter', 'issuetype', 'status'] } }); return one({ issues: (r.issues ?? []).map((i: any) => ({ number: Number(String(i.key).split('-').pop()), title: i.fields.summary, author: i.fields.reporter?.displayName, body: clip(text(i.fields.description), 2000), kind: i.fields.issuetype?.name ?? 'issue', status: i.fields.status?.name })) }); }
        if (tool === 'code.comment') { const r = await g(`/issue/${project}-${p.number}/comment`, { method: 'POST', json: { body: { type: 'doc', version: 1, content: p.body.split(/\n{2,}/).filter(Boolean).map((x: string) => ({ type: 'paragraph', content: [{ type: 'text', text: x }] })) } } }); return one({ ok: true, id: r.id }, { tool: 'code.delete_comment', args: { repo: project, number: p.number, id: r.id } }); }
        if (tool === 'code.delete_comment') { await g(`/issue/${project}-${Number(p.number)}/comment/${Number(p.id)}`, { method: 'DELETE' }); return one({ ok: true }); }
        break;
      }
      case 'woocommerce': {
        const shop = String(s.shop); const g = (path: string, o: any = {}) => this.http(`https://${shop}/wp-json/wc/v3${path}`, { hosts: [shop], headers: basic(s), ...o });
        if (tool === 'shop.list_orders') { const [r, pr] = await Promise.all([g(`/orders?per_page=50&status=${encodeURIComponent(p.status)}`), g('/products?per_page=100&orderby=modified')]); return one({ orders: r.map((o: any) => ({ id: String(o.id), name: `#${o.number}`, customer: [o.billing?.first_name, o.billing?.last_name].filter(Boolean).join(' '), status: o.status, total: o.total, items: (o.line_items ?? []).map((l: any) => l.name) })), low_stock: pr.filter((x: any) => x.manage_stock && x.stock_quantity <= 5).map((x: any) => ({ sku: x.sku, name: x.name, left: x.stock_quantity })).slice(0, 20) }); }
        if (tool === 'shop.update_order') { const id = encodeURIComponent(p.order_id); const r = await g(`/orders/${id}/notes`, { method: 'POST', json: { note: p.note, customer_note: false } }); return one({ ok: true }, { tool: 'shop.delete_note', args: { order_id: p.order_id, note_id: r.id } }); }
        if (tool === 'shop.delete_note') { await g(`/orders/${encodeURIComponent(p.order_id)}/notes/${Number(p.note_id)}?force=true`, { method: 'DELETE' }); return one({ ok: true }); }
        break;
      }
      case 'webhook': {
        await assertPublicUrl(s.url!); const body = JSON.stringify({ event: p.event, data: p.data, sent_at: this.clock.now().toISOString() });
        await this.http(s.url!, { method: 'POST', hosts: [new URL(s.url!).hostname], headers: { 'content-type': 'application/json', 'x-agentut-signature': `sha256=${hmac(s.signing ?? '', body)}` }, body }); return one({ ok: true });
      }
    }
    throw new ServiceError('This service can’t do this yet');
  }
  // ---- MCP servers of a buyer ----
  /** Opens a short session, does one thing and closes it. The address is checked like every other way out. */
  private async mcp<T>(s: Secret, work: (rpc: (method: string, params?: unknown) => Promise<any>) => Promise<T>): Promise<T> {
    const url = s.url!; const host = new URL(url).hostname; let session = ''; let version = ''; let n = 0;
    const send = async (method: string, params: unknown, wait: boolean) => {
      const id = ++n; const headers: Record<string, string> = { accept: 'application/json, text/event-stream', 'content-type': 'application/json', 'user-agent': 'Agentut', ...s.headers, ...(s.token ? { authorization: `Bearer ${s.token}` } : {}), ...(session ? { 'mcp-session-id': session } : {}), ...(version ? { 'mcp-protocol-version': version } : {}) }; let r: SafeResponse;
      try { r = await this.transport(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...(wait ? { id } : {}), method, ...(params ? { params } : {}) }), allowHosts: [host], timeoutMs: s.timeoutMs ?? 30_000, maxBytes: 5_000_000 }); } catch (e) { throw new ServiceError(e instanceof BlockedAddress ? 'The address is not allowed' : 'The MCP server did not answer', 'retry'); }
      if (r.status === 401 || r.status === 403) throw new ServiceError('The MCP server did not accept the key', 'gone'); if (r.status === 429 || r.status >= 500) throw new ServiceError('The MCP server is busy', 'retry'); if (r.status >= 300) throw new ServiceError(`The MCP server refused the request (${r.status})`);
      if (r.headers['mcp-session-id'] && /^[\x21-\x7e]{1,500}$/.test(r.headers['mcp-session-id'])) session = r.headers['mcp-session-id']; if (!wait) return null;
      const text = r.body.toString('utf8'); const all: any[] = []; try { if ((r.headers['content-type'] ?? '').includes('text/event-stream')) for (const e of text.split(/\r?\n\r?\n/)) { const d = e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n'); if (d) all.push(JSON.parse(d)); } else all.push(JSON.parse(text)); } catch { throw new ServiceError('This address does not answer as an MCP server'); }
      const m = all.find((x) => x?.id === id); if (!m) throw new ServiceError('This address does not answer as an MCP server'); if (m.error) throw new ServiceError(`The MCP server says: ${clip(String(m.error.message ?? 'error'), 200)}`); return m.result;
    };
    const hi = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Agentut', version: '1.0.0' } }, true); if (typeof hi?.protocolVersion !== 'string' || !/^[\w.-]{1,30}$/.test(hi.protocolVersion)) throw new ServiceError('This address does not answer as an MCP server'); version = hi.protocolVersion; await send('notifications/initialized', undefined, false);
    try { return await work((method, params) => send(method, params, true)); } finally { if (session) void this.transport(url, { method: 'DELETE', headers: { 'mcp-session-id': session, 'mcp-protocol-version': version, ...s.headers, ...(s.token ? { authorization: `Bearer ${s.token}` } : {}) }, allowHosts: [host], timeoutMs: 5000, maxBytes: 100_000 }).catch(() => {}); }
  }
  /** The tools of a server, up to 60. Names and texts come from outside, so they are cut and cleaned. */
  async mcpList(s: Secret): Promise<McpTool[]> {
    return this.mcp(s, async (rpc) => {
      const list: any[] = []; let cursor: string | undefined; for (let n = 0; n < 5 && list.length < 60; n++) { const r = await rpc('tools/list', cursor ? { cursor } : {}); list.push(...(Array.isArray(r?.tools) ? r.tools : [])); cursor = typeof r?.nextCursor === 'string' ? r.nextCursor : undefined; if (!cursor) break; }
      const plain = (v: unknown, max: number) => clip(String(cleanText(typeof v === 'string' ? v : '')).replace(/\s+/g, ' ').trim(), max); const seen = new Set<string>();
      return list.filter((t) => typeof t?.name === 'string' && t.name && t.name.length <= 200 && !seen.has(t.name) && seen.add(t.name)).slice(0, 60).map((t) => { const schema = t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema) && t.inputSchema.type === 'object' && JSON.stringify(t.inputSchema).length <= 12_000 ? t.inputSchema : { type: 'object', properties: {} }; return { name: t.name, title: plain(t.title ?? t.annotations?.title ?? t.name.replace(/[_.-]+/g, ' '), 80) || 'Tool', description: plain(t.description, 1000), input_schema: schema, read: t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint !== true }; });
    });
  }
  // ---- any API of a buyer ----
  private apiHeaders(s: Secret): Record<string, string> { return { accept: 'application/json', 'user-agent': 'Agentut', ...(s.token ? (s.login ? { [s.login.toLowerCase()]: s.token } : { authorization: `Bearer ${s.token}` }) : {}) }; }
  /** The first look: is anybody there, and is the key good. Many addresses have nothing at the root, so "not found" is a fine answer. */
  async apiCheck(s: Secret) {
    let r: SafeResponse; try { r = await this.transport(s.url!, { method: 'GET', headers: this.apiHeaders(s), allowHosts: [new URL(s.url!).hostname], timeoutMs: 15_000, maxBytes: 2_000_000 }); } catch (e) { throw new ServiceError(e instanceof BlockedAddress ? 'The address is not allowed' : 'The API did not answer', 'retry'); }
    if (r.status === 401) throw new ServiceError(s.token ? 'The API did not accept the key. Check the key and the name of the header' : 'This API asks for a key', 'gone'); if (r.status >= 500) throw new ServiceError('The API has an error right now. Try again later', 'retry');
  }
  /** A request stays under the address the buyer entered. Nothing in a path can lead to another host or a level up. */
  private async apiCall(s: Secret, name: string, a: any): Promise<any> {
    const base = new URL(s.url!); const path = String(a?.path ?? ''); if (!/^\/[^\s\\#?]{0,500}$/.test(path) || /(^|\/)\.{1,2}(\/|$)|\/\/|%2e|%2f|%5c/i.test(path)) throw new ServiceError('Use a path such as /orders/12. Put what follows a question mark into query');
    const u = new URL(`${s.url}${path}`); if (u.hostname !== base.hostname || !u.pathname.startsWith(base.pathname)) throw new ServiceError('The path leads to another address'); for (const [k, v] of Object.entries(a?.query && typeof a.query === 'object' ? a.query : {}).slice(0, 40)) u.searchParams.set(k, String(v).slice(0, 1000));
    const method = name === 'read' ? 'GET' : String(a?.method ?? 'POST').toUpperCase(); if (name !== 'read' && !['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw new ServiceError('Use POST, PUT, PATCH or DELETE'); const body = name === 'read' || a?.body === undefined ? undefined : JSON.stringify(a.body); let r: SafeResponse;
    try { r = await this.transport(u.toString(), { method, headers: { ...this.apiHeaders(s), ...(body ? { 'content-type': 'application/json' } : {}) }, body, allowHosts: [base.hostname], timeoutMs: 30_000, maxBytes: 5_000_000 }); } catch (e) { throw new ServiceError(e instanceof BlockedAddress ? 'The address is not allowed' : 'The API did not answer', 'retry'); }
    let text = r.body.toString('utf8'); if (s.token) text = text.split(s.token).join('[key]'); if (r.status === 401) throw new ServiceError('The API did not accept the key', 'gone'); if (r.status === 429 || r.status >= 500) throw new ServiceError(`The API is busy (${r.status})`, 'retry'); if (r.status >= 300) throw new ServiceError(`The API refused the request (${r.status}): ${clip(text, 300)}`);
    return { status: r.status, text: clip(text, 40_000) };
  }
  private apiTools(s: Secret): McpTool[] {
    const at = new URL(s.url!).hostname; const path = { type: 'string', description: 'Path after the address of the API, for example /orders/12' }; const query = { type: 'object', description: 'Parameters of the address', additionalProperties: { type: 'string' } };
    return [{ name: 'read', title: 'Look something up', description: `Reads data from the API of ${at} with GET. The address of the API is ${s.url}`, input_schema: { type: 'object', properties: { path, query }, required: ['path'] }, read: true },
      { name: 'send', title: 'Add or change something', description: `Changes data in the API of ${at}. The address of the API is ${s.url}`, input_schema: { type: 'object', properties: { method: { type: 'string', enum: ['POST', 'PUT', 'PATCH', 'DELETE'] }, path, query, body: { type: 'object', description: 'JSON to send' } }, required: ['method', 'path'] }, read: false }];
  }
  async mcpTools(c: any): Promise<McpTool[]> { try { if (c.provider === 'api') { const s = await this.secret(c); await this.apiCheck(s); return this.apiTools(s); } return await this.mcpList(await this.secret(c)); } catch (e) { if (e instanceof ServiceError && e.kind === 'gone') await this.lost(c); throw e; } }
  /** One call of a function. Words when the server gave words, data when it gave data. */
  async mcpAsk(s: Secret, name: string, args: unknown): Promise<any> {
    const r = await this.mcp(s, (rpc) => rpc('tools/call', { name, arguments: args }));
    const text = (Array.isArray(r?.content) ? r.content : []).map((x: any) => (x?.type === 'text' ? String(x.text ?? '') : x?.type === 'resource' && x.resource?.text ? String(x.resource.text) : x?.type === 'resource_link' ? String(x.uri ?? '') : `[${String(x?.type ?? 'data').slice(0, 20)}]`)).join('\n');
    if (r?.isError) throw new ServiceError(clip(text || 'The tool did not work', 500)); return r?.structuredContent ?? text;
  }
  /** Only reading is repeated: nobody knows whether an unanswered change was made. */
  async mcpCall(c: any, name: string, args: any, safe: boolean): Promise<any> {
    for (let n = 1; ; n++) {
      try {
        if (c.provider === 'api') { const r = await this.apiCall(await this.secret(c), name, args); await this.db.s.q('update connections set last_used_at = app_now() where id = $1', [c.id]); return r; }
        const r = await this.mcpAsk(await this.secret(c), name, args); await this.db.s.q('update connections set last_used_at = app_now() where id = $1', [c.id]); return typeof r === 'string' ? { text: r } : r;
      } catch (e) { if (e instanceof ServiceError && e.kind === 'gone') await this.lost(c); if (!(e instanceof ServiceError) || e.kind !== 'retry' || n >= 2 || !safe) throw e; await new Promise((ok) => setTimeout(ok, 1000)); }
    }
  }
  async revoke(c: any) {
    const d = OAUTH[c.provider];
    if (d?.revoke && c.secret_id) { try { const s = JSON.parse(await this.vault.get(c.secret_id)) as Secret; await this.http(`${d.revoke}?token=${encodeURIComponent(s.refresh_token ?? s.access_token ?? '')}`, { method: 'POST', hosts: [new URL(d.revoke).hostname] }); } catch { /* our copy is removed in any case */ } }
    if (c.secret_id) await this.vault.remove(c.secret_id);
  }
}
