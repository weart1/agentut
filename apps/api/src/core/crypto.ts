import { createCipheriv, createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, randomInt, sign, timingSafeEqual, verify, type KeyObject } from 'node:crypto';

/** Checks an Ed25519 signature made with a raw 32-byte public key. */
export const signedBy = (raw: Buffer, text: string, signature: string) => { try { return verify(null, Buffer.from(text), createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' }), Buffer.from(signature, 'base64url')); } catch { return false; } };
export const sha256 = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
export const token = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export const digits = (n: number): string => Array.from({ length: n }, () => randomInt(10)).join('');
export const hmac = (key: string | Buffer, v: string | Buffer): string => createHmac('sha256', key).update(v).digest('hex');
export const safeEqual = (a: string, b: string): boolean => { const x = Buffer.from(sha256(a)); const y = Buffer.from(sha256(b)); return timingSafeEqual(x, y); };

/** Key order never changes the fingerprint an approval is bound to. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}
export const fingerprint = (v: unknown): string => sha256(canonical(v));

/** AES-256-GCM: nonce(12) | tag(16) | data. The context is authenticated, so a blob cannot be moved to another owner. */
export function seal(key: Buffer, data: Buffer, context: string): Buffer {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function open(key: Buffer, sealed: Buffer, context: string): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)); d.setAAD(Buffer.from(context)); d.setAuthTag(sealed.subarray(12, 28));
  return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
}

export interface Signer { sign(data: string): string; verify(data: string, sig: string): boolean; publicKey: string }
/** Without a key the development one is used: it is the same in every process, and production refuses to start without real keys. */
export function ed25519Signer(pemOrNull: string | undefined, name = 'dev'): Signer {
  const priv: KeyObject = pemOrNull ? createPrivateKey(Buffer.from(pemOrNull, 'base64').toString('utf8')) : createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), createHash('sha256').update(`agentut development key: ${name}`).digest()]), format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(priv);
  return {
    sign: (d) => sign(null, Buffer.from(d), priv).toString('base64'),
    verify: (d, s) => { try { return verify(null, Buffer.from(d), pub, Buffer.from(s, 'base64')); } catch { return false; } },
    publicKey: pub.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}
export function verifyEd25519(publicKeyB64: string, data: string, sigB64: string): boolean {
  try { return verify(null, Buffer.from(data), createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' }), Buffer.from(sigB64, 'base64')); } catch { return false; }
}

// RFC 6238, compatible with every authenticator app.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const base32 = (b: Buffer): string => { let bits = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); return (bits.match(/.{1,5}/g) ?? []).map((c) => B32[parseInt(c.padEnd(5, '0'), 2)]).join(''); };
const unbase32 = (s: string): Buffer => { const bits = [...s.replace(/=+$/, '')].map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join(''); return Buffer.from((bits.match(/.{8}/g) ?? []).map((x) => parseInt(x, 2))); };
export function totp(secret: string, at = Date.now(), step = 0): string {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(Math.floor(at / 30000) + step));
  const h = createHmac('sha1', unbase32(secret)).update(buf).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const totpOk = (secret: string, code: string, at = Date.now()): boolean => [-1, 0, 1].some((s) => safeEqual(totp(secret, at, s), code));
