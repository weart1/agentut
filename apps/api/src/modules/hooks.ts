import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Clock } from '../core/clock.js';
import { hmac } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { Jobs } from '../core/jobs.js';
import { safeFetch } from '../core/safe-fetch.js';
import { Vault } from '../core/vault.js';

export const HOOK_EVENTS = { supplier: ['version.approved', 'version.rejected', 'order.paid', 'order.refunded', 'payout.sent', 'payout.failed', 'agent.suspended'], org: ['approval.requested', 'agent.suspended', 'run.completed', 'run.failed'], user: ['run.completed', 'run.failed'] } as const;

/** Outgoing webhooks: signed, with a time and a unique number, repeated for up to 24 hours. */
@Injectable()
export class Hooks implements OnModuleInit {
  /** Tests replace the network here; production always goes through safeFetch. */
  transport: typeof safeFetch = safeFetch;
  constructor(private readonly db: Db, private readonly jobs: Jobs, private readonly vault: Vault, private readonly clock: Clock) {}
  onModuleInit() { this.jobs.handle('webhook.deliver', (p) => this.deliver(p.id)); }
  async emit(to: { supplier?: string | null; org?: string | null; user?: string | null }, event: string, data: Record<string, unknown>, t: Tx) {
    const list = await t.q('select id from webhooks where active and $1 = any(events) and ((supplier_id = $2) or (org_id = $3) or (user_id = $4 and org_id is null and supplier_id is null))', [event, to.supplier ?? null, to.org ?? null, to.user ?? null]);
    for (const w of list) {
      const d = await t.insert('webhook_deliveries', { webhook_id: w.id, event, body: data });
      await this.jobs.add('webhook.deliver', { id: d.id }, { tx: t, max: 28 });
    }
  }
  static sign(secret: string, at: number, body: string) { return `t=${at},v1=${hmac(secret, `${at}.${body}`)}`; }
  private async deliver(id: string) {
    const d = await this.db.s.one("select d.*, w.url, w.secret_id, w.active from webhook_deliveries d join webhooks w on w.id = d.webhook_id where d.id = $1 and d.status <> 'delivered'", [id]);
    if (!d || !d.active) return;
    const at = Math.floor(this.clock.ms() / 1000); const body = JSON.stringify({ id: d.id, event: d.event, created_at: d.created_at, data: d.body });
    let code: number | null = null; let error: string | null = null;
    try { const r = await this.transport(d.url, { method: 'POST', headers: { 'content-type': 'application/json', 'agentut-id': d.id, 'agentut-signature': Hooks.sign(await this.vault.get(d.secret_id), at, body) }, body, timeoutMs: 10_000, maxBytes: 64_000 }); code = r.status; if (r.status >= 300) error = `The server answered ${r.status}`; } catch (e) { error = (e as Error).message.slice(0, 200); }
    await this.db.s.q('update webhook_deliveries set attempts = attempts + 1, response_code = $2, last_error = $3, status = $4, delivered_at = case when $4 = $5 then app_now() else null end where id = $1', [id, code, error, error ? 'retrying' : 'delivered', 'delivered']);
    if (error) throw new Error(error);
  }
}
