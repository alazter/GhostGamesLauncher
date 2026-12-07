import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  test,
  _electron as electron,
  ElectronApplication,
  Page
} from '@playwright/test'

const main_js = join(__dirname, '../build/main/main.js')

/**
 * Helper function to define a test requiring Ghost to be running
 * @param name The name of the test
 * @param func The test callback
 */
function electronTest(
  name: string,
  func: (app: ElectronApplication, page: Page) => void | Promise<void>
) {
  test(name, async () => {
    // Give every launch its own profile folder (Electron's userData lives
    // under XDG_CONFIG_HOME on Linux), so settings such as the language picked
    // in one test don't leak into the next. A fresh profile takes its language
    // from the system locale, so pin it to English, which the tests expect.
    const configHome = mkdtempSync(join(tmpdir(), 'ghost-e2e-'))
    const electronApp = await electron.launch({
      args: [main_js],
      env: {
        ...process.env,
        XDG_CONFIG_HOME: configHome,
        LANG: 'en_US.UTF-8',
        LANGUAGE: 'en_US'
      }
    })

    // uncomment these lines to print electron's output
    // electronApp
    //   .process()!
    //   .stdout?.on('data', (data) => console.log(`stdout: ${data}`))
    // electronApp
    //   .process()!
    //   .stderr?.on('data', (error) => console.log(`stderr: ${error}`))

    try {
      const page = await electronApp.firstWindow()
      await dismissStartupDialogs(page)

      await func(electronApp, page)

      await resetAllStubs(electronApp)
    } finally {
      // Ghost minimizes to the tray when the window is closed (exitToTray is
      // on by default), so closing the window would leave the process
      // running. Quit the app explicitly instead, even when the test failed.
      const closed = electronApp.waitForEvent('close').catch(() => undefined)
      await electronApp
        .evaluate(({ app, session }) => {
          // app.exit() skips the normal shutdown, so write localStorage
          // (e.g. the language chosen in a test) to disk first
          session.defaultSession.flushStorageData()
          app.exit(0)
        })
        .catch(() => undefined)
      const exited = await Promise.race([
        closed.then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), 5000)
        )
      ])
      if (!exited) electronApp.process().kill('SIGKILL')
      rmSync(configHome, { recursive: true, force: true })
    }
  })
}

/**
 * On a fresh profile Ghost opens the changelog dialog at startup, and the
 * MUI backdrop intercepts every click. Close any dialog that shows up.
 */
async function dismissStartupDialogs(page: Page) {
  const dialog = page.locator('.MuiDialog-root')
  try {
    await dialog.first().waitFor({ state: 'visible', timeout: 10000 })
  } catch {
    return
  }
  for (let attempt = 0; attempt < 5 && (await dialog.count()) > 0; attempt++) {
    await page.keyboard.press('Escape')
    await dialog
      .first()
      .waitFor({ state: 'detached', timeout: 2000 })
      .catch(() => undefined)
  }
}

async function resetAllStubs(app: ElectronApplication) {
  await resetLegendaryCommandStub(app)
  await resetGogdlCommandStub(app)
  await resetNileCommandStub(app)
}

async function resetLegendaryCommandStub(app: ElectronApplication) {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.emit('resetLegendaryCommandStub')
  })
}

async function resetGogdlCommandStub(app: ElectronApplication) {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.emit('resetGogdlCommandStub')
  })
}

async function resetNileCommandStub(app: ElectronApplication) {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.emit('resetNileCommandStub')
  })
}

export {
  electronTest,
  resetLegendaryCommandStub,
  resetGogdlCommandStub,
  resetNileCommandStub
}
