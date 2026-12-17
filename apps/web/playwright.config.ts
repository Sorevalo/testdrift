// End-to-end tests of the built web app (apps/web/dist) in real Chromium.
// scripts/serve-dist.mjs serves dist with the headers of public/_headers, so
// every test runs under the production Content-Security-Policy.
// Build first: `npm run e2e` runs the package build and the web build.
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env['TESTDRIFT_WEB_PORT'] ?? '47318');
const baseURL = `http://127.0.0.1:${String(port)}`;
const repoRoot = path.resolve(import.meta.dirname, '..', '..');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: true,
  // A retry would hide flakiness, which is what TestDrift reports on.
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-report.json' }]],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL,
    // The page's stable hooks are element ids (main.ts uses them too), so
    // getByTestId('md-output') finds id="md-output" without extra attributes.
    testIdAttribute: 'id',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `node scripts/serve-dist.mjs --port ${String(port)}`,
    cwd: repoRoot,
    url: `${baseURL}/`,
    reuseExistingServer: !process.env['CI'],
    timeout: 10_000,
  },
});
