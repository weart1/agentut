import { parse as parseYaml } from 'yaml';

/** What was found in a file from another program. Nothing is run, only words are read. */
export interface FoundAgent { from: string; name: string; about: string; instructions: string; knowledge: { name: string; text: string }[]; examples: string[]; /** What could not be taken over, in words for the supplier. */ notes: string[] }
const str = (x: unknown): string => (typeof x === 'string' ? x.trim() : ''); const obj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);
const yaml = (t: string): any => { try { return parseYaml(t, { maxAliasCount: 0 }); } catch { return null; } };
/** `invoice-sorter.md` becomes "Invoice sorter". */
export const niceName = (s: string) => { const t = s.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); return t.charAt(0).toUpperCase() + t.slice(1); };
const uniq = (l: string[]) => [...new Set(l.filter(Boolean))];
const listed = (l: string[]) => `${l.slice(0, 6).join(', ')}${l.length > 6 ? ` and ${l.length - 6} more` : ''}`;
const make = (from: string, f: Partial<FoundAgent>, file: string): FoundAgent => { const notes = [...(f.notes ?? [])]; let instructions = str(f.instructions); if (instructions.length > 20_000) { instructions = instructions.slice(0, 20_000); notes.push('The instructions are long. We kept the first 20,000 characters'); } return { from, name: niceName(str(f.name) || file), about: str(f.about).replace(/\s+/g, ' ').slice(0, 1000), instructions, knowledge: f.knowledge ?? [], examples: uniq((f.examples ?? []).map((x) => str(x).slice(0, 400))).slice(0, 8), notes }; };

