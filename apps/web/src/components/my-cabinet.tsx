'use client';
import type { ReactNode } from 'react';
import { NeedMe } from '@/lib/me';
import { Cabinet } from './shell';

export function MyCabinet({ children }: { children: ReactNode }) {
  return <NeedMe>{(me) => <Cabinet label="My account" groups={[
    { items: [{ href: '/work', icon: 'rocket', label: 'Workspace' }, { href: '/app/agents', icon: 'spark', label: 'My agents' }, { href: '/approvals', icon: 'hand', label: 'Approvals', count: me.approvals }, { href: '/messages', icon: 'chat', label: 'Messages', count: me.unread_chats }, { href: '/activity', icon: 'history', label: 'Activity' }, { href: '/schedules', icon: 'calendar', label: 'Schedules' }, { href: '/access', icon: 'shield', label: 'Access' }, { href: '/connections', icon: 'plug', label: 'Connections' }] },
    { title: 'Money', items: [{ href: '/balance', icon: 'wallet', label: 'Balance and limits' }, { href: '/subscriptions', icon: 'refresh', label: 'Subscriptions' }, { href: '/orders', icon: 'bag', label: 'Orders' }, { href: '/projects', icon: 'hammer', label: 'Custom work' }] },
    { title: 'Account', items: [{ href: '/app/notifications', icon: 'bell', label: 'Notifications', count: me.unread }, { href: '/app/profile', icon: 'user', label: 'Profile and security' }, { href: '/app/data', icon: 'database', label: 'My data' }, { href: '/saved', icon: 'saved', label: 'Saved agents' }, { href: '/support', icon: 'headset', label: 'Requests' }] },
  ]}>{children}</Cabinet>}</NeedMe>;
}
