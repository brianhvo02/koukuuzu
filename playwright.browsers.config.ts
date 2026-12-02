// The ship gate's browser check: e2e/browsers.spec.ts in every engine available.
//   KOKUZU_DATA=~/Downloads/Jeppesen npx playwright test -c playwright.browsers.config.ts
// The "chrome" project drives the installed Google Chrome; the others are Playwright's own builds.
import {defineConfig, devices} from '@playwright/test';

const PORT = 5176;

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'browsers.spec.ts',
  timeout: 240_000,
  workers: 1,
  use: {baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure'},
  projects: [
    {name: 'chromium', use: {...devices['Desktop Chrome']}},
    {name: 'chrome', use: {...devices['Desktop Chrome'], channel: 'chrome'}},
    {name: 'firefox', use: {...devices['Desktop Firefox']}},
    {name: 'webkit', use: {...devices['Desktop Safari']}},
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env['CI'],
  },
});
