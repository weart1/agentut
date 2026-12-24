/** The same for Android: links and passkeys. */
export const dynamic = 'force-dynamic';
export function GET() {
  const name = process.env.ANDROID_PACKAGE; const keys = (process.env.ANDROID_CERT_SHA256 ?? '').split(',').filter(Boolean); if (!name || !keys.length) return new Response('Not found', { status: 404 });
  return Response.json([{ relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'], target: { namespace: 'android_app', package_name: name, sha256_cert_fingerprints: keys } }]);
}
