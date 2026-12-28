'use client';
import { useApi } from '@agentut/ui';
import { usePathname } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { createContext, useContext, useEffect, type ReactNode } from 'react';

export interface Me { id: string; email: string; name: string; photo_url: string | null; country: string; state: string | null; region: string; timezone: string; status: string; plan: string; plan_renews_at: string | null; onboarding: any; history_days: number; totp_enabled: boolean; hide_read: boolean; hide_typing: boolean; month_limit_cents: number | null; delete_at: string | null; passkeys: number; recovery_codes: number; unread: number; approvals: number; unread_chats: number; companies: { id: string; name: string; role: string; plan: string; department_id: string | null; status: string }[]; suppliers: { id: string; name: string; slug: string; role: string; status: string; verification: string }[]; reauth_until: string | null; country_name?: string }
const Ctx = createContext<{ signed: boolean }>({ signed: false });
export const SignedProvider = ({ signed, children }: { signed: boolean; children: ReactNode }) => <Ctx.Provider value={{ signed }}>{children}</Ctx.Provider>;
/** Who is signed in. `undefined` while loading, `null` for a guest. */
export function useMe() { const { signed } = useContext(Ctx); const q = useApi<Me>(signed ? '/v1/me' : null, { refreshInterval: 60_000, keepPreviousData: true }); return { me: !signed || q.error?.status === 401 ? null : q.data, reload: q.mutate, error: q.error }; }
export const signInUrl = (to: string) => `/sign-in?next=${encodeURIComponent(to)}`;
/** Pages of a cabinet: a guest goes to the sign-in page and comes back. */
export function NeedMe({ children }: { children: (me: Me) => ReactNode }) {
  const { me } = useMe(); const router = useRouter(); const path = usePathname();
  useEffect(() => { if (me === null) router.replace(signInUrl(path + location.search)); }, [me, router, path]);
  return me ? <>{children(me)}</> : null;
}
export function safeNext(v: string | null | undefined, fallback = '/app') { return v && /^\/(?!\/|\\)/.test(v) ? v : fallback; }
