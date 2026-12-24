import { defineConfig, devices } from '@playwright/test';

export const SAMPLES_PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]] : 'list',
  globalSetup: './e2e/global-setup.ts',
  webServer: {
    command: `node samples/build.mjs && node samples/server.mjs ${SAMPLES_PORT}`,
    url: `http://127.0.0.1:${SAMPLES_PORT}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    { name: 'extension', testMatch: /(extension|mcp-reports)\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    { name: 'viewer-chromium', testMatch: /viewer\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    { name: 'viewer-firefox', testMatch: /viewer\.spec\.ts/, use: { ...devices['Desktop Firefox'] } },
    { name: 'viewer-webkit', testMatch: /viewer\.spec\.ts/, use: { ...devices['Desktop Safari'] } },
  ],
});