/** Text with a head between two lines of dashes: a skill, or a subagent of Claude Code. */
function markdown(text: string, file: string): FoundAgent {
  const t = text.replace(/^\uFEFF/, ''); const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(t); const head = m ? yaml(m[1]) : null; const body = (m ? t.slice(m[0].length) : t).trim(); const title = /^#\s+(.{3,80})$/m.exec(body)?.[1] ?? '';
  if (!obj(head)) return make('instructions', { name: title, instructions: body }, file);
  const tools = Array.isArray(head.tools) ? head.tools.map(str) : str(head.tools ?? head['allowed-tools']).split(/[\s,]+/);
  return make(/(^|\/)skill\.md$/i.test(file) ? 'skill' : 'subagent', { name: str(head.name) || title, about: head.description, instructions: body, notes: tools.some(Boolean) ? [`It used the tools ${listed(uniq(tools))}. Choose the access of the agent in step 3`] : [] }, file);
}
const clean = (s: unknown) => str(s).replace(/^=/, '').trim();
function n8n(j: any, file: string): FoundAgent {
  const nodes: any[] = j.nodes.filter(obj); const ai = nodes.filter((n) => /langchain\.(agent|chainLlm|openAi|anthropic|googleGemini|chainSummarization)|\.openAi$/i.test(str(n.type))); const texts: string[] = [];
  for (const n of ai) { const p = n.parameters ?? {}; const said = [p.options?.systemMessage, p.systemMessage, p.promptType === 'define' || p.promptType === undefined ? p.text : '', ...(p.messages?.messageValues ?? []).map((x: any) => x?.message), ...(p.messages?.values ?? []).map((x: any) => x?.content)].map(clean).filter((x) => x && !/^\{\{[^}]*\}\}$/.test(x)); if (said.length) texts.push(ai.length > 1 ? `## ${str(n.name)}\n${said.join('\n\n')}` : said.join('\n\n')); }
  const rest = nodes.filter((n) => !ai.includes(n) && !/stickyNote|langchain\.(lm|memory|outputParser)|trigger/i.test(str(n.type))).map((n) => str(n.name)); const notes: string[] = [];
  if (rest.length) notes.push(`These steps of the workflow stay in n8n: ${listed(rest)}. Connect the workflow by its address if the agent needs them`); if (texts.some((x) => x.includes('{{'))) notes.push('The instructions hold expressions of n8n in double braces. Replace them with words');
  return make('n8n', { name: j.name, about: j.meta?.description, instructions: texts.join('\n\n'), notes }, file);
}
function dify(j: any, file: string): FoundAgent {
  const texts: string[] = []; const nodes: any[] = Array.isArray(j.workflow?.graph?.nodes) ? j.workflow.graph.nodes : []; const other: string[] = []; const pre = str(j.model_config?.pre_prompt); if (pre) texts.push(pre);
  for (const n of nodes) { const d = n?.data ?? {}; if (d.type === 'llm') { const p = (Array.isArray(d.prompt_template) ? d.prompt_template : [d.prompt_template]).filter((x: any) => x?.role !== 'user').map((x: any) => str(x?.text)).filter(Boolean); if (p.length) texts.push(`## ${str(d.title)}\n${p.join('\n\n')}`); } else if (d.type === 'agent') { const p = str(d.agent_parameters?.instruction?.value); if (p) texts.push(`## ${str(d.title)}\n${p}`); } else if (!['start', 'end', 'answer'].includes(d.type)) other.push(str(d.title) || str(d.type)); }
  const tools = (j.model_config?.agent_mode?.tools ?? []).map((x: any) => str(x?.tool_label) || str(x?.tool_name)); const f = j.workflow?.features ?? j.model_config ?? {}; const notes: string[] = []; const left = uniq([...tools, ...other]);
  if (left.length) notes.push(`These parts stay in Dify: ${listed(left)}. Connect the app by its address if the agent needs them`); if (/\{\{#?[\w.]+#?\}\}/.test(texts.join())) notes.push('The instructions hold variables of Dify in double braces. Replace them with words');
  return make('dify', { name: j.app?.name, about: j.app?.description, instructions: texts.join('\n\n'), examples: Array.isArray(f.suggested_questions) ? f.suggested_questions : [], notes }, file);
}
/** Flows of Langflow and Flowise keep the instructions inside their blocks. */
function flow(j: any, file: string): FoundAgent | null {
  const nodes: any[] = (Array.isArray(j.nodes) ? j.nodes : Array.isArray(j.data?.nodes) ? j.data.nodes : []).filter(obj); const texts: string[] = []; const left: string[] = []; const langflow = nodes.some((n) => obj(n.data?.node?.template));
  for (const n of nodes) { const d = n.data ?? {}; const t = d.node?.template; const p = langflow ? [t?.system_prompt?.value, t?.system_message?.value, t?.agent_llm ? '' : t?.template?.value] : [d.inputs?.systemMessage, d.inputs?.systemMessagePrompt, d.inputs?.agentMessages, ...(Array.isArray(d.inputs?.agentMessages) ? d.inputs.agentMessages : []).map((x: any) => (x?.role === 'system' ? x.content : ''))]; const s = p.map(str).filter(Boolean); if (s.length) texts.push(s.join('\n\n')); else left.push(str(d.node?.display_name) || str(d.label) || str(d.type)); }
  return texts.length ? make(langflow ? 'langflow' : 'flowise', { name: j.name, about: j.description, instructions: uniq(texts).join('\n\n'), notes: left.length ? [`These blocks stay there: ${listed(uniq(left))}. Connect the flow by its address if the agent needs them`] : [] }, file) : null;
}
function crew(j: Record<string, any>, file: string): FoundAgent | null {
  const list = Object.entries(j).filter(([, v]) => obj(v) && v.role && v.goal); if (!list.length) return null;
  return make('crewai', { name: list.length === 1 ? str(list[0][1].role) || list[0][0] : '', about: list.length === 1 ? str(list[0][1].goal) : '', instructions: list.map(([, v]) => `${list.length > 1 ? `## ${str(v.role)}\n` : `You are ${str(v.role)}.\n`}Goal: ${str(v.goal)}\n${str(v.backstory)}`.trim()).join('\n\n'), notes: list.length > 1 ? [`The crew has ${list.length} agents. Here one agent does all the roles in turn`] : [] }, file);
}
/** One file. Null means that there are no words for an agent in it. */
export function readAgentFile(file: string, text: string): FoundAgent | null {
  const short = file.split('/').pop() ?? file; let f: FoundAgent | null = null; const data = /\.(json|ya?ml)$/i.test(short) ? yaml(text) : null;
  if (/\.(json|ya?ml)$/i.test(short)) {
    if (!obj(data)) return null;
    if (Array.isArray(data.nodes) && obj(data.connections)) f = n8n(data, short); else if (obj(data.app) && (data.model_config || data.workflow)) f = dify(data, short); else f = flow(data, short) ?? crew(data, short) ?? (str(data.instructions ?? data.system_prompt ?? data.prompt) ? make('instructions', { name: data.name, about: data.description, instructions: data.instructions ?? data.system_prompt ?? data.prompt, examples: Array.isArray(data.conversation_starters) ? data.conversation_starters.map(String) : [] }, short) : null);
  } else f = markdown(text, short);
  return f && f.instructions ? f : null;
}
const TEXT = /\.(md|txt|csv|json|ya?ml|tsv|xml|html?)$/i;
/** An archive: a skill with its files, or one of the files above. Texts next to it become knowledge, code is not taken. */
export function readAgentFiles(files: Map<string, string>, archive: string): FoundAgent | null {
  const names = [...files.keys()].filter((n) => !/(^|\/)(__MACOSX|\.|node_modules\/)/.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  const main = names.find((n) => /(^|\/)skill\.md$/i.test(n)) ?? names.find((n) => /(^|\/)(instructions?|agent|agents|claude|prompt|system)\.(md|txt)$/i.test(n)) ?? names.find((n) => /\.(json|ya?ml)$/i.test(n) && readAgentFile(n, files.get(n)!)) ?? names.find((n) => /\.(md|txt)$/i.test(n) && !/readme|license/i.test(n)); if (!main) return null;
  const f = readAgentFile(main, files.get(main)!); if (!f) return null; if (/skill\.md$/i.test(main) && /^skill$/i.test(f.name)) f.name = niceName(main.split('/').at(-2) ?? archive);
  const root = main.slice(0, main.lastIndexOf('/') + 1); const near = names.filter((n) => n !== main && n.startsWith(root) && !/licen[sc]e/i.test(n)); let room = 80_000; const lost: string[] = [];
  for (const n of near.filter((x) => TEXT.test(x))) { const t = files.get(n)!.trim().slice(0, 40_000); if (!t) continue; if (f.knowledge.length >= 10 || t.length > room) { lost.push(n.slice(root.length)); continue; } room -= t.length; f.knowledge.push({ name: n.slice(root.length).slice(-120), text: t }); }
  const code = near.filter((x) => !TEXT.test(x)).map((x) => x.slice(root.length)); if (code.length) f.notes.push(`We did not take code and pictures: ${listed(code)}`); if (lost.length) f.notes.push(`These files did not fit: ${listed(lost)}`); return f;
}
