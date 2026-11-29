import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  // The first run compiles the webfake before any spec starts, which takes a
  // minute on a cold cache; the fixture allows two, so the test does too.
  timeout: 120_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // right-overlay.spec.ts mounts the real AppFrame from a Vite dev page: the
  // sheet's hit-testing needs a browser and the @media rules jsdom never
  // applies, and the app's own shell renders no side panel until Task 7.
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5199 --strictPort',
    url: 'http://127.0.0.1:5199/e2e/harness/frame.html',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
