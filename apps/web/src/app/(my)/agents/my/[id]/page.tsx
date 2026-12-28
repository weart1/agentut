import { redirect } from 'next/navigation';

/** Apps and letters keep this address. The agent itself lives in the workspace. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) { redirect(`/work/${(await params).id}`); }
