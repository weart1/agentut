import type { ReactNode } from 'react';

export const metadata = { title: { absolute: 'Agentut Workspace', template: '%s | Agentut Workspace' }, robots: { index: false } };
export default function WorkLayout({ children }: { children: ReactNode }) { return <div className="work">{children}</div>; }
