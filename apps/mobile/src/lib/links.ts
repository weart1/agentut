/** Addresses of the site and links inside notifications, turned into screens of the app. */
const RULES: [RegExp, (m: RegExpExecArray, q: URLSearchParams) => string][] = [
  [/^\/agents\/my\/([\w-]+)\/setup$/, (m) => `/setup/${m[1]}`], [/^\/agents\/my\/([\w-]+)/, (m) => `/my/${m[1]}`], [/^\/agents\/([\w-]+)/, (m) => `/agent/${m[1]}`],
  [/^\/approvals\/([\w-]+)$/, (m) => `/approval/${m[1]}`], [/^\/approvals$/, () => '/approvals'], [/^\/runs\/([\w-]+)/, (m) => `/run/${m[1]}`], [/^\/messages\/([\w-]+)/, (m) => `/message/${m[1]}`], [/^\/messages$/, () => '/messages'],
  [/^\/orders/, () => '/orders'], [/^\/subscriptions/, () => '/subscriptions'], [/^\/app\/profile|^\/security/, () => '/security'], [/^\/connections/, () => '/connections'], [/^\/company/, () => '/company'], [/^\/supplier/, () => '/supplier'], [/^\/app\/agents|^\/app$/, () => '/'], [/^\/(explore|catalog|search)/, () => '/explore'],
];
/** Screens that a link of the app itself may open. Anything else is ignored. */
const OWN = /^\/(setup|my|agent|approval|run|message)\/[\w-]+$|^\/(approvals|messages|orders|subscriptions|security|connections|company|supplier|explore|offline|share|care)?$/;
export function screenOf(link: string | null | undefined): string | null {
  if (!link) return null; let path = link; let q = new URLSearchParams();
  const m = /^(agentut|https):\/\/(.*)$/.exec(link); if (m) { const rest = m[1] === 'https' ? m[2]!.replace(/^[^/]*/, '') : `/${m[2]!.replace(/^\/+/, '')}`; path = rest || '/'; }
  const at = path.indexOf('?'); if (at >= 0) { q = new URLSearchParams(path.slice(at + 1)); path = path.slice(0, at); } if (!path.startsWith('/') || path.startsWith('//')) return null; path = path.replace(/\/$/, '') || '/';
  if (m?.[1] === 'agentut' && OWN.test(path)) return path;
  for (const [r, f] of RULES) { const x = r.exec(path); if (x) return f(x, q); }
  return null;
}
