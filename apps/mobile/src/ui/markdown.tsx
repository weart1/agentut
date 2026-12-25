import { Linking, View } from 'react-native';
import { C, T } from './index';

/** A small part of Markdown is enough for answers. HTML is never run, and a link shows where it leads before it opens. */
function inline(s: string, open: (u: string) => void): React.ReactNode[] {
  const out: React.ReactNode[] = []; const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|(?<![\w])_([^_]+)_(?![\w])/g; let at = 0; let m: RegExpExecArray | null; let k = 0;
  while ((m = re.exec(s))) { if (m.index > at) out.push(s.slice(at, m.index)); if (m[1]) out.push(<T key={k++} v="strong">{m[1]}</T>); else if (m[5]) out.push(<T key={k++} c="muted">{m[5]}</T>); else if (m[2]) out.push(<T key={k++} style={{ backgroundColor: C.line }}>{m[2]}</T>); else out.push(<T key={k++} c="brand" accessibilityRole="link" style={{ textDecorationLine: 'underline' }} onPress={() => open(m![4]!)}>{m[3]} ({new URL(m[4]!).host})</T>); at = m.index + m[0].length; }
  if (at < s.length) out.push(s.slice(at)); return out;
}
export function Markdown({ text }: { text: string }) {
  const open = (u: string) => void Linking.openURL(u); const blocks: React.ReactNode[] = []; let k = 0;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const l = raw.trimEnd(); if (!l.trim()) continue; const h = /^#{1,4}\s+(.*)$/.exec(l); const li = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(l);
    if (h) blocks.push(<T key={k++} v="strong" head>{inline(h[1]!, open)}</T>); else if (li) blocks.push(<View key={k++} style={{ flexDirection: 'row', gap: 8 }}><T c="muted">{li[1] ? `${li[1]}.` : '•'}</T><T style={{ flex: 1 }}>{inline(li[2]!, open)}</T></View>); else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) blocks.push(<View key={k++} style={{ height: 1, backgroundColor: C.line }} />); else blocks.push(<T key={k++}>{inline(l.replace(/^>\s?/, ''), open)}</T>);
  }
  return <View style={{ gap: 6 }}>{blocks}</View>;
}
