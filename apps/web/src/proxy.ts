import { NextResponse, type NextRequest } from 'next/server';
import { elsewhere, hosts } from './lib/hosts';

/** Only our own scripts run on the pages, and only with the number made for this answer. */
export function proxy(req: NextRequest) {
  const to = elsewhere(hosts(), req.headers.get('host'), req.nextUrl.pathname, req.nextUrl.search); if (to) return NextResponse.redirect(to, 307);
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64'); const dev = process.env.NODE_ENV !== 'production'; const ws = process.env.WS_ORIGIN ?? 'ws://localhost:4000';
  const csp = [`default-src 'self'`, `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `font-src 'self'`, `connect-src 'self' ${ws}`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`].join('; ');
  const headers = new Headers(req.headers); headers.set('x-nonce', nonce); headers.set('x-path', req.nextUrl.pathname + req.nextUrl.search); headers.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers } }); res.headers.set('content-security-policy', csp); return res;
}
export const config = { matcher: [{ source: '/((?!api|\\.well-known|pay|_next/static|_next/image|favicon|icon|robots.txt|sitemap.xml).*)' }] };
