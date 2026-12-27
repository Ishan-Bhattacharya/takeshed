import { defineConfig, devices } from '@playwright/test'

const PORT = 5199

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  // The machines that run these for GitHub are small, and live sound needs one to itself. Even then, a shared machine is
  // now and then too slow.
  workers: process.env.CI ? 1 : 3,
  retries: process.env.CI ? 1 : 0,
  outputDir: 'test-results',
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: { 'media.autoplay.default': 0 } } } },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    // A cache of its own, so the tests can run while the app is open.
    env: { VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
  },
})
