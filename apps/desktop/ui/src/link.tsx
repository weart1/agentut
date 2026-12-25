import type { AnchorHTMLAttributes } from 'react';
import { host } from './bridge';
import { go } from './route';

/** Addresses of the site that have their own screen here. Everything else opens on the site. */
const HERE: [RegExp, string][] = [[/^\/agents\/my\/([\w-]+)$/, '/agent/$1'], [/^\/agents\/my$/, '/'], [/^\/approvals\/([\w-]+)$/, '/approval/$1'], [/^\/runs\/([\w-]+)$/, '/run/$1'], [/^\/(approvals|activity|folders|local|undo|update|settings|new|agent|approval|run|plan)(\/.*)?$/, '/$1$2'], [/^\/$/, '/']];
export function inside(href: string) { const p = href.split(/[?#]/)[0]!; for (const [re, to] of HERE) if (re.test(p)) return p.replace(re, to); return null; }
export const openSite = (path: string, window = false) => host('site', { path, window });

export default function Link({ href, onClick, children, prefetch: _p, replace: _r, scroll: _s, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string | { pathname?: string }; prefetch?: unknown; replace?: boolean; scroll?: boolean }) {
  const h = typeof href === 'string' ? href : href.pathname ?? '/'; const to = inside(h);
  return <a {...rest} href={to ? `#${to}` : h} onClick={(e) => { onClick?.(e); if (e.defaultPrevented) return; e.preventDefault(); if (to) go(to); else if (/^https:/.test(h)) void host('link', { url: h }); else void openSite(h); }}>{children}</a>;
}
