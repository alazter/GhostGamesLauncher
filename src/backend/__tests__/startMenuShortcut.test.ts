import { shell } from 'electron'
import { existsSync } from 'graceful-fs'
import { repairStartMenuShortcut } from 'backend/launcherShortcuts'

jest.mock('electron', () => ({
  app: { getPath: (name: string) => `C:\\${name}` },
  shell: { readShortcutLink: jest.fn(), writeShortcutLink: jest.fn() }
}))
jest.mock('graceful-fs', () => ({
  existsSync: jest.fn(),
  readdirSync: jest.fn()
}))
jest.mock('backend/logger', () => ({
  logInfo: jest.fn(),
  logWarning: jest.fn(),
  LogPrefix: { Backend: 'Backend' }
}))
jest.mock('backend/constants/environment', () => ({ isWindows: true }))
jest.mock('backend/constants/paths', () => ({
  ensurePermanentAppIcon: () => 'C:\\ghost.ico'
}))

const v058 = 'C:\\Programs\\Ghost.Games.Launcher-0.5.8-beta-Portable-x64.exe'
const v049 = 'T:\\Ghost.Games.Launcher-0.4.9-beta-Portable-x64.exe'

const setup = (desktop: string, startMenu: string) => {
  jest.mocked(existsSync).mockReturnValue(true)
  jest.mocked(shell.readShortcutLink).mockImplementation((link) => ({
    target: link.includes('Start Menu') ? startMenu : desktop
  }))
}
const written = () =>
  jest
    .mocked(shell.writeShortcutLink)
    .mock.calls.map((c) => [
      c[1],
      (c as unknown[] as [string, string, { target: string }])[2].target
    ])

describe('Start Menu shortcut repair', () => {
  beforeEach(() => jest.clearAllMocks())

  test.each([
    ['portable temp folder', v058, 'C:\\Temp\\abc\\Ghost Games Launcher.exe'],
    ['old copy running', v049, 'C:\\Temp\\abc\\Ghost Games Launcher.exe'],
    ['dev run', 'C:\\repo\\electron.exe', 'C:\\repo\\electron.exe']
  ])('points back to the newest portable: %s', (_name, running, startMenu) => {
    setup(v058, startMenu)
    repairStartMenuShortcut(running)
    expect(written()).toEqual([['update', v058]])
  })

  test('leaves a correct shortcut alone', () => {
    setup(v058, v058)
    repairStartMenuShortcut(v058)
    expect(written()).toEqual([])
  })
})
