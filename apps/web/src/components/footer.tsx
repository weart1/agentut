import { Link } from '@agentut/ui';
import { CookieLink } from './cookies';

const COLS: [string, [string, string][]][] = [
  ['Marketplace', [['Explore', '/explore'], ['For business', '/business'], ['Pricing', '/pricing'], ['Start selling', '/sell'], ['Compare agents', '/compare']]],
  ['Help', [['Help center', '/help'], ['Security', '/security'], ['Service status', '/status'], ['Developers', '/docs'], ['Report a problem', '/report']]],
  ['Documents', [['Terms of service', '/legal/terms'], ['Privacy policy', '/legal/privacy'], ['Refund policy', '/legal/refunds'], ['Accessibility', '/legal/accessibility'], ['Digital Services Act', '/legal/digital-services-act'], ['How ranking works', '/legal/ranking'], ['All documents', '/legal']]],
];
export function Footer() {
  return <footer className="wrap mt-auto pb-24 pt-10 sm:pb-8"><div className="rounded-head bg-panel p-6 sm:p-8"><div className="grid grid-cols-2 gap-8 text-sm sm:grid-cols-4">{COLS.map(([t, l]) => <nav key={t} aria-label={t}><h2 className="mb-3 font-semibold">{t}</h2><ul className="flex flex-col gap-1.5">{l.map(([n, h]) => <li key={h}><Link href={h} className="inline-flex min-h-6 items-center hover:text-brand">{n}</Link></li>)}{t === 'Documents' && <li><CookieLink /></li>}</ul></nav>)}<div><h2 className="mb-3 font-semibold">Apps</h2><ul className="flex flex-col gap-1.5"><li><Link href="/apps" className="inline-flex min-h-6 items-center hover:text-brand">iPhone and Android</Link></li><li><Link href="/apps#computer" className="inline-flex min-h-6 items-center hover:text-brand">Mac and Windows</Link></li></ul></div></div><p className="mt-8 text-xs text-muted">© 2026 Digital Demons LLC, Wyoming, USA. Agentut is the seller of record. Prices are in US dollars.</p></div></footer>;
}
