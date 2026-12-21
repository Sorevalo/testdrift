import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.TESTDRIFT_DEMO_PORT ?? '47317');

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: true,
  retries: 1,
  workers: 4,
  // Fixture mode has pages that take more than 30 s on purpose.
  timeout: 60_000,
  expect: { timeout: 2_000 },
  // CI gates both reports of the same run: the JSON report and the HTML report
  // (a subfolder, because the HTML reporter clears only its own folder).
  reporter: [
    ['list'],
    ['json', { outputFile: 'playwright-report/report.json' }],
    ['html', { outputFolder: 'playwright-report/html', open: 'never' }],
  ],
  use: {
    baseURL: `http://127.0.0.1:${String(port)}`,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `node server.mjs --port ${String(port)}`,
    url: `http://127.0.0.1:${String(port)}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 10_000,
  },
});
