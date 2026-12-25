import { importPKCS8, SignJWT } from 'jose';
import { config } from './config.js';

/** Rights of a service account of Google: a signed request is changed for a token that lives an hour. The key itself never travels. */
const ready = new Map<string, { token: string; until: number }>();
export async function googleToken(scope: string): Promise<string> {
  const had = ready.get(scope); if (had && had.until > Date.now()) return had.token;
  const raw = config.GOOGLE_PLAY_KEY!; const k = JSON.parse(raw.trimStart().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString()) as { client_email: string; private_key: string; private_key_id?: string }; const to = 'https://oauth2.googleapis.com/token';
  const assertion = await new SignJWT({ scope }).setProtectedHeader({ alg: 'RS256', typ: 'JWT', ...(k.private_key_id ? { kid: k.private_key_id } : {}) }).setIssuer(k.client_email).setAudience(to).setIssuedAt().setExpirationTime('1h').sign(await importPKCS8(k.private_key, 'RS256'));
  const r = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Google did not give a token: ${r.status}`); const d = await r.json() as { access_token: string; expires_in: number };
  ready.set(scope, { token: d.access_token, until: Date.now() + (d.expires_in - 120) * 1000 }); return d.access_token;
}
