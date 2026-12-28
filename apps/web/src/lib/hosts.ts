/** Where the site and the workspace live. Without WORK_URL both are at one address. */
export function hosts() { const site = process.env.WEB_URL; const work = process.env.WORK_URL; return site && work ? { site: new URL(site).origin, work: new URL(work).origin } : null; }
/** The address a person should be sent to when the page lives on the other host. */
export function elsewhere(h: { site: string; work: string } | null, host: string | null, path: string, search: string): string | null {
  if (!h || !host || /\.\w+$/.test(path)) return null; // pictures and other files are the same everywhere
  const here = host === new URL(h.work).host; const work = path === '/work' || path.startsWith('/work/');
  if (here) return path === '/' ? `${h.work}/work` : work ? null : h.site + path + search;
  return work && host === new URL(h.site).host ? h.work + path + search : null;
}
