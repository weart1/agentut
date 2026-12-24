import { A } from '@agentut/ui';
import { ReportPage } from '@/components/report-page';

export const metadata = { title: 'Report a problem' };
export default function Page() { return <div className="wrap flex max-w-2xl flex-col gap-6"><header><h1 className="text-title font-bold">Report illegal or harmful content</h1><p className="mt-2 text-sm text-muted">You don’t need an account. A person looks at every report. Dangerous agents are checked within 2 hours. We tell you about the decision and how to object to it. <A href="/legal/digital-services-act">Our contact point and rules</A></p></header><ReportPage /></div>; }
