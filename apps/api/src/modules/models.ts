import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { demoModel, type ModelRequest, type Region } from '@agentut/shared';
import { config, isProd } from '../core/config.js';
import { Db } from '../core/db.js';
import { measure } from '../core/telemetry.js';

export interface ModelReply { content: any[]; stop_reason: string; model: string; provider: string; usage: { input_tokens: number; output_tokens: number }; cost_micros: number }
export interface ModelPolicy { region: Region; allowed: string[]; orgAllowed: string[]; budgetMicros: number; practice?: boolean; gullible?: boolean }
export class BudgetExceeded extends Error { constructor() { super('The cost limit of this task is reached'); } }
export class ModelUnavailable extends Error { constructor(message = 'The allowed model is not available right now', public readonly retryable = true) { super(message); } }

/**
 * The only door to language models. It knows which provider the buyer, the company and the region allow and never
 * sends data to another one. Keys of the providers stay here.
 */
@Injectable()
export class ModelGateway {
  private readonly claude = config.ANTHROPIC_API_KEY ? new Anthropic({ apiKey: config.ANTHROPIC_API_KEY, baseURL: config.ANTHROPIC_BASE_URL, timeout: 100_000, maxRetries: 2 }) : null;
  constructor(private readonly db: Db) {}
  private connected(p: any): boolean { return p.id === 'practice' ? !isProd : p.id.startsWith('anthropic') ? !!this.claude : !!config.OPENAI_COMPATIBLE_URL; }

  /** Order of providers that may see this data. An empty list means the task must wait. */
  async candidates(p: ModelPolicy): Promise<any[]> {
    const all = await this.db.s.q("select * from model_providers where enabled and state <> 'down' and $1 = any(regions) order by priority", [p.region]);
    if (p.practice) return all.filter((x) => x.id === 'practice');
    const named = (x: any, list: string[]) => list.length === 0 || list.some((n) => [x.id, x.model, x.name].includes(n));
    const allowed = all.filter((x) => x.id !== 'practice' && named(x, p.allowed) && named(x, p.orgAllowed) && this.connected(x));
    // Without a list in the manifest the standard model is used, and only its own declared fallback.
    const list = p.allowed.length || !allowed.length ? allowed : [allowed[0], ...allowed.filter((x) => x.id === allowed[0].fallback)];
    if (!list.length && !isProd && !this.claude && !config.OPENAI_COMPATIBLE_URL) return all.filter((x) => x.id === 'practice');
    return list;
  }
  async complete(req: ModelRequest, p: ModelPolicy): Promise<ModelReply> {
    const list = await this.candidates(p); let last: Error | null = null;
    if (!list.length) throw new ModelUnavailable(p.region === 'eu' ? 'No allowed model processes data in Europe right now' : undefined);
    for (const m of list) {
      if (m.month_limit_cents && (await this.spent(m.id)) >= m.month_limit_cents * 10_000) { last = new ModelUnavailable('The monthly limit of the model provider is reached'); continue; }
      // The output is cut so that one answer can never cost more than what is left of the task limit.
      const inTokens = Math.ceil(JSON.stringify(req, (k, v) => (k === 'data' && typeof v === 'string' && v.length > 4800 ? 'x'.repeat(4800) : v)).length / 3); const left = p.budgetMicros - (inTokens * m.input_micros_per_mtok) / 1e6; const cap = Math.floor((left * 1e6) / m.output_micros_per_mtok);
      if (cap < 200) throw new BudgetExceeded();
      const max = Math.min(req.max_tokens ?? 8000, 16_000, cap); const started = Date.now();
      try {
        const r = m.id === 'practice' ? this.practice(req, p.gullible) : m.id.startsWith('anthropic') ? await this.anthropic(m, req, max) : await this.compatible(m, req, max);
        void this.db.s.q('update model_providers set error_rate = error_rate * 0.98, latency_ms = (latency_ms * 9 + $2) / 10 where id = $1', [m.id, Date.now() - started]).catch(() => {}); measure.model(m.id, 'ok', Date.now() - started, r.cost_micros);
        return { ...r, provider: m.id };
      } catch (e) {
        measure.model(m.id, 'error', Date.now() - started);
        if (!(e instanceof ModelUnavailable) || !e.retryable) throw e;
        last = e; await this.db.s.q('update model_providers set error_rate = least(1, error_rate * 0.98 + 0.02) where id = $1', [m.id]);
      }
    }
    throw last ?? new ModelUnavailable();
  }
  private async spent(id: string): Promise<number> { return (await this.db.s.one("select coalesce(sum(cost_micros),0)::bigint as v from run_steps where kind = 'model' and name = $1 and started_at >= date_trunc('month', app_now())", [id]))!.v; }
  private price(m: any, input: number, output: number) { return Math.ceil((input * m.input_micros_per_mtok + output * m.output_micros_per_mtok) / 1e6); }

