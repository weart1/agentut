import { Injectable, type OnModuleInit } from '@nestjs/common';
import { LOCK_SCREEN, NOTIFICATION_MAP } from '@agentut/shared';
import { Bus } from './bus.js';
import { Clock, HOUR, MIN } from './clock.js';
import { config } from './config.js';
import { Db, type Tx } from './db.js';
import { Jobs } from './jobs.js';

export interface Note { title?: string; body?: string; link?: string; agentId?: string | null; dedupe?: string; emailBody?: string }
@Injectable()
export class Notify implements OnModuleInit {
  constructor(private readonly db: Db, private readonly bus: Bus, private readonly jobs: Jobs, private readonly clock: Clock) {}
  onModuleInit() {
    this.jobs.handle('outbox.send', async (p) => this.deliver(p.id));
    this.jobs.handle('notify.late_email', async (p) => {
      const n = await this.db.s.one('select n.*, u.email from notifications n join users u on u.id = n.user_id where n.id = $1', [p.id]);
      if (n && !n.read_at) await this.mail(n.email, n.title, `${n.body}\n\n${config.WEB_URL}${n.link ?? '/app'}`);
    });
  }
  async user(userId: string, event: string, n: Note = {}, tx?: Tx) {
    const rule = NOTIFICATION_MAP.get(event);
    if (!rule) throw new Error(`Unknown notification ${event}`);
    const t = tx ?? this.db.s;
    const row = await t.one(`insert into notifications (user_id, event, grp, title, body, link, agent_id, dedupe_key) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`, [userId, event, rule.group, n.title ?? rule.title, n.body ?? '', n.link ?? null, n.agentId ?? null, n.dedupe ?? null]);
    if (!row) return;
    const live = () => this.bus.publish(`user:${userId}`, { kind: 'notification', id: row.id, event });
    if (tx) tx.onCommit(live); else await live();
    const p = await t.one('select * from notification_prefs where user_id = $1', [userId]);
    if (rule.canDisable && n.agentId && p?.muted_agents?.includes(n.agentId)) return;
    const pref = (p?.channels ?? {})[event] ?? {};
    const on = (ch: 'push' | 'email') => { const d = rule[ch]; if (d === 'no') return false; if (!rule.canDisable) return true; return pref[ch] ?? (d !== 'optional' && d !== 'digest'); };
    if (on('push') && (!rule.canDisable || !this.quiet(p))) {
      const tokens = await t.q('select t.token, t.platform from push_tokens t left join sessions s on s.id = t.session_id where t.user_id = $1 and (s.id is null or s.revoked_at is null)', [userId]);
      for (const k of tokens) await this.enqueue('push', k.token, p?.lock_screen_details ? n.title ?? rule.title : LOCK_SCREEN[rule.group], '', { platform: k.platform, link: n.link, notification: row.id }, t, tx);
    }
    if (on('email')) {
      const delay = event === 'message.new' ? 15 * MIN : rule.email === 'delayed' ? HOUR : 0;
      if (delay) await this.jobs.add('notify.late_email', { id: row.id }, { runAt: this.clock.in(delay), tx });
      else { const u = await t.one('select email from users where id = $1', [userId]); if (u) await this.mail(u.email, n.title ?? rule.title, n.emailBody ?? `${n.body ?? ''}\n\n${config.WEB_URL}${n.link ?? '/app'}`, tx); }
    }
  }
  private quiet(p: any): boolean {
    if (!p?.quiet_from || !p?.quiet_to) return false;
    const now = this.clock.now().toISOString().slice(11, 16);
    return p.quiet_from < p.quiet_to ? now >= p.quiet_from && now < p.quiet_to : now >= p.quiet_from || now < p.quiet_to;
  }
  async mail(to: string, subject: string, body: string, tx?: Tx, meta: Record<string, unknown> = {}) { await this.enqueue('email', to, subject, body, meta, tx ?? this.db.s, tx); }
  private async enqueue(channel: string, recipient: string, subject: string, body: string, meta: Record<string, unknown>, t: Tx, tx?: Tx) {
    const r = await t.insert('outbox', { channel, recipient, subject, body, meta });
    await this.jobs.add('outbox.send', { id: r.id }, { tx });
  }
  private async deliver(id: string) {
    const m = await this.db.s.one("select * from outbox where id = $1 and status = 'queued'", [id]);
    if (!m) return;
    if (m.channel === 'email' && config.MAIL_API_URL) {
      const r = await fetch(config.MAIL_API_URL, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${config.MAIL_API_KEY}`, 'idempotency-key': m.id }, body: JSON.stringify({ from: config.MAIL_FROM, to: m.recipient, subject: m.subject, text: m.body }) });
      if (!r.ok) throw new Error(`Mail provider answered ${r.status}`);
    } else if (m.channel === 'push' && config.PUSH_RELAY_URL) {
      const r = await fetch(config.PUSH_RELAY_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to: m.recipient, title: 'Agentut', body: m.subject, data: m.meta }) });
      if (!r.ok) throw new Error(`Push relay answered ${r.status}`);
    }
    await this.db.s.q("update outbox set status = 'sent', sent_at = app_now(), attempts = attempts + 1 where id = $1", [id]);
  }
}
