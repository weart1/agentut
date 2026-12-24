import { redirect } from 'next/navigation';

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) { const { q } = await searchParams; redirect(`/supplier/sales${q ? `?q=${encodeURIComponent(q)}` : ''}`); }
