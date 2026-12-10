import { browserUserAgent } from '../catalog'

jest.mock('electron', () => ({ BrowserWindow: class {}, session: {} }))

const expected =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.250 Electron/43.9.1 Safari/537.36'

it('restores the Chrome and Electron tokens the app name replaced', () => {
  expect(
    browserUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) GhostGamesLauncher/0.4.9-beta Safari/537.36',
      '150.0.7871.250',
      '43.9.1'
    )
  ).toBe(expected)
})

it('drops the app token from the default UA', () => {
  const ua = browserUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) GhostGamesLauncher/0.4.9-beta Chrome/150.0.7871.250 Electron/43.9.1 Safari/537.36',
    '150.0.7871.250',
    '43.9.1'
  )
  expect(ua).toBe(expected)
})
