'use client';
import { supplierCan, type SupplierRight, type SupplierRole } from '@agentut/shared';
import { Avatar, Empty, Icon, Load, Menu, Note, setSupplier, statusName, useApi } from '@agentut/ui';
import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import { NeedMe, type Me } from '@/lib/me';
import { appealHref } from './appeal';
import { Cabinet } from './shell';

const KEY = 'agt_supplier'; const Ctx = createContext<any>(null);
/** The supplier account that is open: its profile and what this person may do in it. */
export const useSupplier = () => useContext(Ctx) as { s: any; can: (r: SupplierRight) => boolean; reload: () => Promise<unknown> };
export const SupplierCabinet = ({ children }: { children: ReactNode }) => <Suspense><NeedMe>{(me) => <Pick me={me}>{children}</Pick>}</NeedMe></Suspense>;
function Pick({ me, children }: { me: Me; children: ReactNode }) {
  const asked = useSearchParams().get('s'); const [id] = useState(() => { const all = me.suppliers.map((s) => s.id); let kept: string | null = null; try { kept = localStorage.getItem(KEY); } catch { /* no storage */ } const v = [asked, kept].find((x) => x && all.includes(x)) ?? all[0] ?? null; setSupplier(v); return v; });
  useEffect(() => { try { if (id) localStorage.setItem(KEY, id); } catch { /* no storage */ } }, [id]);
  if (!id) return <main id="main" className="wrap flex-1 py-16"><Empty icon="store" text="You don’t have a supplier account yet" about="It takes two minutes. You can build and test agents before the identity check." action={{ label: 'Start selling', href: '/supplier/new' }} /></main>;
  return <Frame me={me} id={id}>{children}</Frame>;
}
function Frame({ me, id, children }: { me: Me; id: string; children: ReactNode }) {
  const q = useApi('/v1/supplier/profile'); const o = useApi('/v1/supplier/overview?days=30', { refreshInterval: 60_000 }); const s = q.data; const can = (r: SupplierRight) => !!s && supplierCan(s.role as SupplierRole, r, s.granted); const now = me.suppliers.find((x) => x.id === id)!; const path = usePathname(); const c = o.data;
  const top = <Menu label="Supplier account" align="left" button={<span className="flex min-h-14 w-full items-center gap-3 rounded-card border p-2.5 text-left lg:w-56"><Avatar square name={now.name} src={s?.logo_url} size={36} /><span className="min-w-0 flex-1"><b className="block truncate text-sm">{now.name}</b><span className="block text-xs text-muted">{statusName(now.role)}</span></span><Icon name="down" size={16} /></span>} items={[...me.suppliers.filter((x) => x.id !== id).map((x) => ({ label: x.name, icon: 'store', run: () => location.assign(`/supplier?s=${x.id}`) })), { label: 'Public profile', icon: 'eye', run: () => location.assign(`/suppliers/${now.slug}`) }, { label: 'My agents as a buyer', icon: 'spark', run: () => location.assign('/app/agents') }]} />;
  return <Cabinet label="Supplier menu" top={top} groups={[
    { items: [{ href: '/supplier', icon: 'chart', label: 'Overview' }, { href: '/supplier/agents', icon: 'spark', label: 'My agents', count: c ? c.fixes + c.ready : 0 }, can('reply') && { href: '/supplier/messages', icon: 'chat', label: 'Messages', count: c?.waiting_chats }, can('reply') && { href: '/supplier/cases', icon: 'headset', label: 'Requests', count: c ? c.cases + c.refunds : 0 }, { href: '/supplier/reviews', icon: 'star', label: 'Reviews' }, can('reply') && { href: '/supplier/projects', icon: 'hammer', label: 'Custom work' }] },
    { title: 'Money', items: [can('withdraw') && { href: '/supplier/sales', icon: 'cart', label: 'Sales' }, can('withdraw') && { href: '/supplier/wallet', icon: 'wallet', label: 'Wallet' }, { href: '/supplier/analytics', icon: 'chart', label: 'Analytics' }] },
    { title: 'Growth', items: [{ href: '/supplier/demand', icon: 'target', label: 'Demand' }, { href: '/supplier/awards', icon: 'award', label: 'Awards and level' }, { href: '/supplier/promotion', icon: 'megaphone', label: 'Promotion' }] },
    { title: 'Account', items: [{ href: '/supplier/team', icon: 'people', label: 'Team and keys' }, { href: '/supplier/claude', icon: 'code', label: 'Claude Code' }, { href: '/supplier/settings', icon: 'settings', label: 'Settings' }, { href: '/docs', icon: 'book', label: 'Developer docs' }] },
  ]}>
    {s && s.status === 'suspended' && <Note tone="danger" className="mb-6" title="This account is paused by Agentut">{s.status_reason}. Your buyers keep what they paid for. <a className="font-medium underline" href={appealHref('supplier', s.id)}>Appeal the decision</a></Note>}
    {s && !path.startsWith('/supplier/settings') && s.verification === 'action_needed' && <Note tone="warning" className="mb-6" title="The identity check needs something from you">{s.verification_note ?? 'Open Settings to see what is missing'}. <a className="font-medium underline" href="/supplier/settings">Open Settings</a></Note>}
    <Load q={q}>{() => <Ctx.Provider value={{ s, can, reload: q.mutate }}>{children}</Ctx.Provider>}</Load></Cabinet>;
}
/** A page that a role may not open says who can help, it doesn't pretend to be empty. */
export function Allowed({ right, children }: { right: SupplierRight; children: ReactNode }) { const { can } = useSupplier(); return can(right) ? <>{children}</> : <Empty icon="lock" text="Your role can’t open this page" about="Ask the owner of the supplier account for this right." />; }
