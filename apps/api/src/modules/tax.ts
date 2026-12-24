import { Injectable } from '@nestjs/common';
import { vatFormatOk } from '@agentut/shared';
import { config } from '../core/config.js';
import { Db } from '../core/db.js';
import { safeFetch } from '../core/safe-fetch.js';

export type VatResult = { state: 'valid'; name: string | null } | { state: 'invalid' } | { state: 'unavailable' };
/** Checks a VAT number in the official register. When the register does not answer, the order waits (EU-2). */
@Injectable()
export class Vat {
  constructor(private readonly db: Db) {}
  clean = (v: string) => v.toUpperCase().replace(/[\s.-]/g, '');
  async check(raw: string, country: string): Promise<VatResult> {
    const n = this.clean(raw);
    if (!vatFormatOk(n, country)) return { state: 'invalid' };
    const hit = await this.db.s.one("select * from vat_checks where number = $1 and checked_at > app_now() - interval '1 day'", [n]);
    if (hit) return hit.valid ? { state: 'valid', name: hit.name } : { state: 'invalid' };
    let r: { valid: boolean; name: string | null } | null;
    try { r = config.VAT_PROVIDER === 'vies' ? await this.register(n, country) : this.offline(n); } catch { r = null; }
    if (!r) return { state: 'unavailable' };
    await this.db.s.q('insert into vat_checks (number, valid, name) values ($1,$2,$3) on conflict (number) do update set valid = $2, name = $3, checked_at = app_now()', [n, r.valid, r.name]);
    return r.valid ? { state: 'valid', name: r.name } : { state: 'invalid' };
  }
  /** Test numbers: digits ending with 000 are invalid, with 999 the register is silent. */
  private offline(n: string) { const d = n.replace(/\D/g, ''); if (d.endsWith('999')) return null; return { valid: !d.endsWith('000'), name: null }; }
  private async register(n: string, country: string) {
    if (country === 'GB') { const r = await safeFetch(`https://api.service.hmrc.gov.uk/organisations/vat/check-vat-number/lookup/${n.replace(/^GB/, '')}`, { timeoutMs: 8000 }); if (r.status === 404) return { valid: false, name: null }; if (r.status !== 200) return null; return { valid: true, name: JSON.parse(r.body.toString()).target?.name ?? null }; }
    const r = await safeFetch('https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ countryCode: n.slice(0, 2), vatNumber: n.slice(2) }), timeoutMs: 8000 });
    if (r.status !== 200) return null;
    const b = JSON.parse(r.body.toString()); if (typeof b.valid !== 'boolean') return null;
    return { valid: b.valid, name: b.name ?? null };
  }
}
