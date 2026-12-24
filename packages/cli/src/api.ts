import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const store = () => join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'agentut');
export async function saveKey(key: string, url: string) { await mkdir(store(), { recursive: true, mode: 0o700 }); const f = join(store(), 'credentials.json'); await writeFile(f, JSON.stringify({ key, url }), { mode: 0o600 }); await chmod(f, 0o600); return f; }
export async function credentials(): Promise<{ key: string; url: string }> {
  const url = process.env.AGENTUT_API_URL; const saved = await readFile(join(store(), 'credentials.json'), 'utf8').then(JSON.parse, () => null); const key = process.env.AGENTUT_API_KEY ?? saved?.key; if (!key) throw new Error('Sign in first: agentut login. Create a key in Developer settings on the site'); return { key, url: url ?? saved?.url ?? 'https://api.agentut.com' };
}
export async function api(method: string, path: string, body?: unknown): Promise<any> {
  const c = await credentials(); let r: Response; try { r = await fetch(`${c.url}${path}`, { method, headers: { authorization: `Bearer ${c.key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), 'idempotency-key': randomUUID() }, body: body === undefined ? undefined : JSON.stringify(body) }); } catch { throw new Error(`No connection to ${c.url}`); }
  const j: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${j.error?.message ?? `The server answered ${r.status}`}${j.error?.details?.missing ? `\n${j.error.details.missing.map((x: any) => `  - ${typeof x === 'string' ? x : x.text ?? x.title}`).join('\n')}` : ''}${j.error?.request_id ? ` (request ${j.error.request_id})` : ''}`); return j;
}
