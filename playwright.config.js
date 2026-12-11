import { defineConfig, devices } from '@playwright/test';

// The app is used on a phone, so every browser test also runs as an Android phone (Chrome) and as an iPhone
// (WebKit, the engine behind Safari). WebKit is installed on CI; set WEBKIT=1 to run it where you have it too.
const webkit = !!(process.env.CI || process.env.WEBKIT);

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
    viewport: { width: 390, height: 844 },
    locale: 'en-US',
    timezoneId: 'UTC',
    // Blocked by default so network stand-ins see every request; the offline test turns them on.
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'desktop' },
    { name: 'android', use: { ...devices['Pixel 7'] } },
    ...(webkit ? [{ name: 'iphone', use: { ...devices['iPhone 15'] } }] : []),
  ],
  // Tests run against the production build: `npm run build` first.
  webServer: {
    command: 'npm run preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
});
