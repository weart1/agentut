import * as Network from 'expo-network';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';
import useSWR, { mutate, SWRConfig, type SWRConfiguration } from 'swr';
import { boot, client, forget, load, netNow, onNet, queue, setConfirm, setEnded, tokens } from './core';
import * as device from './device';
import { startPush, stopPush } from './push';
import { showWork } from './surface';
import { checkPhone, forgetTrust } from './trust';
import { Confirm } from '../ui/confirm';

export interface Me { id: string; email: string; name: string | null; mfa: boolean; approvals: number; unread: number; unread_chats: number; companies: { id: string; name: string; role: string; plan: string }[]; suppliers: { id: string; name: string; slug: string; role: string; status: string }[]; [k: string]: any }
interface Session { ready: boolean; signedIn: boolean; enter: (r: any) => Promise<void>; signOut: () => Promise<void>; dropAccount: () => Promise<void>; /** Opens a page of the site for the same person. */ site: (path: string) => Promise<void> }
const Ctx = createContext<Session>({ ready: false, signedIn: false, enter: async () => {}, signOut: async () => {}, dropAccount: async () => {}, site: async () => {} });
export const useSession = () => useContext(Ctx);
export const useNet = () => useSyncExternalStore(onNet, netNow, netNow);
export const useQueue = () => useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
export function useApi<T = any>(path: string | null, o?: SWRConfiguration<T>) { const { ready } = useSession(); return useSWR<T>(ready ? path : null, load, o); }
/** Data of the person. A visitor without an account asks for nothing. */
export function useMine<T = any>(path: string | null, o?: SWRConfiguration<T>) { const { signedIn } = useSession(); return useApi<T>(signedIn ? path : null, o); }
export const useMe = () => useMine<Me>('/v1/me').data;
/** Asks the server again for everything whose address begins so. */
export const again = (...starts: string[]) => mutate((k) => typeof k === 'string' && starts.some((s) => k.startsWith(s)));

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false); const [signedIn, setIn] = useState(false); const [ask, setAsk] = useState<((ok: boolean) => void) | null>(null); const router = useRouter();
  useEffect(() => { setConfirm(() => new Promise<boolean>((ok) => setAsk(() => (v: boolean) => { setAsk(null); ok(v); }))); setEnded(() => { setIn(false); router.replace('/sign-in?ended=1' as any); }); void boot().then(async () => { setIn(!!(await tokens.read())); setReady(true); }); }, [router]);
  const enter = useCallback(async (r: any) => { await client.enter(r); await mutate(() => true, undefined, { revalidate: false }); setIn(true); }, []);
  const leave = useCallback(async () => { stopPush(); await forget(); setIn(false); router.replace('/sign-in' as any); }, [router]);
  const signOut = useCallback(async () => { try { await client.post('/v1/auth/logout'); } catch { /* the phone forgets everything even without a connection */ } await leave(); }, [leave]);
  const site = useCallback(async (path: string) => { const { url } = await client.post('/v1/auth/browser/start', { next: path }); await WebBrowser.openAuthSessionAsync(url, 'agentut://'); await again('/v1/'); }, []);
  useEffect(() => { if (signedIn) { void startPush(router); void queue.flush(); void checkPhone(); } else forgetTrust(); }, [signedIn, router]); useLive(signedIn);
  const value = useMemo(() => ({ ready, signedIn, enter, signOut, dropAccount: leave, site }), [ready, signedIn, enter, signOut, leave, site]);
  return <SWRConfig value={SWR}><Ctx.Provider value={value}>{children}{ask && <Confirm done={ask} />}</Ctx.Provider></SWRConfig>;
}
const SWR: SWRConfiguration = {
  dedupingInterval: 2000, shouldRetryOnError: (e: any) => !!e?.offline || e?.status >= 500, errorRetryCount: 3, isVisible: () => AppState.currentState !== 'background',
  initFocus(call) { let was = String(AppState.currentState); const s = AppState.addEventListener('change', (now) => { if (/inactive|background/.test(was) && now === 'active') call(); was = now; }); return () => s.remove(); },
  initReconnect(call) { const s = Network.addNetworkStateListener((e) => { if (e.isConnected) call(); }); return () => s.remove(); },
};

// ---- live events ----
type Live = { kind: string; [k: string]: any }; const listeners = new Set<(e: Live) => void>(); let socket: WebSocket | null = null;
export const tell = (x: unknown) => { if (socket?.readyState === 1) socket.send(JSON.stringify(x)); };
export function useEvents(f: (e: Live) => void) { const r = useRef(f); r.current = f; useEffect(() => { const l = (e: Live) => r.current(e); listeners.add(l); return () => void listeners.delete(l); }, []); }
/** What another device did is seen here within a moment, not after a restart (APP-1). */
const TOUCH: Record<string, string[]> = { chat: ['/v1/conversations', '/v1/me'], order: ['/v1/installations', '/v1/orders', '/v1/subscriptions'], run: ['/v1/runs', '/v1/installations', '/v1/me'], approval: ['/v1/approvals', '/v1/me', '/v1/runs'], notification: ['/v1/notifications', '/v1/me', '/v1/approvals', '/v1/installations'] };
function useLive(on: boolean) {
  useEffect(() => {
    if (!on) return; let stop = false; let wait = 1000; let timer: ReturnType<typeof setTimeout>; let ping: ReturnType<typeof setInterval>;
    const open = async () => {
      if (stop || AppState.currentState === 'background') return;
      try {
        const { ticket, url } = await client.post('/v1/ws/ticket'); if (stop) return; const s = new WebSocket(`${url}?ticket=${encodeURIComponent(ticket)}`); socket = s;
        s.onopen = () => { wait = 1000; ping = setInterval(() => tell({ type: 'ping' }), 25_000); listeners.forEach((f) => f({ kind: 'live' })); void again('/v1/installations', '/v1/approvals', '/v1/me', '/v1/conversations'); };
        s.onmessage = (m) => { let e: Live; try { e = JSON.parse(String(m.data)); } catch { return; } listeners.forEach((f) => f(e)); if (e.type !== 'typing' && TOUCH[e.kind]) void again(...TOUCH[e.kind]!); if (e.kind === 'run') void showWork(String(e.run)); };
        s.onclose = () => { clearInterval(ping); if (socket === s) socket = null; if (!stop) timer = setTimeout(open, wait = Math.min(wait * 2, 60_000)); };
      } catch { if (!stop) timer = setTimeout(open, wait = Math.min(wait * 2, 60_000)); }
    };
    void open(); const s = AppState.addEventListener('change', (now) => { if (now === 'active' && !socket) { clearTimeout(timer); void open(); } if (now === 'background') socket?.close(); });
    return () => { stop = true; clearTimeout(timer); clearInterval(ping); s.remove(); socket?.close(); socket = null; };
  }, [on]);
}
