import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Audit } from '../core/audit.js';
import type { Ctx } from '../core/context.js';
import { Db, type Tx } from '../core/db.js';
import { Jobs } from '../core/jobs.js';

/** Adds up the score of simple, explainable rules. A person decides every case (A-10). */
@Injectable()
export class Fraud implements OnModuleInit {
  constructor(private readonly db: Db, private readonly jobs: Jobs, private readonly audit: Audit) {}
  onModuleInit() { this.jobs.every('fraud.links', 3600, () => this.linkAccounts()); }
  /** Returns true when the order has to be looked at before money moves on. */
  async order(t: Tx, o: any, ctx: Ctx, ipCountry: string | null): Promise<boolean> {
    const rules = await t.q("select * from fraud_rules where mode <> 'off'"); const hits: { id: string; name: string; score: number }[] = []; let score = 0;
    const test: Record<string, () => Promise<boolean>> = {
      self_purchase: async () => !!o.supplier_id && !!(await t.one('select 1 from supplier_members m join account_links l on (l.a = m.user_id and l.b = $2) or (l.b = m.user_id and l.a = $2) where m.supplier_id = $1 limit 1', [o.supplier_id, o.user_id])),
      shared_device: async () => !!o.supplier_id && !!ctx.deviceId && !!(await t.one('select 1 from supplier_members m join sessions s on s.user_id = m.user_id where m.supplier_id = $1 and s.device_id = $2 and m.user_id <> $3 limit 1', [o.supplier_id, ctx.deviceId, o.user_id])),
      card_velocity: async () => (await t.one("select count(*)::int as n from payments where user_id = $1 and status = 'failed' and created_at > app_now() - interval '1 day'", [o.user_id]))!.n > (rules.find((r) => r.id === 'card_velocity')?.threshold.failures ?? 3),
      new_account_amount: async () => { const r = rules.find((x) => x.id === 'new_account_amount')!.threshold; return o.total_cents > r.cents && !!(await t.one('select 1 from users where id = $1 and created_at > app_now() - make_interval(days => $2)', [o.user_id, r.days])); },
      country_mismatch: async () => !!ipCountry && ipCountry !== o.country,
      refund_abuse: async () => (await t.one("select count(*)::int as n from refunds where user_id = $1 and kind = 'request' and created_at > app_now() - interval '90 days'", [o.user_id]))!.n > 3,
    };
    for (const r of rules) if (test[r.id] && await test[r.id]()) { await t.q('update fraud_rules set hits = hits + 1 where id = $1', [r.id]); if (r.mode === 'active') { hits.push({ id: r.id, name: r.name, score: r.score }); score += r.score; } }
    if (score < 60) return false;
    await t.q("insert into fraud_cases (subject_type, subject_id, score, reasons) values ('user', $1, $2, $3) on conflict do nothing", [o.user_id, Math.min(100, score), JSON.stringify(hits)]);
    await this.audit.security('fraud_score', 'medium', { user: o.user_id, details: { order: o.number, score }, action: 'sent to manual check' }, t);
    return true;
  }
  /** Accounts that share a device or a payment method are linked, so their reviews and sales do not count. */
  async linkAccounts() {
    await this.db.s.q("insert into account_links (a, b, reason) select distinct least(x.user_id, y.user_id), greatest(x.user_id, y.user_id), 'device' from sessions x join sessions y on x.device_id = y.device_id and x.user_id < y.user_id on conflict do nothing");
    await this.db.s.q("insert into account_links (a, b, reason) select distinct least(x.user_id, y.user_id), greatest(x.user_id, y.user_id), 'payment_method' from payments x join payments y on x.payer->>'fingerprint' = y.payer->>'fingerprint' and x.user_id < y.user_id where x.payer->>'fingerprint' is not null on conflict do nothing");
  }
}
