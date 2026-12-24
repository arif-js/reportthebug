import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/** Records the README demo videos (e2e/demo.spec.ts). Not run in CI checks. */
export default defineConfig({
  ...base,
  reporter: 'list',
  outputDir: 'test-results/demo',
  timeout: 120_000,
  projects: [
    {
      name: 'demo',
      testMatch: /demo\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 }, video: { mode: 'on', size: { width: 1280, height: 720 } } },
    },
  ],
});
