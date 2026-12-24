import { Icon } from '@agentut/ui';

export function Faq({ items, title = 'Questions and answers' }: { items: [string, string][]; title?: string }) { return <section className="w-full max-w-3xl"><h2 className="mb-4 text-block font-bold sm:text-title">{title}</h2>{items.map(([q, a]) => <details key={q} className="group border-b py-1"><summary className="flex min-h-11 items-center justify-between gap-4 font-medium">{q}<Icon name="down" size={20} className="transition-transform group-open:rotate-180" /></summary><p className="pb-4 text-sm text-muted">{a}</p></details>)}</section>; }
