import { Injectable } from '@nestjs/common';
import type { Ctx } from './context.js';
import { measure } from './telemetry.js';
import { Db, type Tx } from './db.js';

export interface AuditEntry { action: string; object?: [string, string]; org?: string | null; supplier?: string | null; result?: string; reason?: string; caseId?: string; before?: unknown; after?: unknown }
@Injectable()
export class Audit {
  constructor(private readonly db: Db) {}
  async log(actor: Ctx | 'system' | { agent: string }, e: AuditEntry, tx?: Tx) {
    const t = tx ?? this.db.s;
    const [type, id, ip] = actor === 'system' ? ['system', null, null] : 'agent' in actor ? ['agent', actor.agent, null] : [actor.audience === 'staff' ? 'staff' : 'user', actor.userId, actor.ip];
    await t.insert('audit_log', { actor_type: type, actor_id: id, ip, action: e.action, object_type: e.object?.[0], object_id: e.object?.[1], org_id: e.org ?? undefined, supplier_id: e.supplier ?? undefined, result: e.result ?? 'ok', reason: e.reason, case_id: e.caseId, before: e.before === undefined ? undefined : JSON.stringify(e.before), after: e.after === undefined ? undefined : JSON.stringify(e.after) }, '');
  }
  /** Numbers of these events are also a measurement, but alarms look at the table: a counter forgets the first case after a restart. */
  async security(kind: string, severity: 'low' | 'medium' | 'high' | 'critical', p: { user?: string | null; agent?: string | null; version?: string | null; run?: string | null; details?: Record<string, unknown>; action?: string }, tx?: Tx) {
    await (tx ?? this.db.s).insert('security_events', { kind, severity, user_id: p.user ?? undefined, agent_id: p.agent ?? undefined, version_id: p.version ?? undefined, run_id: p.run ?? undefined, details: p.details ?? {}, action_taken: p.action }, ''); measure.security(kind, severity);
  }
  /**
   * Copies new rows to a bucket of another account, where even an administrator of the platform can't change them.
   * The hashes of the chain go along, so a later change of the database is visible against the copy.
   */
  async copy(put: (key: string, body: Buffer) => Promise<void>): Promise<number> {
    let n = 0;
    for (const source of ['audit_log', 'security_events'] as const) n += await this.db.service(async (t) => {
      const { last_id } = (await t.one('select last_id from audit_copies where source = $1 for no key update', [source]))!;
      const rows = await t.q(`select * from ${source} where id > $1 and at < app_now() - interval '10 seconds' order by id limit 5000`, [last_id]); if (!rows.length) return 0;
      const last = rows.at(-1)!.id; const day = new Date(rows[0].at).toISOString().slice(0, 10); await put(`${source}/${day}/${String(rows[0].id).padStart(14, '0')}-${String(last).padStart(14, '0')}.ndjson`, Buffer.from(rows.map((r) => `${JSON.stringify(r)}\n`).join('')));
      await t.q('update audit_copies set last_id = $2, copied_at = app_now() where source = $1', [source, last]); return rows.length;
    });
    return n;
  }
  /**
   * Removes the beginning of the journal after a year, or later when a contract of a company says so. Rows that have no copy yet stay.
   * Only the beginning may go, and the last row never does, so the chain goes on.
   */
  async trim(copied: boolean): Promise<number> {
    return this.db.service(async (t) => {
      const c = (await t.one("select last_id, trimmed_to from audit_copies where source = 'audit_log' for no key update"))!; const { years } = (await t.one("select greatest(1, coalesce(max((contract->>'journal_years')::int), 1)) as years from orgs where status <> 'closed'"))!;
      const { id } = (await t.one("select coalesce(max(id), 0) as id from audit_log where at < app_now() - make_interval(years => $1) and ($2::bigint is null or id <= $2) and id < (select max(id) from audit_log)", [years, copied ? c.last_id : null]))!; if (id <= c.trimmed_to) return 0;
      const n = await t.exec('delete from audit_log where id <= $1', [id]); await t.q("update audit_copies set trimmed_to = $1 where source = 'audit_log'", [id]); await t.q("delete from security_events where at < app_now() - make_interval(years => $1) and status <> 'open'", [years]); return n;
    });
  }
  /** Recomputes the hash chain; any edited or missing row breaks it. The first row left after a planned removal keeps the hash of the row before it. */
  async verify(): Promise<{ ok: boolean; rows: number; brokenAt: number | null }> {
    const r = await this.db.s.q<{ id: number; ok: boolean }>(`select id, hash = encode(sha256(convert_to(concat_ws('|', coalesce(lag(hash) over (order by id), case when (select trimmed_to from audit_copies where source = 'audit_log') > 0 then prev_hash end, ''), at, actor_type, actor_id, org_id, action, object_type, object_id, result, reason, before::text, after::text), 'utf8')), 'hex') as ok from audit_log order by id`);
    const b = r.find((x) => !x.ok);
    return { ok: !b, rows: r.length, brokenAt: b?.id ?? null };
  }
}
