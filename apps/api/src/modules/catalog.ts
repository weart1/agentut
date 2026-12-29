import { Controller, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Request } from 'express';
import { accessSummary, asksHow, AWARDS, CATEGORIES, CATEGORY_MAP, CONNECTOR_MAP, CONNECTORS, COUNTRY_MAP, regionOf, SCOPE_MAP, type Manifest } from '@agentut/shared';
import { z } from 'zod';
import { Api, page, uuid } from '../core/api.js';
import { Audit } from '../core/audit.js';
import { Clock } from '../core/clock.js';
import { C, In, Req, type Ctx } from '../core/context.js';
import { sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { bad, forbidden, notFound } from '../core/errors.js';
import { Jobs } from '../core/jobs.js';
import { Notify } from '../core/notify.js';
import { first, killReason, switchedOn } from './common.js';
import { Ledger } from './ledger.js';

export const SORTS = ['relevance', 'popular', 'new', 'rating', 'price'] as const;
const list = z.preprocess((v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v), z.array(z.string().max(60)).max(20));
export const catalogQuery = page.extend({
  q: z.string().max(300).optional(), category: z.string().max(60).optional(), segment: z.enum(['b2c', 'b2b']).optional(), min_price: z.coerce.number().int().min(0).optional(), max_price: z.coerce.number().int().min(0).optional(),
  rating: z.coerce.number().min(1).max(5).optional(), connections: list.optional(), platform: z.enum(['web', 'ios', 'android', 'macos', 'windows']).optional(), language: z.string().max(40).optional(), risk: list.optional(),
  place: z.enum(['cloud', 'device', 'supplier']).optional(), trial: z.enum(['1']).optional(), award: z.string().max(30).optional(), supplier: z.string().max(80).optional(), sort: z.enum(SORTS).default('relevance'), limit: z.coerce.number().int().min(1).max(100).default(24),
});
export type CatalogQuery = z.infer<typeof catalogQuery>;
const PLACE: Record<string, string[]> = { cloud: ['builder', 'package'], device: ['local'], supplier: ['remote'] };
export const placeOf = (format: string) => (format === 'local' ? 'On your device' : format === 'remote' ? "On the supplier's server" : 'In the Agentut cloud');
const MIN_REVIEWS = 5;

/** Fields every list needs. Suppliers are joined with the service role, so filters are spelled out here. */
const CARD = `a.id, a.slug, a.name, a.tagline, a.category, a.segment, a.format, a.icon, a.cover, a.cover_url, a.rating, a.reviews_count, a.installs, a.risk, a.status, a.published_at, a.sales_30d, a.supplier_id, a.business_ready, a.avg_seconds,
  s.slug as supplier_slug, s.name as supplier_name, s.verification, s.status as supplier_status, p.price_month, p.price_year, p.list_price_month, p.model as plan_model, p.runs as plan_runs, p.trial_days, p.free_runs,
  coalesce((select array_agg(distinct w.award) from supplier_awards w where w.supplier_id = a.supplier_id and w.removed_at is null and (w.agent_id = a.id or (w.agent_id is null and w.award = 'verified'))), '{}') as awards`;
const FROM = `from agents a join suppliers s on s.id = a.supplier_id left join agent_versions v on v.id = a.live_version_id
  left join lateral (select x.*, (select max(y.trial_days) from plans y where y.agent_id = a.id and y.active) as any_trial from plans x where x.agent_id = a.id and x.active order by (x.model = 'free') desc, x.price_month nulls last, x.position limit 1) p on true`;

@Injectable()
export class Catalog implements OnModuleInit {
  constructor(private readonly db: Db, private readonly clock: Clock, private readonly jobs: Jobs, private readonly notify: Notify, private readonly audit: Audit, private readonly ledger: Ledger) {}
  /** How often each agent was on a list. Written once in 10 seconds as a sum, without people. */
  private readonly seen = new Map<string, number>();
  async flushSeen() { const all = [...this.seen]; this.seen.clear(); if (all.length) await this.db.s.q("insert into analytics_events (event, agent_id, props) select 'impression', x.id, jsonb_build_object('n', x.n) from unnest($1::uuid[], $2::int[]) as x(id, n) join agents a on a.id = x.id", [all.map((x) => x[0]), all.map((x) => x[1])]); }
  onModuleInit() {
    setInterval(() => void this.flushSeen().catch(() => {}), 10_000).unref();
    this.jobs.every('catalog.stats', 3600, () => this.stats());
  }

  card(a: any, sponsored?: string) {
    const free = a.plan_model === 'free'; const c = CATEGORY_MAP.get(a.category);
    return {
      id: a.id, slug: a.slug, name: a.name, tagline: a.tagline, category: a.category, category_name: c?.name ?? a.category, segment: a.segment, format: a.format, place: placeOf(a.format), icon: a.icon, cover: a.cover, cover_url: a.cover_url,
      supplier: { id: a.supplier_id, slug: a.supplier_slug, name: a.supplier_name, verified: a.verification === 'verified' }, rating: a.reviews_count >= MIN_REVIEWS ? a.rating : null, reviews_count: a.reviews_count, installs: a.installs, risk: a.risk, status: a.status,
      price: { cents: free ? 0 : a.price_month, list_cents: a.list_price_month, model: a.plan_model, runs: a.plan_runs, trial_days: a.any_trial ?? a.trial_days ?? 0 }, awards: a.awards ?? [], business_ready: a.business_ready, ...(sponsored ? { sponsored: true, campaign_id: sponsored } : {}),
    };
  }
  async cards(t: Tx, ids: string[]) {
    if (!ids.length) return [];
    const rows = await t.q(`select ${CARD}, p.any_trial ${FROM} where a.id = any($1) and a.status = 'selling' and a.open_to_all`, [ids]);
    return ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((r) => this.card(r));
  }

  /** Words of a request become an "any of" query, so a described task still finds agents. */
  private words(q: string): string[] { return [...new Set((q.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).filter((w) => !STOP.has(w)))].slice(0, 12); }

  async search(ctx: Ctx | null, f: CatalogQuery) {
    const words = f.q ? this.words(f.q) : []; const p: unknown[] = []; const w: string[] = ["a.status = 'selling'", "s.status = 'active'", "(a.open_to_all or a.private_org_id = any($1) or a.only_user_id = $2)"]; p.push(ctx?.orgs.map((o) => o.id) ?? [], ctx?.userId ?? null);
    const add = (sql: string, v: unknown) => { p.push(v); w.push(sql.replaceAll('?', `$${p.length}`)); };
    if (ctx && regionOf(ctx.country) === 'eu') w.push('not a.eu_blocked');
    if (f.category) add('a.category = ?', f.category);
    if (f.segment) add('? = any(a.segment)', f.segment);
    if (f.min_price !== undefined) add("coalesce(case when p.model = 'free' then 0 else p.price_month end, 0) >= ?", f.min_price);
    if (f.max_price !== undefined) add("coalesce(case when p.model = 'free' then 0 else p.price_month end, 0) <= ?", f.max_price);
    if (f.rating) { add('a.rating >= ?', f.rating); w.push(`a.reviews_count >= ${MIN_REVIEWS}`); }
    if (f.connections?.length) { const services = [...new Set(f.connections.flatMap((c) => CONNECTOR_MAP.get(c)?.services ?? [c]))]; add("exists (select 1 from jsonb_array_elements(coalesce(v.manifest->'permissions','[]')) x where split_part(x->>'scope','.',1) = any(?))", services); }
    if (f.platform) add("v.manifest->'platforms' @> to_jsonb(?::text)", f.platform);
    if (f.language) add("v.manifest->'languages' @> to_jsonb(?::text)", f.language);
    if (f.risk?.length) add('a.risk = any(?)', f.risk);
    if (f.place) add('a.format = any(?)', PLACE[f.place]);
    if (f.trial) w.push('p.any_trial > 0');
    if (f.award) add("exists (select 1 from supplier_awards x where x.supplier_id = a.supplier_id and x.removed_at is null and x.award = ? and (x.agent_id is null or x.agent_id = a.id))", f.award);
    if (f.supplier) add('s.slug = ?', f.supplier);
    let text = '0::float';
    if (words.length) {
      p.push(words.join(' | ')); const n = p.length; p.push(f.q!.toLowerCase()); const m = p.length; p.push(CATEGORIES.filter((c) => { const s = `${c.name} ${c.tasks.join(' ')}`.toLowerCase(); return words.some((x) => x.length > 3 && s.includes(x)); }).map((c) => c.slug)); const k = p.length;
      text = `(ts_rank(a.search, to_tsquery('english', $${n})) * 2 + similarity(a.name || ' ' || a.tagline, $${m}) + case when a.category = any($${k}) then 0.15 else 0 end)`;
      w.push(`(a.search @@ to_tsquery('english', $${n}) or (a.name || ' ' || a.tagline) % $${m} or a.name ilike '%' || $${m} || '%' or a.category = any($${k}))`);
    }
    // Quality counts, not only sales: rating with few reviews is pulled to the average, then success and retention (CAT-4).
    const quality = `(0.4 * ((coalesce(a.rating, 4) * a.reviews_count + 4 * 10) / (a.reviews_count + 10)) / 5 + 0.35 * (a.runs_ok + 9)::float / (a.runs_total + 10) + 0.25 * coalesce(a.retention, 0.7))`;
    const order = { relevance: `(${text} * 1.2 + ${quality} * ${words.length ? 0.5 : 1} + least(a.sales_30d, 100) * 0.0005) desc`, popular: 'a.installs desc', new: 'a.published_at desc nulls last', rating: `case when a.reviews_count >= ${MIN_REVIEWS} then a.rating end desc nulls last, a.reviews_count desc`, price: "case when p.model = 'free' then 0 else p.price_month end asc nulls last" }[f.sort];
    let from = 0; if (f.cursor) { from = Number(Buffer.from(f.cursor, 'base64url').toString()); if (!Number.isInteger(from) || from < 0 || from > 100_000) throw bad('bad_cursor', 'This page link is not valid'); }
    const rows = await this.db.s.q(`select ${CARD}, p.any_trial, count(*) over ()::int as total ${FROM} where ${w.join(' and ')} order by ${order}, a.id limit ${f.limit} offset ${from}`, p);
    const items = rows.map((r) => this.card(r));
    if (f.sort === 'relevance' && items.length >= 3 && !f.supplier) { const ad = await this.ad(f, items.map((x) => x.id)); if (ad) items.splice(2, 0, ad); }
    for (const x of items) this.seen.set(x.id, (this.seen.get(x.id) ?? 0) + 1);
    if (from === 0 && f.q) await this.track('search', { user: ctx?.userId, props: { words: words.length, found: rows[0]?.total ?? 0 } });
    return { items, total: rows[0]?.total ?? 0, next_cursor: rows.length === f.limit ? Buffer.from(String(from + f.limit)).toString('base64url') : null };
  }
  /** One marked advertisement per page of at least eight cards, inside a daily budget (CAT-8). */
  private async ad(f: CatalogQuery, shown: string[]) {
    if (f.limit < 8 || !(await switchedOn(this.db.s, 'campaigns'))) return null;
    const r = await this.db.s.one(`select ${CARD}, p.any_trial, c.id as campaign ${FROM} join campaigns c on c.agent_id = a.id where a.status = 'selling' and s.status = 'active' and a.open_to_all and c.status = 'active' and (c.spent_on is distinct from app_now()::date or c.spent_today_cents + c.click_cents <= c.daily_budget_cents) and ($1::text is null or a.category = $1) and not (a.id = any($2)) order by random() limit 1`, [f.category ?? null, shown]);
    if (!r) return null;
    await this.db.s.q('update campaigns set impressions = impressions + 1 where id = $1', [r.campaign]);
    return this.card(r, r.campaign);
  }
  async adClick(id: string, who: string) {
    return this.db.service(async (t) => {
      const c = await t.one("select * from campaigns where id = $1 and status = 'active' for no key update", [id]); if (!c) return { ok: true };
      const day = this.clock.now().toISOString().slice(0, 10); const spent = c.spent_on && new Date(c.spent_on).toISOString().slice(0, 10) === day ? c.spent_today_cents : 0; const b = await this.ledger.supplierBalance(c.supplier_id, t);
      if (spent + c.click_cents > c.daily_budget_cents || b.available < c.click_cents) { if (b.available < c.click_cents) await t.q("update campaigns set status = 'paused' where id = $1", [c.id]); return { ok: true }; }
      const paid = await this.ledger.post(t, { kind: 'ad_click', ref: ['campaign', c.id], supplier: c.supplier_id, dedupe: `ad:${c.id}:${day}:${sha256(who).slice(0, 16)}`, lines: [{ account: 'supplier.available', owner: c.supplier_id, debit: c.click_cents }, { account: 'income.ads', credit: c.click_cents }] });
      if (paid) await t.q('update campaigns set clicks = clicks + 1, spent_today_cents = $2, spent_on = $3 where id = $1', [c.id, spent + c.click_cents, day]);
      return { ok: true };
    });
  }

  async detail(ctx: Ctx | null, key: string) {
    const isId = uuid.safeParse(key).success; const t = this.db.s;
    const a = await t.one(`select ${CARD}, p.any_trial, a.description, a.examples, a.limitations, a.support_terms, a.age_min, a.sale_countries, a.eu_blocked, a.private_org_id, a.only_user_id, a.video_url, a.screenshots, a.status_reason, a.live_version_id, a.updated_at,
      v.manifest, v.version, v.reviewed_at, v.released_at as version_date, s.legal_name, s.kind as supplier_kind, s.country as supplier_country, s.address, s.phone, s.contact_email, s.registration_no, s.trader, s.reply_seconds_avg, s.reply_on_time, s.created_at as supplier_since ${FROM} where a.${isId ? 'id' : 'slug'} = $1`, [key]);
    if (!a || !['selling', 'sales_stopped', 'suspended'].includes(a.status) || !a.manifest || (a.private_org_id && !ctx?.orgs.some((o) => o.id === a.private_org_id)) || (a.only_user_id && a.only_user_id !== ctx?.userId)) throw notFound('This agent');
    const m = a.manifest as Manifest; const orgs = ctx?.orgs.map((o) => o.id) ?? [];
    const [plans, versions, mine, fav, kill, similar, stars] = await Promise.all([
      t.q('select * from plans where agent_id = $1 and active order by position, price_month', [a.id]),
      t.q("select version, changelog, released_at, new_access, status from agent_versions where agent_id = $1 and status in ('released','rolled_back') order by released_at desc nulls last limit 20", [a.id]),
      ctx ? t.one("select l.id as license_id, l.status, l.period_end, i.id as installation_id from licenses l left join installations i on i.license_id = l.id and i.removed_at is null and i.user_id = $2 where l.agent_id = $1 and l.status in ('trial','active','past_due','paused') and (l.user_id = $2 or l.org_id = any($3)) order by l.created_at desc limit 1", [a.id, ctx.userId, orgs]) : null,
      ctx ? t.one('select 1 from favorites where user_id = $1 and agent_id = $2', [ctx.userId, a.id]) : null, killReason(t, { agent: a.id, version: a.live_version_id, supplier: a.supplier_id }),
      t.q(`select ${CARD}, p.any_trial ${FROM} where a.category = $1 and a.id <> $2 and a.status = 'selling' and s.status = 'active' and a.open_to_all order by a.rating desc nulls last, a.installs desc limit 3`, [a.category, a.id]),
      t.q('select rating, count(*)::int as n from reviews where agent_id = $1 and hidden_at is null and counted group by rating', [a.id]),
    ]);
    const tests = ctx ? await t.q('select * from price_tests where plan_id = any($1) and active', [plans.map((x) => x.id)]) : [];
    const country = ctx?.country ?? null; const stopped = a.status !== 'selling' || a.supplier_status !== 'active' || !!kill;
    const why = a.status === 'suspended' || kill ? 'We paused this agent while we check a security report' : a.status === 'sales_stopped' || a.supplier_status !== 'active' ? 'The supplier stopped selling this agent' : country && !a.sale_countries.includes(country) ? `This agent is not sold in ${COUNTRY_MAP.get(country)?.name ?? country} yet` : country && a.eu_blocked && regionOf(country) === 'eu' ? 'This agent is not sold in Europe yet' : null;
    return {
      ...this.card(a), description: a.description, examples: a.examples, limitations: a.limitations, languages: m.languages, platforms: m.platforms, video_url: a.video_url, screenshots: a.screenshots, age_min: a.age_min, ai: true,
      available: { ok: !why, reason: why, reason_detail: stopped && mine ? a.status_reason : null, works_until: stopped ? mine?.period_end ?? null : null },
      plans: plans.map((x) => { const test = tests.find((y) => y.plan_id === x.id); const b = test && ctx && parseInt(sha256(`${test.id}:${ctx.userId}`).slice(0, 2), 16) % 2; return { id: x.id, name: x.name, model: x.model, price_month: b ? test.price_b : x.price_month, price_year: x.price_year, list_price_month: x.list_price_month, runs: x.runs, overage_credits: x.overage_credits, trial_days: x.trial_days, free_runs: x.free_runs, result_definition: x.result_definition }; }),
      access: accessSummary(m), permissions: this.permissions(m), network: m.network.allow, triggers: m.triggers,
      settings: m.settings.map((s) => ({ key: s.key, type: s.type, label: s.label ?? s.key, help: s.help, options: s.options, default: s.default, editable: s.editable && m.customization !== 'closed', advanced: s.advanced })), customization: m.customization, resale_allowed: m.resale_allowed,
      security: { risk: a.risk, place: placeOf(a.format), models: m.models.length ? m.models : ['Agentut standard model'], retention_days: m.data.retention_days, stores: m.data.stores, shared_with: m.data.shared_with, checked_at: a.reviewed_at, max_cost_per_run_usd: m.limits.max_cost_per_run_usd, max_run_seconds: m.limits.max_run_seconds, remote_note: a.format === 'remote' ? 'This agent runs on the supplier’s own server. We check the declared access but we can’t see its code' : null },
      versions: versions.map((x) => ({ version: x.version, date: x.released_at, changelog: x.changelog, new_access: x.new_access.map((s: string) => SCOPE_MAP.get(s)?.label ?? s) })), version: a.version,
      support: { terms: a.support_terms, reply_seconds: a.reply_seconds_avg, on_time: a.reply_on_time }, reviews_summary: [5, 4, 3, 2, 1].map((r) => ({ rating: r, count: stars.find((x) => x.rating === r)?.n ?? 0 })),
      seller: this.trader(a), similar: similar.map((x) => this.card(x)), category_rule: CATEGORY_MAP.get(a.category)?.rule ?? null, owned: mine ? { license_id: mine.license_id, installation_id: mine.installation_id, status: mine.status } : null, favorite: !!fav, updated_at: a.updated_at,
    };
  }
  /** Seller details a European buyer must see before paying (EU-3). */
  trader(s: any) { return { name: s.legal_name ?? s.supplier_name ?? s.name, kind: s.supplier_kind ?? s.kind, trader: s.trader, country: COUNTRY_MAP.get(s.supplier_country ?? s.country)?.name ?? s.supplier_country ?? s.country, ...(s.trader ? { address: s.address, phone: s.phone, email: s.contact_email, registration_no: s.registration_no } : {}) }; }
  permissions(m: Manifest) {
    return m.permissions.map((p) => { const s = SCOPE_MAP.get(p.scope)!; return { scope: s.scope, service: s.service, kind: s.kind, label: s.label, reason: p.reason, required: p.required, asks: asksHow(s.kind, p.confirm === 'always') }; });
  }

  async categories() {
    const n = await this.db.s.q("select a.category, count(*)::int as n from agents a join suppliers s on s.id = a.supplier_id where a.status = 'selling' and s.status = 'active' and a.open_to_all group by a.category");
    const rows = await this.db.s.q('select * from categories where not hidden order by position');
    return rows.map((r) => { const c = CATEGORY_MAP.get(r.slug); return { slug: r.slug, name: r.name, kind: r.kind, icon: c?.icon ?? 'spark', tone: c?.tone ?? 'blue', tasks: c?.tasks ?? [], connections: c?.connections ?? [], rule: c?.rule ?? null, sensitive: c?.sensitive ?? false, agents: n.find((x) => x.category === r.slug)?.n ?? 0 }; });
  }

  // ---- reviews ----
  async mayReview(t: Tx, userId: string, agentId: string): Promise<boolean> {
    return (await t.one("select (select count(*) from runs where user_id = $1 and agent_id = $2 and status = 'succeeded' and not test_mode) >= 3 or exists (select 1 from cases where user_id = $1 and agent_id = $2) as ok", [userId, agentId]))!.ok;
  }
  /** Fresh reviews weigh more: the weight halves every 180 days. Linked accounts are stored but not counted. */
  async rate(t: Tx, agentId: string) {
    await t.q(`update agents set reviews_count = x.n, rating = x.r from (select count(*)::int as n, round((sum(rating * power(0.5, extract(epoch from app_now() - coalesce(updated_at, created_at)) / 15552000)) / nullif(sum(power(0.5, extract(epoch from app_now() - coalesce(updated_at, created_at)) / 15552000)), 0))::numeric, 2) as r from reviews where agent_id = $1 and counted and hidden_at is null) x where id = $1`, [agentId]);
  }
  async review(ctx: Ctx, agentId: string, rating: number, body: string) {
    return this.db.service(async (t) => {
      const a = first(await t.one('select a.id, a.supplier_id, v.version from agents a left join agent_versions v on v.id = a.live_version_id where a.id = $1', [agentId]), 'This agent');
      if (ctx.suppliers.some((s) => s.id === a.supplier_id)) throw forbidden('You can’t review your own agent');
      if (!(await this.mayReview(t, ctx.userId, a.id))) throw forbidden('You can write a review after three successful tasks');
      const linked = await t.one('select 1 from account_links l join supplier_members m on (m.user_id = l.a and l.b = $1) or (m.user_id = l.b and l.a = $1) where m.supplier_id = $2 limit 1', [ctx.userId, a.supplier_id]);
      const r = await t.one('insert into reviews (agent_id, user_id, version, rating, body, counted) values ($1,$2,$3,$4,$5,$6) on conflict (agent_id, user_id) do update set rating = excluded.rating, body = excluded.body, version = excluded.version, updated_at = app_now() returning *', [a.id, ctx.userId, a.version ?? '1.0.0', rating, body, !linked]);
      if (linked) await this.audit.security('linked_review', 'medium', { user: ctx.userId, agent: a.id, action: 'not counted' }, t);
      await this.rate(t, a.id); return { id: r.id, rating: r.rating, body: r.body, created_at: r.created_at };
    });
  }

  async track(event: string, p: { user?: string | null; anon?: string | null; agent?: string | null; props?: Record<string, unknown> } = {}, t: Tx = this.db.s) { await t.insert('analytics_events', { event, user_id: p.user ?? undefined, anon_id: p.anon ?? undefined, agent_id: p.agent ?? undefined, props: p.props ?? {} }, ''); }
  /** Hourly numbers that sorting and awards rely on. */
  async stats() {
    await this.db.s.q(`update agents a set runs_total = r.n, runs_ok = r.ok, avg_seconds = r.sec, avg_cost_micros = greatest(a.avg_cost_micros * (r.n < 20)::int, coalesce(r.cost, 0)) from (select agent_id, count(*) as n, count(*) filter (where status = 'succeeded') as ok, avg(seconds_used) filter (where status = 'succeeded')::int as sec, avg(cost_micros) filter (where status = 'succeeded')::bigint as cost from runs where not test_mode and status in ('succeeded','failed') and coalesce(fault,'') not in ('buyer','platform') group by agent_id) r where r.agent_id = a.id`);
    await this.db.s.q(`update agents a set retention = r.v from (select agent_id, round(count(*) filter (where status in ('active','past_due') and not cancel_at_period_end)::numeric / count(*), 3) as v from licenses where status <> 'trial' and created_at < app_now() - interval '30 days' group by agent_id having count(*) >= 5) r where r.agent_id = a.id`);
    await this.db.s.q("update agents a set sales_30d = (select count(*) from sale_holds h where h.agent_id = a.id and h.created_at > app_now() - interval '30 days') where a.status = 'selling'");
    for (const { id } of await this.db.s.q('select distinct agent_id as id from reviews')) await this.rate(this.db.s, id);
  }

  async demand(ctx: Ctx | null, b: { query: string; category?: string; budget_cents?: number; segment: 'b2c' | 'b2b'; email?: string }) {
    const same = await this.db.s.one("select count(*)::int as n from demand_requests where similarity(query, $1) > 0.45 and status = 'open'", [b.query]);
    const r = await this.db.s.insert('demand_requests', { user_id: ctx?.userId, query: b.query, category: b.category, budget_cents: b.budget_cents, segment: b.segment, similar_count: (same?.n ?? 0) + 1, notify_email: b.email ?? ctx?.email });
    return { id: r.id, similar: same?.n ?? 0 };
  }
  /** Called when an agent goes on sale: people who asked for something like it get a letter. */
  async answerDemand(t: Tx, a: { id: string; name: string; tagline: string; category: string; slug: string }) {
    const rows = await t.q("update demand_requests set status = 'answered' where status = 'open' and (similarity(query, $1) > 0.25 or (category = $2 and to_tsvector('english', $1) @@ plainto_tsquery('english', query))) returning *", [`${a.name} ${a.tagline}`, a.category]);
    for (const r of rows) if (r.user_id) await this.notify.user(r.user_id, 'demand.available', { title: `${a.name} may be what you asked for`, body: `You asked for “${r.query.slice(0, 120)}”`, link: `/agents/${a.slug}`, agentId: a.id }, t); else if (r.notify_email) await this.notify.mail(r.notify_email, 'An agent you asked for is here', `${a.name}: ${a.tagline}`, t);
    return rows.length;
  }
}
const STOP = new Set('the and for with that this from your you are was can will need want help please agent agents something some have has not but how what when which who my me an in on of to is it or at be by as do we our us i a'.split(' '));

@Controller()
export class CatalogController {
  constructor(private readonly cat: Catalog, private readonly db: Db, private readonly clock: Clock) {}
  @Api({ m: 'GET', path: '/v1/categories', access: 'public', summary: 'Business areas and personal categories with the number of agents' })
  async categories() { return { items: await this.cat.categories() }; }
  @Api({ m: 'GET', path: '/v1/connectors', access: 'public', summary: 'Services an agent can work with' })
  connectors() { return { items: CONNECTORS.map((c) => ({ id: c.id, name: c.name, group: c.group, services: c.services, about: c.about, auth: c.auth, available: c.wave === 1 })) }; }
  @Api({ m: 'GET', path: '/v1/agents', access: 'public', summary: 'Search the catalog', query: catalogQuery, limit: 240 })
  search(@C() ctx: Ctx | null, @In() i: { query: CatalogQuery }) { return this.cat.search(ctx, i.query); }
  @Api({ m: 'GET', path: '/v1/agents/suggest', access: 'public', summary: 'Search suggestions', query: z.object({ q: z.string().min(2).max(80) }), limit: 240 })
  async suggest(@In() i: any) {
    const q = i.query.q.toLowerCase(); const rows = await this.db.s.q("select a.slug, a.name, a.icon, a.cover from agents a join suppliers s on s.id = a.supplier_id where a.status = 'selling' and s.status = 'active' and a.open_to_all and (a.name ilike $1 or a.name % $2) order by similarity(a.name, $2) desc limit 5", [`%${q.replace(/[%_\\]/g, '')}%`, q]);
    const tasks = CATEGORIES.flatMap((c) => c.tasks.map((x) => ({ text: x, category: c.slug }))).filter((x) => x.text.toLowerCase().includes(q)).slice(0, 4);
    return { agents: rows, tasks, categories: CATEGORIES.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 3).map((c) => ({ slug: c.slug, name: c.name })) };
  }
  @Api({ m: 'GET', path: '/v1/agents/:key', access: 'public', summary: 'Agent page: plans, access, security, versions, seller', query: z.object({ source: z.enum(['search', 'category', 'home', 'explore', 'supplier', 'compare', 'other site', 'direct', 'app']).optional(), q: z.string().max(120).optional() }) })
  async one(@C() ctx: Ctx | null, @In() i: any) { const a = await this.cat.detail(ctx, i.params.key); await this.cat.track('agent_view', { user: ctx?.userId, agent: a.id, props: { ...(i.query.source ? { source: i.query.source } : {}), ...(i.query.q ? { q: i.query.q.trim().toLowerCase() } : {}) } }); return a; }
  @Api({ m: 'GET', path: '/v1/agents/:id/reviews', access: 'public', summary: 'Reviews of one agent', query: z.object({ rating: z.coerce.number().int().min(1).max(5).optional(), limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(200).optional() }) })
  async reviews(@C() ctx: Ctx | null, @In() i: any) {
    const from = i.query.cursor ? Number(Buffer.from(i.query.cursor, 'base64url').toString()) || 0 : 0;
    const rows = await this.db.s.q("select r.id, r.version, r.rating, r.body, r.reply, r.replied_at, r.created_at, r.user_id, split_part(u.name, ' ', 1) as first_name, left(split_part(u.name, ' ', 2), 1) as initial from reviews r join users u on u.id = r.user_id where r.agent_id = $1 and r.hidden_at is null and ($2::int is null or r.rating = $2) order by r.created_at desc limit $3 offset $4", [i.params.id, i.query.rating ?? null, i.query.limit, from]);
    return { items: rows.map((r) => ({ id: r.id, version: r.version, rating: r.rating, body: r.body, reply: r.reply, replied_at: r.replied_at, created_at: r.created_at, author: `${r.first_name || 'Buyer'}${r.initial ? ` ${r.initial}.` : ''}`, mine: r.user_id === ctx?.userId })), next_cursor: rows.length === i.query.limit ? Buffer.from(String(from + i.query.limit)).toString('base64url') : null, may_review: ctx ? await this.cat.mayReview(this.db.s, ctx.userId, i.params.id) : false };
  }
  @Api({ m: 'POST', path: '/v1/agents/:id/reviews', access: 'user', limit: 10, summary: 'Write or change a review', body: z.strictObject({ rating: z.number().int().min(1).max(5), body: z.string().trim().max(2000).default('') }) })
  review(@C() ctx: Ctx, @In() i: any) { return this.cat.review(ctx, i.params.id, i.body.rating, i.body.body); }
  @Api({ m: 'GET', path: '/v1/compare', access: 'public', summary: 'Compare up to four agents', query: z.object({ ids: z.preprocess((v) => String(v ?? '').split(',').filter(Boolean), z.array(z.string().max(80)).min(1).max(4, 'Compare up to four agents')) }) })
  async compare(@C() ctx: Ctx | null, @In() i: any) {
    const items = await Promise.all(i.query.ids.map((k: string) => this.cat.detail(ctx, k)));
    return { items: items.map((a: any) => ({ id: a.id, slug: a.slug, name: a.name, icon: a.icon, cover: a.cover, supplier: a.supplier, price: a.price, plan: a.plans[0] ?? null, access: a.access, risk: a.risk, rating: a.rating, reviews_count: a.reviews_count, place: a.place, connections: [...new Set(a.permissions.map((p: any) => p.service))], platforms: a.platforms, languages: a.languages, customization: a.customization, models: a.security.models })), similar: items.length === 1 ? (items[0] as any).similar : [] };
  }
  @Api({ m: 'GET', path: '/v1/bundles', access: 'public', summary: 'Ready sets of agents', query: z.object({ category: z.string().max(60).optional() }) })
  async bundles(@In() i: any) {
    const rows = await this.db.s.q('select * from bundles where active and ($1::text is null or category = $1) order by name', [i.query.category ?? null]);
    return { items: await Promise.all(rows.map((b) => this.bundle(b))) };
  }
  private async bundle(b: any) { const agents = await this.cat.cards(this.db.s, b.agent_ids); const sum = agents.reduce((a, x) => a + (x.price.cents ?? 0), 0); return { slug: b.slug, name: b.name, about: b.about, category: b.category, discount_percent: b.discount_bps / 100, agents, list_cents: sum, price_cents: Math.round(sum * (1 - b.discount_bps / 10_000)), available: agents.length === b.agent_ids.length }; }
  @Api({ m: 'GET', path: '/v1/bundles/:slug', access: 'public', summary: 'One set of agents' })
  async bundleOne(@In() i: any) { return this.bundle(first(await this.db.s.one('select * from bundles where slug = $1 and active', [i.params.slug]), 'This set')); }
  @Api({ m: 'GET', path: '/v1/suppliers/:slug', access: 'public', summary: 'Supplier profile' })
  async supplier(@C() ctx: Ctx | null, @In() i: any) {
    const s = await this.db.s.one("select * from suppliers where slug = $1 and (profile_published or status = 'suspended')", [i.params.slug]); if (!s) throw notFound('This supplier');
    const agents = await this.cat.search(ctx, catalogQuery.parse({ supplier: s.slug, limit: 50, sort: 'popular' }));
    const [n, awards, reviews, follow, bought] = await Promise.all([
      this.db.s.one("select sum(installs)::int as installs, sum(reviews_count)::int as reviews, round(sum(rating * reviews_count) / nullif(sum(reviews_count),0), 2) as rating, (select count(*)::int from sale_holds where supplier_id = $1) as sales from agents where supplier_id = $1 and status = 'selling'", [s.id]),
      this.db.s.q('select w.award, w.earned_at, a.name as agent from supplier_awards w left join agents a on a.id = w.agent_id where w.supplier_id = $1 and w.removed_at is null order by w.earned_at', [s.id]),
      this.db.s.q('select r.id, r.rating, r.body, r.reply, r.created_at, a.name as agent, a.slug as agent_slug from reviews r join agents a on a.id = r.agent_id where a.supplier_id = $1 and r.hidden_at is null order by r.created_at desc limit 10', [s.id]),
      ctx ? this.db.s.one('select 1 from follows where user_id = $1 and supplier_id = $2', [ctx.userId, s.id]) : null, ctx ? this.db.s.one('select 1 from licenses where user_id = $1 and supplier_id = $2 limit 1', [ctx.userId, s.id]) : null,
    ]);
    const label = new Map(AWARDS.map((a) => [a.id as string, a]));
    return { id: s.id, slug: s.slug, name: s.name, about: s.about, website: s.website, logo_url: s.logo_url, cover_url: s.cover_url, verified: s.verification === 'verified', suspended: s.status !== 'active' ? s.status_reason ?? 'Sales are paused' : null, since: s.created_at, rating: (n!.reviews ?? 0) >= MIN_REVIEWS ? n!.rating : null, reviews_count: n!.reviews ?? 0, sales: n!.sales, installs: n!.installs ?? 0, is_new: (n!.reviews ?? 0) < MIN_REVIEWS, reply_seconds: s.reply_seconds_avg, reply_on_time: s.reply_on_time, awards: awards.map((a) => ({ id: a.award, name: label.get(a.award)?.name ?? a.award, condition: label.get(a.award)?.condition, agent: a.agent, earned_at: a.earned_at })), agents: s.status === 'active' ? agents.items : [], reviews, seller: this.cat.trader(s), following: !!follow, bought: !!bought };
  }
  @Api({ m: 'PUT', path: '/v1/suppliers/:id/follow', access: 'user', summary: 'Follow a supplier' })
  async follow(@C() ctx: Ctx, @In() i: any) { first(await this.db.s.one('select 1 as ok from suppliers where id = $1', [i.params.id]), 'This supplier'); await this.db.tenant(ctx, (t) => t.q('insert into follows (user_id, supplier_id) values ($1,$2) on conflict do nothing', [ctx.userId, i.params.id])); return { ok: true }; }
  @Api({ m: 'DELETE', path: '/v1/suppliers/:id/follow', access: 'user', summary: 'Stop following a supplier' })
  async unfollow(@C() ctx: Ctx, @In() i: any) { await this.db.tenant(ctx, (t) => t.q('delete from follows where supplier_id = $1 and user_id = $2', [i.params.id, ctx.userId])); return { ok: true }; }
  @Api({ m: 'GET', path: '/v1/favorites', access: 'user', summary: 'Saved agents' })
  async favorites(@C() ctx: Ctx) { const ids = await this.db.tenant(ctx, (t) => t.q('select agent_id from favorites order by created_at desc limit 100')); return { items: await this.cat.cards(this.db.s, ids.map((x) => x.agent_id)) }; }
  @Api({ m: 'PUT', path: '/v1/favorites/:id', access: 'user', summary: 'Save an agent' })
  async save(@C() ctx: Ctx, @In() i: any) { first(await this.db.s.one('select 1 as ok from agents where id = $1 and published_at is not null', [i.params.id]), 'This agent'); await this.db.tenant(ctx, (t) => t.q('insert into favorites (user_id, agent_id) values ($1,$2) on conflict do nothing', [ctx.userId, i.params.id])); return { ok: true }; }
  @Api({ m: 'DELETE', path: '/v1/favorites/:id', access: 'user', summary: 'Remove a saved agent' })
  async unsave(@C() ctx: Ctx, @In() i: any) { await this.db.tenant(ctx, (t) => t.q('delete from favorites where agent_id = $1 and user_id = $2', [i.params.id, ctx.userId])); return { ok: true }; }
  @Api({ m: 'POST', path: '/v1/demand', access: 'public', limit: 5, summary: 'Ask suppliers for an agent that does not exist yet', body: z.strictObject({ query: z.string().trim().min(8, 'Describe the task in a few words').max(500), category: z.string().max(60).optional(), budget_cents: z.number().int().min(0).max(10_000_000).optional(), segment: z.enum(['b2c', 'b2b']).default('b2c'), email: z.string().email().max(320).optional() }) })
  demand(@C() ctx: Ctx | null, @In() i: any) { return this.cat.demand(ctx, i.body); }
  @Api({ m: 'POST', path: '/v1/ads/:id/click', access: 'public', limit: 30, summary: 'Count a click on an advertisement', hidden: true })
  click(@C() ctx: Ctx | null, @In() i: any, @Req() r: Request) { return this.cat.adClick(i.params.id, ctx?.userId ?? r.ip ?? ''); }
  @Api({ m: 'POST', path: '/v1/events', access: 'public', hidden: true, limit: 120, summary: 'Product analytics without personal data', body: z.strictObject({ event: z.enum(['checkout_start', 'grant_accept', 'setup_done', 'agent_view', 'search', 'landing_view', 'landing_press', 'landing_shop', 'landing_agent']), agent_id: uuid.optional(), anon_id: z.string().max(64).optional(), landing: z.strictObject({ page: z.enum(['creators']), source: z.string().regex(/^[\w .-]{1,60}$/).optional(), spot: z.string().regex(/^[a-z0-9-]{1,30}$/).optional() }).optional() }) })
  /** A European is counted only after a yes, everybody else until a no (EU-5). Cookies of the site follow the same choice. */
  async event(@C() ctx: Ctx | null, @In() i: any) { if (ctx) { const c = await this.cat['db'].s.one("select granted from consents where user_id = $1 and kind = 'analytics' order by created_at desc limit 1", [ctx.userId]); if (!(c ? c.granted : regionOf(ctx.country) !== 'eu')) return { ok: true }; } await this.cat.track(i.body.event, { user: ctx?.userId, anon: i.body.anon_id, agent: i.body.agent_id, ...(i.body.landing ? { props: i.body.landing } : {}) }); return { ok: true }; }
  /** The home page is built from blocks an editor can change without a release (A-12). */
  @Api({ m: 'GET', path: '/v1/storefront', access: 'public', summary: 'Home page blocks' })
  async storefront(@C() ctx: Ctx | null) {
    const s = await this.db.s.one("select * from storefront where status = 'published' or (status = 'scheduled' and publish_at <= app_now()) order by version desc limit 1");
    const picks = await this.db.s.q('select list, agent_id from storefront_picks order by list, position'); const eu = ctx && regionOf(ctx.country) === 'eu';
    const rows = picks.length ? await this.db.s.q(`select ${CARD}, p.any_trial ${FROM} where a.id = any($1) and a.status = 'selling' and s.status = 'active' and a.open_to_all ${eu ? 'and not a.eu_blocked' : ''}`, [picks.map((p) => p.agent_id)]) : [];
    const byId = new Map(rows.map((r) => [r.id, this.cat.card(r)])); const lists: Record<string, any[]> = {};
    for (const p of picks) { const c = byId.get(p.agent_id); if (c) (lists[p.list] ??= []).push(c); }
    const total = await this.db.s.one("select count(*)::int as agents, count(distinct supplier_id)::int as suppliers from agents where status = 'selling' and open_to_all");
    return { blocks: s?.blocks ?? [], lists, categories: await this.cat.categories(), totals: total };
  }
}
