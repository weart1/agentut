import { SignIn } from '@/components/sign-in';

export const metadata = { title: 'Sign in' };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) { const { next } = await searchParams; return <SignIn next={next && /^\/(?![/\\])/.test(next) ? next : '/'} />; }
