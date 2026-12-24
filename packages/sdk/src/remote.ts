import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Context, refusalText, type AgentFunction, type StartParams } from './context.js';

const key = (raw: string): KeyObject => raw.includes('BEGIN') ? createPublicKey(raw) : createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(raw, 'base64')]), format: 'der', type: 'spki' });
/** Checks that a message really came from Agentut and is not older than a minute. */
export function verifyRequest(platformKey: string, timestamp: string | undefined, signature: string | undefined, body: string, now = Date.now()): boolean {
  const ts = Number(timestamp); if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 60 || !signature) return false;
  try { return verify(null, Buffer.from(`${timestamp}.${body}`), key(platformKey), Buffer.from(signature, 'base64')); } catch { return false; }
}
export const signResponse = (privateKeyPem: string, body: string, now = Date.now()) => { const ts = String(Math.floor(now / 1000)); return { 'x-agent-timestamp': ts, 'x-agent-signature': sign(null, Buffer.from(`${ts}.${body}`), createPrivateKey(privateKeyPem)).toString('base64') }; };

interface Live { calls: { id: number; method: string; params: unknown }[]; waiting: Map<number, (a: any) => void>; next: number; done: { output?: string; error?: string } | null; wake: (() => void) | null; at: number }
/**
 * Runs the same agent function on your own server, over MCP or A2A. Data and tools still go through Agentut, so the
 * access of the user, approvals and limits work as they do in the sandbox.
 * `http.createServer(remoteAgent(fn, { platformKey, privateKey })).listen(8080)`
 */
export function remoteAgent(fn: AgentFunction, o: { platformKey: string; privateKey: string }) {
  const live = new Map<string, Live>();
  const settle = (l: Live) => new Promise<void>((ok) => { if (l.calls.length || l.done) return ok(); l.wake = ok; });
  async function step(p: any): Promise<unknown> {
    const id = String(p?.run?.id ?? ''); for (const [k, v] of live) if (Date.now() - v.at > 10 * 60_000) live.delete(k);
    if (p?.type === 'start') {
      const l: Live = { calls: [], waiting: new Map(), next: 0, done: null, wake: null, at: Date.now() }; live.set(id, l); const wake = () => { const w = l.wake; l.wake = null; w?.(); };
      const ctx = new Context(p as StartParams, (method, params) => new Promise((ok) => { const n = ++l.next; l.waiting.set(n, ok); l.calls.push({ id: n, method, params }); setImmediate(wake); }), () => {});
      void Promise.resolve().then(() => fn(ctx)).then((x) => { l.done = { output: typeof x === 'string' ? x : JSON.stringify(x, null, 2) }; }, (e) => { const no = refusalText(e); l.done = no ? { output: no } : { error: String(e?.message ?? e) }; }).finally(wake);
      await settle(l); return answer(id, l);
    }
    const l = live.get(id); if (!l) throw new Error('This run is not here'); l.at = Date.now(); for (const r of p.results ?? []) { l.waiting.get(r.id)?.(r); l.waiting.delete(r.id); } await new Promise((ok) => setImmediate(ok)); await settle(l); return answer(id, l);
  }
  const answer = (id: string, l: Live) => { if (l.calls.length) return { calls: l.calls.splice(0, 10) }; live.delete(id); if (l.done?.error) throw new Error(l.done.error); return { output: l.done!.output }; };
  return async (req: IncomingMessage, res: ServerResponse) => {
    const parts: Buffer[] = []; let size = 0; for await (const c of req) { size += (c as Buffer).length; if (size > 5_000_000) { res.writeHead(413).end(); return; } parts.push(c as Buffer); } const body = Buffer.concat(parts).toString('utf8');
    if (!verifyRequest(o.platformKey, req.headers['x-agentut-timestamp'] as string, req.headers['x-agentut-signature'] as string, body)) { res.writeHead(401).end(); return; }
    try {
      const j = JSON.parse(body); const mcp = j.method === 'tools/call'; const d = await step(mcp ? j.params.arguments : j.params.message.parts.find((x: any) => x.kind === 'data').data);
      const text = JSON.stringify({ jsonrpc: '2.0', id: j.id, result: mcp ? { content: [{ type: 'text', text: JSON.stringify(d) }], structuredContent: d } : { kind: 'message', role: 'agent', messageId: `${j.id}-a`, parts: [{ kind: 'data', data: d }] } });
      res.writeHead(200, { 'content-type': 'application/json', ...signResponse(o.privateKey, text) }).end(text);
    } catch (e) { console.error(e); res.writeHead(500).end(); }
  };
}
