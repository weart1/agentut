/** What a person wrote or chose before the sign-in. It lives in this tab until the shop is made. */
const KEY = 'agt_apply'; const FROM = 'agt_from';
type Wish = { email?: string; name?: string; /** Where to go when the shop is ready. */ next?: string };
export const keepApply = (v: Wish) => sessionStorage.setItem(KEY, JSON.stringify(v));
export function readApply(): Wish { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}'); } catch { return {}; } }
export const dropApply = () => sessionStorage.removeItem(KEY);
/** The landing page and the advertisement that brought the person, without anything about the person. */
export type From = { page: 'creators'; source?: string };
export const keepFrom = (v: From) => sessionStorage.setItem(FROM, JSON.stringify(v));
export function readFrom(): From | null { try { return JSON.parse(sessionStorage.getItem(FROM) ?? 'null'); } catch { return null; } }
