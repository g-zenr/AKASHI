import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.AKASHI_BASE_URL ?? 'http://127.0.0.1:8080';
// On this Windows host, Application Control blocks Playwright's unsigned
// bundled Chromium (WinError 4551), so the Chromium projects use the
// signed system Chrome on win32. Other platforms use the bundled build.
const chromeChannel = process.platform === 'win32' ? { channel: 'chrome' as const } : {};
const iphoneUse = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  ...chromeChannel,
};

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  testIgnore: '**/screenshots.spec.ts',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 2,
  retries: 1,
  // HTML + JSON reports land in playwright-report/ so CI can upload them as
  // an artifact on failure (test-results/ alone held only traces). In CI,
  // the built-in github reporter also emits check annotations, which are
  // visible where only public annotations (not logs/artifacts) are readable.
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'playwright-report/results.json' }],
    ...(process.env.CI ? [['github'] as const] : []),
  ],
  outputDir: 'test-results',
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium-setup',
      testMatch: /setup\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], ...chromeChannel },
    },
    {
      name: 'chromium',
      dependencies: ['chromium-setup'],
      testIgnore: ['**/setup.spec.ts', '**/screenshots.spec.ts'],
      use: { ...devices['Desktop Chrome'], ...chromeChannel, storageState: 'auth-chromium.json' },
    },
    {
      name: 'firefox-setup',
      testMatch: /setup\.spec\.ts/,
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'firefox',
      dependencies: ['firefox-setup'],
      testIgnore: ['**/setup.spec.ts', '**/screenshots.spec.ts'],
      use: { ...devices['Desktop Firefox'], storageState: 'auth-firefox.json' },
    },
    {
      name: 'webkit-setup',
      testMatch: /setup\.spec\.ts/,
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'webkit',
      dependencies: ['webkit-setup'],
      testIgnore: ['**/setup.spec.ts', '**/screenshots.spec.ts'],
      use: { ...devices['Desktop Safari'], storageState: 'auth-webkit.json' },
    },
    {
      name: 'iphone-setup',
      testMatch: /setup\.spec\.ts/,
      use: { ...iphoneUse },
    },
    {
      name: 'iphone',
      dependencies: ['iphone-setup'],
      testIgnore: ['**/setup.spec.ts', '**/screenshots.spec.ts'],
      use: { ...iphoneUse, storageState: 'auth-iphone.json' },
    },
  ],
});
