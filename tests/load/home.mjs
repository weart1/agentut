#!/usr/bin/env node
// How fast the first page shows its main part (DES-11: 2.5 seconds or faster for 75% of visits). Every visit is a new person with an empty cache.
//   node tests/load/home.mjs [http://localhost:3000/] [--visits 12]
// The connections are the ones that Lighthouse uses for a slow and for a usual mobile network, and a cable.
import { createRequire } from 'node:module';

const { chromium, devices } = createRequire(new URL('../e2e/package.json', import.meta.url))('@playwright/test'); const url = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3000/'; const visits = Number(process.argv[process.argv.indexOf('--visits') + 1]) || 12; const GOAL = 2500;
const KINDS = [
  { name: 'Computer, cable', down: 10_240, up: 10_240, wait: 40, slower: 1, page: { viewport: { width: 1440, height: 900 } } },
  { name: 'Phone, usual 4G', down: 9_000, up: 3_000, wait: 60, slower: 4, page: devices['Pixel 7'] },
  { name: 'Phone, slow 4G', down: 1_638, up: 750, wait: 150, slower: 4, page: devices['Pixel 7'] },
];
const at = (list, q) => list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.ceil(list.length * q) - 1)]; const b = await chromium.launch(); let bad = 0;
for (const k of KINDS) {
  const shown = []; const jumps = []; let bytes = 0;
  for (let i = 0; i < visits; i++) {
    const c = await b.newContext({ ...k.page, locale: 'en-US' }); const p = await c.newPage(); const s = await c.newCDPSession(p); await s.send('Network.enable'); await s.send('Network.emulateNetworkConditions', { offline: false, latency: k.wait, downloadThroughput: (k.down * 1024) / 8, uploadThroughput: (k.up * 1024) / 8 }); await s.send('Emulation.setCPUThrottlingRate', { rate: k.slower }); let sum = 0; s.on('Network.loadingFinished', (e) => { sum += e.encodedDataLength; });
    await p.addInitScript(() => { const w = window; w.main = 0; w.jump = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) w.main = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) w.jump += e.value; }).observe({ type: 'layout-shift', buffered: true }); });
    await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(800); const r = await p.evaluate(() => [window.main, window.jump]); shown.push(r[0]); jumps.push(r[1]); bytes = sum; await c.close();
  }
  const p75 = at(shown, 0.75); if (p75 > GOAL) bad++; console.log(`${p75 > GOAL ? 'SLOW' : 'ok  '} ${k.name.padEnd(18)} main part: half ${(at(shown, 0.5) / 1000).toFixed(2)} s, 75% ${(p75 / 1000).toFixed(2)} s, slowest ${(Math.max(...shown) / 1000).toFixed(2)} s; jumps ${at(jumps, 0.75).toFixed(3)}; ${Math.round(bytes / 1024)} KB`);
}
await b.close(); process.exit(bad ? 1 : 0);