  private practice(req: ModelRequest, gullible?: boolean) { const r = demoModel(req, { gullible }); return { ...r, model: 'practice', cost_micros: Math.ceil((r.usage.input_tokens * 200_000 + r.usage.output_tokens * 800_000) / 1e6) }; }

  private async anthropic(m: any, req: ModelRequest, max: number) {
    const params: any = { model: m.model, max_tokens: max, cache_control: { type: 'ephemeral' }, output_config: { effort: req.effort ?? 'medium' }, messages: req.messages, ...(req.system ? { system: req.system } : {}), ...(req.tools?.length ? { tools: req.tools } : {}) };
    // A request declined by a safety classifier is answered by another model of the same provider.
    if (!m.model.includes('haiku')) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
    let r: any;
    try { r = await this.claude!.beta.messages.create(params); } catch (e) {
      if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError) throw new ModelUnavailable();
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new ModelUnavailable('The model provider refused the platform key');
      if (e instanceof Anthropic.APIError) throw new ModelUnavailable('The model could not read this request', false);
      throw e;
    }
    const u = r.usage; const read = u.cache_read_input_tokens ?? 0; const write = u.cache_creation_input_tokens ?? 0;
    const cost = this.price(m, u.input_tokens + write * 1.25 + read * 0.1, u.output_tokens);
    if (r.stop_reason === 'refusal') throw new ModelUnavailable('The model declined this request for safety reasons', false);
    if (r.stop_reason === 'schema_enforcement_failed') throw new ModelUnavailable();
    return { content: r.content, stop_reason: r.stop_reason as string, model: r.model as string, usage: { input_tokens: u.input_tokens + read + write, output_tokens: u.output_tokens }, cost_micros: cost };
  }
  /** Any server with the common chat-completions format, for example a model hosted in the EU. */
  private async compatible(m: any, req: ModelRequest, max: number) {
    const messages: any[] = req.system ? [{ role: 'system', content: req.system }] : [];
    for (const x of req.messages) {
      if (typeof x.content === 'string') { messages.push({ role: x.role, content: x.content }); continue; }
      const text = x.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n'); const uses = x.content.filter((b) => b.type === 'tool_use'); const results = x.content.filter((b) => b.type === 'tool_result');
      for (const r of results) messages.push({ role: 'tool', tool_call_id: r.tool_use_id, content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content) });
      const images = x.content.filter((b) => b.type === 'image').map((b) => ({ type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } }));
      if (images.length) messages.push({ role: x.role, content: [...images, { type: 'text', text }] }); else if (text || uses.length) messages.push({ role: x.role, content: text || null, ...(uses.length ? { tool_calls: uses.map((u) => ({ id: u.id, type: 'function', function: { name: u.name, arguments: JSON.stringify(u.input) } })) } : {}) });
    }
    let r: Response;
    try { r = await fetch(`${config.OPENAI_COMPATIBLE_URL!.replace(/\/$/, '')}/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(100_000), headers: { 'content-type': 'application/json', authorization: `Bearer ${config.OPENAI_COMPATIBLE_KEY ?? ''}` }, body: JSON.stringify({ model: m.model, max_tokens: max, messages, ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) } : {}) }) }); } catch { throw new ModelUnavailable(); }
    if (r.status === 429 || r.status >= 500) throw new ModelUnavailable();
    if (!r.ok) throw new ModelUnavailable('The model could not read this request', false);
    const b: any = await r.json(); const c = b.choices?.[0]; const content: any[] = []; if (c?.message?.content) content.push({ type: 'text', text: c.message.content });
    for (const t of c?.message?.tool_calls ?? []) { let input: any; try { input = JSON.parse(t.function.arguments || '{}'); } catch { throw new ModelUnavailable('The model gave an unreadable answer'); } content.push({ type: 'tool_use', id: t.id, name: t.function.name, input }); }
    const usage = { input_tokens: b.usage?.prompt_tokens ?? 0, output_tokens: b.usage?.completion_tokens ?? 0 };
    return { content, stop_reason: c?.finish_reason === 'tool_calls' ? 'tool_use' : c?.finish_reason === 'length' ? 'max_tokens' : 'end_turn', model: b.model ?? m.model, usage, cost_micros: this.price(m, usage.input_tokens, usage.output_tokens) };
  }
}
