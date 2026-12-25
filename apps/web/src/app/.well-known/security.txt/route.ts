/** Where to tell us about a vulnerability (RFC 9116). The date moves by itself, so the file never looks forgotten. */
export const dynamic = 'force-dynamic';
export function GET() {
  const site = process.env.WEB_URL ?? 'http://localhost:3000'; const until = new Date(Date.now() + 180 * 86_400_000); until.setUTCHours(0, 0, 0, 0);
  return new Response(`Contact: ${site}/contact?topic=vulnerability\nExpires: ${until.toISOString()}\nPreferred-Languages: en\nCanonical: ${site}/.well-known/security.txt\nPolicy: ${site}/security\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
