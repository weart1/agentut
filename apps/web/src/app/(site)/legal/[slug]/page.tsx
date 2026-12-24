import { ErrorBox } from '@agentut/ui';
import { Legal } from '@/components/legal';
import { load, must } from '@/lib/server';

type P = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: P) { const { data } = await load(`/v1/documents/${encodeURIComponent((await params).slug)}`); return { title: data?.title ?? 'Document' }; }
export default async function Page({ params }: P) { const [doc, list] = await Promise.all([must(`/v1/documents/${encodeURIComponent((await params).slug)}`), load('/v1/documents')]); return doc ? <Legal doc={doc} list={list.data?.items ?? []} /> : <ErrorBox />; }
