/** The cleaning helper (P-06). All of this runs on the phone: photos, contacts and the list of apps are not sent anywhere. */
export interface Photo { id: string; uri: string; width: number; height: number; at: number; size: number; /** Exact copy of the bytes. */ digest?: string; /** 64-bit picture hash, 16 hex digits. */ look?: string; favorite?: boolean }
export interface Video { id: string; uri: string; name: string; size: number; seconds: number; at: number }
export interface Person { id: string; name: string; phones: string[]; emails: string[]; fields: number }
export interface App { id: string; name: string; size: number | null; lastUsed: number | null; system: boolean; work: boolean; signIn: boolean; category?: string | null }
export interface Group<T> { id: string; items: T[]; /** Which one looks best to keep. It is a hint, nothing is chosen for the person. */ keep: string }

const DAY = 86_400_000;
const bits = (n: number) => { let c = 0; while (n) { n &= n - 1; c++; } return c; };
export function distance(a: string, b: string) { let d = 0; for (let i = 0; i < 16; i += 4) d += bits(parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16)); return d; }
const better = (a: Photo, b: Photo) => Number(!!b.favorite) - Number(!!a.favorite) || b.width * b.height - a.width * a.height || b.size - a.size || a.at - b.at;

/** Copies and near copies. Near copies must be close in time too, so two different sunsets never land in one group. */
export function duplicatePhotos(all: Photo[]): Group<Photo>[] {
  const parent = new Map(all.map((p) => [p.id, p.id])); const root = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(x, r); return r; }; const join = (a: string, b: string) => parent.set(root(a), root(b));
  const same = new Map<string, string>(); for (const p of all) if (p.digest) { const k = same.get(p.digest); if (k) join(k, p.id); else same.set(p.digest, p.id); }
  const byTime = all.filter((p) => p.look).sort((a, b) => a.at - b.at);
  for (let i = 0; i < byTime.length; i++) for (let j = i + 1; j < byTime.length && byTime[j]!.at - byTime[i]!.at <= 10 * 60_000; j++) if (distance(byTime[i]!.look!, byTime[j]!.look!) <= 6) join(byTime[i]!.id, byTime[j]!.id);
  const groups = new Map<string, Photo[]>(); for (const p of all) groups.set(root(p.id), [...(groups.get(root(p.id)) ?? []), p]);
  return [...groups.values()].filter((g) => g.length > 1).map((g) => { const items = [...g].sort(better); return { id: items[0]!.id, items, keep: items[0]!.id }; }).sort((a, b) => freed(b) - freed(a));
}
/** Space that goes away when everything except the kept one is deleted. */
export const freed = (g: Group<{ id: string; size: number }>) => g.items.reduce((n, x) => n + (x.id === g.keep ? 0 : x.size), 0);
export const LARGE = 100_000_000;
export const largeVideos = (all: Video[]) => all.filter((v) => v.size >= LARGE).sort((a, b) => b.size - a.size);

const digits = (s: string) => s.replace(/\D/g, '').slice(-9); const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
/** Two records are alike when they share a number or an address, or have the same full name and nothing against it. */
export function similarContacts(all: Person[]): Group<Person>[] {
  const parent = all.map((_, i) => i); const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!))); const seen = new Map<string, number>();
  const link = (k: string, i: number) => { const j = seen.get(k); if (j === undefined) seen.set(k, i); else parent[root(i)] = root(j); };
  all.forEach((p, i) => { for (const x of p.phones) { const d = digits(x); if (d.length >= 7) link(`p:${d}`, i); } for (const x of p.emails) if (x.includes('@')) link(`e:${x.trim().toLowerCase()}`, i); const n = words(p.name); if (n.includes(' ')) link(`n:${n}`, i); });
  const groups = new Map<number, Person[]>(); all.forEach((p, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), p]));
  return [...groups.values()].filter((g) => g.length > 1).map((g) => { const items = [...g].sort((a, b) => b.fields - a.fields); return { id: items[0]!.id, items, keep: items[0]!.id }; });
}

const KEEP: [RegExp, string][] = [
  [/bank|\bpay(?:ments?|pal)?\b|wallet|credit|finance|invest|broker|tax|insur/i, 'Money app'],
  [/authenticator|password|\bvault\b|passkey|\b2fa\b|\bvpn\b/i, 'Needed to sign in'],
  [/health|medical|doctor|pharmacy|insulin|glucose/i, 'Health app'],
];
/** Why an app is better kept. The person still decides. */
export const keepReason = (a: App): string | null => (a.system ? 'System app' : a.work ? 'App of your company' : a.signIn ? 'Needed to sign in' : KEEP.find(([r]) => r.test(`${a.name} ${a.id.replace(/\./g, ' ')} ${a.category ?? ''}`))?.[1] ?? null);
/** Not opened for 60 days, largest first. Without access to usage the list comes without frequency. */
export function rareApps(all: App[], now: number, hasUsage: boolean): (App & { reason: string | null; days: number | null })[] {
  return all.filter((a) => !a.system || a.lastUsed !== null).filter((a) => !hasUsage || a.lastUsed === null || now - a.lastUsed > 60 * DAY).map((a) => ({ ...a, reason: keepReason(a), days: hasUsage && a.lastUsed !== null ? Math.floor((now - a.lastUsed) / DAY) : null }))
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || (b.size ?? 0) - (a.size ?? 0));
}
export const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(/\.0$/, '')} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} bytes`);
/** What was asked to be deleted and what is still there. */
export const leftovers = <T extends { id: string }>(asked: T[], after: Set<string>) => asked.filter((x) => after.has(x.id));
