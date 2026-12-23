import { defineConfig } from '@playwright/test';
import config from './playwright.config';

export default defineConfig(config, {
  reporter: [['testdrift/reporter', { history: '.testdrift/history.json' }]],
});
