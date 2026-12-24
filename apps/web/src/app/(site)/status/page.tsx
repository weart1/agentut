import { A } from '@agentut/ui';
import { StatusStrip } from '@/components/help';
import { SubscribeStatus } from '@/components/subscribe';

export const metadata = { title: 'Service status' };
export default function Page() { return <div className="wrap flex max-w-4xl flex-col gap-8"><header><h1 className="text-title font-bold">Service status</h1><p className="mt-1 text-sm text-muted">A copy of this page lives on a separate server and opens even when this site doesn’t: <A href={process.env.STATUS_URL ?? 'http://localhost:3002'}>status page</A>.</p></header><StatusStrip /><SubscribeStatus /></div>; }
