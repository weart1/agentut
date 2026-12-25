/** Files of the desktop app. The list is the same signed feed that the app checks for updates. */
export interface Download { os: 'macos' | 'windows'; arch: string; kind: 'dmg' | 'exe' | 'msi'; url: string; size: number; sha256: string }
export interface Release { version: string; released_at: string; notes: string[]; downloads: Download[] }
export async function release(): Promise<Release | null> {
  const url = process.env.DESKTOP_FEED_URL; if (!url) return null;
  try { const r = await fetch(url, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) }); if (!r.ok) return null; const f = (await r.json()) as Release; const own = new URL(url).origin; f.downloads = (f.downloads ?? []).filter((d) => d.url.startsWith(`${own}/`)); return f.downloads.length ? f : null; } catch { return null; }
}
