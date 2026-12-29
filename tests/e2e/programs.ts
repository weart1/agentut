import { createHash, randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { WEB } from './lib';

/** Plays the part of Claude Code: introduces itself, gives the address of the sign-in page and takes the token after "Allow". */
export async function programAsks(p: Page, kind: 'agents' | 'studio') {
  const at = `/api/v1/mcp${kind === 'studio' ? '/supplier' : ''}`; const back = 'http://localhost:47999/callback'; const json = (r: Response) => r.json() as Promise<any>;
  const first = await fetch(`${WEB}${at}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); const meta = /resource_metadata="([^"]+)"/.exec(first.headers.get('www-authenticate') ?? '')![1]!; const { authorization_servers: [issuer], resource } = await json(await fetch(meta)); const server = await json(await fetch(`${issuer}/.well-known/oauth-authorization-server`));
  const { client_id } = await json(await fetch(server.registration_endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude Code', redirect_uris: [back] }) })); const verifier = randomBytes(32).toString('base64url'); let code = '';
  await p.route(`${back}**`, (r) => { code = new URL(r.request().url()).searchParams.get('code') ?? ''; return r.fulfill({ contentType: 'text/html', body: '<html lang="en"><title>Done</title><h1>Signed in. Go back to the terminal</h1></html>' }); });
  const q = new URLSearchParams({ client_id, redirect_uri: back, response_type: 'code', code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'x', resource });
  return { url: `${server.authorization_endpoint}?${q}`, async finish() { await p.waitForURL(`${back}**`); const t = await json(await fetch(server.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id, code, redirect_uri: back, code_verifier: verifier }) })); return async (method: string, params?: unknown) => json(await fetch(resource, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })); } };
}
