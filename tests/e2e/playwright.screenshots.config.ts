import { defineConfig } from '@playwright/test';

const baseURL = process.env.AKASHI_BASE_URL ?? 'http://127.0.0.1:8080';
const chromeChannel = process.platform === 'win32' ? { channel: 'chrome' as const } : {};

export default defineConfig({
  testDir: '.',
  testMatch: 'screenshots.spec.ts',
  timeout: 300_000,
  workers: 1,
  reporter: [['list']],
  outputDir: 'screenshots-results',
  use: { baseURL, trace: 'off' },
  projects: [
    {
      name: 'desktop',
      use: { viewport: { width: 1440, height: 950 }, ...chromeChannel },
    },
    {
      name: 'mobile',
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        ...chromeChannel,
      },
    },
  ],
});
