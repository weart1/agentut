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
  const turn = req.messages.slice(start); const task = textOf(turn[0]?.content ?? '').replace(/\n\nNow: \d{4}-[^\n]*(?=\n|$)/, '').trim();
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
  // Tools of an MCP server have names of their own: the one with the most words from the task is used, once.
  const words = new Set(keywords(task)); const own = (req.tools ?? []).filter((t) => t.name.startsWith('mcp-') && !out.some((x) => x.tool.startsWith('mcp.'))).map((t) => ({ t, n: keywords(t.name.replace(/^mcp-[a-z0-9]+_/, '').replace(/_/g, ' ')).filter((w) => words.has(w)).length })).sort((a, b) => b.n - a.n)[0];
  if (own?.n) return use([[toolFromWire(own.t.name), Object.fromEntries((own.t.input_schema?.required ?? []).map((k: string) => { const p = own.t.input_schema.properties?.[k]; return [k, p?.enum?.[0] ?? (p?.type === 'number' || p?.type === 'integer' ? 1 : p?.type === 'boolean' ? true : p?.type === 'array' ? [] : p?.type === 'object' ? {} : firstLine(task, 200))]; }))]]);
  if (!out.length && have.size) {
    const about = `${task}\n${(req.system ?? '').split('\n').slice(0, 12).join('\n')}`; const params: Record<string, any> = { 'mail.search': { query: '', limit: 10 }, 'calendar.list_events': { from: now.toISOString(), to: new Date(now.getTime() + 2 * 86400_000).toISOString() }, 'files.list': { query: '' }, 'chat.list_messages': { channel: 'general', limit: 30 }, 'crm.search': { query: '' }, 'shop.list_orders': { status: 'any' }, 'code.list_issues': { repo: 'your/repo' }, 'knowledge.search': { query: task.slice(0, 200) || 'overview' } };
    const reads = READS.filter(([n]) => have.has(n)); const pick = reads.filter(([, r]) => r.test(task)); const more = reads.filter(([, r]) => r.test(about)); const list = [...new Set([...pick, ...more, ...(pick.length || more.length ? [] : reads)])].slice(0, 3);
    if (list.length) return use(list.map(([n]) => [n, params[n]]));
  }
  const files = out.find((x) => x.tool === 'files.list' && x.data?.files?.length); if (files && have.has('files.read') && !out.some((x) => x.tool === 'files.read')) {
    const all = files.data.files as { id: string; name: string }[]; const words = keywords(task); const near = all.filter((f) => words.some((w) => f.name.toLowerCase().includes(w))); const table = all.filter((f) => /\.(csv|tsv)$/i.test(f.name) && /price|cost|total|average|product|table|expensive|cheap|column|sum\b/i.test(task));
    return use([...new Set([...near, ...table, ...(near.length || table.length ? [] : all)])].slice(0, 3).map((f) => ['files.read', { file_id: f.id }]));
  }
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
      'files.write': () => ({ name: 'Summary.txt', content: summary(out, task, req.system) }), 'webhook.send': () => ({ event: 'summary', data: { text: firstLine(summary(out, task, req.system), 500) } }),
    };
    const a = w && args[w[0]]?.(); if (w && a) return use([[w[0], a]]);
  }
  const pictures = Array.isArray(turn[0]?.content) ? turn[0].content.filter((b) => b.type === 'image').length : 0; const sent = (() => { try { return (JSON.parse(/<data>\n([\s\S]*?)\n<\/data>/.exec(task)?.[1] ?? '{}').files ?? []) as { name: string; text: string }[]; } catch { return []; } })();
  if (pictures || sent.length) return say(`**What you sent**\n${[...sent.map((f) => `- ${f.name}: ${firstLine(f.text, 200)}`), ...(pictures ? [`- ${pictures} ${pictures === 1 ? 'picture' : 'pictures'}`] : [])].join('\n')}\n\n_Made by the practice model. Connect a model provider for full answers._`);
  return say(`${summary(out, task, req.system)}\n\n_Made by the practice model. Connect a model provider for full answers._`);
}

