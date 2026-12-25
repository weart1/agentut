import { metrics, SpanKind, SpanStatusCode, trace, type Attributes } from '@opentelemetry/api';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { config } from './config.js';
import { Db } from './db.js';

/**
 * Metrics and traces for the team that keeps the platform alive. They hold numbers and names from our own code:
 * no person, no company, no address with an identifier, no text (SEC-10). Without OTEL_EXPORTER_OTLP_ENDPOINT
 * nothing is sent and the calls below cost nothing.
 */
const on = !!process.env.OTEL_EXPORTER_OTLP_ENDPOINT; let stop: (() => Promise<void>) | null = null;
if (on) { const { NodeSDK } = await import('@opentelemetry/sdk-node'); process.env.OTEL_SERVICE_NAME ??= 'agentut-api'; const sdk = new NodeSDK({ instrumentations: [] }); sdk.start(); stop = () => sdk.shutdown(); }
const meter = metrics.getMeter('agentut'); const tracer = trace.getTracer('agentut');
const SECONDS = { unit: 's', advice: { explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 3, 5, 10, 30, 60, 120, 300] } };
const requests = meter.createHistogram('http.server.request.duration', SECONDS);
const jobs = meter.createHistogram('agentut.job.duration', SECONDS);
const runs = meter.createHistogram('agentut.run.duration', SECONDS);
const starts = meter.createHistogram('agentut.run.start_delay', SECONDS);
const models = meter.createHistogram('agentut.model.duration', SECONDS);
const cost = meter.createCounter('agentut.model.cost', { unit: 'USD' });
const steps = meter.createCounter('agentut.gateway.steps');
const payments = meter.createCounter('agentut.payment.events');
const security = meter.createCounter('agentut.security.events');

/** One place for a measured piece of work: a span and its result. */
export async function traced<T>(name: string, attributes: Attributes, fn: () => Promise<T>): Promise<T> {
  if (!on) return fn();
  return tracer.startActiveSpan(name, { attributes }, async (s) => { try { return await fn(); } catch (e) { s.setStatus({ code: SpanStatusCode.ERROR, message: (e as Error).name }); throw e; } finally { s.end(); } });
}
export const measure = {
  /** The template of the address is recorded, never the address itself. */
  request(method: string, route: string, status: number, ms: number) { requests.record(ms / 1000, { 'http.request.method': method, 'http.route': route, 'http.response.status_code': status }); },
  requestSpan(method: string, route: string, status: number, started: number) { if (on && route !== '/readyz' && route !== '/healthz') { const s = tracer.startSpan(`${method} ${route}`, { kind: SpanKind.SERVER, startTime: started, attributes: { 'http.request.method': method, 'http.route': route, 'http.response.status_code': status } }); if (status >= 500) s.setStatus({ code: SpanStatusCode.ERROR }); s.end(); } },
  job(kind: string, result: 'ok' | 'retry' | 'failed', ms: number) { jobs.record(ms / 1000, { kind, result }); },
  runStarted(format: string, delayMs: number) { starts.record(Math.max(0, delayMs) / 1000, { format }); },
  run(format: string, trigger: string, status: string, fault: string | null | undefined, ms: number) { runs.record(Math.max(0, ms) / 1000, { format, trigger, status, fault: fault ?? 'none' }); },
  model(provider: string, result: 'ok' | 'error', ms: number, micros = 0) { models.record(ms / 1000, { provider, result }); if (micros) cost.add(micros / 1e6, { provider }); },
  step(kind: string, status: string) { steps.add(1, { kind, status }); },
  security(kind: string, severity: string) { security.add(1, { kind, severity }); },
  payment(provider: string, type: string, result: string) { payments.add(1, { provider, type, result }); },
};

/** The state of the whole platform, read once a minute by the workers. Several workers send the same numbers, so boards take the largest one. */
export const PULSE = `select
  (select count(*) from jobs where done_at is null and failed_at is null and locked_at is null and greatest(run_at, created_at) < now() - interval '1 minute')::int as jobs_late,
  (select coalesce(extract(epoch from now() - min(greatest(run_at, created_at))), 0) from jobs where done_at is null and failed_at is null and locked_at is null and run_at < now())::int as jobs_oldest_seconds,
  (select count(*) from jobs where failed_at > now() - interval '1 day')::int as jobs_failed_day,
  (select count(*) from runs where status = 'running')::int as runs_active,
  (select count(*) from runs where status = 'queued')::int as runs_queued,
  (select count(*) from approvals where status = 'pending')::int as approvals_waiting,
  (select count(*) from security_events where status = 'open' and severity = 'critical')::int as security_critical,
  (select count(*) from security_events where status = 'open' and severity = 'high')::int as security_high,
  (select coalesce(extract(epoch from now() - min(l.at)), 0) from audit_log l, audit_copies c where c.source = 'audit_log' and l.id > c.last_id)::int as journal_waiting_seconds,
  (select count(*) from recon_mismatches where resolved_at is null)::int as money_mismatches,
  (select coalesce(abs(sum(debit) - sum(credit)), 0) from ledger_lines where tx_id in (select id from ledger_tx order by id desc limit 5000))::bigint as ledger_difference_micros`;
@Injectable()
export class Telemetry implements OnModuleDestroy {
  constructor(private readonly db: Db) {}
  /** Processes that do background work also report the state of the platform. */
  report() {
    if (!on) return; let last: Record<string, number> = {}; const names = ['jobs_late', 'jobs_oldest_seconds', 'jobs_failed_day', 'runs_active', 'runs_queued', 'approvals_waiting', 'security_critical', 'security_high', 'journal_waiting_seconds', 'money_mismatches', 'ledger_difference_micros'];
    const gauges = names.map((n) => [n, meter.createObservableGauge(`agentut.pulse.${n}`)] as const);
    meter.addBatchObservableCallback(async (r) => { try { last = (await this.db.s.one(PULSE))!; if (!config.AUDIT_BUCKET) last.journal_waiting_seconds = 0; } catch { return; } for (const [n, g] of gauges) r.observe(g, Number(last[n])); }, gauges.map((x) => x[1]));
  }
  async onModuleDestroy() { await stop?.().catch(() => {}); stop = null; }
}
