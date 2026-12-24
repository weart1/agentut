import type { NextConfig } from 'next';

/** The console of employees. It has its own address and talks only to the console API, which is closed from the internet. */
const api = process.env.ADMIN_API_URL ?? 'http://localhost:4001';
export default {
  reactStrictMode: true, devIndicators: false, agentRules: false, poweredByHeader: false, output: 'standalone', outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  transpilePackages: ['@agentut/ui'],
  experimental: { optimizePackageImports: ['lucide-react'], agentUpgrade: false },
  rewrites: async () => [{ source: '/api/:path*', destination: `${api}/:path*` }],
  headers: async () => [{ source: '/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }, { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' }, { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] }],
} satisfies NextConfig;
