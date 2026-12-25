import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { expect, it } from 'vitest';

/** Every constant query of the API is prepared against the real schema, so a renamed column is found without a scenario. */
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
it('every query fits the schema', async () => {
  const at = new URL(process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres'); at.pathname = `/${process.env.TEST_DB}`; const c = new pg.Client({ connectionString: at.toString() }); await c.connect(); const bad: string[] = []; let n = 0;
  for (const f of files('src')) for (const m of readFileSync(f, 'utf8').matchAll(/(["`])((?:select|insert into|update|delete from|with) (?:\\.|(?!\1)[^\\])*)\1/gs)) {
    const q = m[2].replace(/\\(["`'])/g, '$1'); if (q.includes('${') || !/ (from|into|set|as) |nextval|pg_/.test(q)) continue; n++;
    try { await c.query(`prepare q_${n} as ${q}`); await c.query(`deallocate q_${n}`); } catch (e: any) { if (e.code === '42P18' || e.code === '3F000' || e.code === '42P01' && /vault|content/.test(e.message)) continue; bad.push(`${f}: ${e.message}: ${q.slice(0, 140)}`); }
  }
  await c.end(); expect(bad).toEqual([]); expect(n).toBeGreaterThan(600);
});
