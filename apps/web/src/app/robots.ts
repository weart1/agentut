import type { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots { return { rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/app', '/orders', '/messages', '/approvals', '/company', '/supplier/', '/checkout', '/leave'] }, sitemap: `${process.env.WEB_URL ?? 'http://localhost:3000'}/sitemap.xml` }; }
