import { fmtDate } from '@agentut/shared';
import { ErrorBox, Icon } from '@agentut/ui';
import { Link } from '@agentut/ui';
import { load } from '@/lib/server';

export const metadata = { title: 'Documents' };
export default async function Page() { const { data } = await load('/v1/documents'); if (!data) return <ErrorBox />; return <div className="wrap max-w-4xl"><h1 className="mb-6 text-title font-bold">Documents</h1><ul className="divide-y rounded-card border">{data.items.map((d: any) => <li key={d.slug}><Link href={`/legal/${d.slug}`} className="flex items-center gap-3 p-4 hover:bg-panel"><Icon name="doc" size={20} className="text-brand" /><span className="min-w-0 flex-1 font-medium">{d.title}</span><span className="num text-sm text-muted">{fmtDate(d.effective_at, 'UTC')}</span></Link></li>)}</ul><p className="mt-6 text-sm text-muted">Digital Demons LLC, Wyoming, USA.</p></div>; }
