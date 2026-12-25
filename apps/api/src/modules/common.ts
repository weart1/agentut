import { orgLevel, type OrgLevel, type OrgRight } from '@agentut/shared';
import type { Ctx } from '../core/context.js';
import type { Tx } from '../core/db.js';
import { sha256 } from '../core/crypto.js';
import { forbidden, notFound } from '../core/errors.js';

/** The reason why something is stopped by an emergency switch, or null. */
export async function killReason(t: Tx, p: { agent?: string | null; version?: string | null; supplier?: string | null; connector?: string | null }): Promise<string | null> {
  const r = await t.one("select target, reason from kill_switches where active and (target = 'platform' or (target = 'agent' and target_id = $1) or (target = 'version' and target_id = $2) or (target = 'supplier' and target_id = $3) or (target = 'connector' and target_id = $4)) limit 1", [p.agent ?? '', p.version ?? '', p.supplier ?? '', p.connector ?? '']);
  return r ? r.target : null;
}
export function orgOf(ctx: Ctx, orgId: string | null | undefined) { const o = ctx.orgs.find((x) => x.id === orgId); if (!o) throw notFound('This company'); return o; }
export function orgRight(ctx: Ctx, orgId: string, right: OrgRight): OrgLevel { const o = orgOf(ctx, orgId); return orgLevel(o.role, right, o.overrides); }
export function needOrg(ctx: Ctx, orgId: string, right: OrgRight, levels: OrgLevel[] = ['all']) { const l = orgRight(ctx, orgId, right); if (!levels.includes(l)) throw forbidden('Your role in this company doesn’t allow this'); return l; }
export const first = (row: any, what: string): any => { if (!row) throw notFound(what); return row; };
export function addMonths(d: Date, n: number): Date { const x = new Date(d); const day = x.getUTCDate(); x.setUTCDate(1); x.setUTCMonth(x.getUTCMonth() + n); const last = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); x.setUTCDate(Math.min(day, last)); return x; }
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'agent';
/** Suppliers and owners of money need a second step on their account (SEC-12). */
export function needMfa(ctx: Ctx) { if (!ctx.mfa) throw forbidden('Turn on two-step sign-in in Settings, Security to continue'); }
/** A platform rule that is in force now. Staff changes it with a start date (A-15). */
export async function setting<T>(t: Tx, key: string, fallback: T): Promise<T> { return (await t.one('select value from settings where key = $1 and effective_at <= app_now() order by effective_at desc, created_at desc limit 1', [key]))?.value ?? fallback; }
/** A company works while its plan is paid, the trial goes on or a contract is in force. */
export const companyWorks = (o: { plan: string; plan_renews_at: Date | null; trial_until: Date | null; contract?: any }, now: Date): boolean => o.plan === 'enterprise' || !!o.plan_renews_at || (!!o.trial_until && o.trial_until > now) || !!o.contract?.number;
/** A switch from the console (A-15). With a share below 100% the same person or company always gets the same answer. */
export async function switchedOn(t: Tx, key: 'campaigns' | 'workflows' | 'remote_agents', who?: string): Promise<boolean> { const f = await t.one('select enabled, percent from feature_flags where key = $1', [key]); return !!f?.enabled && (f.percent >= 100 || (!!who && parseInt(sha256(who).slice(0, 4), 16) % 100 < f.percent)); }
