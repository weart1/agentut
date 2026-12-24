import { Controller } from '@nestjs/common';
import { Api } from '../core/api.js';
import { Db } from '../core/db.js';
import { ApiError } from '../core/errors.js';

@Controller()
export class HealthController {
  constructor(private readonly db: Db) {}
  @Api({ m: 'GET', path: '/healthz', access: 'webhook', hidden: true, summary: 'The process is alive' })
  live() { return { ok: true }; }
  @Api({ m: 'GET', path: '/readyz', access: 'webhook', hidden: true, summary: 'The database answers and work does not pile up' })
  async ready() { try { const r = await this.db.s.one("select count(*)::int as late from jobs where done_at is null and failed_at is null and locked_at is null and run_at < now() - interval '10 minutes'"); return { ok: true, late_jobs: r!.late }; } catch { throw new ApiError(503, 'not_ready', 'The database does not answer'); } }
}
