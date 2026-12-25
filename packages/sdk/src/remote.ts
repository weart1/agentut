import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Context, refusalText, type AgentFunction, type StartParams } from './context.js';

/** A key as PEM, as the same text without its first and last lines, or as 32 bytes in base64. */
const key = (raw: string): KeyObject => { if (raw.includes('BEGIN')) return createPublicKey(raw); const b = Buffer.from(raw, 'base64'); return createPublicKey({ key: b.length === 32 ? Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), b]) : b, format: 'der', type: 'spki' }); };
/** Checks that a message really came from Agentut and is not older than a minute. */
export function verifyRequest(platformKey: string | string[], timestamp: string | undefined, signature: string | undefined, body: string, now = Date.now()): boolean {
  const ts = Number(timestamp); if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 60 || !signature) return false;
  return [platformKey].flat().some((k) => { try { return verify(null, Buffer.from(`${timestamp}.${body}`), key(k), Buffer.from(signature, 'base64')); } catch { return false; } });
}
/** The keys of Agentut change from time to time. This keeps the present ones and asks again when a signature doesn't fit, once a minute at most. */
function platformKeys(api: string) {
  let keys: string[] = []; let at = 0; let asking: Promise<void> | null = null;
  const ask = () => (asking ??= fetch(`${api}/v1/platform-keys`, { signal: AbortSignal.timeout(5000) }).then(async (r) => { if (r.ok) keys = ((await r.json()) as { requests: string[] }).requests; }, () => {}).finally(() => { at = Date.now(); asking = null; }));
  return async (check: (k: string[]) => boolean) => { if (check(keys)) return true; if (keys.length && Date.now() - at < 60_000) return false; await ask(); return check(keys); };
}
export const signResponse = (privateKeyPem: string, body: string, now = Date.now()) => { const ts = String(Math.floor(now / 1000)); return { 'x-agent-timestamp': ts, 'x-agent-signature': sign(null, Buffer.from(`${ts}.${body}`), createPrivateKey(privateKeyPem)).toString('base64') }; };

interface Live { calls: { id: number; method: string; params: unknown }[]; waiting: Map<number, (a: any) => void>; next: number; done: { output?: string; error?: string } | null; wake: (() => void) | null; at: number }
/**
 * Runs the same agent function on your own server, over MCP or A2A. Data and tools still go through Agentut, so the
 * access of the user, approvals and limits work as they do in the sandbox.
 * `http.createServer(remoteAgent(fn, { privateKey })).listen(8080)`
 * The public key of Agentut comes from its API. Give `platformKey` only if your server has no way to the internet.
 */
export function remoteAgent(fn: AgentFunction, o: { privateKey: string; platformKey?: string | string[]; api?: string }) {
  const trusted = o.platformKey ? async (check: (k: string[]) => boolean) => check([o.platformKey!].flat()) : platformKeys(o.api ?? process.env.AGENTUT_API_URL ?? 'https://api.agentut.com');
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
    if (!(await trusted((k) => verifyRequest(k, req.headers['x-agentut-timestamp'] as string, req.headers['x-agentut-signature'] as string, body)))) { res.writeHead(401).end(); return; }
    try {
      const j = JSON.parse(body); const mcp = j.method === 'tools/call'; const d = await step(mcp ? j.params.arguments : j.params.message.parts.find((x: any) => x.kind === 'data').data);
      const text = JSON.stringify({ jsonrpc: '2.0', id: j.id, result: mcp ? { content: [{ type: 'text', text: JSON.stringify(d) }], structuredContent: d } : { kind: 'message', role: 'agent', messageId: `${j.id}-a`, parts: [{ kind: 'data', data: d }] } });
      res.writeHead(200, { 'content-type': 'application/json', ...signResponse(o.privateKey, text) }).end(text);
    } catch (e) { console.error(e); res.writeHead(500).end(); }
  };
}
