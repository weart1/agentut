import { Injectable } from '@nestjs/common';
import type { Ctx } from './context.js';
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
  async security(kind: string, severity: 'low' | 'medium' | 'high' | 'critical', p: { user?: string | null; agent?: string | null; version?: string | null; run?: string | null; details?: Record<string, unknown>; action?: string }, tx?: Tx) {
    await (tx ?? this.db.s).insert('security_events', { kind, severity, user_id: p.user ?? undefined, agent_id: p.agent ?? undefined, version_id: p.version ?? undefined, run_id: p.run ?? undefined, details: p.details ?? {}, action_taken: p.action }, '');
  }
  /** Recomputes the hash chain; any edited or missing row breaks it. */
  async verify(): Promise<{ ok: boolean; rows: number; brokenAt: number | null }> {
    const r = await this.db.s.q<{ id: number; ok: boolean }>(`select id, hash = encode(sha256(convert_to(concat_ws('|', coalesce(lag(hash) over (order by id), ''), at, actor_type, actor_id, org_id, action, object_type, object_id, result, reason, before::text, after::text), 'utf8')), 'hex') as ok from audit_log order by id`);
    const b = r.find((x) => !x.ok);
    return { ok: !b, rows: r.length, brokenAt: b?.id ?? null };
  }
}
