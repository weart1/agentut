// The command line of AWS with JSON in and JSON out. Shared by the scripts of a release.
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** `terraform output -raw rollout` of infra/terraform/stacks/platform: as a file or in the variable ROLLOUT. */
export const settings = (file) => { const text = file ? readFileSync(file, 'utf8') : process.env.ROLLOUT; if (!text) throw new Error('Give the settings: --settings file or the variable ROLLOUT (terraform output -raw rollout)'); return JSON.parse(text); };
export const client = (region) => (service, command, input = {}, extra = []) => new Promise((ok, bad) => {
  execFile('aws', [service, command, '--region', region, '--output', 'json', '--cli-input-json', JSON.stringify(input), ...extra], { maxBuffer: 1 << 26 }, (e, out, err) => (e ? bad(new Error(`aws ${service} ${command}: ${(err || e.message).trim().slice(0, 600)}`)) : ok(out.trim() ? JSON.parse(out) : {})));
});
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26 }); if (r.status !== 0) throw new Error(`${cmd} ${args[0]}: ${(r.stderr || r.error?.message || '').trim().slice(0, 600)}`); return r.stdout.trim(); };
export const pause = (seconds) => new Promise((r) => setTimeout(r, seconds * 1000 / Number(process.env.ROLLOUT_HASTE ?? 1)));
export const option = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? or : process.argv[i + 1]; };
const from = Date.now(); export const say = (s) => console.log(`${new Date().toISOString().slice(11, 19)}  ${String(Math.round((Date.now() - from) / 1000)).padStart(5)} s  ${s}`);

/** A release is a list of digests signed by the key of the pipeline. Nothing else can be rolled out. */
export async function signed(cloud, s, version) {
  if (!/^[0-9a-z][0-9a-z.-]{4,60}$/.test(version ?? '')) throw new Error('Give the version of a build');
  const read = (kind) => run('aws', ['s3', 'cp', '--region', s.region, '--only-show-errors', `s3://${s.releases}/releases/${version}.${kind}`, '-']); const text = read('json'); const signature = read('sig');
  const r = await cloud('kms', 'verify', { KeyId: s.release_key, MessageType: 'DIGEST', SigningAlgorithm: 'ECDSA_SHA_256', Message: Buffer.from(sha256(text), 'hex').toString('base64'), Signature: signature }); if (!r.SignatureValid) throw new Error('The signature of the release is wrong');
  const list = JSON.parse(text); if (list.version !== version) throw new Error(`The list is for ${list.version}, not for ${version}`); return list;
}
