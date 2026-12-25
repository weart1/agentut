/** Text checks for the buyer–supplier chat (tab 13) and secret scanning in packages. */
const luhn = (digits: string): boolean => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) { let d = Number(digits[digits.length - 1 - i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
};
export const SECRET_PATTERNS: { id: string; label: string; re: RegExp }[] = [
  { id: 'private_key', label: 'a private key', re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/ },
  { id: 'aws', label: 'an AWS key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: 'stripe', label: 'a Stripe key', re: /\b[srp]k_(?:live|test)_[0-9a-zA-Z]{16,}\b/ },
  { id: 'github', label: 'a GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/ },
  { id: 'slack', label: 'a Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'google', label: 'a Google key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { id: 'ai', label: 'an AI provider key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { id: 'jwt', label: 'a sign-in token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { id: 'agentut', label: 'an Agentut key', re: /\bagtk_[A-Za-z0-9_-]{20,}\b/ },
];
export function findSecret(text: string): { id: string; label: string } | null {
  for (const p of SECRET_PATTERNS) if (p.re.test(text)) return { id: p.id, label: p.label };
  if (/\b(?:password|passwd|pwd|passcode|api[_ -]?key|secret)\b\s*(?:is|:|=)\s*["']?\S{6,}/i.test(text)) return { id: 'password', label: 'a password or key' };
  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const d = m[0].replace(/\D/g, '');
    if (d.length >= 13 && d.length <= 19 && /^[3-6]/.test(d) && luhn(d)) return { id: 'card', label: 'a card number' };
  }
  return null;
}
export function asksOffPlatformPayment(text: string): boolean {
  const t = text.toLowerCase();
  const channel = /\b(paypal|venmo|zelle|cash ?app|wise|revolut|western union|wire (?:me|transfer)|bank transfer|usdt|usdc|bitcoin|btc|my (?:iban|wallet|account))\b/;
  const ask = /\b(pay|send|transfer|deposit|settle)\b/;
  return (channel.test(t) && ask.test(t)) || /\b(?:outside|off|without|bypass(?:ing)?) (?:of )?(?:agentut|the platform)\b/.test(t) || /\bpay (?:me|us) directly\b/.test(t);
}
const CONTACTS: RegExp[] = [
  /[\w.+-]+\s?(?:@|\(at\)|\[at\])\s?[\w-]+\s?(?:\.|\(dot\)|\[dot\])\s?[a-z]{2,}/gi,
  /\b(?:https?:\/\/)?(?:t\.me|wa\.me|telegram\.me|discord\.gg|signal\.me|m\.me|join\.skype\.com)\/\S+/gi,
  /(?<![\w$.])\+?\d[\d\s().-]{8,16}\d(?![\w.])/g,
];
/** Before a purchase, contacts are hidden from both sides. */
export function maskContacts(text: string): { text: string; masked: boolean } {
  let masked = false; let out = text;
  for (const re of CONTACTS) out = out.replace(re, () => { masked = true; return '[contact hidden until purchase]'; });
  return { text: out, masked };
}
export const extractLinks = (text: string): string[] => [...text.matchAll(/\bhttps?:\/\/[^\s<>"')]+/gi)].map((m) => m[0]);
export function suspiciousLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol !== 'https:' || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.startsWith('xn--') || u.hostname.includes('.xn--') || u.username !== '' || /\.(zip|mov|top|xyz|click|country|gq|tk)$/i.test(u.hostname) || /(agentut|stripe|paypal)[^.]*\.(?!com$)/i.test(u.hostname);
  } catch { return true; }
}
/** For the text that an agent reads: keys, passwords and card numbers are of no use to it. Addresses and phones stay, otherwise it could not answer a letter. */
export function hideSecrets(text: string): string {
  let out = text; for (const p of SECRET_PATTERNS) out = out.replace(new RegExp(p.re.source, `${p.re.flags.replace('g', '')}g`), '[secret]');
  return out.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[card number]' : m));
}
/** Hides personal data before it reaches logs. */
export function redact(text: string): string {
  let out = text;
  for (const p of SECRET_PATTERNS) out = out.replace(new RegExp(p.re.source, `${p.re.flags.replace('g', '')}g`), '[secret]');
  return out.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]').replace(/(?<![\w-])\+\d[\d\s().-]{8,16}\d/g, '[phone]');
}
const BLOCKED_WORDS = /\b(guaranteed|100% safe|risk[- ]free)\b/i;
export const hasForbiddenPromise = (t: string): boolean => BLOCKED_WORDS.test(t);
/** Listings are English only. Non-Latin letters are the reliable part of this check; a person reviews the rest. */
export function looksEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 3) return true;
  const latin = text.match(/[A-Za-z]/g) ?? [];
  if (latin.length / letters.length < 0.9) return false;
  if (text.length < 80) return true;
  return /\b(the|and|to|of|your|for|with|in|a|you|it)\b/i.test(text) && !/\b(und|nicht|pour|avec|para|della|voor|niet|está|mit|les|und)\b/i.test(text);
}
const EXECUTABLE_EXT = /\.(exe|msi|bat|cmd|com|scr|ps1|vbs|vbe|js|jse|wsf|jar|apk|app|dmg|pkg|sh|run|bin|dll|so|dylib|lnk|hta|cpl|reg|iso|img|docm|xlsm|pptm)$/i;
export const isExecutableName = (n: string): boolean => EXECUTABLE_EXT.test(n);
export const CHAT_LIMITS = { textMax: 4000, filesMax: 10, fileBytes: 25 * 1024 * 1024, editMinutes: 15, newAccountChatsPerDay: 10, replyHours: 24 };
