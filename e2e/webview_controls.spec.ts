import { expect, test } from '@playwright/test'
import { electronTest } from './helpers'
import { WebviewTag } from 'electron'

electronTest('webview', async (app) => {
  const page = await app.firstWindow()

  await test.step('goes back and forth inside webview and also to Ghost screens', async () => {
    // the sidebar is collapsed, so its labels are hidden; click the link itself
    await page.locator('.Sidebar a[href="#/wiki"]').click()

    // GitHub may redirect the documentation link (for example to the repo
    // page while the wiki has no pages), so wait for the webview to settle
    // and use whatever URL it ended up on.
    const settledUrl = async () =>
      page
        .locator('webview')
        .first()
        .evaluate((el: WebviewTag) => {
          try {
            return el.isLoading() ? '' : el.getURL()
          } catch {
            return ''
          }
        })
        .catch(() => '')
    await expect
      .poll(settledUrl, { timeout: 20000 })
      .toMatch(/^https:\/\/github\.com\/alazter\//)
    const docsUrl = await settledUrl()

    await expect(page.locator('.WebviewControls__urlInput')).toHaveAttribute(
      'value',
      docsUrl
    )
    await page.waitForTimeout(600)

    // we have to force a src change since we can't really click something reliably
    // inside the webview programatically
    await page.$eval(
      'webview',
      (el: WebviewTag) =>
        (el.src = 'https://github.com/alazter/GhostGamesLauncher/releases')
    )
    await page.waitForTimeout(600)

    await expect(page.locator('.WebviewControls__urlInput')).toHaveAttribute(
      'value',
      'https://github.com/alazter/GhostGamesLauncher/releases'
    )

    // go back to previous page in webview's history
    await page.getByTitle('Go back').click()
    await expect(page.locator('.WebviewControls__urlInput')).toHaveAttribute(
      'value',
      docsUrl
    )

    // go forward again to the releases page
    await page.getByTitle('Go forward').click()
    await expect(page.locator('.WebviewControls__urlInput')).toHaveAttribute(
      'value',
      'https://github.com/alazter/GhostGamesLauncher/releases'
    )
    await page.waitForTimeout(600)

    // simulate mouse back
    await page.dispatchEvent('body', 'mouseup', {
      button: 3,
      bubbles: true,
      cancelable: true
    })
    await expect(page.locator('.WebviewControls__urlInput')).toHaveAttribute(
      'value',
      docsUrl
    )
    await page.waitForTimeout(600)

    // simulate mouse forward
    await page.dispatchEvent('webview', 'mouseup', {
      button: 4,
      bubbles: true,
      cancelable: true
    })
    await expect(page.locator('.WebviewControls__urlInput')).toHaveAttribute(
      'value',
      'https://github.com/alazter/GhostGamesLauncher/releases'
    )
    await page.waitForTimeout(600)

    // it looks like we can't simulate mouse buttons INSIDE the webview to also test those

    // keep going back until we leave the webview and reach the library.
    // GitHub redirects can add extra entries to the webview history, so the
    // number of steps is not fixed.
    const library = page.getByText('All Games')
    for (let step = 0; step < 6 && !(await library.isVisible()); step++) {
      const goBack = page.getByTitle('Go back')
      if (!(await goBack.isVisible())) break
      await goBack.click()
      await page.waitForTimeout(600)
    }
    await expect(library).toBeVisible()
  })
})
