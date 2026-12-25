import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { WEB } from '../lib/device';
import { Block, Line, Lines, Screen, T } from '../ui';

const ANSWERS: [string, string][] = [
  ['How do we check agents?', 'Every version goes through automatic checks and a person looks at agents that change data or work with money. A check lowers the risk, but an agent can still make mistakes, so important actions wait for you.'],
  ['What can an agent do without me?', 'It reads what you allowed and prepares results. Sending, payments, publishing and deletion wait for your decision with the exact text and sum.'],
  ['How do I stop an agent?', 'Open it and tap the pause at the top. It stops within a minute and does nothing until you turn it on.'],
  ['How do I cancel?', 'Open Profile, then Subscriptions. What you bought in a store is cancelled in that store.'],
  ['Where is my data?', 'In the region of your country, encrypted. You can get a copy or delete everything in Profile, then Privacy and my data.'],
];
export default function Help() {
  const router = useRouter(); return <Screen back title="Help">{ANSWERS.map(([q, a]) => <Block key={q} title={q}><T>{a}</T></Block>)}<Lines><Line icon="headset" title="Write to support" onPress={() => router.push('/support' as any)} /><Line icon="external" title="Status of the service" onPress={() => WebBrowser.openBrowserAsync(`${WEB}/status`)} /><Line icon="external" title="More on the site" onPress={() => WebBrowser.openBrowserAsync(`${WEB}/help`)} last /></Lines></Screen>;
}
