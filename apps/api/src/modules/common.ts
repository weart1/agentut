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
/**
 * Money of a company in this month, one row for each purchase and paid task. Funds added to the balance are not spending yet:
 * they are counted when a task uses them. The plan of the company belongs to everybody, so no department pays for it.
 */
export const COMPANY_MONTH = `select o.paid_at as at, o.user_id, o.agent_id, o.kind = 'platform_plan' as common, 'purchase' as kind, o.total_cents - coalesce((select sum(f.amount_cents) from refunds f where f.order_id = o.id and f.status = 'done'), 0) as cents
  from orders o where o.org_id = $1 and o.status in ('paid','partially_refunded') and o.kind <> 'credits' and o.parent_id is null and o.paid_at >= date_trunc('month', app_now())
  union all select coalesce(r.finished_at, r.queued_at), r.user_id, r.agent_id, false, 'runs', r.credits_spent + r.credits_reserved from runs r where r.org_id = $1 and r.credits_spent + r.credits_reserved > 0 and coalesce(r.finished_at, r.queued_at) >= date_trunc('month', app_now())`;
/** Limits that this money would break: of the person, the department, the agent and the whole company (ORG-3). The page Spending counts the same rows. */
export async function overLimit(t: Tx, p: { org: string; user: string; agent: string | null; cents: number }): Promise<{ who: 'company' | 'person' | 'department' | 'agent'; limit: number }[]> {
  const l = await t.one('select o.month_budget_cents as company, m.month_limit_cents as person, d.month_limit_cents as department, a.month_limit_cents as agent, m.department_id from orgs o left join org_members m on m.org_id = o.id and m.user_id = $2 left join departments d on d.id = m.department_id left join org_agent_policy a on a.org_id = o.id and a.agent_id = $3 where o.id = $1', [p.org, p.user, p.agent]);
  const s = await t.one(`select coalesce(sum(x.cents), 0)::int as company, coalesce(sum(x.cents) filter (where x.user_id = $2 and not x.common), 0)::int as person, coalesce(sum(x.cents) filter (where m.department_id = $4 and not x.common), 0)::int as department, coalesce(sum(x.cents) filter (where x.agent_id = $3), 0)::int as agent from (${COMPANY_MONTH}) x left join org_members m on m.org_id = $1 and m.user_id = x.user_id`, [p.org, p.user, p.agent, l?.department_id ?? null]);
  return (['person', 'department', 'agent', 'company'] as const).filter((who) => l && l[who] !== null && s![who] + p.cents > l[who]).map((who) => ({ who, limit: l![who] }));
}
/** A company works while its plan is paid, the trial goes on or a contract is in force. */
export const companyWorks = (o: { plan: string; plan_renews_at: Date | null; trial_until: Date | null; contract?: any }, now: Date): boolean => o.plan === 'enterprise' || !!o.plan_renews_at || (!!o.trial_until && o.trial_until > now) || !!o.contract?.number;
/** A switch from the console (A-15). With a share below 100% the same person or company always gets the same answer. */
export async function switchedOn(t: Tx, key: 'campaigns' | 'workflows' | 'remote_agents', who?: string): Promise<boolean> { const f = await t.one('select enabled, percent from feature_flags where key = $1', [key]); return !!f?.enabled && (f.percent >= 100 || (!!who && parseInt(sha256(who).slice(0, 4), 16) % 100 < f.percent)); }
