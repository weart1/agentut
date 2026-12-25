import { createHmac } from 'node:crypto';
import { config } from './config.js';
import { sha256 } from './crypto.js';

const h = (k: string | Buffer, v: string) => createHmac('sha256', k).update(v).digest();
interface Creds { id: string; secret: string; token?: string; until: number }
let cached: Creds | null = null;
/** A worker is a whole machine, not a container: its role is told by the service of the machine, second version only. */
async function machine(at: string): Promise<any> {
  const ask = async (path: string, init: RequestInit) => { const r = await fetch(`${at}/latest/${path}`, { ...init, signal: AbortSignal.timeout(3000) }).catch(() => null); if (!r?.ok) throw new Error('No AWS credentials for this process'); return r.text(); };
  const headers = { 'x-aws-ec2-metadata-token': await ask('api/token', { method: 'PUT', headers: { 'x-aws-ec2-metadata-token-ttl-seconds': '300' } }) };
  const role = (await ask('meta-data/iam/security-credentials/', { headers })).trim(); return JSON.parse(await ask(`meta-data/iam/security-credentials/${role}`, { headers }));
}
async function creds(): Promise<Creds> {
  if (cached && cached.until > Date.now() + 60_000) return cached;
  const e = process.env;
  if (e.AWS_ACCESS_KEY_ID && e.AWS_SECRET_ACCESS_KEY) return { id: e.AWS_ACCESS_KEY_ID, secret: e.AWS_SECRET_ACCESS_KEY, token: e.AWS_SESSION_TOKEN, until: Infinity };
  const url = e.AWS_CONTAINER_CREDENTIALS_FULL_URI ?? (e.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI ? `http://169.254.170.2${e.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI}` : null);
  const c = url ? await (await fetch(url, { headers: e.AWS_CONTAINER_AUTHORIZATION_TOKEN ? { authorization: e.AWS_CONTAINER_AUTHORIZATION_TOKEN } : {} })).json() as any : await machine(e.AWS_EC2_METADATA_SERVICE_ENDPOINT ?? 'http://169.254.169.254');
  return (cached = { id: c.AccessKeyId, secret: c.SecretAccessKey, token: c.Token, until: Date.parse(c.Expiration) });
}
/** Signature Version 4 for the two services we call: KMS and S3. */
export async function signAws(p: { service: string; region: string; method: string; url: string; body: string | Buffer; headers?: Record<string, string> }): Promise<Record<string, string>> {
  const c = await creds(); const u = new URL(p.url);
  const amz = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''); const day = amz.slice(0, 8); const hash = sha256(p.body as any);
  const headers: Record<string, string> = { ...p.headers, host: u.host, 'x-amz-date': amz, 'x-amz-content-sha256': hash, ...(c.token ? { 'x-amz-security-token': c.token } : {}) };
  const names = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const get = (n: string) => headers[Object.keys(headers).find((k) => k.toLowerCase() === n)!].trim();
  const query = [...u.searchParams].map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)]).sort().map((x) => x.join('=')).join('&');
  const canonical = [p.method, u.pathname, query, ...names.map((n) => `${n}:${get(n)}`), '', names.join(';'), hash].join('\n');
  const scope = `${day}/${p.region}/${p.service}/aws4_request`;
  const key = h(h(h(h(`AWS4${c.secret}`, day), p.region), p.service), 'aws4_request');
  const sig = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', amz, scope, sha256(canonical)].join('\n')).digest('hex');
  delete headers.host;
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${c.id}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}` };
}
/** One question to KMS. The region stands in the address of the key. */
export async function kms(arn: string, action: string, body: Record<string, unknown>): Promise<any> {
  const region = arn.split(':')[3]; const url = config.KMS_ENDPOINT ?? `https://kms.${region}.amazonaws.com/`; const payload = JSON.stringify(body);
  const headers = await signAws({ service: 'kms', region, method: 'POST', url, body: payload, headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `TrentService.${action}` } });
  const r = await fetch(url, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error(`KMS ${action} failed with ${r.status}`);
  return r.json();
}
/** Puts one new object. The bucket keeps it for a fixed time and lets nobody change it, so its digest goes along. */
export async function putObject(bucket: string, region: string, key: string, body: Buffer, endpoint = process.env.S3_ENDPOINT): Promise<void> {
  const url = endpoint ? `${endpoint}/${bucket}/${key}` : `https://${bucket}.s3.${region}.amazonaws.com/${key}`;
  const headers = await signAws({ service: 's3', region, method: 'PUT', url, body, headers: { 'content-type': 'application/x-ndjson', 'x-amz-checksum-sha256': Buffer.from(sha256(body as any), 'hex').toString('base64') } });
  const r = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(body), signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`The storage answered ${r.status}`);
}
