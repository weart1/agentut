/** Content that came from another app through the share menu (P-05). */
export interface Piece { kind: 'text' | 'link' | 'photo' | 'file'; name: string; mime: string | null; size: number; uri: string | null; text?: string }
export const MAX_TOTAL = 10_000_000; export const MAX_PIECES = 5;
const READABLE = /\.(txt|md|csv|tsv|json|ya?ml|xml|log|html?|docx|xlsx|pdf)$/i; const PICTURE = /^image\/(jpeg|png|webp|gif|heic|heif)$/i;

export function problem(list: Piece[]): string | null {
  if (!list.length) return 'There is nothing to send'; if (list.length > MAX_PIECES) return `You can send up to ${MAX_PIECES} files at once`;
  if (list.reduce((n, p) => n + p.size, 0) > MAX_TOTAL) return 'This is too large. You can send up to 10 MB at once';
  const odd = list.find((p) => p.kind === 'file' && !READABLE.test(p.name)); return odd ? `Agents can’t read ${odd.name}. Send text, a document, a table, a PDF or a picture` : null;
}
export const isPicture = (mime: string | null, name = '') => PICTURE.test(mime ?? '') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(name);

export interface Agent { id: string; name: string; status: string; agent_status?: string; status_reason?: string | null; format: string; runs_left: number | null }
/** An agent that can't take the task stays visible, with a reason next to it. */
export function unfit(a: Agent, list: Piece[]): string | null {
  if (a.agent_status === 'suspended') return 'Paused by Agentut because of a security issue';
  if (a.status === 'setup') return 'Finish the setup first'; if (a.status === 'paused') return 'It is paused'; if (a.status === 'needs_attention') return a.status_reason === 'connection' ? 'A service was disconnected' : a.status_reason === 'access' ? 'It has no access that it needs' : 'It needs your attention';
  if (a.status !== 'active') return 'The subscription has ended'; if (a.runs_left === 0) return 'No runs left this month';
  if (a.format === 'local' && list.some((p) => p.kind !== 'text' && p.kind !== 'link')) return 'It works on your computer and can’t take files from a phone';
  return null;
}
const PERSONAL: [RegExp, string][] = [[/\b\d{3}-\d{2}-\d{4}\b/, 'a social security number'], [/\b(?:\d[ -]?){13,19}\b/, 'a card number'], [/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}\b/, 'a bank account'], [/passport|driver.?s licen[cs]e|\bdiagnos|prescription|medical record/i, 'a document or health details'], [/[\w.+-]+@[\w-]+\.\w{2,}/, 'an email address'], [/(?<!\w)\+?\d[\d\s().-]{8,16}\d(?!\w)/, 'a phone number']];
/** Personal data in the text or in the name of a file. */
export const personal = (list: Piece[], task = '') => { const t = [task, ...list.map((p) => `${p.name} ${p.text ?? ''}`)].join('\n'); return PERSONAL.filter(([r]) => r.test(t)).map(([, n]) => n).slice(0, 3); };
export const taskOf = (task: string, list: Piece[]) => [task.trim(), ...list.filter((p) => p.text).map((p) => (p.kind === 'link' ? `Link: ${p.text}` : p.text!))].filter(Boolean).join('\n\n') || 'Look at what I sent and tell me what matters';
