import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { config } from './config.js';
import type { Ctx } from './context.js';

pg.types.setTypeParser(20, (v) => { const n = Number(v); return Number.isSafeInteger(n) ? n : v; }); // bigint
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric

const ident = (s: string): string => { if (!/^[a-z_][a-z0-9_.]*$/.test(s)) throw new Error(`Bad identifier ${s}`); return s.split('.').map((x) => `"${x}"`).join('.'); };
const val = (v: unknown): unknown => (v !== null && typeof v === 'object' && !(v instanceof Date) && !Buffer.isBuffer(v) && !Array.isArray(v) ? JSON.stringify(v) : v);

/** A thin wrapper: queries are always parameterised, helpers only accept identifiers from code. */
export class Tx {
  private after: (() => void | Promise<void>)[] = [];
  private last: Promise<unknown> = Promise.resolve();
  constructor(private readonly client: pg.PoolClient | pg.Pool) {}
  /** One connection does one query at a time, so parts of a transaction started together wait for each other. */
  private send(sql: string, params: unknown[]): Promise<pg.QueryResult> {
    if (this.client instanceof pg.Pool) return this.client.query(sql, params as any[]);
    const next = this.last.then(() => this.client.query(sql, params as any[])); this.last = next.catch(() => {}); return next;
  }
  async q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> { return (await this.send(sql, params)).rows as T[]; }
  async one<T = any>(sql: string, params: unknown[] = []): Promise<T | null> { return (await this.q<T>(sql, params))[0] ?? null; }
  async exec(sql: string, params: unknown[] = []): Promise<number> { return (await this.send(sql, params)).rowCount ?? 0; }
  async insert<T = any>(table: string, row: Record<string, unknown>, suffix = 'returning *'): Promise<T> {
    const keys = Object.keys(row).filter((k) => row[k] !== undefined);
    const sql = `insert into ${ident(table)} (${keys.map(ident).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) ${suffix}`;
    return (await this.q<T>(sql, keys.map((k) => val(row[k]))))[0];
  }
  async update<T = any>(table: string, id: string | Record<string, unknown>, row: Record<string, unknown>): Promise<T | null> {
    const keys = Object.keys(row).filter((k) => row[k] !== undefined);
    const where = typeof id === 'string' ? { id } : id;
    const wk = Object.keys(where);
    if (!keys.length) return this.one<T>(`select * from ${ident(table)} where ${wk.map((k, i) => `${ident(k)} = $${i + 1}`).join(' and ')}`, wk.map((k) => where[k]));
    const sql = `update ${ident(table)} set ${keys.map((k, i) => `${ident(k)} = $${i + 1}`).join(', ')} where ${wk.map((k, i) => `${ident(k)} = $${keys.length + i + 1}`).join(' and ')} returning *`;
    return this.one<T>(sql, [...keys.map((k) => val(row[k])), ...wk.map((k) => where[k])]);
  }
  /** Runs only when the transaction has committed: job wake-ups, pushes, live events. */
  onCommit(fn: () => void | Promise<void>) { this.after.push(fn); }
  async flush() { for (const f of this.after.splice(0)) { try { await f(); } catch (e) { console.error('after-commit hook failed', (e as Error).message); } } }
}

@Injectable()
export class Db implements OnModuleDestroy {
  readonly app = new pg.Pool({ connectionString: config.DATABASE_URL, max: 20 });
  readonly svc = new pg.Pool({ connectionString: config.DATABASE_SERVICE_URL, max: 20 });
  /** Autocommit queries with the service role; for reads and single statements. */
  readonly s = new Tx(this.svc);
  constructor() { for (const p of [this.app, this.svc]) p.on('error', (e) => console.error('database connection lost', e.message)); }

  private async run<T>(pool: pg.Pool, prep: ((c: pg.PoolClient) => Promise<unknown>) | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    const tx = new Tx(c);
    let out: T;
    try {
      await c.query('begin');
      if (prep) await prep(c);
      out = await fn(tx);
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally { c.release(); }
    await tx.flush();
    return out;
  }
  /** Row-level security applies: only rows of this person, their companies and suppliers exist here. */
  tenant<T>(ctx: Pick<Ctx, 'userId' | 'orgs' | 'suppliers'>, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.run(this.app, (c) => c.query("select set_config('app.user_id', $1, true), set_config('app.org_ids', $2, true), set_config('app.supplier_ids', $3, true)", [ctx.userId ?? '', ctx.orgs.map((o) => o.id).join(','), ctx.suppliers.map((s) => s.id).join(',')]), fn);
  }
  /** Public reads: no tenant is set, so private rows are invisible. */
  anon<T>(fn: (tx: Tx) => Promise<T>): Promise<T> { return this.tenant({ userId: null, orgs: [], suppliers: [] } as any, fn); }
  /** Trusted server work after an explicit permission check: payments, runs, moderation. */
  service<T>(fn: (tx: Tx) => Promise<T>): Promise<T> { return this.run(this.svc, null, fn); }
  async onModuleDestroy() { await Promise.all([this.app.end(), this.svc.end()]); }
}
