'use client';
import { api, Empty, Select, useApi, query, Input, Icon } from '@agentut/ui';
import { useState } from 'react';
import { ReportForm } from './report';

/** The contact point of the Digital Services Act: a report about an agent or a supplier without an account. */
export function ReportPage() {
  const [q, setQ] = useState(''); const [pick, setPick] = useState<{ id: string; name: string; type: string } | null>(null); const found = useApi(q.trim().length > 1 && !pick ? `/v1/agents${query({ q: q.trim(), limit: 6 })}` : null);
  if (pick) return <div className="flex flex-col gap-4"><p className="flex items-center gap-2 rounded-ctl bg-panel p-3 text-sm"><Icon name="flag" size={18} />{pick.name}<button type="button" className="ml-auto text-brand" onClick={() => setPick(null)}>Change</button></p><ReportForm type={pick.type} id={pick.id} /></div>;
  return <div className="flex flex-col gap-4"><Input label="What is the report about?" placeholder="Name of the agent or supplier" value={q} onChange={(e) => setQ(e.target.value)} type="search" />{found.data && (found.data.items.length ? <ul className="divide-y rounded-card border">{found.data.items.flatMap((a: any) => [{ id: a.id, type: 'agent', name: `Agent ${a.name}` }, { id: a.supplier.id, type: 'supplier', name: `Supplier ${a.supplier.name}` }]).filter((x: any, i: number, l: any[]) => l.findIndex((y) => y.id === x.id) === i).map((x: any) => <li key={x.id}><button type="button" onClick={() => setPick(x)} className="flex min-h-12 w-full items-center gap-3 px-4 text-left text-sm hover:bg-panel">{x.name}<Icon name="right" size={16} className="ml-auto text-muted" /></button></li>)}</ul> : <Empty icon="search" text="We didn’t find such a name" about="Reviews and messages have their own Report button." />)}</div>;
}
