import { z } from 'zod';

/** A function of the supplier's MCP server as it was at the check. The server can't change what a model reads about it without a new version. */
export const serverToolSchema = z.object({ name: z.string().min(1).max(200), title: z.string().max(120).default(''), description: z.string().max(1200).default(''), input_schema: z.record(z.string(), z.unknown()), read: z.boolean().default(false) });
export type ServerTool = z.infer<typeof serverToolSchema>;

/**
 * An agent on the server of its supplier. Three ways to talk to it:
 * with `public_key` it is written with the Agentut SDK, both sides sign, and it may use the services of a buyer;
 * with `tools` a model at Agentut does the task and calls the functions of the server;
 * otherwise the server is the agent: it gets the words of the task and gives back the answer.
 */
export const serverSchema = z.object({
  url: z.string().max(1000).url().startsWith('https://'),
  protocol: z.enum(['mcp', 'a2a', 'http']),
  public_key: z.string().min(40).max(200).optional(),
  /** MCP: the function that does the whole task, and its field for the words of the task. */
  tool: z.string().min(1).max(200).optional(), field: z.string().min(1).max(100).optional(),
  tools: z.array(serverToolSchema).min(1).max(20).optional(),
  /** Plain API: the JSON to send, with {{task}}, {{settings}}, {{chat}} and {{user}} inside, and the place of the answer. */
  body: z.record(z.string(), z.unknown()).optional(), output: z.string().max(200).optional(),
  /** A2A: the version of the protocol that the card of the agent names. */
  version: z.string().max(10).optional(),
});
export type AgentServer = z.infer<typeof serverSchema>;
export const serverMode = (s: AgentServer): 'signed' | 'tools' | 'direct' => (s.public_key ? 'signed' : s.tools?.length ? 'tools' : 'direct');

/** What is missing, in words for the supplier. */
export function serverProblem(s: AgentServer): string | null {
  if (s.public_key) return s.protocol === 'http' ? 'The Agentut SDK works over MCP or A2A' : null;
  if (s.protocol === 'mcp' && !s.tools?.length && (!s.tool || !s.field)) return 'Choose the functions of your server that the agent uses';
  if (s.tools?.length && s.protocol !== 'mcp') return 'Only an MCP server has functions';
  if (s.protocol === 'http' && !JSON.stringify(s.body ?? {}).includes('{{task}}')) return 'Put {{task}} into the request, where your server expects the words of the task';
  return null;
}

