import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests. By default they build the application and start the same
 * standalone server the container image runs, on demonstration data held in
 * memory (no database needed). Set E2E_BASE_URL to test a server that is
 * already running instead, for example `npm run dev:memory`.
 */
const external = process.env.E2E_BASE_URL;
const PORT = 3210;

export default defineConfig({
  testDir: './e2e',
  // One server with one data set: the tests run one after another.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    locale: 'en-GB',
    timezoneId: 'Asia/Muscat',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /tablet\.spec\.ts/ },
    {
      name: 'tablet',
      testMatch: /tablet\.spec\.ts/,
      use: { browserName: 'chromium', viewport: { width: 1024, height: 768 }, hasTouch: true },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: 'npm run build && npm run start:standalone',
        url: `http://localhost:${PORT}/api/health`,
        timeout: 300_000,
        reuseExistingServer: !process.env.CI,
        env: {
          QC_STORAGE: 'memory',
          QC_INSECURE_COOKIES: '1',
          NEXT_TELEMETRY_DISABLED: '1',
          PORT: String(PORT),
          HOSTNAME: 'localhost',
        },
      },
});
