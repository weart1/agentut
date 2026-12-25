import { useSyncExternalStore } from 'react';

const now = () => location.hash.slice(1) || '/';
export const go = (to: string) => { if (to !== now()) location.hash = to; };
export const back = () => history.back();
export const useRoute = () => { const r = useSyncExternalStore((f) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, now); const [, screen = '', ...rest] = r.split('?')[0]!.split('/'); return { path: r, screen, id: rest[0], rest }; };
