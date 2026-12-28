/** What a person wrote in the request on the home page. It lives in this tab until the shop is made. */
const KEY = 'agt_apply';
export const keepApply = (v: { email: string; name: string }) => sessionStorage.setItem(KEY, JSON.stringify(v));
export function readApply(): { email?: string; name?: string } { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}'); } catch { return {}; } }
export const dropApply = () => sessionStorage.removeItem(KEY);
