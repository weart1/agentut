import { SignIn } from '@/components/sign-in';

export const metadata = { title: 'Company sign-in' };
export default function Page() { return <SignIn next="/company" />; }
