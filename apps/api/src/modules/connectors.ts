import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CONNECTOR_MAP, marked, practiceTool, SCOPE_MAP, TOOL_MAP } from '@agentut/shared';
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
export interface Secret { access_token?: string; refresh_token?: string; expires_at?: number; token?: string; shop?: string; url?: string; signing?: string }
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

const b64 = (s: string) => Buffer.from(s).toString('base64url');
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
  async http(url: string, o: SafeOptions & { json?: unknown; token?: string; hosts: string[] }): Promise<any> {
    const headers: Record<string, string> = { accept: 'application/json', 'user-agent': 'Agentut', ...o.headers }; if (o.token) headers.authorization = `Bearer ${o.token}`;
    const body = o.json !== undefined ? JSON.stringify(o.json) : o.body; if (o.json !== undefined) headers['content-type'] = 'application/json';
    let r: SafeResponse;
    try { r = await this.transport(url, { ...o, headers, body, allowHosts: o.hosts, timeoutMs: 20_000, maxBytes: 5_000_000 }); } catch (e) { throw new ServiceError(e instanceof BlockedAddress ? 'The address is not allowed' : 'The service is not available', 'retry'); }
    if (r.status === 401) throw new ServiceError('The service asks to sign in again', 'gone');
    if (r.status === 429 || r.status >= 500) throw new ServiceError('The service is busy', 'retry');
    if (r.status >= 400) throw new ServiceError(r.status === 403 ? 'The service did not allow this action' : r.status === 404 ? 'The service did not find this item' : `The service refused the request (${r.status})`);
    const t = r.body.toString('utf8'); if (!t) return {}; try { return JSON.parse(t); } catch { return t; }
  }
  /** The token leaves the vault only here and lives in memory for one call. */
  async secret(c: any): Promise<Secret> {
    const s = JSON.parse(await this.vault.get(c.secret_id)) as Secret;
    if (!s.expires_at || s.expires_at > this.clock.ms() + MIN || !s.refresh_token) return s;
    const d = OAUTH[c.provider]; const cl = d.client();
    try {
      const r = await this.http(d.token, { method: 'POST', hosts: [new URL(d.token).hostname], headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.refresh_token, client_id: cl.id ?? '', client_secret: cl.secret ?? '' }).toString() });
      const n: Secret = { ...s, access_token: r.access_token, refresh_token: r.refresh_token ?? s.refresh_token, expires_at: this.clock.ms() + (r.expires_in ?? 3600) * 1000 };
      await this.vault.replace(c.secret_id, JSON.stringify(n)); return n;
    } catch (e) { if (e instanceof ServiceError && e.kind === 'retry') throw e; throw new ServiceError('The service asks to sign in again', 'gone'); }
  }
  /** Three attempts with a growing pause; only calls that change nothing or were surely not received are repeated. */
  async call(c: any, tool: string, p: any, o: { pause?: number } = {}): Promise<{ result: any; undo?: { tool: string; args: any } }> {
    if (c.provider === 'practice') return practiceTool(tool, p);
    const safe = TOOL_MAP.get(tool)!.kind === 'read';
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
          return one({ messages: await Promise.all((l.messages ?? []).map(async (m: any) => { const x = await g(`${mail}/messages/${m.id}?format=full`); const h = (n: string) => x.payload?.headers?.find((y: any) => y.name.toLowerCase() === n)?.value ?? ''; const part = (q: any): string => (q?.mimeType === 'text/plain' && q.body?.data ? Buffer.from(q.body.data, 'base64url').toString('utf8') : (q?.parts ?? []).map(part).find(Boolean) ?? ''); return { id: x.id, from: (/<([^>]+)>/.exec(h('from')) ?? [null, h('from')])[1], subject: h('subject'), date: h('date'), text: clip(part(x.payload) || x.snippet || '') }; })) });
        }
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
        if (tool === 'files.read') { const id = encodeURIComponent(p.file_id); const m = await g(`${drive}/${id}?fields=id,name,mimeType`); const t = await g(m.mimeType.startsWith('application/vnd.google-apps') ? `${drive}/${id}/export?mimeType=text/plain` : `${drive}/${id}?alt=media`); return one({ id: m.id, name: m.name, text: clip(typeof t === 'string' ? t : JSON.stringify(t), 100_000) }); }
        if (tool === 'files.write') { const bd = `agt${Math.random().toString(36).slice(2)}`; const r = await g('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${bd}` }, body: `--${bd}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ name: p.name, mimeType: 'text/plain', description: 'Made by an AI agent' })}\r\n--${bd}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${p.content}\r\n--${bd}--` }); return one({ ok: true, file_id: r.id }, { tool: 'files.delete', args: { file_id: r.id, name: p.name } }); }
        if (tool === 'files.delete' || tool === 'files.restore') { await g(`${drive}/${encodeURIComponent(p.file_id)}`, { method: 'PATCH', json: { trashed: tool === 'files.delete' } }); return one({ ok: true }, tool === 'files.delete' ? { tool: 'files.restore', args: p } : undefined); }
        break;
      }
      case 'microsoft': {
        const g = (path: string, o: any = {}) => this.http(`https://graph.microsoft.com/v1.0/me${path}`, { token, hosts: ['graph.microsoft.com'], ...o }); const msg = (to: string[]) => ({ subject: p.subject, body: { contentType: 'Text', content: p.body }, toRecipients: to.map((address) => ({ emailAddress: { address } })), ...(marked(p.body) ? { internetMessageHeaders: [{ name: 'X-AI-Generated', value: 'true' }] } : {}) }); const id = encodeURIComponent(p.message_id ?? p.event_id ?? p.file_id ?? '');
        if (tool === 'mail.search') { const r = await g(`${p.query ? '' : '/mailFolders/inbox'}/messages?$top=${p.limit}&$select=id,subject,from,receivedDateTime,bodyPreview,body${p.query ? `&$search=${encodeURIComponent(`"${p.query.replace(/"/g, '')}"`)}` : '&$orderby=receivedDateTime%20desc'}`, { headers: { prefer: 'outlook.body-content-type="text"' } }); return one({ messages: (r.value ?? []).map((m: any) => ({ id: m.id, from: m.from?.emailAddress?.address, subject: m.subject, date: m.receivedDateTime, text: clip(m.body?.content ?? m.bodyPreview ?? '') })) }); }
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
        if (tool === 'files.read') { const m = await g(`/drive/items/${id}?$select=id,name,@microsoft.graph.downloadUrl`); const u = m['@microsoft.graph.downloadUrl']; const t = await this.http(u, { hosts: [new URL(u).hostname] }); return one({ id: m.id, name: m.name, text: clip(typeof t === 'string' ? t : JSON.stringify(t), 100_000) }); }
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
      case 'webhook': {
        await assertPublicUrl(s.url!); const body = JSON.stringify({ event: p.event, data: p.data, sent_at: this.clock.now().toISOString() });
        await this.http(s.url!, { method: 'POST', hosts: [new URL(s.url!).hostname], headers: { 'content-type': 'application/json', 'x-agentut-signature': `sha256=${hmac(s.signing ?? '', body)}` }, body }); return one({ ok: true });
      }
    }
    throw new ServiceError('This service can’t do this yet');
  }
  async revoke(c: any) {
    const d = OAUTH[c.provider];
    if (d?.revoke && c.secret_id) { try { const s = JSON.parse(await this.vault.get(c.secret_id)) as Secret; await this.http(`${d.revoke}?token=${encodeURIComponent(s.refresh_token ?? s.access_token ?? '')}`, { method: 'POST', hosts: [new URL(d.revoke).hostname] }); } catch { /* our copy is removed in any case */ } }
    if (c.secret_id) await this.vault.remove(c.secret_id);
  }
}
