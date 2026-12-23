import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  retries: process.env.CI ? 1 : 0,
  reporter: 'html',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    screenshot: 'only-on-failure',
    trace: 'on-first-retry',
  },
  webServer: {
    command: 'node server.mjs',
    url: 'http://127.0.0.1:4173/cart.html',
  },
});
