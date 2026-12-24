import { MyData } from '@/components/account';

export const metadata = { title: 'My data' };
export default async function Page({ searchParams }: { searchParams: Promise<{ access?: string }> }) { return <MyData focus={(await searchParams).access} />; }
