import { CryptoPay } from '@/components/crypto';

export const metadata = { title: 'Pay in a stablecoin' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <CryptoPay order={(await params).id} />; }
