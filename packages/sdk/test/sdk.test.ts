import { generateKeyPairSync, sign, verify, createPublicKey } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import { remoteAgent, verifyRequest } from '../src/remote.js';

async function play(code: string, answer: (m: any) => any) {
  const dir = await mkdtemp(join(tmpdir(), 'sdk-')); await writeFile(join(dir, 'a.mjs'), code.replace("'@agentut/sdk'", JSON.stringify(resolve(__dirname, '../dist/index.js'))));
  const p = spawn(process.execPath, [join(dir, 'a.mjs')]); const seen: any[] = []; p.stdin.write(`${JSON.stringify({ method: 'start', params: { task: 'Sort my mail', settings: { tone: 'short' }, run: { id: 'r1' } } })}\n`);
  for await (const l of createInterface({ input: p.stdout })) { const m = JSON.parse(l); seen.push(m); if (m.id !== undefined) p.stdin.write(`${JSON.stringify({ id: m.id, ...answer(m) })}\n`); }
  return seen;
}
describe('sandbox protocol', () => {
  it('calls tools, keeps console.log away and returns the answer', async () => {
    const seen = await play("import { agent } from '@agentut/sdk';\nagent(async (ctx) => { console.log('noise'); ctx.progress('Reading'); const [a, b] = await Promise.all([ctx.tool('mail.list', { max: 2 }), ctx.ask('Hello')]); return `${ctx.settings.tone} ${a.items.length} ${b}`; });", (m) => m.method === 'tools.call' ? { ok: true, result: { items: [1, 2] } } : { ok: true, result: { content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn' } });
    expect(seen.map((m) => m.method)).toEqual(['progress', 'tools.call', 'model.complete', 'finish']); expect(seen.at(-1).output).toBe('short 2 Hi');
  });
  it('tells a declined action from an error', async () => { const seen = await play("import { agent } from '@agentut/sdk';\nagent(async (ctx) => { try { await ctx.tool('mail.send', {}); } catch (e) { return e.declined ? 'declined' : 'other'; } });", () => ({ ok: false, error: 'The user declined this action', code: 'declined' })); expect(seen.at(-1).output).toBe('declined'); });
  it('ends the task calmly when a refusal is not handled', async () => { const seen = await play("import { agent } from '@agentut/sdk';\nagent(async (ctx) => { await ctx.tool('mail.send', {}); return 'sent'; });", () => ({ ok: false, error: 'The user declined this action', code: 'declined' })); expect(seen.at(-1)).toEqual({ method: 'finish', output: 'I stopped here. The user declined this action.' }); });
  it('reports a failure', async () => { const seen = await play("import { agent } from '@agentut/sdk';\nagent(() => { throw new Error('No column price'); });", () => ({})); expect(seen.at(-1)).toEqual({ method: 'fail', message: 'No column price' }); });
});
describe('remote agent', () => {
  const platform = generateKeyPairSync('ed25519'); const own = generateKeyPairSync('ed25519'); const pem = (k: any) => k.export({ type: 'spki', format: 'pem' }) as string; const headers = (body: string, ts = Math.floor(Date.now() / 1000)) => ({ 'x-agentut-timestamp': String(ts), 'x-agentut-signature': sign(null, Buffer.from(`${ts}.${body}`), platform.privateKey).toString('base64') });
  it('works in turns over MCP and signs every answer', async () => {
    const s = createServer(remoteAgent(async (ctx) => `${(await ctx.tool('mail.list')).n} messages`, { platformKey: pem(platform.publicKey), privateKey: own.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string })); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const send = async (args: any) => { const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agentut.run', arguments: args } }); const r = await fetch(url, { method: 'POST', body, headers: headers(body) }); const text = await r.text(); expect(verify(null, Buffer.from(`${r.headers.get('x-agent-timestamp')}.${text}`), createPublicKey(pem(own.publicKey)), Buffer.from(r.headers.get('x-agent-signature')!, 'base64'))).toBe(true); return JSON.parse(text).result.structuredContent; };
    expect(await send({ type: 'start', task: 'x', run: { id: 'r' } })).toEqual({ calls: [{ id: 1, method: 'tools.call', params: { name: 'mail.list', params: {} } }] }); expect(await send({ type: 'results', run: { id: 'r' }, results: [{ id: 1, ok: true, result: { n: 3 } }] })).toEqual({ output: '3 messages' });
    expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(401); s.close();
  });
  it('takes the keys of the platform from its API and notices a new one', async () => {
    const next = generateKeyPairSync('ed25519'); const der = (k: any) => k.export({ type: 'spki', format: 'der' }).toString('base64'); let keys = [der(platform.publicKey)]; let asked = 0; const api = createServer((_q, r) => { asked++; r.end(JSON.stringify({ requests: keys })); }); await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok));
    const s = createServer(remoteAgent(async () => 'done', { api: `http://127.0.0.1:${(api.address() as AddressInfo).port}`, privateKey: own.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string })); await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agentut.run', arguments: { type: 'start', task: 'x', run: { id: 'r' } } } }); const send = async (h: any) => (await fetch(url, { method: 'POST', body, headers: h })).status; expect(await send(headers(body))).toBe(200); expect(await send(headers(body))).toBe(200); expect(asked).toBe(1);
    const ts = Math.floor(Date.now() / 1000); const fresh = { 'x-agentut-timestamp': String(ts), 'x-agentut-signature': sign(null, Buffer.from(`${ts}.${body}`), next.privateKey).toString('base64') }; expect(await send(fresh)).toBe(401); expect(asked).toBe(1); keys = [der(next.publicKey), ...keys]; const now = Date.now; Date.now = () => now() + 61_000; try { const t2 = Math.floor(Date.now() / 1000); expect(await send({ 'x-agentut-timestamp': String(t2), 'x-agentut-signature': sign(null, Buffer.from(`${t2}.${body}`), next.privateKey).toString('base64') })).toBe(200); expect(asked).toBe(2); } finally { Date.now = now; } api.close(); s.close();
  });
  it('refuses an old or changed message', () => { const h = headers('a'); const k = pem(platform.publicKey); expect(verifyRequest(k, h['x-agentut-timestamp'], h['x-agentut-signature'], 'a')).toBe(true); expect(verifyRequest(k, h['x-agentut-timestamp'], h['x-agentut-signature'], 'b')).toBe(false); expect(verifyRequest(k, h['x-agentut-timestamp'], h['x-agentut-signature'], 'a', Date.now() + 120_000)).toBe(false); });
});
