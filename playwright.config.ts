import type { PlaywrightTestConfig } from '@playwright/test'

/**
 * See https://playwright.dev/docs/test-configuration.
 */
const config: PlaywrightTestConfig = {
  testDir: './e2e',
  workers: 1,
  // Each test launches the whole app, which takes a while on CI runners
  timeout: 90_000
}

export default config
