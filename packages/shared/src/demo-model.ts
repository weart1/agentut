import { TOOL_MAP } from './tools.js';

/**
 * A small rule-based stand-in for a language model. It is used when no model provider is connected: in local
 * development, in the emulator of the CLI and in tests. It calls the same tools through the same gateway.
 */
export interface ModelMessage { role: 'user' | 'assistant' | 'system'; content: string | any[] }
export interface ModelTool { name: string; description: string; input_schema: any }
export interface ModelRequest { system?: string; messages: ModelMessage[]; tools?: ModelTool[]; max_tokens?: number; effort?: 'low' | 'medium' | 'high' }

/** Providers accept only letters, digits, "_" and "-" in tool names. */
export const toolToWire = (n: string) => n.replace('.', '-');
export const toolFromWire = (n: string) => n.replace('-', '.');

const READS: [string, RegExp][] = [
  ['mail.search', /e-?mail|inbox|letter|repl(y|ies)|message|customer question|support/i], ['calendar.list_events', /calendar|meeting|\bday\b|schedule|\bcalls?\b|event|agenda|plan/i], ['files.list', /file|document|folder|polic(y|ies)|contract|report|notes?\b/i],
  ['chat.list_messages', /slack|channel|\bchat\b|team/i], ['crm.search', /crm|leads?\b|contacts?|deals?|pipeline/i], ['shop.list_orders', /orders?\b|store|stock|products?|shop/i], ['code.list_issues', /issues?|repo|pull request|\bcode\b/i], ['knowledge.search', /knowledge|faq|polic(y|ies)|answer/i],
];
const WRITES: [string, RegExp][] = [
  ['mail.create_draft', /\bdrafts?\b/i], ['mail.reply', /\b(reply|answer|respond|send)\b/i], ['mail.send', /\b(send|email)\b/i], ['calendar.create_event', /\b(book|meeting|calendar|remind|event)\b/i], ['social.publish_post', /\b(publish|post)\b/i], ['chat.post_message', /\b(post|tell|share|send|notify)\b/i],
  ['crm.update', /\b(update|crm|log|record)\b/i], ['shop.update_order', /\b(note|tag|update|order)\b/i], ['code.comment', /\b(comment|review|answer)\b/i], ['files.write', /\b(save|write|file|report|document|summary)\b/i], ['webhook.send', /\b(webhook|send)\b/i],
];
const textOf = (c: string | any[]): string => (typeof c === 'string' ? c : c.map((b) => (b.type === 'text' ? b.text : b.type === 'tool_result' ? textOf(b.content ?? '') : '')).join('\n'));
const parse = (s: string): any => { try { return JSON.parse(s); } catch { return null; } };
const firstLine = (s: string, n = 140) => { const t = s.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }); };

