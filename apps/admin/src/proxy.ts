import { NextResponse, type NextRequest } from 'next/server';

/** Only our own scripts run in the console, and it talks to nothing outside of its own address. */
export function proxy(req: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64'); const dev = process.env.NODE_ENV !== 'production';
  const csp = [`default-src 'self'`, `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob:`, `font-src 'self'`, `connect-src 'self'${dev ? ' ws:' : ''}`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`].join('; ');
  const headers = new Headers(req.headers); headers.set('x-nonce', nonce); headers.set('content-security-policy', csp);
  const res = NextResponse.next({ request: { headers } }); res.headers.set('content-security-policy', csp); return res;
}
export const config = { matcher: [{ source: '/((?!api|_next/static|_next/image|favicon|icon).*)' }] };
