import { defineConfig } from '@playwright/test';

/** The API, the console API and the sites must be running (`node scripts/dev.mjs` or the CI job). */
export default defineConfig({
  testDir: './specs', timeout: 60_000, expect: { timeout: 10_000 }, fullyParallel: true, workers: process.env.CI ? 2 : 4, retries: process.env.CI ? 1 : 0, reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }]], outputDir: 'results',
  projects: [{ name: 'auth', testMatch: /auth\.setup\.ts/ }, { name: 'pages', testMatch: /design\.spec\.ts/, dependencies: ['auth'] }, { name: 'paths', testMatch: /(?<!design|app|desktop)\.spec\.ts/, dependencies: ['auth'] },
    /** Not a test: films the short lessons for the site into apps/web/public/clips. */
    { name: 'clips', testDir: './clips', testMatch: /clips\.record\.ts/, dependencies: ['auth'], use: { trace: 'off' } },
    /** The browser build of the phone app: `pnpm --filter @agentut/mobile web && node apps/mobile/scripts/preview.mjs`. */
    { name: 'app', testMatch: /app\.spec\.ts/, use: { baseURL: process.env.APP_URL ?? 'http://localhost:3010', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    /** The window of the desktop app over its real core. It needs only the API. */
    { name: 'desktop', testMatch: /desktop\.spec\.ts/, use: { viewport: { width: 1280, height: 800 } } }],
  use: { baseURL: process.env.WEB_URL ?? 'http://localhost:3000', viewport: { width: 1440, height: 900 }, locale: 'en-US', timezoneId: 'America/New_York', actionTimeout: 10_000, navigationTimeout: 30_000, trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}, contextOptions: { reducedMotion: 'reduce' } },
});
