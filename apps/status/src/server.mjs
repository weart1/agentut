import { createServer } from 'node:http';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { feed, page } from './page.mjs';

const EMPTY = { state: 'unknown', components: [], incidents: [], updated_at: new Date(0).toISOString() };
/**
 * Asks the platform every 30 seconds and looks at its parts from outside. When the platform is silent it shows the last known data and says so:
 * two failed checks in a row turn the part “Down” even if nobody has written a message yet.
 */
export function monitor({ api, probes = {}, file, timeout = 5000, ask = fetch }) {
  let last = EMPTY; const fails = {}; try { if (file) last = JSON.parse(readFileSync(file, 'utf8')); } catch { /* the first start */ }
  const get = (url) => ask(url, { signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'agentut-status' } });
  const check = async () => {
    let stale = false; const down = new Set();
    try { const r = await get(`${api}/v1/status`); if (!r.ok) throw new Error(String(r.status)); last = await r.json(); fails.api = 0; } catch { fails.api = (fails.api ?? 0) + 1; stale = true; if (fails.api > 1) down.add('*'); }
    await Promise.all(Object.entries(probes).map(async ([id, url]) => { try { const r = await get(url); if (r.status >= 500) throw new Error(String(r.status)); fails[id] = 0; } catch { fails[id] = (fails[id] ?? 0) + 1; if (fails[id] > 1) down.add(id); } }));
    const components = last.components.map((c) => ((down.has('*') || down.has(c.id)) && c.state !== 'maintenance' ? { ...c, state: 'major' } : c)); const state = components.length === 0 ? (down.size ? 'major' : 'unknown') : components.some((c) => c.state === 'major') ? 'major' : components.every((c) => c.state === 'operational') ? 'operational' : 'degraded';
    current = { ...last, components, state, stale, updated_at: new Date().toISOString() };
    if (!stale && file) { try { writeFileSync(`${file}.new`, JSON.stringify(last)); renameSync(`${file}.new`, file); } catch { /* the page works without a copy on disk */ } }
    return current;
  };
  let current = { ...last, stale: true }; return { check, now: () => current };
}

const FONTS = new Map(['agentut-sans', 'agentut-sans-g'].map((n) => [`/${n}.woff2`, readFileSync(new URL(`./fonts/${n}.woff2`, import.meta.url))]));
const HEADERS = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'strict-transport-security': 'max-age=63072000; includeSubDomains' };
export function site({ watch, api, home, base, ask = fetch }) {
  const send = (res, code, type, body, extra = {}) => { res.writeHead(code, { ...HEADERS, 'content-type': type, 'cache-control': 'public, max-age=15', ...extra }); res.end(body); };
  const html = (res, code, message) => send(res, code, 'text/html; charset=utf-8', page(watch.now(), { site: home, message }), message ? { 'cache-control': 'no-store' } : {});
  const post = (path, body, ip) => ask(`${api}${path}`, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  return createServer(async (req, res) => {
    const url = new URL(req.url, base); const ip = req.socket.remoteAddress ?? '';
    try {
      if (req.method === 'POST' && url.pathname === '/subscribe') {
        let text = ''; for await (const c of req) { text += c; if (text.length > 2000) return send(res, 413, 'text/plain', 'Too long'); } const email = new URLSearchParams(text).get('email') ?? '';
        const r = await post('/v1/status/subscribe', { email }, ip).catch(() => null); return html(res, r?.ok ? 200 : r && r.status < 500 ? 400 : 503, r?.ok ? 'We sent you a link. Open it to confirm.' : r && r.status === 429 ? 'Too many tries. Wait a minute.' : r && r.status < 500 ? 'Check the email address.' : 'We can’t save the address now. Try again later.');
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain', 'Not allowed');
      if (FONTS.has(url.pathname)) return send(res, 200, 'font/woff2', FONTS.get(url.pathname), { 'cache-control': 'public, max-age=31536000, immutable' });
      if (url.pathname === '/healthz') return send(res, 200, 'text/plain', 'ok');
      if (url.pathname === '/status.json') return send(res, 200, 'application/json', JSON.stringify(watch.now()), { 'access-control-allow-origin': '*' });
      if (url.pathname === '/feed.xml') return send(res, 200, 'application/atom+xml; charset=utf-8', feed(watch.now(), base));
      if (url.pathname !== '/') return send(res, 404, 'text/html; charset=utf-8', '<!doctype html><html lang="en"><title>Not found</title><p>This page does not exist. <a href="/">Open the status page</a></p></html>');
      const token = url.searchParams.get('confirm') ?? url.searchParams.get('stop'); if (!token) return html(res, 200);
      const stop = url.searchParams.has('stop'); const r = await post('/v1/status/confirm', { token, stop }, ip).catch(() => null); return html(res, r?.ok ? 200 : 400, r?.ok ? (stop ? 'You will not get messages any more.' : 'Done. You will get messages about outages.') : 'This link is old or already used.');
    } catch { send(res, 500, 'text/plain', 'Something went wrong. Refresh the page.'); }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env; const api = env.API_URL ?? 'http://localhost:4000'; const home = env.APP_URL ?? 'http://localhost:3000'; const port = Number(env.PORT ?? 3002);
  const watch = monitor({ api, probes: { web: env.PROBE_WEB ?? `${home}/robots.txt` }, file: env.STATUS_FILE }); await watch.check(); setInterval(() => void watch.check(), Number(env.CHECK_SECONDS ?? 30) * 1000).unref();
  site({ watch, api, home, base: env.STATUS_URL ?? `http://localhost:${port}` }).listen(port, () => console.log(`Status page on ${port}`));
}
