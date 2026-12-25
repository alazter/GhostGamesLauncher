import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron'
import i18next from 'i18next'
import { addListener } from 'backend/ipc'
import { RecentGame } from 'common/types'
import type { TrayCommand } from 'common/trayMenu'
import { logInfo, logError, LogPrefix } from 'backend/logger'
import { handleProtocol } from '../protocol'
import { getRecentGames, maxRecentGames } from '../recent_games/recent_games'
import { handleExit, showAboutWindow } from '../utils'
import { GlobalConfig } from '../config'
import { backendEvents } from '../backend_events'
import { join } from 'node:path'
import { isMac, isWindows } from 'backend/constants/environment'
import { fixAsarPath, publicDir } from 'backend/constants/paths'

import { configStore } from '../constants/key_value_stores'
import { closeTrayMenu, openTrayMenu } from './trayMenuWindow'

const iconDark = fixAsarPath(join(publicDir, 'icon-dark.png'))
const iconLight = fixAsarPath(join(publicDir, 'icon-light.png'))

let currentTrayIcon: Tray | null = null

/** Remove o ícone da bandeja (usado ao encerrar o app). */
export const destroyTrayIcon = () => {
  closeTrayMenu()
  if (currentTrayIcon && !currentTrayIcon.isDestroyed()) {
    currentTrayIcon.destroy()
  }
  currentTrayIcon = null
}

// A janela pode já ter sido destruída (ex.: app encerrando para atualizar);
// nesse caso os cliques do tray não devem tocar nela.
const aliveWindow = (mainWindow: BrowserWindow) =>
  mainWindow.isDestroyed() ? null : mainWindow

export const initTrayIcon = async (mainWindow: BrowserWindow) => {
  const { noTrayIcon } = GlobalConfig.get().getSettings()
  if (noTrayIcon) return null

  // create icon
  const appIcon = new Tray(getIcon(process.platform))
  currentTrayIcon = appIcon

  // No Windows o clique direito abre a janelinha com busca (trayMenuWindow.ts):
  // o menu nativo não aceita campo de texto. Ele continua nos outros sistemas,
  // e aqui só como reserva se a janelinha não abrir.
  if (isWindows) {
    appIcon.on('right-click', () => {
      openTrayMenu({
        mainWindow,
        commands: trayCommands(mainWindow)
      }).catch(async (error) => {
        logError(['Falling back to native tray menu', error], LogPrefix.Backend)
        const recentGames = await getRecentGames({ limited: true })
        if (appIcon.isDestroyed()) return
        appIcon.popUpContextMenu(contextMenu(mainWindow, recentGames))
      })
    })
  }

  // helper function to set/update the context menu and on macOS the dock menu
  const loadContextMenu = async (recentGames?: RecentGame[]) => {
    if (isWindows) return
    recentGames ??= await getRecentGames({ limited: true })
    if (appIcon.isDestroyed()) return
    const newContextMenu = contextMenu(mainWindow, recentGames)
    appIcon.setContextMenu(newContextMenu)
    if (isMac) app.dock?.setMenu(newContextMenu)
  }
  await loadContextMenu()

  appIcon.setToolTip('Ghost')

  // event listeners
  appIcon.on('click', () => {
    const win = aliveWindow(mainWindow)
    if (!win) return
    const { exitToTray } = GlobalConfig.get().getSettings()

    if (exitToTray && win.isVisible()) {
      win.hide()
    } else {
      const windowProps = configStore.get('window-props', {
        height: 690,
        width: 1200,
        x: 0,
        y: 0,
        maximized: false
      })
      if (windowProps?.maximized && !win.isMaximized()) {
        win.maximize()
      }
      if (win.isMinimized()) {
        win.restore()
      }
      win.show()
      win.focus()
    }
  })

  backendEvents.on('languageChanged', async () => {
    await loadContextMenu()
  })

  addListener('changeTrayColor', () => {
    logInfo('Changing Tray icon Color...', LogPrefix.Backend)
    setTimeout(async () => {
      if (appIcon.isDestroyed()) return
      appIcon.setImage(getIcon(process.platform))
      await loadContextMenu()
    }, 500)
  })

  backendEvents.on('recentGamesChanged', async (recentGames: RecentGame[]) => {
    const limit = await maxRecentGames()
    if (recentGames.length > limit) {
      recentGames = recentGames.slice(0, limit)
    }
    await loadContextMenu(recentGames)
  })

  return appIcon
}

const iconSizesByPlatform = {
  darwin: {
    width: 20,
    height: 20
  },
  linux: {
    width: 32,
    height: 32
  },
  win32: {
    width: 32,
    height: 32
  }
}

// get the icon path based on platform and settings
const getIcon = (platform = process.platform) => {
  const settings = GlobalConfig.get().getSettings()
  const { darkTrayIcon } = settings

  return nativeImage
    .createFromPath(darkTrayIcon ? iconDark : iconLight)
    .resize(iconSizesByPlatform[platform])
}

const trayCommands = (
  mainWindow: BrowserWindow
): Record<TrayCommand, () => void> => ({
  show: () => aliveWindow(mainWindow)?.show(),
  about: () => void showAboutWindow(),
  reload: () => aliveWindow(mainWindow)?.reload(),
  debug: () => aliveWindow(mainWindow)?.webContents.openDevTools(),
  quit: () => void handleExit()
})

// generate the context menu
const contextMenu = (
  mainWindow: BrowserWindow,
  recentGames: RecentGame[],
  platform = process.platform
) => {
  const commands = trayCommands(mainWindow)
  const recentsMenu = recentGames.map((game) => {
    return {
      click: function () {
        const runnerParam = game.runner ? `&runner=${game.runner}` : ''
        handleProtocol([
          `heroic://launch?appName=${game.appName}${runnerParam}`
        ])
      },
      label: game.title
    }
  })

  return Menu.buildFromTemplate([
    ...recentsMenu,
    { type: 'separator' },
    {
      click: commands.show,
      label: i18next.t('tray.show')
    },
    {
      click: commands.about,
      label: i18next.t('tray.about', 'About')
    },
    {
      accelerator: platform === 'darwin' ? 'Cmd+R' : 'Ctrl+R',
      click: commands.reload,
      label: i18next.t('tray.reload', 'Reload')
    },
    {
      label: 'Debug',
      accelerator: platform === 'darwin' ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
      click: commands.debug
    },
    {
      click: commands.quit,
      label: i18next.t('tray.quit', 'Quit'),
      accelerator: platform === 'darwin' ? 'Cmd+Q' : 'Ctrl+Q'
    }
  ])
}

// Exported only for testing purpose
// ts-prune-ignore-next
export const testingExportsTrayIcon = {
  contextMenu,
  getIcon
}
