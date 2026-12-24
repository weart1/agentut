/** Links to agents, approvals and tasks open in the iOS app when it is installed. The app also uses passkeys of this site. */
export const dynamic = 'force-dynamic';
export function GET() {
  const id = process.env.APPLE_APP_ID; if (!id) return new Response('Not found', { status: 404 }); // TEAMID.bundle
  return Response.json({ applinks: { details: [{ appIDs: [id], components: ['/agents/*', '/approvals/*', '/runs/*', '/messages/*', '/orders/*'].map((p) => ({ '/': p })) }] }, webcredentials: { apps: [id] } });
}
