import { defineConfig } from '@playwright/test';

/** The API, the console API and the sites must be running (`node scripts/dev.mjs` or the CI job). */
export default defineConfig({
  testDir: './specs', timeout: 60_000, expect: { timeout: 10_000 }, fullyParallel: true, workers: process.env.CI ? 2 : 4, retries: process.env.CI ? 1 : 0, reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]], outputDir: 'results',
  projects: [{ name: 'auth', testMatch: /auth\.setup\.ts/ }, { name: 'pages', testMatch: /design\.spec\.ts/, dependencies: ['auth'] }, { name: 'paths', testMatch: /(?<!design)\.spec\.ts/, dependencies: ['auth'] }],
  use: { baseURL: process.env.WEB_URL ?? 'http://localhost:3000', viewport: { width: 1440, height: 900 }, locale: 'en-US', timezoneId: 'America/New_York', actionTimeout: 10_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}, contextOptions: { reducedMotion: 'reduce' } },
});
