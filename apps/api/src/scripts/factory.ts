import type { INestApplicationContext } from '@nestjs/common';
import { CATEGORY_MAP, isAiActHighRisk, manifestSchema, riskLevel, type Manifest, type StaffRole } from '@agentut/shared';
import { makeTgz } from '@agentut/shared/pack';
import { Clock } from '../core/clock.js';
import { ContentStore } from '../core/content.js';
import { sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { AuthService } from '../modules/auth.js';
import { slugify } from '../modules/common.js';
import { buildSigner, releaseSigner, signedPart } from '../modules/runs.js';

export interface PlanIn { name?: string; model?: string; price_month?: number | null; price_year?: number | null; runs?: number; overage_credits?: number | null; trial_days?: number; free_runs?: number; result_definition?: string }
export interface AgentIn { name: string; category?: string; format?: 'builder' | 'package' | 'remote' | 'local'; segment?: ('b2c' | 'b2b')[]; tagline?: string; description?: string; limitations?: string[]; manifest?: Record<string, unknown>; files?: Record<string, string | Buffer>; plans?: PlanIn[]; version?: string; cover?: string; icon?: string; [k: string]: unknown }
/** Creates finished objects for tests and the demo catalog. It signs versions with the same keys as the review does. */
export class Factory {
  readonly db: Db; readonly clock: Clock; readonly auth: AuthService; readonly content: ContentStore;
  constructor(app: INestApplicationContext) { this.db = app.get(Db); this.clock = app.get(Clock); this.auth = app.get(AuthService); this.content = app.get(ContentStore); }
  async person(email: string, p: { name?: string; country?: string; state?: string } = {}) { const u = (await this.auth.findOrCreate(email, { name: p.name, country: p.country ?? 'US' })).user; if (p.state) await this.db.s.q('update users set state = $2 where id = $1', [u.id, p.state]); return { ...u, state: p.state ?? u.state }; }
  async employee(email: string, roles: StaffRole[], name?: string) { const u = await this.person(email, { name }); await this.db.s.q('insert into staff (user_id, roles, last_right_review) values ($1, $2, app_now()) on conflict (user_id) do update set roles = $2', [u.id, roles]); return u; }
  async supplier(ownerId: string, p: { name: string; country?: string; kind?: string; verified?: boolean; about?: string; [k: string]: unknown }) {
    const { name, verified = true, ...rest } = p; const s = await this.db.s.insert('suppliers', { slug: slugify(name), name, legal_name: `${name} LLC`, kind: 'company', country: 'US', address: '100 Main Street, Austin, TX 78701', contact_email: 'hello@supplier.example', trader: true, about: 'We build small and careful agents for everyday work, and we answer every message.', profile_published: true, verification: verified ? 'verified' : 'not_started', connect_account_id: verified ? `sandbox_${sha256(name).slice(0, 12)}` : null, bank_last4: verified ? '4242' : null, tax_form_status: verified ? 'accepted' : 'missing', ...rest }); await this.db.s.insert('supplier_members', { supplier_id: s.id, user_id: ownerId, role: 'owner' }, 'on conflict do nothing'); return s;
  }
  manifest(name: string, a: AgentIn): Manifest { return manifestSchema.parse({ id: slugify(name).replace(/^[^a-z]+/, 'a').padEnd(3, 'a'), version: a.version ?? '1.0.0', format: a.format ?? 'builder', segment: a.segment ?? ['b2c'], platforms: ['web', 'ios', 'android'], ...(a.format === 'package' ? { runtime: 'node', entry: 'main.mjs' } : a.format === 'local' ? { entry: 'agent.wasm', platforms: ['macos', 'windows'], permissions: [{ scope: 'device.folder_read', reason: 'Sees your files' }] } : a.format === 'remote' ? {} : { instructions: 'You help the user with the task they describe. Say plainly what you did and what you did not do.' }), limits: { max_run_seconds: 60, max_steps: 30, max_cost_per_run_usd: 0.1 }, ...a.manifest }); }
  /** One released and signed version. */
  async version(agentId: string, m: Manifest, files?: Record<string, string | Buffer>, status = 'released') {
    const tgz = files ? makeTgz(new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? Buffer.from(v) : v]))) : null; const hash = tgz ? sha256(tgz) : null; const part = signedPart({ agent_id: agentId, version: m.version, package_hash: hash, manifest: m }); const done = ['released', 'rolled_back'].includes(status);
    return this.db.s.insert('agent_versions', { agent_id: agentId, version: m.version, manifest: JSON.stringify(m), package_blob: tgz ? await this.content.put('us', 'platform', 'package', tgz) : null, package_hash: hash, package_size: tgz?.length ?? 0, status, risk: riskLevel(m), eu_ai_risk: isAiActHighRisk(m), signature_build: done ? await buildSigner.sign(part) : null, signature_release: done ? await releaseSigner.sign(part) : null, rollout: 100, changelog: 'First version', submitted_at: this.clock.now(), reviewed_at: this.clock.now(), released_at: done ? this.clock.now() : null });
  }
  async agent(supplierId: string, a: AgentIn) {
    const { name, category = 'planning', format = 'builder', segment, manifest: _m, files, plans, version: _v, ...listing } = a; const c = CATEGORY_MAP.get(category)!; const seg = segment ?? [c.kind === 'business' ? 'b2b' : 'b2c'] as ('b2c' | 'b2b')[]; const m = this.manifest(name, { ...a, segment: seg });
    const row = await this.db.s.insert('agents', { supplier_id: supplierId, slug: slugify(name), name, category, segment: seg, format, status: 'selling', icon: c.icon, cover: c.tone, tagline: 'Does one everyday task and asks before it acts', description: `${name} takes one routine task off your hands. It reads only what you allow, prepares the result and asks before it changes or sends anything. You can stop it at any time.`, limitations: ['It can misread unclear requests'], support_terms: 'We answer in chat within one business day.', risk: riskLevel(m), sale_countries: ['US', 'IE', 'NL', 'GB'], eu_blocked: isAiActHighRisk(m), draft: JSON.stringify({ manifest: m, version: m.version }), published_at: this.clock.now(), wizard_step: 10, ...listing, ...(listing.examples ? { examples: JSON.stringify(listing.examples) } : {}) });
    const v = await this.version(row.id, m, files); await this.db.s.q('update agents set live_version_id = $2 where id = $1', [row.id, v.id]); let n = 0; const out = []; for (const p of plans ?? [{ model: 'subscription', price_month: 1200, price_year: 12000, runs: 100 }]) out.push(await this.db.s.insert('plans', { agent_id: row.id, name: 'Standard', model: 'subscription', runs: 100, position: n++, ...p }));
    return { ...row, live_version_id: v.id, version: v, plans: out, manifest: m };
  }
}
