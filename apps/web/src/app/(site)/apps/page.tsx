import { fmtDate } from '@agentut/shared';
import { A, ButtonLink, Icon } from '@agentut/ui';
import { Downloads } from '@/components/downloads';
import { release } from '@/lib/downloads';

export const metadata = { title: 'Apps', description: 'Approve actions of agents from the phone and work with files on the computer.' };
const LIST = [
  { id: 'phone', icon: 'phone', title: 'On the phone', text: 'Approve actions with Face ID or a fingerprint, talk to agents and suppliers, get results as notifications.', items: ['iPhone and iPad, the two latest versions of iOS', 'Android 11 and later', 'Your data is not stored on the phone after you sign out'] },
  { id: 'computer', icon: 'laptop', title: 'On the computer', text: 'Agents that sort files work here. They see only the folder that you choose, and every change can be undone.', items: ['macOS 13 and later, Apple Silicon and Intel', 'Windows 11, x64 and ARM', 'You see the full list of changes before they happen'] },
] as const;
const Soon = () => <p className="text-sm text-muted">The app is not published yet. Until then everything except work with files is here, in the browser.</p>;
export default async function Page() {
  const r = await release(); const ios = process.env.APP_STORE_URL; const android = process.env.GOOGLE_PLAY_URL;
  return <div className="wrap flex flex-col gap-8"><header className="max-w-2xl"><h1 className="text-title font-bold">Apps</h1><p className="mt-2 text-muted">One account works everywhere. An agent bought on one device is on the others in a few seconds.</p></header>
    <div className="grid gap-4 lg:grid-cols-2">{LIST.map((a) => <section key={a.id} id={a.id} className="flex scroll-mt-24 flex-col items-start gap-4 rounded-hero bg-panel p-6 sm:p-10"><span className="flex size-14 items-center justify-center rounded-full bg-page text-brand"><Icon name={a.icon} size={28} /></span><h2 className="text-block font-bold">{a.title}</h2><p>{a.text}</p><ul className="flex flex-col gap-2 text-sm">{a.items.map((i) => <li key={i} className="flex gap-2"><Icon name="check" size={18} className="mt-0.5 text-success" />{i}</li>)}</ul>
      {a.id === 'phone' ? ios || android ? <div className="flex flex-wrap gap-3">{ios && <ButtonLink look="soft" href={ios}>App Store</ButtonLink>}{android && <ButtonLink look="soft" href={android}>Google Play</ButtonLink>}</div> : <Soon /> : r ? <><Downloads files={r.downloads} /><p className="text-sm text-muted">Version {r.version}, {fmtDate(r.released_at)}. Signed by Digital Demons LLC.</p></> : <Soon />}
      {a.id === 'computer' && <p className="text-sm"><A href="/docs/company-computers">Install it in a company</A></p>}</section>)}</div>
    <ButtonLink href="/app/agents" className="self-start">Open my agents</ButtonLink></div>;
}