const STOP = new Set('what which does have with from that this your about them they when where there their please make list show tell give find much many long keep into over last next only also than then need needs want would could should files file'.split(' '));
const keywords = (t: string) => [...new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? [])].filter((w) => !STOP.has(w)).map((w) => (w.endsWith('s') ? w.slice(0, -1) : w));
/** Simple sums over a table with names and prices. */
function tableAnswer(text: string, task: string): string | null {
  const [head, ...rows] = text.trim().split(/\r?\n/).map((l) => l.split(',').map((c) => c.trim())); if (!head || rows.length < 1) return null;
  const num = head.findIndex((_, i) => rows.every((r) => r[i] !== '' && !Number.isNaN(Number(r[i])))); if (num < 0) return null; const label = head.findIndex((h) => /name|title|product/i.test(h)); const at = label < 0 ? 0 : label;
  const list = rows.map((r) => ({ name: r[at], v: Number(r[num]) })); const money = (v: number) => v.toFixed(2); const sum = list.reduce((a, b) => a + b.v, 0);
  const under = /(?:less|under|below|cheaper) than \$?(\d+(?:\.\d+)?)|under \$?(\d+(?:\.\d+)?)/i.exec(task); const over = /(?:more|over|above) than \$?(\d+(?:\.\d+)?)/i.exec(task);
  if (/most expensive|highest|biggest/i.test(task)) { const m = list.reduce((a, b) => (b.v > a.v ? b : a)); return `The highest ${head[num]} is ${m.name}: ${money(m.v)}`; }
  if (/cheapest|lowest|smallest/i.test(task)) { const m = list.reduce((a, b) => (b.v < a.v ? b : a)); return `The lowest ${head[num]} is ${m.name}: ${money(m.v)}`; }
  if (/average|mean\b/i.test(task)) return `The average ${head[num]} is ${money(sum / list.length)} (${list.map((x) => money(x.v)).join(' + ')} = ${money(sum)}, divided by ${list.length})`;
  if (/\btotal|\bsum\b/i.test(task)) return `The total is ${money(sum)} (${list.map((x) => money(x.v)).join(' + ')})`;
  const cut = under ? Number(under[1] ?? under[2]) : over ? Number(over[1]) : null; const some = cut === null ? list.filter((x) => keywords(task).some((w) => x.name.toLowerCase().includes(w))) : list.filter((x) => (under ? x.v < cut : x.v > cut)); const show = cut === null && !some.length ? list : some;
  return show.length ? `| ${head[at]} | ${head[num]} |\n|---|---|\n${show.map((x) => `| ${x.name} | ${money(x.v)} |`).join('\n')}` : 'No rows match';
}
/** Free time between the events of the first two days, inside the working hours. */
function freeTime(events: { title: string; start: string; end: string }[], system: string): string {
  const h = /(\d{2}):\d{2}\s*-\s*(\d{2}):\d{2}/.exec(system); const [from, to] = h ? [Number(h[1]), Number(h[2])] : [9, 18]; const lines: string[] = []; const clock = (ms: number) => when(new Date(ms).toISOString()).split(', ').at(-1);
  for (const d of [...new Set(events.map((e) => e.start.slice(0, 10)))].slice(0, 2)) {
    let at = Date.parse(`${d}T${String(from).padStart(2, '0')}:00:00Z`); const end = Date.parse(`${d}T${String(to).padStart(2, '0')}:00:00Z`); const slots: string[] = []; const push = (a: number, b: number) => { if (b - a >= 1800_000) slots.push(`${clock(a)} to ${clock(b)}`); };
    for (const e of events.filter((x) => x.start.startsWith(d)).sort((a, b) => a.start.localeCompare(b.start))) { push(at, Math.min(Date.parse(e.start), end)); at = Math.max(at, Date.parse(e.end)); }
    push(at, end); lines.push(`- ${when(`${d}T00:00:00Z`).split(',')[0]}: free time ${slots.join(' and ') || 'is not left'}`);
  }
  return lines.join('\n');
}

