import { SignIn } from '@/components/sign-in';

export const metadata = { title: 'Sign in' };
type S = { searchParams: Promise<Record<string, string | undefined>> };
export default async function Page({ searchParams }: S) { const q = await searchParams; return <SignIn next={q.next} ticket={q.ticket} error={q.error?.slice(0, 200)} email={q.email} by={q.with} />; }
