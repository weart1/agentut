import { SignIn } from '@/components/sign-in';

export const metadata = { title: 'Create an account' };
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) { const q = await searchParams; return <SignIn fresh next={q.next} referrer={q.ref} email={q.email} />; }