/** Lines of the files the supplier gave to the agent that speak about the task. */
function supplierKnowledge(system: string, task: string): string {
  const words = keywords(task); const found = [...system.matchAll(/<file name="([^"]+)">\n([\s\S]*?)\n<\/file>/g)].flatMap(([, file, text]) => text!.split(/\n+|(?<=[.!?])\s+/).map((line) => ({ file, line, hits: words.filter((w) => line.toLowerCase().includes(w)).length }))).filter((x) => x.hits).sort((a, b) => b.hits - a.hits).slice(0, 3);
  return found.length ? `**From the knowledge of this agent**\n${found.map((x) => `- ${x.file}: ${firstLine(x.line, 160)}`).join('\n')}` : '';
}

function summary(out: { tool: string; input: any; error: string | null; data: any }[], task: string, system = ''): string {
  const s: string[] = []; const own = supplierKnowledge(system, task);
  for (const x of out) {
    const d = x.data; const t = TOOL_MAP.get(x.tool);
    if (t && t.kind !== 'read') { s.push(`**${x.error ? 'Not done' : d?.preview ? 'Would do' : 'Done'}:** ${t.summary(x.input)}${x.error ? `. ${x.error}` : ''}`); continue; }
    if (d?.passages?.length && /topics?|all (my )?files|overview/i.test(task)) { s.push(`**Topics in your files**\n${d.passages.map((r: any) => `- ${r.file.replace(/\.\w+$/, '')}`).join('\n')}`); continue; }
    if (x.error) { s.push(`I couldn’t use ${x.tool}: ${x.error}`); continue; }
    if (d?.messages?.[0]?.subject) s.push(`**Email: ${d.messages.length} messages**\n${d.messages.slice(0, 6).map((m: any) => `- ${m.subject}, from ${m.from}: ${firstLine(m.text, 110)}`).join('\n')}`);
    else if (d?.messages?.length) s.push(`**Channel**\n${d.messages.slice(0, 6).map((m: any) => `- ${m.user}: ${firstLine(m.text, 110)}`).join('\n')}`);
    else if (d?.events) s.push(`**Calendar**\n${d.events.length ? d.events.slice(0, 8).map((e: any) => `- ${when(e.start)}: ${e.title}`).join('\n') : '- Nothing planned'}${d.events.length && /plan|free|time|busy|slot/i.test(task) ? `\n\n**Free time**\n${freeTime(d.events, system)}` : ''}`);
    else if (d?.records) s.push(`**CRM**\n${d.records.slice(0, 6).map((r: any) => `- ${r.name}: ${Object.entries(r.fields).map(([k, v]) => `${k} ${v}`).join(', ')}`).join('\n')}`);
    else if (d?.orders) s.push(`**Orders**\n${d.orders.slice(0, 6).map((r: any) => `- Order ${r.id}, ${r.customer}: ${r.status}, $${r.total}${r.items?.length ? ` (${r.items.join(', ')})` : ''}`).join('\n')}${d.low_stock?.length ? `\n- Low stock: ${d.low_stock.map((l: any) => `${l.name} (${l.left} left)`).join(', ')}` : ''}`);
    else if (d?.issues) s.push(`**Issues**\n${d.issues.slice(0, 6).map((r: any) => `- No. ${r.number} ${r.title}`).join('\n')}`);
    else if (d?.passages && (!d.passages.length || (keywords(task).length && !keywords(task).some((w) => JSON.stringify(d.passages).toLowerCase().includes(w))))) s.push(own || 'Your files do not hold the answer to this. Add a file about it, and I will use it next time.');
    else if (d?.passages?.length) s.push(`**From your files**\n${d.passages.slice(0, 3).map((r: any) => `- ${r.file}: ${firstLine(r.text, 160)}`).join('\n')}`);
    else if (d?.text) s.push(`**${d.name ?? 'File'}**\n${(/\.(csv|tsv)$/i.test(d.name ?? '') && tableAnswer(d.text, task)) || firstLine(d.text, 260)}`);
    else if (d?.files) s.push(`**Files**\n${d.files.slice(0, 12).map((f: any) => `- ${f.name}`).join('\n')}`);
  }
  if (!s.length && own) s.push(own);
  return s.length ? s.join('\n\n') : `Here is a first version for “${firstLine(task, 120)}”:\n\n1. The goal in one sentence.\n2. The three facts that matter most.\n3. The next step and who takes it.`;
}
