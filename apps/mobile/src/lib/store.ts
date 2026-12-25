import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';

/** What the store needs from the phone: a system key store and a private folder. */
export interface Secrets { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void> }
export interface Files { read(name: string): Promise<string | null>; write(name: string, v: string): Promise<void>; remove(name: string): Promise<void>; list(): Promise<string[]> }
export const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096)); return btoa(s); };
export const unb64 = (s: string) => { const t = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; };
export const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Saved results, chats and the queue. Everything is encrypted with a key that lives only in the system key store,
 * so after sign-out nothing on the phone can be read, even if a file was left behind (APP-4).
 */
export class Store {
  private key: Promise<Uint8Array> | null = null; private readonly line = new Map<string, Promise<unknown>>();
  constructor(private readonly secrets: Secrets, private readonly files: Files, private readonly random: (n: number) => Uint8Array) {}
  private open() { return (this.key ??= (async () => { const v = await this.secrets.get('store_key'); if (v) return unb64(v); const k = this.random(32); await this.secrets.set('store_key', b64(k)); return k; })()); }
  /** Writes of one name go one after another. */
  private queue<T>(name: string, fn: () => Promise<T>): Promise<T> { const p = (this.line.get(name) ?? Promise.resolve()).catch(() => {}).then(fn); this.line.set(name, p); return p; }
  async get<T>(name: string): Promise<{ at: number; value: T } | null> {
    const raw = await this.queue(name, () => this.files.read(name)); if (!raw) return null;
    try { const b = unb64(raw); return JSON.parse(new TextDecoder().decode(xchacha20poly1305(await this.open(), b.subarray(0, 24), new TextEncoder().encode(name)).decrypt(b.subarray(24)))); } catch { return null; }
  }
  set(name: string, value: unknown, at = Date.now()) {
    return this.queue(name, async () => { const n = this.random(24); const c = xchacha20poly1305(await this.open(), n, new TextEncoder().encode(name)).encrypt(new TextEncoder().encode(JSON.stringify({ at, value }))); const b = new Uint8Array(24 + c.length); b.set(n); b.set(c, 24); await this.files.write(name, b64(b)); });
  }
  remove(name: string) { return this.queue(name, () => this.files.remove(name)); }
  /** The key goes first: from this moment the files are noise. */
  async wipe() { await this.secrets.remove('store_key'); this.key = null; for (const f of await this.files.list()) await this.queue(f, () => this.files.remove(f)); this.line.clear(); }
}
