import type { NextConfig } from 'next';

const api = process.env.API_URL ?? 'http://localhost:4000';
export default {
  reactStrictMode: true, agentRules: false, poweredByHeader: false, output: 'standalone', outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  transpilePackages: ['@agentut/ui'],
  experimental: { optimizePackageImports: ['lucide-react'], agentUpgrade: false },
  rewrites: async () => [{ source: '/api/:path*', destination: `${api}/:path*` }, { source: '/pay/:path*', destination: `${api}/pay/:path*` }],
  headers: async () => [{ source: '/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' }, { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] }],
} satisfies NextConfig;
