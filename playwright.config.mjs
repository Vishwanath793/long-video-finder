// npx playwright test            (uses the app already running on :3000, or starts it)
// LVF_URL=http://localhost:3001 npx playwright test   tests the copy running on another port
import { defineConfig } from '@playwright/test';

const APP_URL = process.env.LVF_URL || 'http://localhost:3000';

export default defineConfig({
  testDir: './tests',
  timeout: 240_000,
  expect: { timeout: 60_000 },
  workers: 1, // one shared local server and real data: run in order
  fullyParallel: false,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'test-report' }]],
  use: {
    baseURL: APP_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    permissions: ['clipboard-read', 'clipboard-write'],
    acceptDownloads: true,
  },
  webServer: {
    command: 'node server.mjs',
    url: APP_URL,
    reuseExistingServer: true,
    timeout: 30_000,
  },
});
