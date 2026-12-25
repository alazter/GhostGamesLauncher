import { BrowserWindow, Tray } from 'electron'
import { initTrayIcon } from '../tray_icon'
import { openTrayMenu } from '../trayMenuWindow'
import { configStore } from 'backend/constants/key_value_stores'

jest.mock('../../logger')
jest.mock('../../config')
jest.mock('../trayMenuWindow', () => ({
  openTrayMenu: jest.fn(),
  closeTrayMenu: jest.fn()
}))
jest.mock('backend/constants/environment', () => ({
  ...jest.requireActual<object>('backend/constants/environment'),
  isWindows: true
}))

describe('Tray icon on Windows', () => {
  const rightClick = async () => {
    jest.spyOn(configStore, 'get').mockReturnValue([])
    const on = jest.spyOn(Tray.prototype, 'on')
    const icon = (await initTrayIcon(new BrowserWindow())) as Tray
    const listener = on.mock.calls.find(
      ([event]) => (event as string) === 'right-click'
    )?.[1] as unknown as () => void
    const popUpContextMenu = jest.fn()
    icon.popUpContextMenu = popUpContextMenu
    listener()
    await new Promise((resolve) => setTimeout(resolve, 5))
    return popUpContextMenu
  }

  it('opens the search menu on right click', async () => {
    jest.mocked(openTrayMenu).mockResolvedValue(undefined)
    const nativeMenu = await rightClick()
    expect(openTrayMenu).toHaveBeenCalledTimes(1)
    expect(nativeMenu).not.toHaveBeenCalled()
  })

  it('falls back to the native menu if the window fails', async () => {
    jest.mocked(openTrayMenu).mockRejectedValue(new Error('no window'))
    const nativeMenu = await rightClick()
    expect(nativeMenu).toHaveBeenCalledTimes(1)
  })
})
