import {defineConfig, devices} from '@playwright/test';

// E2E_PORT picks another port when 5175 is taken (other projects' dev servers use it too).
const PORT = Number(process.env['E2E_PORT'] ?? 5175);

export default defineConfig({
  testDir: 'e2e',
  // The real-data browser check has its own config (playwright.browsers.config.ts).
  testIgnore: 'browsers.spec.ts',
  timeout: 60_000,
  use: {baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure'},
  projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env['CI'],
  },
});
