import { redirect } from 'next/navigation';

/** The setup is a part of the workspace. Apps on the phone and the computer open this address. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) { redirect(`/work/${(await params).id}?panel=apps`); }
