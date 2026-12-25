import { useRouter } from 'expo-router';
import { useMe, useSession } from '../../lib/app';
import { BUILD, VERSION } from '../../lib/device';
import { Block, Button, Empty, Line, Lines, Row, Screen, T, useOver } from '../../ui';
import { Face } from './messages';

export default function Profile() {
  const { signedIn, signOut } = useSession(); const me = useMe(); const router = useRouter(); const { ask } = useOver(); const go = (p: string) => () => router.push(p as any);
  const about = <Block title="About"><Lines><Line icon="question" title="Help" onPress={go('/help')} /><Line icon="doc" title="Terms and privacy" onPress={go('/legal')} last /></Lines><T v="caption" c="muted">Agentut {VERSION}{BUILD ? ` (${BUILD})` : ''}. Digital Demons LLC, Wyoming, USA</T></Block>;
  if (!signedIn) return <Screen title="Profile"><Empty icon="user" title="You are not signed in" action={<Button title="Sign in" onPress={go('/sign-in')} />} />{about}</Screen>;
  return <Screen title="Profile"><Row><Face name={me?.name ?? me?.email ?? '?'} size={56} /><T v="block" style={{ flex: 1 }}>{me?.name ?? 'Your account'}{'\n'}<T v="small" c="muted">{me?.email}</T></T></Row>
    {(!!me?.companies.length || !!me?.suppliers.length) && <Block title="Work"><Lines>{me!.companies.map((c, i) => <Line key={c.id} icon="building" title={c.name} about="Approvals and spending" onPress={go(`/company?id=${c.id}`)} last={i === me!.companies.length - 1 && !me!.suppliers.length} />)}{me!.suppliers.map((s, i) => <Line key={s.id} icon="store" title={s.name} about="Overview, replies and wallet" onPress={go(`/supplier?id=${s.id}`)} last={i === me!.suppliers.length - 1} />)}</Lines></Block>}
    <Block title="Agents and money"><Lines><Line icon="refresh" title="Subscriptions" onPress={go('/subscriptions')} /><Line icon="receipt" title="Orders and receipts" onPress={go('/orders')} /><Line icon="plug" title="Connected services" onPress={go('/connections')} last /></Lines></Block>
    <Block title="This phone"><Lines><Line icon="phone" title="Phone access" about="Photos, contacts, calendar and more" onPress={go('/phone-access')} /><Line icon="bell" title="Notifications" onPress={go('/notifications')} /><Line icon="offline" title="Saved for offline" onPress={go('/offline')} last /></Lines></Block>
    <Block title="Account"><Lines><Line icon="lock" title="Security and devices" onPress={go('/security')} /><Line icon="shield" title="Privacy and my data" onPress={go('/privacy')} /><Line icon="logout" title="Sign out" tone="danger" onPress={async () => { if (await ask({ title: 'Sign out of this phone?', text: 'Saved results, chats and waiting tasks are deleted from this phone. Your agents continue to work.', yes: 'Sign out', danger: true })) await signOut(); }} last /></Lines></Block>{about}</Screen>;
}
