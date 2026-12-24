import { ContactForm } from '@/components/info';

export const metadata = { title: 'Contact us' };
export default async function Page({ searchParams }: { searchParams: Promise<{ topic?: string }> }) { const { topic } = await searchParams; return <div className="wrap max-w-2xl"><h1 className="mb-6 text-title font-bold">Write to Agentut</h1><ContactForm topic={(['sales', 'support', 'vulnerability', 'accessibility', 'legal'] as const).find((t) => t === topic)} /></div>; }
