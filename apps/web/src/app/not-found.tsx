import { Empty } from '@agentut/ui';
import { Footer } from '@/components/footer';
import { BottomBar, Header } from '@/components/shell';

export const metadata = { title: 'Page not found' };
export default function NotFound() { return <><Header /><main id="main" className="wrap flex flex-1 items-center justify-center"><h1 className="sr-only">Page not found</h1><Empty icon="search" text="There is no such page" about="The address may be old, or the agent is not on sale any more." action={{ label: 'Explore agents', href: '/explore' }} /></main><Footer /><BottomBar /></>; }
