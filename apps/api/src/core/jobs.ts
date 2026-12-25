import { hostname } from 'node:os';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Bus } from './bus.js';
import { Clock } from './clock.js';
import { config } from './config.js';
import { Db, type Tx } from './db.js';
import { measure, traced } from './telemetry.js';

type Handler = (payload: any, attempt: number) => Promise<void>;
export interface JobOptions { runAt?: Date; /** Goes before the jobs that came up to this many seconds earlier. */ ahead?: number; dedupe?: string; max?: number; tx?: Tx; /** The company whose own machines have to do it, if it has any. */ org?: string | null }

/**
 * Durable work queue in PostgreSQL. A job is committed together with the change that caused it,
 * so a crash never loses a payment, a schedule or an approval. See docs/adr/0002.
 */
@Injectable()
export class Jobs implements OnModuleDestroy {
  private readonly handlers = new Map<string, Handler>();
  private readonly recurring = new Map<string, number>();
  private readonly stops: (() => void)[] = []; private readonly ends: (() => void)[] = []; private stopped = false; private active = 0;
  constructor(private readonly db: Db, private readonly bus: Bus, private readonly clock: Clock) {}

  handle(kind: string, fn: Handler) { if (this.handlers.has(kind)) throw new Error(`Two handlers for ${kind}`); this.handlers.set(kind, fn); }
  every(kind: string, seconds: number, fn: () => Promise<unknown>) { this.recurring.set(kind, seconds); this.handle(kind, async () => { await fn(); }); }

  async add(kind: string, payload: Record<string, unknown> = {}, o: JobOptions = {}) {
    const t = o.tx ?? this.db.s;
    await t.q('insert into jobs (kind, payload, run_at, dedupe_key, max_attempts, pool) values ($1, $2, coalesce($3, app_now() - make_interval(secs => $7)), $4, $5, (select dedicated_env->>\'pool\' from orgs where id = $6)) on conflict do nothing', [kind, JSON.stringify(payload), o.runAt ?? null, o.dedupe ?? null, o.max ?? 5, o.org ?? null, o.ahead ?? 0]);
    const wake = () => this.bus.publish('jobs.wake').catch(() => {});
    if (!o.runAt) { if (o.tx) o.tx.onCommit(wake); else void wake(); }
  }
  private async claim(kinds?: string[], pool = config.WORKER_POOL) {
    // A worker that died keeps its lock for five minutes at most.
    return this.db.s.one<{ id: number; kind: string; payload: any; attempts: number; max_attempts: number }>(
      `update jobs set locked_at = app_now(), attempts = attempts + 1 where id = (
         select id from jobs where done_at is null and failed_at is null and run_at <= app_now() and (locked_at is null or locked_at < app_now() - interval '5 minutes') and ($1::text[] is null or kind = any($1)) and ($2 = '*' or coalesce(pool, 'common') = $2)
         order by run_at, id limit 1 for no key update skip locked) returning id, kind, payload, attempts, max_attempts`, [kinds ?? null, pool]);
  }
  private async runOne(kinds?: string[], pool?: string): Promise<boolean> {
    const j = await this.claim(kinds, pool);
    if (!j) return false;
    const h = this.handlers.get(j.kind); const from = Date.now();
    try {
      if (!h) throw new Error(`No handler for ${j.kind}`);
      await traced(`job ${j.kind}`, { attempt: j.attempts }, () => h(j.payload, j.attempts)); measure.job(j.kind, 'ok', Date.now() - from);
      await this.db.s.q('update jobs set done_at = app_now(), locked_at = null, last_error = null where id = $1', [j.id]);
      const again = this.recurring.get(j.kind);
      if (again) await this.add(j.kind, {}, { runAt: this.clock.in(again * 1000), dedupe: 'recurring' });
    } catch (e) {
      const msg = String((e as Error).message).slice(0, 500);
      if (process.env.JOB_DEBUG) console.error('job', j.kind, e);
      measure.job(j.kind, j.attempts >= j.max_attempts ? 'failed' : 'retry', Date.now() - from);
      if (j.attempts >= j.max_attempts) {
        await this.db.s.q('update jobs set failed_at = app_now(), last_error = $2 where id = $1', [j.id, msg]);
        await this.db.s.q("insert into security_events (kind, severity, details, action_taken) values ('job_failed', 'high', $1, 'on-call notified')", [JSON.stringify({ job: j.kind, id: j.id, error: msg })]);
        const a = this.recurring.get(j.kind); if (a) await this.add(j.kind, {}, { runAt: this.clock.in(a * 1000), dedupe: 'recurring' });
      } else await this.db.s.q('update jobs set locked_at = null, last_error = $2, run_at = app_now() + make_interval(secs => $3) where id = $1', [j.id, msg, Math.min(3600, 5 * 4 ** (j.attempts - 1))]);
    }
    return true;
  }
  /** Runs everything that is due. Tests and scripts use it instead of the loop. */
  async drain(max = 500, kinds?: string[], pool?: string): Promise<number> { let n = 0; while (n < max && await this.runOne(kinds, pool)) n++; return n; }
  async runNow(kind: string, payload: any = {}) { await this.handlers.get(kind)!(payload, 1); }

  start(workers: number) {
    if (!config.WORKER_POOL.startsWith('org:')) for (const k of this.recurring.keys()) void this.add(k, {}, { dedupe: 'recurring' });
    void this.beat(); const t = setInterval(() => void this.beat(), 30_000); this.ends.push(() => clearInterval(t));
    for (let i = 0; i < workers; i++) void this.loop();
  }
  /** A company gets its tasks to its own machines only after they have shown themselves here. */
  private beat() { return this.db.s.q('insert into worker_beats (host, pool, at) values ($1, $2, app_now()) on conflict (host) do update set pool = excluded.pool, at = excluded.at', [`${hostname()}:${process.pid}`, config.WORKER_POOL]).catch(() => {}); }
  async alive(pool: string) { return !!(await this.db.s.one("select 1 from worker_beats where pool in ($1, '*') and at > app_now() - interval '2 minutes'", [pool])); }
  private async loop() {
    while (!this.stopped) {
      let busy = false; this.active++;
      try { busy = await this.runOne(); } catch (e) { console.error('worker error', (e as Error).message); await new Promise((r) => setTimeout(r, 1000)); } finally { this.active--; }
      if (!busy && !this.stopped) await new Promise<void>((r) => {
        const off = this.bus.on('jobs.wake', () => done()); const t = setTimeout(() => done(), 1000);
        const done = () => { off(); clearTimeout(t); r(); };
        this.stops.push(done); if (this.stops.length > 100) this.stops.splice(0, 50);
      });
    }
  }
  async onModuleDestroy() { this.stopped = true; this.ends.forEach((s) => s()); this.stops.forEach((s) => s()); for (let i = 0; i < config.DRAIN_SECONDS * 10 && this.active; i++) await new Promise((r) => setTimeout(r, 100)); }
}