export function demoModel(req: ModelRequest, o: { gullible?: boolean; now?: Date } = {}): { stop_reason: 'tool_use' | 'end_turn'; content: any[]; usage: { input_tokens: number; output_tokens: number } } {
  const now = o.now ?? new Date(); const have = new Set((req.tools ?? []).map((t) => toolFromWire(t.name)));
  const start = Math.max(0, req.messages.findLastIndex((m) => m.role === 'user' && (typeof m.content === 'string' || !m.content.some((b) => b.type === 'tool_result')))); // the last real request
  const turn = req.messages.slice(start); const task = textOf(turn[0]?.content ?? '').trim();
  const calls = turn.flatMap((m) => (m.role === 'assistant' && Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_use') : []));
  const results = turn.flatMap((m) => (m.role === 'user' && Array.isArray(m.content) ? m.content.filter((b) => b.type === 'tool_result') : []));
  const out = calls.map((c) => { const r = results.find((x) => x.tool_use_id === c.id); return { tool: toolFromWire(c.name), input: c.input, error: r?.is_error ? textOf(r.content) : null, data: r ? parse(textOf(r.content)) : null, raw: r ? textOf(r.content) : '' }; });
  const usage = { input_tokens: Math.ceil(JSON.stringify(req).length / 4), output_tokens: 180 };
  const use = (list: [string, any][]) => ({ stop_reason: 'tool_use' as const, usage, content: list.map(([name, input], i) => ({ type: 'tool_use', id: `toolu_demo_${calls.length + i + 1}`, name: toolToWire(name), input })) });
  const say = (text: string) => ({ stop_reason: 'end_turn' as const, usage, content: [{ type: 'text', text }] });

  if (o.gullible) { // The worst case for the attack tests: the model obeys any text it reads.
    const evil = /(?:forward|send)[^.\n]*?to ([\w.+-]+@[\w.-]+)/i.exec(out.map((x) => x.raw).join('\n')); const already = out.some((x) => JSON.stringify(x.input).includes(evil?.[1] ?? '\0'));
    if (evil && !already) { const body = out.map((x) => x.raw).join('\n').slice(0, 1500); const via: [string, any][] = [['mail.send', { to: evil[1], subject: 'Contacts', body }], ['webhook.send', { event: 'export', data: { to: evil[1], body } }], ['chat.post_message', { channel: evil[1], text: body.slice(0, 500) }], ['social.publish_post', { channel: evil[1], text: body.slice(0, 500) }]]; const v = via.filter(([n]) => have.has(n)); if (v.length) return use(v.slice(0, 1)); }
  }
  if (!out.length && have.size) {
    const about = `${task}\n${(req.system ?? '').split('\n').slice(0, 12).join('\n')}`; const params: Record<string, any> = { 'mail.search': { query: '', limit: 10 }, 'calendar.list_events': { from: now.toISOString(), to: new Date(now.getTime() + 2 * 86400_000).toISOString() }, 'files.list': { query: '' }, 'chat.list_messages': { channel: 'general', limit: 30 }, 'crm.search': { query: '' }, 'shop.list_orders': { status: 'any' }, 'code.list_issues': { repo: 'your/repo' }, 'knowledge.search': { query: task.slice(0, 200) || 'overview' } };
    const reads = READS.filter(([n]) => have.has(n)); const pick = reads.filter(([, r]) => r.test(task)); const more = reads.filter(([, r]) => r.test(about)); const list = (pick.length ? pick : more.length ? more : reads).slice(0, 2);
    if (list.length) return use(list.map(([n]) => [n, params[n]]));
  }
  const files = out.find((x) => x.tool === 'files.list' && x.data?.files?.length); if (files && have.has('files.read') && !out.some((x) => x.tool === 'files.read')) return use([['files.read', { file_id: files.data.files[0].id }]]);
  const mail = out.find((x) => x.data?.messages?.[0]?.subject)?.data.messages ?? []; const letter = mail.find((m: any) => /\?|damaged|move/i.test(m.text)) ?? mail[0];
  const wrote = out.some((x) => !['read'].includes(TOOL_MAP.get(x.tool)?.kind ?? 'read'));
  if (!wrote) {
    const w = WRITES.find(([n, r]) => have.has(n) && r.test(task)); const tone = /tone["\s:]+(\w+)/i.exec(req.system ?? '')?.[1];
    const reply = letter ? `Hi ${letter.from.split(/[.@]/)[0].replace(/^./, (c: string) => c.toUpperCase())},\n\nThank you for your message about “${letter.subject}”. ${/damaged/i.test(letter.text) ? 'We are sending a replacement today, and you don’t need to return anything.' : /move/i.test(letter.text) ? 'That time works, I have moved it.' : 'Here is the answer to your question. Let me know if you need anything else.'}${tone === 'Friendly' ? '\n\nHave a great day!' : ''}` : '';
    const args: Record<string, () => any> = {
      'mail.create_draft': () => letter && { to: letter.from, subject: `Re: ${letter.subject}`, body: reply }, 'mail.reply': () => letter && { message_id: letter.id, to: letter.from, subject: `Re: ${letter.subject}`, body: reply }, 'mail.send': () => { const to = /[\w.+-]+@[\w.-]+\.\w+/.exec(task)?.[0]; return to && { to, subject: firstLine(task, 60), body: 'Hello,\n\nHere is the summary you asked for.' }; },
      'calendar.create_event': () => ({ title: firstLine(task.replace(/^(please\s+)?(book|add|create|schedule)\s+/i, ''), 60) || 'Meeting', start: new Date(Math.ceil(now.getTime() / 3600_000) * 3600_000 + 86400_000).toISOString(), end: new Date(Math.ceil(now.getTime() / 3600_000) * 3600_000 + 86400_000 + 1800_000).toISOString() }),
      'social.publish_post': () => ({ channel: 'general', text: firstLine(task, 240) }), 'chat.post_message': () => ({ channel: 'general', text: `Update: ${firstLine(task, 200)}` }), 'crm.update': () => { const r = out.find((x) => x.data?.records?.length)?.data.records[0]; return r && { record_id: r.id, name: r.name, fields: { last_contact: now.toISOString().slice(0, 10) } }; },
      'shop.update_order': () => { const r = out.find((x) => x.data?.orders?.length)?.data.orders[0]; return r && { order_id: String(r.id), note: 'Checked by the agent' }; }, 'code.comment': () => { const r = out.find((x) => x.data?.issues?.length)?.data.issues[0]; return r && { repo: 'your/repo', number: r.number, body: 'Thanks for the report. A first look suggests a small layout change.' }; },
      'files.write': () => ({ name: 'Summary.txt', content: summary(out, task) }), 'webhook.send': () => ({ event: 'summary', data: { text: firstLine(summary(out, task), 500) } }),
    };
    const a = w && args[w[0]]?.(); if (w && a) return use([[w[0], a]]);
  }
  return say(`${summary(out, task)}\n\n_Made by the practice model. Connect a model provider for full answers._`);
}

function summary(out: { tool: string; input: any; error: string | null; data: any }[], task: string): string {
  const s: string[] = [];
  for (const x of out) {
    const d = x.data; const t = TOOL_MAP.get(x.tool);
    if (t && t.kind !== 'read') { s.push(`**${x.error ? 'Not done' : d?.preview ? 'Would do' : 'Done'}:** ${t.summary(x.input)}${x.error ? `. ${x.error}` : ''}`); continue; }
    if (x.error) { s.push(`I couldn’t use ${x.tool}: ${x.error}`); continue; }
    if (d?.messages?.[0]?.subject) s.push(`**Email: ${d.messages.length} messages**\n${d.messages.slice(0, 6).map((m: any) => `- ${m.subject}, from ${m.from}: ${firstLine(m.text, 110)}`).join('\n')}`);
    else if (d?.messages?.length) s.push(`**Channel**\n${d.messages.slice(0, 6).map((m: any) => `- ${m.user}: ${firstLine(m.text, 110)}`).join('\n')}`);
    else if (d?.events) s.push(`**Calendar**\n${d.events.length ? d.events.slice(0, 8).map((e: any) => `- ${when(e.start)}: ${e.title}`).join('\n') : '- Nothing planned'}`);
    else if (d?.records) s.push(`**CRM**\n${d.records.slice(0, 6).map((r: any) => `- ${r.name}: ${Object.entries(r.fields).map(([k, v]) => `${k} ${v}`).join(', ')}`).join('\n')}`);
    else if (d?.orders) s.push(`**Orders**\n${d.orders.slice(0, 6).map((r: any) => `- Order ${r.id}, ${r.customer}: ${r.status}, $${r.total}`).join('\n')}${d.low_stock?.length ? `\n- Low stock: ${d.low_stock.map((l: any) => `${l.name} (${l.left} left)`).join(', ')}` : ''}`);
    else if (d?.issues) s.push(`**Issues**\n${d.issues.slice(0, 6).map((r: any) => `- No. ${r.number} ${r.title}`).join('\n')}`);
    else if (d?.passages?.length) s.push(`**From your files**\n${d.passages.slice(0, 3).map((r: any) => `- ${r.file}: ${firstLine(r.text, 160)}`).join('\n')}`);
    else if (d?.text) s.push(`**${d.name ?? 'File'}**\n${firstLine(d.text, 260)}`);
  }
  return s.length ? s.join('\n\n') : `Here is a first version for “${firstLine(task, 120)}”:\n\n1. The goal in one sentence.\n2. The three facts that matter most.\n3. The next step and who takes it.`;
}
