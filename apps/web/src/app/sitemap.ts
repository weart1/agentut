import type { MetadataRoute } from 'next';

export const dynamic = 'force-dynamic';
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const web = process.env.WEB_URL ?? 'http://localhost:3000'; const api = process.env.API_URL ?? 'http://localhost:4000'; const get = async (p: string) => { try { return (await (await fetch(api + p, { cache: 'no-store' })).json()).items ?? []; } catch { return []; } };
  const [agents, cats, docs] = await Promise.all([get('/v1/agents?limit=100&sort=new'), get('/v1/categories'), get('/v1/documents')]);
  return ['', '/explore', '/categories', '/business', '/pricing', '/sell', '/start/creators', '/security', '/help', '/docs', '/apps'].map((p) => ({ url: web + p })).concat(agents.map((a: any) => ({ url: `${web}/agents/${a.slug}` })), cats.map((c: any) => ({ url: `${web}/categories/${c.slug}` })), docs.map((d: any) => ({ url: `${web}/legal/${d.slug}` })));
}
