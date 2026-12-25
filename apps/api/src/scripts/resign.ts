import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from '../core/config.js';
import type { Signer } from '../core/signer.js';
import { buildSigner, releaseSigner, signedPart } from '../modules/runs.js';

/**
 * After a change of keys signs every version of agents again: node dist/scripts/resign.js
 * The new keys are already in SIGNING_*_KEY, the public halves of the old ones in SIGNING_*_PREVIOUS (docs/runbooks/keys.md).
 * A version whose old signature is wrong is not touched: somebody has changed it, and it must not become trusted.
 */
export async function resign(url: string, build: Signer, release: Signer) {
  const c = new pg.Client({ connectionString: url }); await c.connect(); const out = { checked: 0, renewed: 0, wrong: [] as string[] };
  try {
    for (let last = '00000000-0000-0000-0000-000000000000'; ;) {
      const rows = (await c.query('select id, agent_id, version, package_hash, manifest, signature_build, signature_release from agent_versions where signature_build is not null and id > $1 order by id limit 500', [last])).rows; if (!rows.length) break; last = rows.at(-1).id;
      for (const v of rows) {
        out.checked++; const part = signedPart(v);
        if (!build.verify(part, v.signature_build) || (v.signature_release && !release.verify(part, v.signature_release))) { out.wrong.push(v.id); continue; }
        if (build.fresh(part, v.signature_build) && (!v.signature_release || release.fresh(part, v.signature_release))) continue;
        out.renewed += (await c.query('update agent_versions set signature_build = $2, signature_release = $3 where id = $1 and signature_build = $4', [v.id, await build.sign(part), v.signature_release ? await release.sign(part) : null, v.signature_build])).rowCount ?? 0;
      }
    }
    await c.query("insert into audit_log (actor_type, action, object_type, after) values ('system', 'signatures.renewed', 'agent_version', $1)", [JSON.stringify({ ...out, wrong: out.wrong.length })]); return out;
  } finally { await c.end(); }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await resign(config.DATABASE_SERVICE_URL, buildSigner, releaseSigner); console.log(`${r.checked} versions, ${r.renewed} signed again, ${r.wrong.length} with a wrong signature`); if (r.wrong.length) { console.log(r.wrong.join('\n')); process.exitCode = 2; } process.exit();
}
