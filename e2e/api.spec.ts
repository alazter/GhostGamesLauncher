import { expect, test } from '@playwright/test'
import compareVersions from 'semver/functions/compare'
import { version as packageVersion } from '../package.json'
import { electronTest } from './helpers'

declare const window: { api: typeof import('../src/preload/api').default }

electronTest('renders the first page', async (app, page) => {
  await expect(page).toHaveTitle('Ghost Games Launcher')
})

electronTest('gets heroic, legendary, and gog versions', async (app, page) => {
  await test.step('get heroic version', async () => {
    const heroicVersion = await page.evaluate(async () =>
      window.api.getHeroicVersion()
    )
    // the app reports Ghost's own version from package.json
    expect(heroicVersion).toBe(packageVersion)
  })

  await test.step('get legendary version', async () => {
    let legendaryVersion = await page.evaluate(async () =>
      window.api.getLegendaryVersion()
    )
    legendaryVersion = legendaryVersion.trim().split(' ')[0]
    expect(compareVersions(legendaryVersion, '0.20.32')).toBeGreaterThanOrEqual(
      0
    )
  })

  await test.step('get gogdl version', async () => {
    const gogdlVersion = await page.evaluate(async () =>
      window.api.getGogdlVersion()
    )
    expect(compareVersions(gogdlVersion, '0.7.1')).toBeGreaterThanOrEqual(0)
  })
})
