import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(a, n, 'ipv6');
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (!v) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPrivateIp(mapped[1]);
  if (/^::ffff:/i.test(ip)) return true;
  return blocked.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}
export class BlockedAddress extends Error { constructor(public readonly host: string, why: string) { super(`Address is not allowed: ${why}`); } }

export interface SafeOptions { method?: string; headers?: Record<string, string>; body?: string | Buffer; allowHosts?: string[]; timeoutMs?: number; maxBytes?: number; resolve?: (host: string) => Promise<string[]>; allowHttpLoopback?: boolean }
export interface SafeResponse { status: number; headers: Record<string, string>; body: Buffer }

/**
 * The only way out for agent traffic and customer webhooks. The host name is checked first, then every IP it
 * resolves to, and the connection goes to the checked IP. DNS rebinding and redirects cannot change the target.
 */
export async function safeFetch(url: string, o: SafeOptions = {}): Promise<SafeResponse> {
  let u: URL;
  try { u = new URL(url); } catch { throw new BlockedAddress(url, 'this is not a URL'); }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const testLoop = o.allowHttpLoopback === true && process.env.NODE_ENV === 'test' && host === '127.0.0.1';
  if (!testLoop) {
    if (u.protocol !== 'https:') throw new BlockedAddress(host, 'only https is supported');
    if (u.username || u.password) throw new BlockedAddress(host, 'credentials in the address');
    if (u.port && u.port !== '443') throw new BlockedAddress(host, 'port is not 443');
    if (isIP(host)) throw new BlockedAddress(host, 'use a host name, not an IP');
    if (o.allowHosts && !o.allowHosts.some((h) => h.toLowerCase() === host)) throw new BlockedAddress(host, 'it is not declared in the manifest');
  }
  const ips = testLoop ? ['127.0.0.1'] : await (o.resolve ?? (async (h) => (await lookup(h, { all: true })).map((a) => a.address)))(host);
  if (!ips.length || (!testLoop && ips.some(isPrivateIp))) throw new BlockedAddress(host, 'it leads to an internal network');
  const max = o.maxBytes ?? 2_000_000;
  return new Promise((ok, fail) => {
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)({ host: ips[0], servername: host, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: `${u.pathname}${u.search}`, method: o.method ?? 'GET', headers: { 'user-agent': 'Agentut-Gateway/1.0', ...o.headers, host: u.host }, timeout: o.timeoutMs ?? 10_000 }, (res) => {
      const chunks: Buffer[] = []; let n = 0;
      res.on('data', (c: Buffer) => { n += c.length; if (n > max) { req.destroy(new Error('The answer is too large')); return; } chunks.push(c); });
      res.on('end', () => ok({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), body: Buffer.concat(chunks) }));
      res.on('error', fail);
    });
    req.on('timeout', () => req.destroy(new Error('The server did not answer in time')));
    req.on('error', fail);
    if (o.body) req.write(o.body);
    req.end();
  });
}
/** A webhook address is checked when it is saved and again on every delivery. */
export async function assertPublicUrl(url: string) {
  const u = new URL(url); const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:' || isIP(host) || u.username || (u.port && u.port !== '443')) throw new BlockedAddress(host, 'use an https address with a host name');
  if (/(^|\.)(localhost|local|internal|intranet|corp|home|lan)$/i.test(host)) throw new BlockedAddress(host, 'it is an internal name');
  try { if ((await lookup(host, { all: true })).some((a) => isPrivateIp(a.address))) throw new BlockedAddress(host, 'it leads to an internal network'); } catch (e) { if (e instanceof BlockedAddress) throw e; /* unresolvable now: delivery checks again */ }
}
