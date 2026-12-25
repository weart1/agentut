// Rules of the stores and of the specification that a build must keep (APP-10 and "never ask" of the permission table). Run: node scripts/check-stores.mjs
import { execFileSync } from 'node:child_process'; import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'; import { join } from 'node:path'; import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)); const bad = [];
const files = (d) => readdirSync(d).flatMap((n) => { const f = join(d, n); return statSync(f).isDirectory() ? (['node_modules', '.expo'].includes(n) ? [] : files(f)) : [f]; });

// 1. No crypto payment in the text or in the logic of the app: neither a word nor an address of the API.
const CRYPTO = /crypto-?(?:pay|currency|checkout)|stablecoin|\bUSD[CT]\b|\bbitcoin\b|\bwallet_?address\b|\/v1\/(?:orders|checkout)\/crypto|method:\s*['"]crypto/i;
for (const f of files(join(root, 'src'))) readFileSync(f, 'utf8').split('\n').forEach((l, i) => { if (CRYPTO.test(l)) bad.push(`${f.slice(root.length)}:${i + 1} mentions a crypto payment`); });
for (const f of existsSync(join(root, 'dist-native')) ? files(join(root, 'dist-native')).filter((x) => /\.(js|hbc)$/.test(x)) : []) if (/stablecoin|USDC on|\/v1\/checkout\/crypto/i.test(readFileSync(f, 'latin1'))) bad.push(`${f.slice(root.length)} has a crypto payment`);

// 2. Only the accesses that the specification allows are in the ready manifests.
const raw = execFileSync('npx', ['expo', 'config', '--type', 'introspect', '--json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64e6 }); const r = JSON.parse(raw)._internal.modResults;
const ALLOWED = ['INTERNET', 'VIBRATE', 'READ_EXTERNAL_STORAGE', 'USE_BIOMETRIC', 'USE_FINGERPRINT', 'READ_MEDIA_VISUAL_USER_SELECTED', 'READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO', 'READ_CONTACTS', 'WRITE_CONTACTS', 'READ_CALENDAR', 'RECORD_AUDIO', 'POST_NOTIFICATIONS', 'CAMERA', 'PACKAGE_USAGE_STATS', 'REQUEST_DELETE_PACKAGES', 'QUERY_ALL_PACKAGES', 'BILLING', 'ACCESS_NETWORK_STATE', 'WAKE_LOCK'];
const app = r.android.manifest.manifest; for (const p of app['uses-permission'] ?? []) { const n = p.$['android:name'].split('.').at(-1); if (p.$['tools:node'] !== 'remove' && !ALLOWED.includes(n)) bad.push(`Android asks for ${n}`); }
const main = app.application[0].$; if (main['android:allowBackup'] !== 'false') bad.push('Android copies the data of the app to a backup'); if (main['android:usesCleartextTraffic'] === 'true') bad.push('Android allows connections without encryption');
const NEVER = /^NS(Location|Health|Motion|HomeKit|Bluetooth|Siri(?!Usage)|LocalNetwork|UserTracking)/; for (const k of Object.keys(r.ios.infoPlist)) if (NEVER.test(k)) bad.push(`iOS asks for ${k}`);
for (const [k, v] of Object.entries(r.ios.infoPlist)) if (/UsageDescription$/.test(k) && !/Agentut/.test(String(v))) bad.push(`${k} doesn't say why Agentut needs it`);

// 3. The app talks only to our API, and the content is not seen in the list of open apps.
if (!main['android:networkSecurityConfig']) bad.push('Android would believe a certificate that somebody has put on the phone'); const pins = Object.values(r.ios.infoPlist.NSAppTransportSecurity?.NSPinnedDomains ?? {})[0]?.NSPinnedCAIdentities ?? []; if (pins.length !== 5 || r.ios.infoPlist.NSAppTransportSecurity.NSAllowsArbitraryLoads) bad.push('iOS would believe a certificate that somebody has put on the phone');
if (!/coverInList\(\)/.test(readFileSync(join(root, 'src/app/_layout.tsx'), 'utf8'))) bad.push('The list of open apps shows the content');

if (bad.length) { console.error(bad.join('\n')); process.exit(1); } console.log('The app keeps the rules of the stores');
