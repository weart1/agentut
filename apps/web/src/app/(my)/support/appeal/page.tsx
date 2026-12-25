import { Appeal } from '@/components/appeal';

export const metadata = { title: 'Appeal a decision' };
export default async function Page({ searchParams }: { searchParams: Promise<{ about?: string; id?: string }> }) { const { about, id } = await searchParams; return <Appeal about={about} id={id} />; }
