import { CONNECTORS } from '@agentut/shared';
import { Tag } from '@agentut/ui';
import { ServiceIcon } from './connect';

const NAME: Record<string, string> = { mail: 'Email', calendar: 'Calendar', files: 'Files', chat: 'Team chat', crm: 'CRM', shop: 'Online store', code: 'Code and issues', social: 'Posts', webhook: 'Your own system' };
/** Google and Microsoft have an app of their own for each service. */
const APP: Record<string, Record<string, string>> = { google: { mail: 'Gmail', calendar: 'Google Calendar', files: 'Google Drive' }, microsoft: { mail: 'Outlook', calendar: 'Outlook Calendar', files: 'OneDrive' } };
const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** Which accounts an agent can use, and what it does there. A person chooses one account for each line during the setup. */
export function WorksWith({ permissions }: { permissions: { service: string; label: string; required: boolean; kind: string }[] }) {
  const list = [...new Set(permissions.map((p) => p.service))].filter((s) => NAME[s]);
  return <section><h2 className="mb-1 text-block font-bold">Works with your services</h2>
    {list.length ? <><p className="mb-3 text-sm text-muted">After you get the agent, it asks you to choose one account for each line. You sign in on the page of the service, so we never see your password. No account at hand? Try it on practice data first.</p>
      <ul className="divide-y rounded-card border">{list.map((s) => { const mine = permissions.filter((p) => p.service === s); return <li key={s} className="flex flex-col gap-3 p-4 text-sm">
        <div><p className="flex flex-wrap items-center gap-2"><b>{NAME[s]}</b><Tag>{mine.some((p) => p.required) ? 'Needed' : 'Optional'}</Tag></p><p className="mt-1 text-muted">{mine.map((p, n) => (n ? low(p.label) : p.label)).join(', ')}</p></div>
        <ul className="flex flex-wrap gap-x-4 gap-y-2">{CONNECTORS.filter((c) => c.wave === 1 && c.id !== 'practice' && c.services.includes(s)).map((c) => <li key={c.id} className="flex items-center gap-2"><ServiceIcon id={c.id} service={s} size={32} />{APP[c.id]?.[s] ?? c.name}</li>)}</ul></li>; })}</ul></> : <p className="text-sm">It needs no accounts. Get it and write the first message, or attach a file or a photo in the chat.</p>}
  </section>;
}
