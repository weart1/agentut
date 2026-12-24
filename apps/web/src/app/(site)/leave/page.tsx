import { ButtonLink, Note } from '@agentut/ui';

export const metadata = { title: 'You are leaving Agentut', robots: { index: false } };
/** Shows the real address before a person leaves the site from a message or a description. */
export default async function Page({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  const { to } = await searchParams; let u: URL | null = null; try { const x = new URL(String(to)); if (/^https?:$/.test(x.protocol)) u = x; } catch { /* not an address */ }
  return <div className="wrap flex max-w-xl flex-col gap-5 py-8"><h1 className="text-title font-bold">You are leaving Agentut</h1>{u ? <><p>This link was written by another person or an agent. It leads to:</p><p className="break-all rounded-card bg-panel p-4 font-mono text-sm"><b>{u.host}</b>{u.pathname}{u.search}</p><Note tone="warning">Don’t enter your Agentut password, codes or card number there. A purchase outside Agentut has no protection and no refund.</Note><div className="flex flex-wrap gap-3"><ButtonLink href="/">Stay on Agentut</ButtonLink><a href={u.href} rel="noopener noreferrer nofollow" className="inline-flex min-h-12 items-center rounded-ctl bg-panel px-5 font-medium hover:bg-line">Open the site</a></div></> : <><p>This address is not correct.</p><ButtonLink href="/" className="self-start">Go to the home page</ButtonLink></>}</div>;
}
