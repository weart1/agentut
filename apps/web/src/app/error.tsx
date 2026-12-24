'use client';
import { ErrorBox } from '@agentut/ui';

export default function Error({ reset }: { error: Error; reset: () => void }) { return <main id="main" className="wrap flex flex-1 items-center justify-center"><ErrorBox what="Something went wrong on this page" retry={reset} /></main>; }
