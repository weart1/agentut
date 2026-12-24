import { ButtonLink } from '@agentut/ui';
import { Business } from '@/components/business';
import { Faq } from '@/components/faq';
import { load } from '@/lib/server';

export const metadata = { title: 'AI agents for business', description: 'Give AI agents to your team with roles, limits, approvals and one bill.' };
export default async function Page() {
  const { data } = await load('/v1/categories');
  return <div className="flex flex-col gap-14"><Business slugs={(data?.items ?? []).map((c: any) => c.slug)} /><div className="wrap flex flex-col gap-14"><section className="flex flex-col items-start justify-between gap-4 rounded-hero bg-accent p-6 sm:flex-row sm:items-center sm:p-8"><div><h2 className="text-block font-bold">Team costs $49 a month for 5 people</h2><p className="mt-1 text-sm text-muted">Business adds SSO, data policies and the export of the log for $199 a month. Agents are paid separately.</p></div><ButtonLink href="/pricing" look="main">Compare plans</ButtonLink></section>
    <Faq items={[['How do we start?', 'Create a company, invite people and choose an agent. The plan is chosen at the end, so you can look around first.'], ['Can employees buy agents by themselves?', 'You decide. They can buy within a limit, ask for approval, or only use the agents that you allowed.'], ['Can we pay by invoice?', 'Yes. Companies on Team and above pay by bank transfer with net 30 terms after the first paid invoice. The invoice carries your purchase order number.'], ['Where is our data stored?', 'Data of European companies stays in the European Union. Data of other companies is stored in the United States.'], ['What happens when a person leaves?', 'You turn off the account, and their agents, schedules and access go to a colleague that you choose. Nothing keeps working in the name of a person who left.'], ['Can we add our own agent?', 'Yes. A supplier can make one for you as custom work, or your engineers can publish a private agent only for your company.']]} /></div></div>;
}
