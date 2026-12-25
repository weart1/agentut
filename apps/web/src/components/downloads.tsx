'use client';
import { fmtSize } from '@agentut/shared';
import { ButtonLink, Icon } from '@agentut/ui';
import { useEffect, useState } from 'react';
import type { Download } from '@/lib/downloads';

const NAME: Record<string, string> = { 'macos-aarch64': 'Mac with Apple Silicon', 'macos-x86_64': 'Mac with Intel', 'windows-x86_64': 'Windows', 'windows-aarch64': 'Windows on ARM' };
const name = (d: Download) => `${NAME[`${d.os}-${d.arch}`] ?? `${d.os} ${d.arch}`}${d.kind === 'msi' ? ', MSI for companies' : ''}`;
/** The file for this computer comes first. A browser on a Mac doesn’t say which processor it has, so both files are named. */
export function Downloads({ files }: { files: Download[] }) {
  const [os, setOs] = useState(''); useEffect(() => { const u = navigator.userAgent; setOs(/iPhone|iPad|Android/.test(u) ? '' : /Mac/.test(u) ? 'macos' : /Windows/.test(u) ? 'windows' : ''); }, []);
  const mine = files.filter((f) => f.os === os && f.kind !== 'msi'); const rest = files.filter((f) => !mine.includes(f));
  return <div className="flex w-full flex-col gap-4">{mine.length > 0 && <div className="flex flex-wrap gap-3">{mine.map((f, n) => <ButtonLink key={f.url} look={n ? 'quiet' : 'soft'} icon="download" href={f.url}>{name(f)}</ButtonLink>)}</div>}
    <details open={!mine.length || undefined} className="w-full"><summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium"><Icon name="down" size={18} />{mine.length ? 'Other computers and checksums' : 'All files'}</summary><ul className="divide-y rounded-card bg-page px-4 text-sm">{(mine.length ? files : rest).map((f) => <li key={f.url} className="flex flex-col gap-1 py-3"><a className="text-brand" href={f.url}>{name(f)}, {fmtSize(f.size)}</a><span className="num break-all text-xs text-muted">SHA-256 {f.sha256}</span></li>)}</ul></details></div>;
}
