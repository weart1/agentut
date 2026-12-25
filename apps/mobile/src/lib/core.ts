import { mutate } from 'swr';
import { Client, Fail, type Tokens, type TokenStore } from './client';
import * as device from './device';
import { Queue } from './queue';
import { Store } from './store';

/** The one place where the parts of the app meet: the client, the encrypted store and the queue. */
let kept: Tokens | null | undefined; // read from the key store once, not before every call
export const tokens: TokenStore = {
  read: async () => { if (kept === undefined) { const v = await device.secrets.get('tokens'); try { kept = v ? (JSON.parse(v) as Tokens) : null; } catch { kept = null; } } return kept; },
  write: async (t) => { kept = t; if (t) await device.secrets.set('tokens', JSON.stringify(t)); else await device.secrets.remove('tokens'); },
};
export const store = new Store(device.secrets, device.files, device.random);
export let client: Client;
export const queue = new Queue(store, (w) => client.post(w.path, w.body, { key: w.key }));

// ---- connection ----
export interface Net { online: boolean; /** When the oldest shown result was saved. */ at: number | null }
let net: Net = { online: true, at: null }; const watchers = new Set<() => void>();
export const netNow = () => net; export const onNet = (f: () => void) => { watchers.add(f); return () => void watchers.delete(f); };
function setNet(online: boolean, at: number | null = null) { const next = online ? { online, at: null } : { online, at: at === null ? net.at : net.at === null ? at : Math.min(net.at, at) }; if (next.online === net.online && next.at === net.at) return; const back = !net.online && online; net = next; watchers.forEach((f) => f()); if (back) void queue.flush().then(() => mutate(() => true)); }

/** Results that stay on the phone for a trip without a connection. Money, security and catalog pages are not kept. */
const KEEP = [/^\/v1\/me$/, /^\/v1\/installations(\/[\w-]+)?$/, /^\/v1\/runs(\?.*|\/[\w-]+)?$/, /^\/v1\/approvals/, /^\/v1\/conversations/, /^\/v1\/access$/];
export const savedCopy = <T = any>(path: string) => store.get<T>(nameOf(path));
const nameOf = (p: string) => p.replace(/^\/v1\//, '').replace(/[^\w-]/g, '_').slice(0, 120);
export async function load<T = any>(path: string): Promise<T> {
  const keep = KEEP.some((r) => r.test(path));
  try { const v = await client.get<T>(path); setNet(true); if (keep && (await tokens.read())) void store.set(nameOf(path), v).catch(() => {}); return v; } catch (e) {
    if (e instanceof Fail && e.offline) { const s = keep ? await store.get<T>(nameOf(path)) : null; setNet(false, s?.at ?? null); if (s) return s.value; } else if (e instanceof Fail) setNet(true);
    throw e;
  }
}
/** Is the platform there. Used by the button "Try again". */
export async function check() { try { await client.get('/v1/status'); setNet(true); return true; } catch (e) { const off = e instanceof Fail && e.offline; setNet(!off); return !off; } }

/** Sends a task or a message, and without a connection keeps it in the queue. Nothing else may wait. */
export async function sendOrWait<T = any>(kind: 'task' | 'message', path: string, body: unknown, title: string, about: string): Promise<{ sent: T | null }> {
  const key = device.newKey();
  try { return { sent: await client.post<T>(path, body, { key }) }; } catch (e) { if (!(e instanceof Fail) || !e.offline) throw e; setNet(false); await queue.add({ key, kind, path, body, title, about }); return { sent: null }; }
}

let asked: (() => Promise<boolean>) | null = null; export const setConfirm = (f: typeof asked) => { asked = f; };
let ended: (() => void) | null = null; export const setEnded = (f: typeof ended) => { ended = f; };
/** Everything of the person leaves the phone: tokens, keys, saved results, the queue, temporary files (APP-4). */
export async function forget() { await tokens.write(null); await device.deviceKey.remove(); await store.wipe(); queue.forget(); device.clearTemporary(); client.supplier = null; await mutate(() => true, undefined, { revalidate: false }); }
let started: Promise<void> | null = null;
export const boot = () => (started ??= (async () => { await device.firstStart(); client = new Client({ base: device.API, device: await device.deviceInfo(), tokens, newKey: device.newKey, confirm: () => asked?.() ?? Promise.resolve(false), onEnd: async () => { await forget(); ended?.(); } }); await queue.list(); })());
