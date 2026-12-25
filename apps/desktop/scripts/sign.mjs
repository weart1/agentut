// Signs releases of the desktop app in the format of minisign (prehashed Ed25519).
//
//   node scripts/sign.mjs key                                   makes a pair of keys: the secret one goes to the vault of the release machine
//   node scripts/sign.mjs feed <folder> --version 1.2.0 --notes "First.|Second." [--security --reason "…"] --url https://downloads.agentut.com/desktop/1.2.0
//
// <folder> holds the files of the release: agentut-macos-aarch64.tar.gz, agentut-macos-x86_64.tar.gz, agentut-windows-x86_64.exe, agentut-windows-aarch64.exe,
// and what people download by hand: agentut-macos-<arch>.dmg and agentut-windows-<arch>.msi.
// The secret key is read from AGENTUT_UPDATE_SECRET and is never written anywhere.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
/** The secret is `id (8 bytes) + seed (32 bytes)` in base64; the public key is the string that minisign and the app understand. */
export function pair() { const { privateKey } = generateKeyPairSync('ed25519'); const secret = Buffer.concat([randomBytes(8), privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32)]).toString('base64'); return { secret, key: publicKey(secret) }; }
const open = (secret) => { const b = Buffer.from(secret, 'base64'); if (b.length !== 40) throw new Error('AGENTUT_UPDATE_SECRET has a wrong size'); return { id: b.subarray(0, 8), key: createPrivateKey({ key: Buffer.concat([PKCS8, b.subarray(8)]), format: 'der', type: 'pkcs8' }) }; };
export function publicKey(secret) { const { id, key } = open(secret); return Buffer.concat([Buffer.from('Ed'), id, createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32)]).toString('base64'); }
export function signature(data, secret, comment = 'Agentut') {
  const { id, key } = open(secret); const s = sign(null, createHash('blake2b512').update(data).digest(), key); const all = sign(null, Buffer.concat([s, Buffer.from(comment)]), key);
  return `untrusted comment: signature of Digital Demons LLC\n${Buffer.concat([Buffer.from('ED'), id, s]).toString('base64')}\ntrusted comment: ${comment}\n${all.toString('base64')}\n`;
}
/** `builds` is `{ 'macos-aarch64': { data, url } }`. */
export function feed({ version, notes, security = false, reason, released_at = new Date().toISOString(), builds, downloads = [] }, secret) {
  const json = JSON.stringify({ version, released_at, notes, security, ...(reason ? { reason } : {}), builds: Object.fromEntries(Object.entries(builds).map(([k, b]) => [k, { url: b.url, size: b.data.length, signature: signature(b.data, secret, `Agentut ${version} ${k}`) }])), ...(downloads.length ? { downloads } : {}) }, null, 2);
  return { json, signature: signature(Buffer.from(json), secret, `Agentut feed ${version}`) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [cmd, dir, ...rest] = process.argv.slice(2); const o = {}; for (let i = 0; i < rest.length; i++) { const k = rest[i].replace(/^--/, ''); o[k] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true; }
  if (cmd === 'key') { const p = pair(); console.log(`AGENTUT_UPDATE_KEY=${p.key}\nAGENTUT_UPDATE_SECRET=${p.secret}\n\nThe first one goes into the build. Keep the second one only in the vault of the release machine.`); }
  else if (cmd === 'feed' && dir && /^\d+\.\d+\.\d+$/.test(o.version ?? '') && o.notes && String(o.url ?? '').startsWith('https://')) {
    const secret = process.env.AGENTUT_UPDATE_SECRET; if (!secret) { console.error('AGENTUT_UPDATE_SECRET is not set'); process.exit(2); } if (o.security && !o.reason) { console.error('A security update needs --reason: people see it before the installation'); process.exit(2); }
    const files = { 'macos-aarch64': 'agentut-macos-aarch64.tar.gz', 'macos-x86_64': 'agentut-macos-x86_64.tar.gz', 'windows-x86_64': 'agentut-windows-x86_64.exe', 'windows-aarch64': 'agentut-windows-aarch64.exe' };
    // What people download from the site for the first time.
    const downloads = [['macos', 'aarch64', 'dmg'], ['macos', 'x86_64', 'dmg'], ['windows', 'x86_64', 'exe'], ['windows', 'aarch64', 'exe'], ['windows', 'x86_64', 'msi'], ['windows', 'aarch64', 'msi']].map(([os, arch, kind]) => ({ os, arch, kind, name: `agentut-${os}-${arch}.${kind}` })).filter((d) => existsSync(join(dir, d.name))).map(({ name, ...d }) => { const b = readFileSync(join(dir, name)); return { ...d, url: `${o.url}/${name}`, size: b.length, sha256: createHash('sha256').update(b).digest('hex') }; });
    const f = feed({ version: o.version, notes: String(o.notes).split('|').map((x) => x.trim()), security: !!o.security, reason: o.reason, builds: Object.fromEntries(Object.entries(files).map(([k, n]) => [k, { data: readFileSync(join(dir, n)), url: `${o.url}/${n}` }])), downloads }, secret);
    writeFileSync(join(dir, 'feed.json'), f.json); writeFileSync(join(dir, 'feed.json.minisig'), f.signature); console.log(`feed.json for ${o.version} is signed with ${publicKey(secret)}`);
  } else { console.error('Usage: sign.mjs key | sign.mjs feed <folder> --version X.Y.Z --notes "One.|Two." --url https://… [--security --reason "…"]'); process.exit(2); }
}
