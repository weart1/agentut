import type { ReactNode } from 'react';

export const metadata = { title: 'Workspace', robots: { index: false } };
export default function WorkLayout({ children }: { children: ReactNode }) { return <div className="work">{children}</div>; }
