'use client';
import NextLink from 'next/link';
import { createContext, useCallback, useContext, type ComponentProps } from 'react';

/** The site and the workspace can live at two addresses, for example agentut.site and app.agentut.site. */
export interface Hosts { site: string; work: string; here: 'site' | 'work' }
export const HostContext = createContext<Hosts | null>(null);
const FREE = /^\/(api|pay)(\/|$)/; const WORK = /^\/work([/?#]|$)/;
/** The full address when a page lives on the other host, else the path as it is. */
export const addressOf = (h: Hosts | null, to: string) => { if (!h || !/^\/(?!\/)/.test(to) || FREE.test(to)) return to; const at = WORK.test(to) ? 'work' : 'site'; return at === h.here ? to : h[at] + to; };
export function useAddress() { const h = useContext(HostContext); return useCallback((to: string) => addressOf(h, to), [h]); }
/** The link of the framework that also knows on which host a page lives. */
export function Link({ href, ...p }: ComponentProps<typeof NextLink>) { const at = useAddress(); return <NextLink href={typeof href === 'string' ? at(href) : href} {...p} />; }
