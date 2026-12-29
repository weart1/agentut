import type { NextConfig } from 'next';

const api = process.env.API_URL ?? 'http://localhost:4000';
export default {
  reactStrictMode: true, devIndicators: false, agentRules: false, poweredByHeader: false, output: 'standalone', outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  transpilePackages: ['@agentut/ui'],
  experimental: { optimizePackageImports: ['lucide-react'], agentUpgrade: false },
  // Programs look for the sign-in page of the MCP server at these addresses (RFC 9728 and RFC 8414).
  rewrites: async () => [{ source: '/.well-known/oauth-authorization-server', destination: `${api}/v1/oauth/server` }, { source: '/.well-known/oauth-protected-resource/api/v1/mcp', destination: `${api}/v1/oauth/resource/agents` }, { source: '/.well-known/oauth-protected-resource/api/v1/mcp/supplier', destination: `${api}/v1/oauth/resource/studio` }, { source: '/api/:path*', destination: `${api}/:path*` }],
  headers: async () => [{ source: '/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), payment=()' }, { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }] }],
} satisfies NextConfig;
