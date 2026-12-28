'use client';
import { api, Avatar, ButtonLink, cn, Count, Icon, Menu } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { usePathname } from 'next/navigation';
import { useRouter } from '@/lib/router';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { signInUrl, useMe, type Me } from '@/lib/me';
import { Search } from './search';

export const Logo = () => <Link href="/" aria-label="Agentut, home page" className="flex min-h-11 shrink-0 items-center gap-2"><span aria-hidden className="flex size-9 items-center justify-center rounded-ctl gradient-hero"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="text-page"><path d="M3.5 17 10 2.8 16.5 17M6 12.4h8" /></svg></span><span className="text-xl font-medium tracking-tight max-lg:hidden">Agentut</span></Link>;
export async function signOut() { await api.post('/v1/auth/logout').catch(() => {}); localStorage.removeItem('agt_refreshed'); location.href = '/'; }
const Item = ({ href, icon, label, count, on }: { href: string; icon: string; label: string; count?: number; on?: boolean }) => <Link href={href} aria-current={on ? 'page' : undefined} className={cn('relative flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-ctl px-2.5 text-sm font-medium hover:bg-line', on && 'text-brand')}><Icon name={icon} size={22} /><span className="max-xl:sr-only">{label}</span>{!!count && <Count n={count} className="absolute right-0 top-0" />}</Link>;
function Profile({ me }: { me: Me }) {
  const router = useRouter(); const go = (label: string, icon: string, href: string) => ({ label, icon, run: () => router.push(href) });
  return <Menu label={`${me.name || me.email}, account menu`} button={<span className="flex size-11 items-center justify-center"><Avatar name={me.name || me.email} src={me.photo_url} size={36} /></span>} items={[go('My agents', 'spark', '/app/agents'), go('Orders', 'bag', '/orders'), go('Saved agents', 'saved', '/saved'), go('Profile and security', 'user', '/app/profile'), ...me.companies.map((c) => go(c.name, 'building', `/company?org=${c.id}`)), !me.companies.length && go('Create a company', 'building', '/company/new'), ...me.suppliers.map((s) => go(`${s.name} (selling)`, 'store', `/supplier?s=${s.id}`)), !me.suppliers.length && go('Start selling', 'store', '/sell'), go('Help', 'question', '/help'), { label: 'Sign out', icon: 'logout', run: () => void signOut() }]} />;
}
export function Header() {
  const { me } = useMe(); const path = usePathname(); const [ready, setReady] = useState(false); useEffect(() => setReady(true), []);
  return (
    <div className="sticky top-0 z-30 bg-page pt-2"><header className="wrap"><div className="flex items-center gap-2 rounded-head bg-panel px-3 py-2 sm:gap-3">
      <Logo /><div className="min-w-0 flex-1"><Suspense fallback={<div className="h-12 rounded-ctl border border-control bg-page" />}><Search /></Suspense></div>
      <nav aria-label="Main" className="hidden items-center sm:flex"><Item href="/explore" icon="apps" label="Explore" on={path === '/explore' || path.startsWith('/categories')} /><Item href="/business" icon="building" label="For business" on={path === '/business'} /><Item href="/sell" icon="store" label="Sell" on={path === '/sell'} />{me && <><Item href="/messages" icon="chat" label="Messages" count={me.unread_chats} on={path.startsWith('/messages')} /><Item href="/app/notifications" icon="bell" label="Notifications" count={me.unread} on={path === '/app/notifications'} /></>}</nav>
      {me ? <Profile me={me} /> : <span className={cn('flex items-center gap-1', (!ready || me === undefined) && 'invisible')}><Link href={signInUrl(path === '/' ? '/app' : path)} className="flex min-h-11 items-center rounded-ctl px-2 text-sm font-medium hover:bg-line max-sm:hidden">Sign in</Link><ButtonLink href={signInUrl(path === '/' ? '/app' : path)} size="md">Sign up</ButtonLink></span>}
    </div></header></div>
  );
}
export function BottomBar() {
  const { me } = useMe(); const path = usePathname(); const items = [{ href: '/', icon: 'apps', label: 'Explore', on: path === '/' || /^\/(explore|categories|search|agents\/(?!my))/.test(path) }, { href: '/app/agents', icon: 'spark', label: 'My agents', on: path.startsWith('/app/agents') || path.startsWith('/agents/my') || path === '/app' }, { href: '/approvals', icon: 'hand', label: 'Approvals', n: me?.approvals, on: path.startsWith('/approvals') }, { href: '/messages', icon: 'chat', label: 'Messages', n: me?.unread_chats, on: path.startsWith('/messages') }, { href: '/app/profile', icon: 'user', label: 'Profile', on: path === '/app/profile' }];
  return <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-30 border-t bg-page pb-[env(safe-area-inset-bottom)] sm:hidden"><ul className="grid grid-cols-5">{items.map((i) => <li key={i.label}><Link href={i.href} aria-current={i.on ? 'page' : undefined} className={cn('relative flex h-14 flex-col items-center justify-center gap-0.5 text-xs', i.on ? 'font-semibold text-brand' : 'text-muted')}><Icon name={i.icon} size={24} /><span className="max-w-full truncate px-0.5">{i.label}</span>{!!i.n && <Count n={i.n} className="absolute left-1/2 top-0.5 ml-1.5" />}</Link></li>)}</ul></nav>;
}

// ---- cabinets: a menu on the left, a list of sections above on small screens ----
export type NavItem = { href: string; icon: string; label: string; count?: number } | false | null | undefined;
export type NavGroup = { title?: string; items: NavItem[] };
export function Cabinet({ groups, top, children, label }: { groups: NavGroup[]; top?: ReactNode; children: ReactNode; label: string }) {
  const path = usePathname(); const [open, setOpen] = useState(false); useEffect(() => setOpen(false), [path]);
  const all = groups.flatMap((g) => g.items.filter(Boolean)) as Exclude<NavItem, false | null | undefined>[]; const now = [...all].sort((a, b) => b.href.length - a.href.length).find((i) => path === i.href || (path.startsWith(`${i.href}/`) && !all.some((x) => x.href.startsWith(`${i.href}/`))));
  const list = <div className="flex flex-col gap-4">{groups.map((g, n) => <div key={n}>{g.title && <p className="mb-1 px-3 text-xs font-medium text-muted">{g.title}</p>}<ul className="flex flex-col gap-0.5">{(g.items.filter(Boolean) as typeof all).map((i) => <li key={i.href}><Link href={i.href} aria-current={now === i ? 'page' : undefined} className={cn('flex min-h-11 items-center gap-3 rounded-ctl px-3 text-sm', now === i ? 'bg-accent font-semibold text-violet' : 'hover:bg-panel')}><Icon name={i.icon} size={20} />{i.label}{!!i.count && <Count n={i.count} className="ml-auto" />}</Link></li>)}</ul></div>)}</div>;
  return (
    <div className="wrap flex flex-1 flex-col gap-4 pb-28 pt-4 sm:pb-12 lg:flex-row lg:gap-8 lg:pt-6">
      <aside className="shrink-0 lg:w-56"><div className="lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">{top && <div className="mb-3">{top}</div>}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-3 rounded-ctl bg-panel px-4 text-sm font-medium lg:hidden"><Icon name="menu" size={20} />{now?.label ?? label}<Icon name={open ? 'up' : 'down'} size={18} className="ml-auto" /></button>
        <nav aria-label={label} className={cn('max-lg:mt-2 max-lg:rounded-card max-lg:border max-lg:p-2', !open && 'max-lg:hidden')}>{list}</nav></div></aside>
      <main id="main" className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
