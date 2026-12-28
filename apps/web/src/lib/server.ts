import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';

const API = process.env.API_URL ?? 'http://localhost:4000';
/** The same names as in apps/api/src/core/session.ts. */
const NAMES = process.env.WORK_URL ? ['agt_all_at', 'agt_all_rt'] : ['agt_at', 'agt_rt'];
/** Reads data while the page is drawn on the server. The person is known by the same cookie. */
export const load = cache(async <T = any,>(path: string): Promise<{ data: T | null; status: number }> => {
  const [jar, head] = await Promise.all([cookies(), headers()]); const at = jar.get(NAMES[0])?.value; const pass: Record<string, string> = {};
  if (at) pass.cookie = `${NAMES[0]}=${at}`; for (const k of [process.env.COUNTRY_HEADER ?? 'x-client-country', 'x-forwarded-for', 'user-agent']) { const v = head.get(k); if (v) pass[k] = v; }
  try { const r = await fetch(API + path, { headers: pass, cache: 'no-store', signal: AbortSignal.timeout(5000) }); return { data: r.ok ? await r.json() : null, status: r.status }; } catch { return { data: null, status: 0 }; }
});
export async function must<T = any>(path: string): Promise<T | null> { const r = await load<T>(path); if (r.status === 404) notFound(); return r.data; }
/** Whether the visitor is likely in the EU or the UK: cookies that aren’t needed wait for a yes there. */
export const signedIn = async () => { const j = await cookies(); return NAMES.some((n) => j.has(n)); };
