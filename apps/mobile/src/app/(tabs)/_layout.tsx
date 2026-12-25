import { Tabs } from 'expo-router/js-tabs';
import { useMe } from '../../lib/app';
import { C, Icon, TYPE } from '../../ui';

const tab = (title: string, icon: string, badge?: number) => ({ title, tabBarAccessibilityLabel: badge ? `${title}, ${badge} new` : title, tabBarBadge: badge || undefined, tabBarIcon: ({ color }: { color: unknown }) => <Icon name={icon} color={String(color)} /> });
export default function TabLayout() {
  const me = useMe();
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: C.brand, tabBarInactiveTintColor: C.muted, tabBarLabelStyle: TYPE.captionStrong, tabBarBadgeStyle: { backgroundColor: C.brand, color: C.page, fontSize: 12 }, tabBarStyle: { backgroundColor: C.page, borderTopColor: C.line, minHeight: 60 }, tabBarItemStyle: { paddingVertical: 4 } }}>
    <Tabs.Screen name="index" options={tab('Agents', 'apps', me?.approvals)} /><Tabs.Screen name="explore" options={tab('Explore', 'search')} /><Tabs.Screen name="messages" options={tab('Messages', 'chat', me?.unread_chats)} /><Tabs.Screen name="profile" options={tab('Profile', 'user')} /></Tabs>;
}
