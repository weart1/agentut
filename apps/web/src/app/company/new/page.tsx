import { NewCompany } from '@/components/company-shell';

export const metadata = { title: 'Create a company' };
export default async function Page({ searchParams }: { searchParams: Promise<{ plan?: string; period?: string }> }) { return <NewCompany {...await searchParams} />; }
