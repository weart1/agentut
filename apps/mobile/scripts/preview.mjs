// Shows the browser build of the app next to a local API. Only for looking and for tests: this build is never published.
import { createServer, request } from 'node:http'; import { readFile } from 'node:fs/promises'; import { extname, join, normalize } from 'node:path'; import { fileURLToPath } from 'node:url';
const dir = fileURLToPath(new URL('../dist/', import.meta.url)); const port = Number(process.env.PORT ?? 3010); const api = new URL(process.env.AGENTUT_API ?? 'http://localhost:4000');
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.json': 'application/json', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
const pass = (req, res) => { const r = request({ host: api.hostname, port: api.port || 80, method: req.method, path: req.url, headers: { ...req.headers, host: api.host } }, (a) => { res.writeHead(a.statusCode, a.headers); a.pipe(res); }); r.on('error', () => { res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"error":{"code":"unavailable","message":"The local API is not running"}}'); }); req.pipe(r); };
createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (path.startsWith('/v1/')) return pass(req, res);
  const file = normalize(join(dir, path)); const inside = file.startsWith(dir); for (const f of [inside && extname(file) ? file : null, join(dir, 'index.html')]) { if (!f) continue; try { const b = await readFile(f); res.writeHead(200, { 'content-type': TYPE[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); return res.end(b); } catch { /* the next one */ } }
  res.writeHead(404); res.end('Build the app first: pnpm --filter @agentut/mobile web');
}).listen(port, '127.0.0.1', () => console.log(`Preview on http://localhost:${port}`));
