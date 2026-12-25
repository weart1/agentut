import type { Store } from './store';
import { Fail } from './client';

const DAY = 86_400_000;
export interface Waiting { key: string; kind: 'task' | 'message'; title: string; about: string; path: string; body: unknown; at: number; agreed?: boolean; error?: string }
/** Approvals, payments and access never wait in a queue: the person must see what is true at the moment of the decision. */
const ALLOWED = [/^\/v1\/runs$/, /^\/v1\/conversations\/[\w-]+\/messages$/];
export const mayWait = (path: string) => ALLOWED.some((r) => r.test(path));
export const needsConsent = (w: Waiting, now: number) => !w.agreed && now - w.at > DAY;

/** Tasks written without a connection (P-08). A task keeps its key, so a repeat after a lost answer is still one task. */
export class Queue {
  private items: Waiting[] | null = null; private busy: Promise<number> | null = null; private readonly on = new Set<() => void>();
  constructor(private readonly store: Store, private readonly send: (w: Waiting) => Promise<unknown>, private readonly now: () => number = Date.now) {}
  subscribe = (fn: () => void) => { this.on.add(fn); return () => void this.on.delete(fn); };
  async list() { return (this.items ??= (await this.store.get<Waiting[]>('queue'))?.value ?? []); }
  snapshot = () => this.items ?? NONE;
  private async save(items: Waiting[]) { this.items = items; await this.store.set('queue', items); this.on.forEach((f) => f()); }
  async add(w: Omit<Waiting, 'at'>) { if (!mayWait(w.path)) throw new Fail(0, 'offline', 'This needs a connection. Approvals, payments and access can’t wait in the queue'); const all = await this.list(); if (all.some((x) => x.key === w.key)) return; await this.save([...all, { ...w, at: this.now() }]); }
  async remove(key: string) { await this.save((await this.list()).filter((x) => x.key !== key)); }
  /** Tasks older than a day go only after the person agrees again. */
  async agree(key: string) { await this.save((await this.list()).map((x) => (x.key === key ? { ...x, agreed: true, error: undefined } : x))); return this.flush(); }
  /** Sends what may go now, in the order it was written. Returns how many were sent. */
  flush(): Promise<number> {
    return (this.busy ??= (async () => {
      let sent = 0;
      for (const w of [...(await this.list())]) {
        if (needsConsent(w, this.now()) || w.error) continue;
        try { await this.send(w); await this.remove(w.key); sent++; } catch (e) {
          if (!(e instanceof Fail) || e.offline || e.status >= 500 || e.status === 429) break; // still no connection, the order stays
          await this.save((await this.list()).map((x) => (x.key === w.key ? { ...x, error: e.message } : x)));
        }
      }
      return sent;
    })().finally(() => { this.busy = null; }));
  }
  forget() { this.items = []; this.on.forEach((f) => f()); }
}
const NONE: Waiting[] = [];
