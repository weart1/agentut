import { useSyncExternalStore } from 'react';
/** What the search has found. It lives only in memory and goes away with the app. */
export type Kind = 'photos' | 'videos' | 'contacts' | 'apps'; export interface Found { items: any[]; size: number; count: number; usage?: boolean }
let all: Partial<Record<Kind, Found>> = {}; const on = new Set<() => void>(); const get = () => all;
export function setFound(k: Kind, v: Found | undefined) { all = { ...all, [k]: v }; on.forEach((f) => f()); }
export const useFound = () => useSyncExternalStore((f) => { on.add(f); return () => void on.delete(f); }, get, get);