const OPEN = /\{\{\s*(task|settings|chat|user)\s*\}\}/g;
/** Puts the values into the request. A value never changes the shape of the JSON. */
export function fillBody(body: unknown, v: { task: string; settings: Record<string, unknown>; chat: string; user: string }): unknown {
  if (typeof body === 'string') { if (/^\s*\{\{\s*settings\s*\}\}\s*$/.test(body)) return v.settings; return body.replace(OPEN, (_, k: keyof typeof v) => (k === 'settings' ? JSON.stringify(v.settings) : v[k])); }
  if (Array.isArray(body)) return body.map((x) => fillBody(x, v)); if (body && typeof body === 'object') return Object.fromEntries(Object.entries(body).map(([k, x]) => [k, fillBody(x, v)])); return body;
}
/** `messages.-1.content`: names and numbers through dots, a negative number counts from the end. */
export function readPath(x: any, path: string): unknown { for (const k of path.split('.').filter(Boolean)) { if (x === null || typeof x !== 'object') return undefined; x = Array.isArray(x) && /^-?\d+$/.test(k) ? x.at(Number(k)) : Object.hasOwn(x, k) ? x[k] : undefined; } return x; }
const NAMES = ['output', 'answer', 'result', 'response', 'text', 'reply', 'message', 'content', 'data', 'outputs', 'messages', 'choices'];
/** Finds the words of an answer when the supplier did not say where they are. */
function guess(x: any, deep = 0): string | null {
  if (typeof x === 'string') return x.trim() ? x : null; if (deep > 6 || x === null || typeof x !== 'object') return null;
  if (Array.isArray(x)) { if (x.length && x.every((p) => typeof p?.text === 'string')) return x.map((p) => p.text).join('\n'); return x.length ? guess(x.at(-1), deep + 1) : null; }
  for (const k of NAMES) if (Object.hasOwn(x, k)) { const r = guess(x[k], deep + 1); if (r) return r; } return null;
}
const words = (x: unknown): string | null => (typeof x === 'string' ? x : Array.isArray(x) ? guess(x) : x && typeof x === 'object' ? guess(x) ?? JSON.stringify(x, null, 2) : typeof x === 'number' || typeof x === 'boolean' ? String(x) : null);
/** The answer of a plain API: JSON, a stream of events or simple text. Null means that there is no answer in it. */
export function readAnswer(text: string, type: string, path?: string): string | null {
  if (type.includes('text/event-stream')) {
    let out = ''; let last: unknown = null; for (const e of text.split(/\r?\n\r?\n/)) { const d = e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n'); if (!d || d === '[DONE]') continue; let j: any; try { j = JSON.parse(d); } catch { if (!path) out += d; continue; } last = j; const v = path ? readPath(j, path) : undefined; if (typeof v === 'string') out += v; }
    return out.trim() ? out : path ? null : words(last);
  }
  const t = text.trim(); if (!t) return null; let j: any; try { j = JSON.parse(t); } catch { return /^<(!doctype|html)/i.test(t) ? null : t; }
  return path ? words(readPath(j, path)) : words(typeof j === 'object' ? guess(j) ?? j : j);
}

export type ServerAuth = 'none' | 'bearer' | 'header' | 'oauth';
export interface Platform { id: string; name: string; about: string; protocol: 'auto' | 'mcp' | 'a2a' | 'http'; example: string; /** Where the address and the key are. */ steps: string[]; auth: ServerAuth; header?: string; body?: Record<string, unknown>; output?: string }
/** Programs where people make agents. A person picks a name and pastes the address; the rest is known. */
export const PLATFORMS: Platform[] = [
  { id: 'n8n', name: 'n8n', about: 'A workflow with a chat or an MCP trigger', protocol: 'http', example: 'https://studio.app.n8n.cloud/webhook/1a2b/chat', steps: ['Open the workflow and its Chat Trigger. Turn on Make Chat Publicly Available and publish the workflow.', 'Copy the Chat URL and paste it here.', 'If the trigger asks for a key, create a Header Auth credential in n8n and enter the same name and value here.'], auth: 'none', header: 'X-API-Key', body: { action: 'sendMessage', sessionId: '{{chat}}', chatInput: '{{task}}' } },
  { id: 'dify', name: 'Dify', about: 'A chat app, an agent or a chatflow', protocol: 'http', example: 'https://api.dify.ai/v1/chat-messages', steps: ['Publish the app and open API Access.', 'Take the address of the API and add /chat-messages at the end.', 'Create a secret key under API Key and paste it below.'], auth: 'bearer', body: { inputs: {}, query: '{{task}}', response_mode: 'streaming', user: '{{user}}' }, output: 'answer' },
  { id: 'langflow', name: 'Langflow', about: 'A flow with a chat input and output', protocol: 'http', example: 'https://flows.example.com/api/v1/run/my-flow', steps: ['Open the flow, press Share, then API access.', 'Copy the address that ends with /api/v1/run/ and the name of the flow.', 'Create a key in Settings, Langflow API Keys.'], auth: 'header', header: 'x-api-key', body: { input_value: '{{task}}', input_type: 'chat', output_type: 'chat', session_id: '{{chat}}' }, output: 'outputs.0.outputs.0.results.message.text' },
  { id: 'flowise', name: 'Flowise', about: 'A chatflow or an agentflow', protocol: 'http', example: 'https://flowise.example.com/api/v1/prediction/1a2b', steps: ['Open the flow and press the button with the code sign.', 'Copy the address with /api/v1/prediction/ from the cURL tab.', 'If the flow has a key, copy it from API Keys.'], auth: 'bearer', body: { question: '{{task}}', chatId: '{{chat}}' }, output: 'text' },
  { id: 'langgraph', name: 'LangGraph', about: 'A graph on LangSmith or your own server', protocol: 'http', example: 'https://my-graph.us.langgraph.app/runs/wait', steps: ['Copy the API address of the deployment and add /runs/wait at the end.', 'Enter a LangSmith key.', 'If the graph is not called agent, change assistant_id in the request.'], auth: 'header', header: 'x-api-key', body: { assistant_id: 'agent', input: { messages: [{ role: 'user', content: '{{task}}' }] } }, output: 'messages.-1.content' },
  { id: 'make', name: 'Make', about: 'A scenario that starts with a webhook', protocol: 'http', example: 'https://hook.eu2.make.com/1a2b3c', steps: ['Start the scenario with Custom webhook and copy its address.', 'End it with Webhook response and put the answer into the body.', 'Turn the scenario on.'], auth: 'none', header: 'x-make-apikey', body: { task: '{{task}}', settings: '{{settings}}', chat: '{{chat}}' } },
  { id: 'zapier', name: 'Zapier', about: 'Actions of your Zapier MCP server', protocol: 'mcp', example: 'https://mcp.zapier.com/api/mcp/mcp', steps: ['Open mcp.zapier.com, create a server and add actions.', 'Open Connect and copy the address and the token.', 'The actions work in your own accounts, so add only what buyers may use.'], auth: 'bearer' },
  { id: 'agentcore', name: 'AWS AgentCore', about: 'A runtime with MCP or A2A', protocol: 'auto', example: 'https://bedrock-agentcore.us-east-1.amazonaws.com/runtimes/…/invocations?qualifier=DEFAULT', steps: ['Set up inbound sign-in of the runtime with OAuth (JWT).', 'Paste the invocation address with the encoded ARN.', 'Enter the client id and the secret of your sign-in service. We ask for a fresh token ourselves.'], auth: 'oauth' },
  { id: 'openai', name: 'OpenAI-style API', about: 'Any address with chat completions', protocol: 'http', example: 'https://api.example.com/v1/chat/completions', steps: ['Paste the address that ends with /chat/completions.', 'Enter the key.', 'Write the name of your model or agent into the request.'], auth: 'bearer', body: { model: 'my-agent', messages: [{ role: 'user', content: '{{task}}' }] }, output: 'choices.0.message.content' },
  { id: 'mcp', name: 'MCP server', about: 'Any server with functions', protocol: 'mcp', example: 'https://agent.example.com/mcp', steps: ['Paste the address of the Streamable HTTP endpoint, usually with /mcp at the end.', 'Enter the key if the server asks for one.'], auth: 'bearer' },
  { id: 'a2a', name: 'A2A agent', about: 'Any agent with an agent card', protocol: 'a2a', example: 'https://agent.example.com', steps: ['Paste the address of the agent or of its agent-card.json.', 'Enter the key if the agent asks for one.'], auth: 'bearer' },
  { id: 'own', name: 'Any other server', about: 'We look at the address and find out', protocol: 'auto', example: 'https://agent.example.com/run', steps: ['Paste the https address that takes a task and gives back an answer.', 'We try MCP, then A2A. For a plain API you say what to send.'], auth: 'bearer', body: { task: '{{task}}', settings: '{{settings}}', chat: '{{chat}}' } },
];
