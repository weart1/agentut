'use client';
import { api } from '@agentut/ui';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSWRConfig } from 'swr';
import { useMe } from './me';

type Event = { kind?: string; type?: string; [k: string]: any }; type Listener = (e: Event) => void;
const Ctx = createContext<{ on: (l: Listener) => () => void; send: (m: Event) => void; live: boolean }>({ on: () => () => {}, send: () => {}, live: false });
/** One live connection for the whole site. After a break it returns by itself and the pages ask for everything they missed. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const { me } = useMe(); const id = me?.id; const set = useRef(new Set<Listener>()); const sock = useRef<WebSocket | null>(null); const [live, setLive] = useState(false); const { mutate } = useSWRConfig();
  useEffect(() => {
    if (!id) return; let stop = false; let wait = 1000; let timer: ReturnType<typeof setTimeout>; let ping: ReturnType<typeof setInterval>; let soon: ReturnType<typeof setTimeout>;
    const open = async () => {
      if (stop) return;
      try {
        const t = await api.post<{ ticket: string; url: string }>('/v1/ws/ticket'); if (stop) return; const w = new WebSocket(`${t.url}?ticket=${encodeURIComponent(t.ticket)}`); sock.current = w;
        w.onopen = () => { wait = 1000; setLive(true); ping = setInterval(() => { if (w.readyState === 1) w.send('{"type":"ping"}'); }, 25_000); set.current.forEach((l) => l({ type: 'live' })); };
        w.onmessage = (m) => { let e: Event; try { e = JSON.parse(m.data); } catch { return; } if (e.kind) { clearTimeout(soon); soon = setTimeout(() => void mutate((k) => typeof k === 'string' && (k === '/v1/me' || k.startsWith('/v1/approvals') || k.startsWith('/v1/notifications'))), 300); } set.current.forEach((l) => l(e)); };
        w.onclose = () => { clearInterval(ping); setLive(false); if (!stop) { timer = setTimeout(open, wait + Math.random() * 500); wait = Math.min(30_000, wait * 2); } };
      } catch { timer = setTimeout(open, wait); wait = Math.min(30_000, wait * 2); }
    };
    void open(); return () => { stop = true; clearTimeout(timer); clearInterval(ping); sock.current?.close(); };
  }, [id, mutate]);
  const on = useCallback((l: Listener) => { set.current.add(l); return () => void set.current.delete(l); }, []);
  const send = useCallback((m: Event) => { if (sock.current?.readyState === 1) sock.current.send(JSON.stringify(m)); }, []);
  return <Ctx.Provider value={{ on, send, live }}>{children}</Ctx.Provider>;
}
export function useLive(fn: Listener) { const { on, send, live } = useContext(Ctx); const ref = useRef(fn); ref.current = fn; useEffect(() => on((e) => ref.current(e)), [on]); return { send, live }; }
