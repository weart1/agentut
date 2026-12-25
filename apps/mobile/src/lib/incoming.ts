import { useIncomingShare } from 'expo-sharing';
import { useMemo } from 'react';
import { isPicture, type Piece } from './share';

/** What another app gave through the menu «Share». Files stay in the private folder of the app until they are sent. */
export function useIncoming(): { list: Piece[]; loading: boolean; clear: () => void } {
  const { sharedPayloads, resolvedSharedPayloads, isResolving, clearSharedPayloads } = useIncomingShare();
  const list = useMemo<Piece[]>(() => (resolvedSharedPayloads as any[]).map((p, n) => { const raw = sharedPayloads[n] as any; const uri = p.contentUri ?? null; const text = typeof raw?.value === 'string' ? raw.value : ''; if (p.contentType === 'text' || (!uri && !/^https?:/.test(text))) return { kind: 'text', name: 'Text', mime: 'text/plain', size: text.length, uri: null, text }; if (p.contentType === 'website' || !uri) return { kind: 'link', name: 'Link', mime: null, size: 0, uri: null, text }; const name = p.originalName ?? `File ${n + 1}`; return { kind: isPicture(p.contentMimeType, name) ? 'photo' : 'file', name, mime: p.contentMimeType ?? null, size: p.contentSize ?? 0, uri }; }), [resolvedSharedPayloads, sharedPayloads]);
  return { list, loading: isResolving, clear: clearSharedPayloads };
}
