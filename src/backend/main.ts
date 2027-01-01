import { configureSecureDns } from './plugins/secureDns'
import { initImagesCache } from './images_cache'
import {
  getAccountStatusesWithProfiles,
  getAccountStatuses,
  connectAccount,
  syncAccount,
  disconnectAccount,
  getXboxClientId,
  setXboxClientId,
  openAccountGame
} from './storeManagers/connectedAccounts/service'
import {
  checkAccountForNewGames,
  checkStoreForNewGames,
  refreshRunner
} from './storeManagers/libraryRefresh'
import { fetchLastestReleases } from './utils/releases'
import {
  DiskSpaceData,
  Runner,
  StatusPromise,
  WineInstallation
} from 'common/types'
import * as path from 'path'
import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  powerSaveBlocker,
  protocol,
  screen,
  clipboard,
  session,
  shell,
  Notification
} from 'electron'
import {
  addHandler,
  addListener,
  addOneTimeListener,
  sendFrontendMessage
} from 'backend/ipc'
import 'backend/updater'
import 'backend/discounts'
import { autoUpdater } from 'electron-updater'
import { cpus } from 'os'
import {
  existsSync,
  watch,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync
} from 'graceful-fs'
import { execFile } from 'child_process'
import 'source-map-support/register'
import { registerPluginsIPC } from './plugins/ipcHandler'
import { registerReleasesIPC } from './releases/ipc'
import { registerRecompIPC } from './recomp/ipc'
import {
  installRendererRequestHeaders,
  isYouTubeOrVideoEmbedDomain
} from './rendererRequestHeaders'
import { createBackupPreferenceSync } from './backup/preferenceSync'
import { getReleaseArchive, validateReleaseArchive } from './releases/archive'
import { PluginManager } from './plugins/pluginManager'

import { StreamHeaderStore } from './streamHeaders'
import Backend from 'i18next-fs-backend'
import i18next from 'i18next'
import { join } from 'path'
import { DXVK, Winetricks } from './tools'
import { GameConfig } from './game_config'
import { GlobalConfig } from './config'
import { LegendaryUser } from 'backend/storeManagers/legendary/user'
import { GOGUser } from './storeManagers/gog/user'
import gogPresence from './storeManagers/gog/presence'
import { NileUser } from './storeManagers/nile/user'
import { ZoomUser } from './storeManagers/zoom/user'
import { SteamUser } from './storeManagers/steam/user'
import { syncAutoStartSettings, getPermanentAppExecutable } from './autostart'
import {
  preferNewestExecutable,
  repairStartMenuShortcut,
  updateTaskbarPins
} from './launcherShortcuts'
import { markStartup, finishStartup } from './startupTimer'

markStartup('modulesLoaded')

if (process.platform === 'win32') {
  app.name = 'Ghost Games Launcher'
  app.setName('Ghost Games Launcher')
  app.setAppUserModelId('com.ghostgameslauncher.ghost')
}

// Habilita suporte nativo a múltiplas faixas de áudio (Dual Áudio / Multi Áudio) e Spatial Navigation no Chromium
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.commandLine.appendSwitch('enable-spatial-navigation')
import {
  clearCache,
  isEpicServiceOffline,
  handleExit,
  openUrlOrFile,
  resetHeroic,
  showAboutWindow,
  showItemInFolder,
  getFileSize,
  detectVCRedist,
  getLatestReleases,
  getShellPath,
  getCurrentChangelog,
  removeFolder,
  downloadDefaultWine,
  sendGameStatusUpdate,
  checkRosettaInstall,
  writeConfig,
  createNecessaryFolders,
  clearAchievementCache,
  getGame
} from './utils'
import { startPlausible } from './utils/plausible'

import {
  getDiskInfo,
  isAccessibleWithinFlatpakSandbox,
  isWritable
} from './utils/filesystem'
import {
  getAvailableStorageDrives,
  getFolderSize
} from './utils/filesystem/drives'
import { SteamAuthModal } from './storeManagers/steam/authModal'
import {
  configStore as steamConfigStore,
  encryptSteamSecret,
  decryptSteamSecret
} from './storeManagers/steam/electronStores'

import { Path } from './schemas'

import {
  uninstallGameCallback,
  bulkUninstallCallback,
  cleanupGameSettingsCallback
} from './utils/uninstaller'
import { handleProtocol, shouldHideWindowForProtocolArgs } from './protocol'
import {
  init as initLogger,
  logDebug,
  logError,
  logInfo,
  LogPrefix,
  logWarning
} from './logger'
import { gameInfoStore } from 'backend/storeManagers/legendary/electronStores'
import {
  launchEventCallback,
  readKnownFixes,
  runWineCommand,
  validWine
} from './launcher'
import { initQueue } from './downloadmanager/downloadqueue'
import {
  initOnlineMonitor,
  isOnline,
  runOnceWhenOnline
} from './online_monitor'
import { notify, showDialogBoxModalAuto } from './dialog/dialog'
import { callAbortController } from './utils/aborthandler/aborthandler'
import { getDefaultSavePath } from './save_sync'
import { initTrayIcon } from './tray_icon/tray_icon'
import { createMainWindow, getMainWindow, isFrameless } from './main_window'

import { playtimeSyncQueue } from './storeManagers/gog/electronStores'
import {
  autoUpdate,
  initStoreManagers,
  libraryManagerMap
} from './storeManagers'
import {
  updateSideloadedApps,
  updateSideloadGameTitle
} from './storeManagers/sideload/library'
import {
  scanInstalledGames,
  discoverInstalledGames,
  discoverAllGames,
  abortScan,
  importSelectedGames,
  undoImport,
  addGameToBlacklist,
  clearBlacklist,
  getBlacklist,
  removeGameFromBlacklist,
  getDrives
} from './storeManagers/sideload/scanner'
import {
  setGameOverrides,
  setAllGameOverrides,
  getGameOverrides,
  getAllGameOverrides,
  attachOverrides
} from './game_overrides'
import { backendEvents } from './backend_events'
import { libraryStore } from './storeManagers/sideload/electronStores'
import {
  detectPirateGameVersion,
  resolveDateVersionOnline,
  setGameVersion
} from './storeManagers/sideload/versionDetector'
import { gameOverridesStore } from './game_overrides/electronStores'
import { configStore, tsStore } from './constants/key_value_stores'
import {
  customThemesWikiLink,
  discordLink,
  epicLoginUrl,
  githubSponsorsPage,
  heroicGithubURL,
  kofiPage,
  patreonPage,
  sidInfoUrl,
  supportURL,
  weblateUrl,
  wikiLink,
  wineprefixFAQ
} from './constants/urls'
import { legendaryInstalled } from './storeManagers/legendary/constants'
import {
  isCLIConsoleMode,
  isCLIFullscreen,
  isCLINoGui,
  isFlatpak,
  isIntelMac,
  isLinux,
  isMac,
  isSteamDeckGameMode,
  isWindows
} from './constants/environment'
import {
  configPath,
  gamesConfigPath,
  publicDir,
  userHome,
  webviewPreloadPath,
  windowIcon,
  ensurePermanentAppIcon
} from './constants/paths'
import { supportedLanguages } from 'common/languages'
import MigrationSystem from './migration'

import {
  connectCloudProvider,
  clearCloudTokens,
  getCloudProviderStatus,
  uploadBackupToCloud,
  openCloudBackup,
  type OpenedBackup,
  getGoogleCredentials,
  setGoogleCredentials
} from './backup/cloudBackup'

import { getBackupPayload } from './backup/backupHelper'
import {
  migratePreferencesBackup,
  preferencesBackupStore
} from './backup/preferencesBackup'
import { openLocalBackup, writeLocalBackup } from './backup/backupFile'
import { isSafeBackupId } from './backup/saveArchive'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'imagecache',
    privileges: {
      standard: true,
      secure: true,
      corsEnabled: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true
    }
  }
])

if (isLinux) app.commandLine?.appendSwitch('--gtk-version', '3')

function initializeWindow(): BrowserWindow {
  createNecessaryFolders()
  configStore.set('userHome', userHome)
  const mainWindow = createMainWindow()

  mainWindow.on('minimize', () => {
    if (global.gc) {
      try {
        global.gc()
      } catch {}
    }
  })

  mainWindow.webContents.on(
    'console-message',
    (event, level, message, line, sourceId) => {
      logInfo(
        `[Renderer Console] [Level ${level}] [${sourceId}:${line}]: ${message}`
      )
    }
  )

  if ((isSteamDeckGameMode || isCLIFullscreen) && !isCLINoGui) {
    logInfo(
      [
        isSteamDeckGameMode
          ? 'Heroic started via Steam-Deck gamemode.'
          : 'Heroic started with --fullscreen',
        'Switching to fullscreen'
      ],
      LogPrefix.Backend
    )
    mainWindow.setFullScreen(true)
  }

  setTimeout(async () => {
    // Will download Wine/GPTK if none was found
    const availableWine = await GlobalConfig.get().getAlternativeWine()
    let shouldDownloadWine = !availableWine.length

    if (isMac && !isIntelMac) {
      const toolkitDownloaded = availableWine.some(
        (wine) => wine.type === 'toolkit'
      )

      if (!toolkitDownloaded) {
        shouldDownloadWine = true
      }
    }

    void DXVK.getLatest()

    Winetricks.download()
    if (shouldDownloadWine) {
      downloadDefaultWine()
    }

    if (isMac) {
      checkRosettaInstall()
    }
  }, 2500)

  const globalConf = GlobalConfig.get().getSettings()

  mainWindow.setIcon(windowIcon)
  app.commandLine.appendSwitch('enable-spatial-navigation')

  mainWindow.on('maximize', () => sendFrontendMessage('maximized'))
  mainWindow.on('unmaximize', () => sendFrontendMessage('unmaximized'))
  mainWindow.on('enter-full-screen', () =>
    sendFrontendMessage('fullscreen', true)
  )
  mainWindow.on('leave-full-screen', () =>
    sendFrontendMessage('fullscreen', false)
  )
  mainWindow.on('close', async (e) => {
    e.preventDefault()

    if (!isCLIFullscreen && !isSteamDeckGameMode && !mainWindow.isMinimized()) {
      // store windows properties
      const isMax = mainWindow.isMaximized()
      const bounds = isMax
        ? mainWindow.getNormalBounds()
        : mainWindow.getBounds()
      configStore.set('window-props', {
        ...bounds,
        maximized: isMax
      })
    }

    const { exitToTray, noTrayIcon } = GlobalConfig.get().getSettings()

    if (exitToTray && !noTrayIcon) {
      logInfo('Exiting to tray instead of quitting', LogPrefix.Backend)
      return mainWindow.hide()
    }

    handleExit()
  })

  detectVCRedist(mainWindow)

  const startHash =
    isCLIConsoleMode || globalConf.startInConsoleMode ? '/console' : undefined

  if (process.env.ELECTRON_RENDERER_URL) {
    // Optional extension installation - only when explicitly enabled to prevent startup stalls in dev mode
    if (process.env.ENABLE_REACT_DEVTOOLS === 'true') {
      void (async () => {
        try {
          const devToolsModule = 'electron-devtools-installer'
          const { installExtension, REACT_DEVELOPER_TOOLS } = await import(
            /* @vite-ignore */ devToolsModule
          )
          await installExtension(REACT_DEVELOPER_TOOLS)
        } catch {
          // optional dev dependency
        }
      })()
    }

    const devUrl = startHash
      ? `${process.env.ELECTRON_RENDERER_URL}#${startHash}`
      : process.env.ELECTRON_RENDERER_URL
    mainWindow.loadURL(devUrl)
    // Open the DevTools.
    mainWindow.webContents.openDevTools()
  } else {
    Menu.setApplicationMenu(null)
    mainWindow.loadFile(
      join(publicDir, 'index.html'),
      startHash ? { hash: startHash } : undefined
    )
    if (
      globalConf.checkForUpdatesOnStartup &&
      existsSync(path.join(process.resourcesPath || '', 'app-update.yml'))
    ) {
      void autoUpdater.checkForUpdates().catch((err) => {
        logWarning(`AutoUpdater check skipped: ${err}`, LogPrefix.Backend)
      })
    }
  }

  // Changelog links workaround
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const pattern = (app.isPackaged ? publicDir : 'localhost:5173').replace(
      /\\/g,
      '/'
    )
    if (!url.replace(/\\/g, '/').includes(pattern)) {
      event.preventDefault()
      openUrlOrFile(url)
    }
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    const pattern = (app.isPackaged ? publicDir : 'localhost:5173').replace(
      /\\/g,
      '/'
    )
    return {
      action: !details.url.replace(/\\/g, '/').includes(pattern)
        ? 'allow'
        : 'deny'
    }
  })

  addListener('setZoomFactor', async (event, zoomFactor) => {
    const factor = processZoomForScreen(parseFloat(zoomFactor))
    mainWindow.webContents.setZoomLevel(factor)
    mainWindow.webContents.setVisualZoomLevelLimits(1, 1)
  })

  function applyZoom() {
    const zoomFactor = processZoomForScreen(
      configStore.get('zoomPercent', 100) / 100
    )
    mainWindow.webContents.setZoomLevel(zoomFactor)
    mainWindow.webContents.setVisualZoomLevelLimits(1, 1)
  }

  mainWindow.on('maximize', applyZoom)
  mainWindow.on('unmaximize', applyZoom)
  mainWindow.on('restore', applyZoom)
  mainWindow.on('enter-full-screen', applyZoom)
  mainWindow.on('leave-full-screen', applyZoom)
  mainWindow.webContents.on('did-navigate', applyZoom)

  return mainWindow
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
const gotTheLock = app.requestSingleInstanceLock()
let openUrlArgument = ''

const processZoomForScreen = (zoomFactor: number) => {
  const screenSize = screen.getPrimaryDisplay().workAreaSize.width
  if (screenSize < 1200) {
    const extraDPIZoomIn = screenSize / 1200
    return (zoomFactor * extraDPIZoomIn - 1) / 0.2
  } else {
    return (zoomFactor - 1) / 0.2
  }
}

if (!gotTheLock) {
  console.log('Heroic is already running, quitting this instance')
  app.quit()
} else {
  app.on('second-instance', (event, argv) => {
    // Someone tried to run a second instance, we should focus our window.
    const mainWindow = getMainWindow()
    if (!shouldHideWindowForProtocolArgs(argv)) {
      if (mainWindow?.isMinimized()) {
        mainWindow.restore()
      }
      mainWindow?.show()
      mainWindow?.focus()
    }

    handleProtocol(argv)
  })
  app.whenReady().then(async () => {
    markStartup('appReady')
    configureSecureDns()
    initLogger()

    try {
      await MigrationSystem.get().applyMigrations()
    } catch (err) {
      logError(
        `Failed to apply migrations on startup: ${err}`,
        LogPrefix.Backend
      )
    }
    migratePreferencesBackup()
    markStartup('migrations')

    initOnlineMonitor()
    initStoreManagers()
    markStartup('storeManagers')
    initImagesCache()
    registerPluginsIPC()
    registerReleasesIPC()
    registerRecompIPC()
    markStartup('ipc')
    try {
      await PluginManager.getInstance().init()
    } catch (err) {
      logError(
        `Failed to initialize PluginManager on startup: ${err}`,
        LogPrefix.Backend
      )
    }
    markStartup('plugins')

    // Network-level Ad & Tracker Blocker (Cancels socket connections to ad networks)
    const AD_TRACKER_DOMAINS = [
      'googlesyndication.com',
      'doubleclick.net',
      'googleadservices.com',
      'adservice.google.com',
      'amazon-adsystem.com',
      'taboola.com',
      'outbrain.com',
      'adnxs.com',
      'rubiconproject.com',
      'criteo.com',
      'popads.net',
      'adroll.com',
      'scorecardresearch.com',
      'connect.facebook.net',
      'analytics.tiktok.com',
      'clarity.ms',
      'media.net',
      'pubmatic.com',
      'openx.net',
      'casalemedia.com'
    ]

    try {
      session.defaultSession.webRequest.onBeforeRequest(
        { urls: ['*://*/*'] },
        (details, callback) => {
          if (
            details.url.startsWith('http://localhost') ||
            details.url.startsWith('http://127.0.0.1') ||
            details.url.startsWith('devtools:') ||
            details.url.startsWith('chrome-extension:')
          ) {
            return callback({ cancel: false })
          }
          const isAd = AD_TRACKER_DOMAINS.some((domain) =>
            details.url.includes(domain)
          )
          if (isAd) {
            logInfo(
              `🛡️ [Security AdBlocker] CANCELLED network connection to ad server: ${details.url}`,
              LogPrefix.Backend
            )
            callback({ cancel: true })
          } else {
            callback({ cancel: false })
          }
        }
      )
    } catch (err) {
      logError(`Failed to setup network ad blocker: ${err}`, LogPrefix.Backend)
    }

    // Unified onBeforeSendHeaders (YouTube Embed Referer Fix + IPTV/Stremio/Releases Headers)
    // Electron supports only ONE onBeforeSendHeaders listener per session.
    try {
      installRendererRequestHeaders(
        session.defaultSession,
        () => getMainWindow()?.webContents.id,
        process.argv.includes('--spoof-windows'),
        (details, requestHeaders) => {
          if (
            details.url.startsWith('http://localhost:') ||
            details.url.startsWith('http://127.0.0.1:') ||
            details.url.startsWith('devtools:') ||
            details.url.startsWith('chrome-extension:')
          ) {
            return requestHeaders
          }

          const customHeaders =
            StreamHeaderStore.getInstance().getHeadersForUrl(details.url)

          if (customHeaders) {
            for (const [key, val] of Object.entries(customHeaders)) {
              if (typeof val === 'string' && val.trim().length > 0) {
                requestHeaders[key] = val.trim()
              }
            }
          } else if (
            details.url.includes('cdn.releases.com') ||
            details.url.includes('releases.com')
          ) {
            if (
              details.method !== 'POST' &&
              !details.url.includes('/challenge-platform/')
            ) {
              delete requestHeaders['Origin']
              delete requestHeaders['origin']
            } else if (!requestHeaders['Origin'] && !requestHeaders['origin']) {
              requestHeaders['Origin'] = 'https://www.releases.com'
            }
            delete requestHeaders['referer']
            delete requestHeaders['Referer']
            requestHeaders['Referer'] = 'https://www.releases.com/'
            requestHeaders['sec-ch-ua-platform'] = '"Windows"'
            // NUNCA trocar o User-Agent aqui: o cf_clearance do Cloudflare fica
            // atrelado ao UA usado pelo coletor (UA padrão do Electron).
          } else if (
            details.url.includes('cdn10embed.xyz') ||
            details.url.includes('playerembcanais.com') ||
            details.url.includes('meufutebol.oneplayhd.com')
          ) {
            requestHeaders['Referer'] = 'https://2910.playerembcanais.com'
            requestHeaders['Origin'] = 'https://2910.playerembcanais.com'
            requestHeaders['User-Agent'] =
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:147.0) Gecko/20100101 Firefox/147.0'
          } else {
            const isMediaStream =
              details.url.includes('.m3u8') ||
              details.url.includes('.ts') ||
              details.url.includes('.mpd') ||
              details.resourceType === 'media'

            if (isMediaStream) {
              if (
                requestHeaders['Origin'] &&
                requestHeaders['Origin'].includes('localhost')
              ) {
                delete requestHeaders['Origin']
              }
              if (
                requestHeaders['Referer'] &&
                requestHeaders['Referer'].includes('localhost')
              ) {
                delete requestHeaders['Referer']
              }
              if (
                !requestHeaders['User-Agent'] ||
                requestHeaders['User-Agent'].includes('Electron')
              ) {
                requestHeaders['User-Agent'] =
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
              }
            }
          }

          return requestHeaders
        }
      )

      session.defaultSession.webRequest.onHeadersReceived(
        { urls: ['*://*/*'] },
        (details, callback) => {
          // 0ms immediate bypass for Vite Dev Server, YouTube/Vimeo embeds & Releases.com
          if (
            details.url.startsWith('http://localhost:') ||
            isYouTubeOrVideoEmbedDomain(details.url) ||
            details.url.includes('releases.com')
          ) {
            return callback({})
          }

          const responseHeaders = { ...details.responseHeaders }
          const hasCredentials = Object.keys(responseHeaders).some(
            (k) =>
              k.toLowerCase() === 'access-control-allow-credentials' &&
              String(responseHeaders[k]).toLowerCase().includes('true')
          )
          if (!hasCredentials) {
            for (const k of Object.keys(responseHeaders)) {
              if (k.toLowerCase() === 'access-control-allow-origin') {
                delete responseHeaders[k]
              }
            }
            responseHeaders['access-control-allow-origin'] = ['*']
          }
          responseHeaders['access-control-allow-methods'] = [
            'GET, HEAD, OPTIONS'
          ]
          responseHeaders['access-control-allow-headers'] = ['*']
          responseHeaders['access-control-expose-headers'] = [
            'Content-Length, Content-Range, Accept-Ranges'
          ]
          callback({ responseHeaders })
        }
      )
    } catch (err) {
      logError(`Failed to setup media CORS headers: ${err}`, LogPrefix.Backend)
    }

    // try to fix notification app name on windows
    if (isWindows) {
      app.name = 'Ghost Games Launcher'
      app.setName('Ghost Games Launcher')
      app.setAppUserModelId('com.ghostgameslauncher.ghost')
      // Além do conserto ao sair, para o caso de o PC desligar com o Ghost aberto
      setTimeout(
        () => repairStartMenuShortcut(getPermanentAppExecutable()),
        60 * 1000
      )

      try {
        const runningExePath = getPermanentAppExecutable()
        const currentExePath = preferNewestExecutable(runningExePath)
        const startMenuFolder = path.join(
          app.getPath('appData'),
          'Microsoft',
          'Windows',
          'Start Menu',
          'Programs'
        )
        const iconToUse = ensurePermanentAppIcon()

        const normalizedExePath = runningExePath.toLowerCase()
        const isTempExePath =
          normalizedExePath.includes('\\appdata\\local\\temp\\') ||
          normalizedExePath.includes('/temp/')
        const isDevOrRepoBuild =
          !app.isPackaged ||
          isTempExePath ||
          normalizedExePath.includes('node_modules') ||
          normalizedExePath.includes('heroicgameslauncher') ||
          normalizedExePath.includes('\\dist\\') ||
          normalizedExePath.includes('/dist/')

        // Start Menu shortcut (crucial for Windows Notifications to display "Ghost Games Launcher" instead of "Electron")
        if (
          existsSync(startMenuFolder) &&
          existsSync(currentExePath) &&
          !isDevOrRepoBuild
        ) {
          const startMenuShortcutPath = path.join(
            startMenuFolder,
            'Ghost Games Launcher.lnk'
          )
          shell.writeShortcutLink(
            startMenuShortcutPath,
            existsSync(startMenuShortcutPath) ? 'replace' : 'create',
            {
              target: currentExePath,
              description: 'Ghost Games Launcher',
              icon: iconToUse,
              iconIndex: 0,
              appUserModelId: 'com.ghostgameslauncher.ghost'
            }
          )
        }

        if (app.isPackaged && existsSync(currentExePath) && !isDevOrRepoBuild) {
          const desktopFolder = app.getPath('desktop')

          // Remove old Ghost.lnk shortcut
          try {
            const oldShortcut = path.join(desktopFolder, 'Ghost.lnk')
            if (existsSync(oldShortcut)) {
              unlinkSync(oldShortcut)
            }
          } catch {}

          // Desktop shortcut
          const desktopShortcutPath = path.join(
            desktopFolder,
            'Ghost Games Launcher.lnk'
          )
          shell.writeShortcutLink(
            desktopShortcutPath,
            existsSync(desktopShortcutPath) ? 'replace' : 'create',
            {
              target: currentExePath,
              description: 'Ghost Games Launcher',
              icon: iconToUse,
              iconIndex: 0,
              appUserModelId: 'com.ghostgameslauncher.ghost'
            }
          )
          updateTaskbarPins(currentExePath, iconToUse)
        }

        // Registrar associação de arquivos .GhostBackup com o ícone oficial do Ghost
        try {
          const appExe = process.execPath
          const regEntries: string[][] = [
            [
              'add',
              'HKCU\\Software\\Classes\\.GhostBackup',
              '/ve',
              '/d',
              'GhostGamesLauncher.Backup',
              '/f'
            ],
            [
              'add',
              'HKCU\\Software\\Classes\\GhostGamesLauncher.Backup',
              '/ve',
              '/d',
              'Ghost Games Launcher Backup',
              '/f'
            ],
            [
              'add',
              'HKCU\\Software\\Classes\\GhostGamesLauncher.Backup\\DefaultIcon',
              '/ve',
              '/d',
              `${iconToUse},0`,
              '/f'
            ],
            [
              'add',
              'HKCU\\Software\\Classes\\GhostGamesLauncher.Backup\\shell\\open\\command',
              '/ve',
              '/d',
              `"${appExe}" "%1"`,
              '/f'
            ]
          ]
          for (const args of regEntries) {
            execFile('reg.exe', args, { windowsHide: true }, () => {})
          }
        } catch {}
      } catch (err) {
        logError(
          `Failed to create shortcuts on startup: ${err}`,
          LogPrefix.Backend
        )
      }
    }

    markStartup('networkAndShortcuts')

    runOnceWhenOnline(async () => {
      const isLoggedIn = LegendaryUser.isLoggedIn()

      if (!isLoggedIn) {
        logInfo('User Not Found, removing it from Store', {
          prefix: LogPrefix.Backend,
          forceLog: true
        })
        configStore.delete('userInfo')
      }

      // Update user details
      if (GOGUser.isLoggedIn()) {
        GOGUser.getUserDetails()
      }
    })

    const settings = GlobalConfig.get().getSettings()

    syncAutoStartSettings(
      settings.startAtLogin === true,
      settings.startInTray === true
    )

    if (settings && settings.analyticsOptIn === true) {
      startPlausible()
    }

    if (settings?.disableSmoothScrolling) {
      app.commandLine.appendSwitch('disable-smooth-scrolling')
    }

    // Make sure lock is not present when starting up
    playtimeSyncQueue.delete('lock')
    if (!settings.disablePlaytimeSync) {
      runOnceWhenOnline(() => libraryManagerMap['gog'].syncQueuedPlaytime())
    } else {
      logDebug('Skipping playtime sync queue upload - playtime sync disabled', {
        prefix: LogPrefix.Backend
      })
    }
    runOnceWhenOnline(gogPresence.setPresence)
    await i18next.use(Backend).init({
      backend: {
        addPath: path.join(publicDir, 'locales', '{{lng}}', '{{ns}}'),
        allowMultiLoading: false,
        loadPath: path.join(publicDir, 'locales', '{{lng}}', '{{ns}}.json')
      },
      debug: false,
      returnEmptyString: false,
      returnNull: false,
      fallbackLng: 'en',
      lng: settings.language,
      supportedLngs: supportedLanguages
    })

    markStartup('i18n')
    const mainWindow = initializeWindow()
    markStartup('windowCreated')
    mainWindow.webContents.once('did-finish-load', () =>
      markStartup('pageLoaded')
    )

    protocol.handle('heroic', (request) => {
      handleProtocol([request.url])
      return new Response('Operation initiated.', { status: 201 })
    })
    if (process.env.CI !== 'e2e' && !app.isDefaultProtocolClient('heroic')) {
      if (app.setAsDefaultProtocolClient('heroic')) {
        logInfo('Registered protocol with OS.', LogPrefix.Backend)
      } else {
        logWarning('Failed to register protocol with OS.', LogPrefix.Backend)
      }
    } else {
      logWarning('Protocol already registered.', LogPrefix.Backend)
    }

    const hideForProtocol = shouldHideWindowForProtocolArgs([
      openUrlArgument,
      ...process.argv
    ])
    const isOpenedAtLogin =
      process.argv.includes('--hidden') ||
      process.argv.includes('--minimized') ||
      (isMac &&
        (Boolean(app.getLoginItemSettings?.().wasOpenedAsHidden) ||
          Boolean(app.getLoginItemSettings?.().wasOpenedAtLogin)))

    const headless =
      isCLINoGui ||
      hideForProtocol ||
      ((settings.startInTray || settings.startAtLogin) &&
        isOpenedAtLogin &&
        !settings.noTrayIcon)

    if (headless) {
      mainWindow.hide()
    } else {
      const isWayland = Boolean(process.env.WAYLAND_DISPLAY)
      let windowShown = false
      const showWindow = () => {
        if (windowShown || mainWindow.isDestroyed()) return
        windowShown = true
        const props = configStore.get('window-props', {
          height: 690,
          width: 1200,
          x: 0,
          y: 0,
          maximized: false
        })
        if (props?.maximized) {
          mainWindow.maximize()
        }
        mainWindow.show()
        mainWindow.focus()
        markStartup('windowShown')
        logInfo(
          `Main window shown on screen (bounds: ${JSON.stringify(mainWindow.getBounds())})`,
          LogPrefix.Backend
        )
      }
      if (isWayland) {
        // Electron + Wayland don't send ready-to-show
        mainWindow.webContents.once('did-finish-load', showWindow)
      } else {
        mainWindow.once('ready-to-show', showWindow)
        mainWindow.webContents.once('did-finish-load', showWindow)
        setTimeout(showWindow, 1500)
      }
    }

    // set initial zoom level after a moment, if set in sync the value stays as 1
    setTimeout(() => {
      const zoomFactor = processZoomForScreen(
        configStore.get('zoomPercent', 100) / 100
      )

      mainWindow.webContents.setZoomLevel(zoomFactor)
      mainWindow.webContents.setVisualZoomLevelLimits(1, 1)
    }, 200)

    addListener('changeLanguage', async (event, language) => {
      logInfo(['Changing Language to:', language], LogPrefix.Backend)
      await i18next.changeLanguage(language)
      gameInfoStore.clear()
      GlobalConfig.get().setSetting('language', language)
      backendEvents.emit('languageChanged')
    })

    fetchLastestReleases()

    initTrayIcon(mainWindow)

    void import('./storeManagers/steam/queueWatcher').then(
      ({ SteamQueueWatcher }) => {
        SteamQueueWatcher.startWatcher()
      }
    )

    return
  })
}

addListener('notify', (event, args) => notify(args))

addOneTimeListener('frontendReady', () => {
  logInfo('Frontend Ready', LogPrefix.Backend)
  logInfo(`[Startup] ${finishStartup()}`, LogPrefix.Backend)
  handleProtocol([openUrlArgument, ...process.argv])

  // skip the download queue if we are running in CLI mode
  if (isCLINoGui) {
    return
  }

  void import('./storeManagers/steam/queueWatcher').then(
    ({ SteamQueueWatcher }) => {
      SteamQueueWatcher.startWatcher()
    }
  )

  setTimeout(() => {
    logInfo('Starting the Download Queue', LogPrefix.Backend)
    initQueue()
  }, 5000)
})

// Maybe this can help with white screens
process.on('uncaughtException', async (err) => {
  logError(err, LogPrefix.Backend)

  // We might get "object has been destroyed" exceptions in CI, since we start
  // and close Heroic quickly there. Displaying an error box would lock up
  // the test (until the timeout is reached), so let's not do that
  if (process.env.CI === 'e2e') return

  // Erros de objeto Electron já destruído só acontecem enquanto o app está
  // fechando janelas; um diálogo aqui (showErrorBox é bloqueante) travava o
  // encerramento e impedia a atualização de abrir.
  if (String(err?.message ?? err).includes('Object has been destroyed')) return

  showDialogBoxModalAuto({
    title: i18next.t(
      'box.error.uncaught-exception.title',
      'Uncaught Exception occured!'
    ),
    message: i18next.t('box.error.uncaught-exception.message', {
      defaultValue:
        'A uncaught exception occured:{{newLine}}{{error}}{{newLine}}{{newLine}} Report the exception on our Github repository.',
      newLine: '\n',
      error: err
    }),
    type: 'ERROR'
  })
})

let powerId: number | undefined
let displaySleepId: number | undefined

addListener('lock', (e, playing: boolean) => {
  const isSleepBlocked = powerId !== undefined
  const isDisplaySleepBlocked = displaySleepId !== undefined

  if (!playing && !isSleepBlocked) {
    logInfo('Preventing machine to sleep', LogPrefix.Backend)
    powerId = powerSaveBlocker.start('prevent-app-suspension')
  }

  if (playing && !isDisplaySleepBlocked) {
    logInfo('Preventing display to sleep', LogPrefix.Backend)
    displaySleepId = powerSaveBlocker.start('prevent-display-sleep')
  }
})

addListener('unlock', () => {
  if (powerId !== undefined) {
    logInfo('Stopping Power Saver Blocker', LogPrefix.Backend)
    powerSaveBlocker.stop(powerId)
    powerId = undefined
  }
  if (displaySleepId !== undefined) {
    logInfo('Stopping Display Sleep Blocker', LogPrefix.Backend)
    powerSaveBlocker.stop(displaySleepId)
    displaySleepId = undefined
  }
})

addHandler('checkDiskSpace', async (_e, folder): Promise<DiskSpaceData> => {
  // FIXME: Propagate errors

  const parsedPath = Path.parse(folder)

  const { freeSpace, totalSpace } = await getDiskInfo(parsedPath)
  const pathIsWritable = await isWritable(parsedPath)
  const pathIsFlatpakAccessible = isAccessibleWithinFlatpakSandbox(parsedPath)

  return {
    free: freeSpace,
    diskSize: totalSpace,
    validPath: pathIsWritable,
    validFlatpakPath: pathIsFlatpakAccessible,
    message: `${getFileSize(freeSpace)} / ${getFileSize(totalSpace)}`
  }
})

addHandler('getAvailableStorageDrives', async (_e, runner) =>
  getAvailableStorageDrives(runner)
)

addHandler('steamLoginWebView', async () => SteamAuthModal.openLoginModal())
addHandler('steamLogout', async () => {
  await SteamAuthModal.logout()
  await SteamUser.logout()
})
addHandler('steamGetConfig', async () => ({
  syncMode: steamConfigStore.get('syncMode', 'all'),
  apiKey: decryptSteamSecret(steamConfigStore.get('apiKey', '')),
  hasSession: steamConfigStore.has('sessionCookie')
}))
addHandler('steamSaveConfig', async (_e, config) => {
  const updates: Record<string, any> = { isLoggedIn: true }
  if (config.syncMode) updates.syncMode = config.syncMode
  if (config.apiKey !== undefined) {
    if (config.apiKey && config.apiKey.trim()) {
      updates.apiKey = encryptSteamSecret(config.apiKey.trim())
    } else {
      steamConfigStore.delete('apiKey')
    }
  }
  const account = await SteamUser.getDetectedAccount()
  if (account) {
    updates.username = account.personaName
    updates.steamId = account.steamId64
    updates.steamId32 = account.steamId32
  }
  ;(steamConfigStore as any).set(updates)
})

addHandler('isFrameless', () => isFrameless())
addHandler('isMinimized', () => !!getMainWindow()?.isMinimized())
addHandler('isMaximized', () => !!getMainWindow()?.isMaximized())
addListener('minimizeWindow', () => getMainWindow()?.minimize())
addListener('maximizeWindow', () => getMainWindow()?.maximize())
addListener('unmaximizeWindow', () => getMainWindow()?.unmaximize())
addListener('closeWindow', () => getMainWindow()?.close())
addListener('setFullscreen', (_e, enabled) =>
  getMainWindow()?.setFullScreen(enabled)
)
addListener('quit', async () => handleExit())

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (!isMac) {
    app.quit()
  }
})

app.on('open-url', (event, url) => {
  event.preventDefault()
  const mainWindow = getMainWindow()

  if (mainWindow) {
    handleProtocol([url])
  } else {
    openUrlArgument = url
  }
})

addListener('openExternalUrl', async (event, url) => {
  logInfo([`openExternalUrl invoked with: ${url}`], LogPrefix.Backend)
  if (url.startsWith('steam://install/')) {
    const appId = url.replace('steam://install/', '').replace(/\/$/, '')
    try {
      const { SteamQueueWatcher } =
        await import('./storeManagers/steam/queueWatcher')
      SteamQueueWatcher.undismissApp(appId)
      SteamQueueWatcher.trackPendingInstall(appId)
      const { removeFromFinished, emitQueueUpdate } =
        await import('./downloadmanager/downloadqueue')
      await removeFromFinished(appId)
      sendGameStatusUpdate({
        appName: appId,
        runner: 'steam',
        status: 'installing'
      })
      await SteamQueueWatcher.triggerSteamUrl(url)
      void emitQueueUpdate()
      void SteamQueueWatcher.startWatcherIfNeeded()
      return
    } catch (err) {
      logError(['Error handling steam install url:', err], LogPrefix.Steam)
    }
  } else if (url.startsWith('steam://')) {
    try {
      const { SteamQueueWatcher } =
        await import('./storeManagers/steam/queueWatcher')
      await SteamQueueWatcher.triggerSteamUrl(url)
      return
    } catch (err) {
      logError(['Error handling steam url:', err], LogPrefix.Steam)
    }
  }
  return openUrlOrFile(url)
})
addListener('openFolder', async (event, folder) => openUrlOrFile(folder))
addListener('openSupportPage', async () => openUrlOrFile(supportURL))
addListener('openReleases', async () => openUrlOrFile(heroicGithubURL))
addListener('openWeblate', async () => openUrlOrFile(weblateUrl))
addListener('showAboutWindow', () => showAboutWindow())
addListener('openLoginPage', async () => openUrlOrFile(epicLoginUrl))
addListener('openDiscordLink', async () => openUrlOrFile(discordLink))
addListener('openPatreonPage', async () => openUrlOrFile(patreonPage))
addListener('openKofiPage', async () => openUrlOrFile(kofiPage))
addListener('openGithubSponsorsPage', async () =>
  openUrlOrFile(githubSponsorsPage)
)
addListener('openWinePrefixFAQ', async () => openUrlOrFile(wineprefixFAQ))
addListener('openWebviewPage', async (event, url) => openUrlOrFile(url))
addListener('openWikiLink', async () => openUrlOrFile(wikiLink))
addListener('openSidInfoPage', async () => openUrlOrFile(sidInfoUrl))
addListener('openCustomThemesWiki', async () =>
  openUrlOrFile(customThemesWikiLink)
)
addListener('showConfigFileInFolder', async (event, appName) => {
  if (appName === 'default') {
    return openUrlOrFile(configPath)
  }
  const safeAppName = path.basename(String(appName || ''))
  return openUrlOrFile(path.join(gamesConfigPath, `${safeAppName}.json`))
})

addListener('removeFolder', async (e, [path, folderName]) => {
  removeFolder(path, folderName)
})

addHandler('runWineCommand', async (e, args) => runWineCommand(args))

/// IPC handlers begin here.

let lastGameUpdatesCheck = 0
let cachedGameUpdates: string[] = []
let activeGameUpdatesPromise: Promise<string[]> | null = null
const GAME_UPDATES_COOLDOWN_MS = 3 * 60 * 1000 // Cooldown de 3 minutos para proteger a CPU contra loops de CLI

addHandler(
  'checkGameUpdates',
  async (e, force?: boolean): Promise<string[]> => {
    const now = Date.now()
    if (
      !force &&
      lastGameUpdatesCheck > 0 &&
      now - lastGameUpdatesCheck < GAME_UPDATES_COOLDOWN_MS
    ) {
      return cachedGameUpdates
    }
    if (activeGameUpdatesPromise) {
      return activeGameUpdatesPromise
    }

    activeGameUpdatesPromise = (async () => {
      try {
        let oldGames: string[] = []
        const { autoUpdateGames } = GlobalConfig.get().getSettings()
        for (const runner of Object.keys(
          libraryManagerMap
        ) as (keyof typeof libraryManagerMap)[]) {
          let gamesToUpdate =
            await libraryManagerMap[runner].listUpdateableGames()
          if (autoUpdateGames) {
            gamesToUpdate = autoUpdate(runner, gamesToUpdate)
          }
          oldGames = [...oldGames, ...gamesToUpdate]
        }

        // Checagem de atualizações para jogos externos e sideload
        try {
          const { ExternalGames } = await import('./plugins/externalGames')
          const externalInstallations =
            ExternalGames.getInstance().snapshot().installations
          for (const inst of externalInstallations) {
            if (
              inst.availableUpdate &&
              inst.appName &&
              inst.executable &&
              existsSync(inst.executable)
            ) {
              oldGames.push(inst.appName)
            }
          }
        } catch (err) {
          logWarning(
            ['Erro ao checar atualizações de jogos externos:', err],
            LogPrefix.Backend
          )
        }

        // Recomps com versão nova no catálogo do RecompLauncher.
        try {
          const { RecompManager } = await import('./recomp/manager')
          oldGames.push(...RecompManager.get().pendingUpdates())
        } catch (err) {
          logWarning(
            ['Erro ao checar atualizações de recomps:', err],
            LogPrefix.Backend
          )
        }

        lastGameUpdatesCheck = Date.now()
        cachedGameUpdates = oldGames
        return oldGames
      } finally {
        activeGameUpdatesPromise = null
      }
    })()

    return activeGameUpdatesPromise
  }
)

addHandler('getEpicGamesStatus', async () => isEpicServiceOffline())

addHandler('getMaxCpus', () => cpus().length)

addHandler('getHeroicVersion', () => app.getVersion())
addHandler('isFullscreen', () => isSteamDeckGameMode || isCLIFullscreen)
addHandler('getGameOverride', async () =>
  libraryManagerMap['legendary'].getGameOverride()
)
addHandler('getGameSdl', async (event, appName) =>
  libraryManagerMap['legendary'].getGameSdl(appName)
)

addHandler('showUpdateSetting', () => !isFlatpak)

addHandler('getLatestReleases', async (_event, force?: boolean) => {
  const { checkForUpdatesOnStartup } = GlobalConfig.get().getSettings()
  if (checkForUpdatesOnStartup || force) {
    return getLatestReleases(force)
  } else {
    return []
  }
})

addHandler('getCurrentChangelog', async () => {
  return getCurrentChangelog()
})

addHandler(
  'checkTodayTrackedReleases',
  async (): Promise<{ count: number; titles: string[] }> => {
    try {
      const ses = session.fromPartition('persist:releases')
      const url =
        'https://www.releases.com/tracking?f=t%3AGame&f=v%3APC&f=v%3APC%20%28Early%20Access%29'
      const response = await ses.fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
          'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7'
        }
      })

      if (!response.ok) return { count: 0, titles: [] }

      const html = await response.text()

      // Locate current today header
      const currentHeaderMatch = html.match(
        /<h2[^>]*class="[^"]*RWP-Calendar-GroupHeader-Current[^"]*"[^>]*>([\s\S]*?)<\/h2>/i
      )
      if (!currentHeaderMatch) return { count: 0, titles: [] }

      const afterHeader = html.slice(
        currentHeaderMatch.index! + currentHeaderMatch[0].length
      )
      const nextHeaderIndex = afterHeader.search(
        /<h2[^>]*class="[^"]*RWP-Calendar-GroupHeader/i
      )
      const todaySection =
        nextHeaderIndex !== -1
          ? afterHeader.slice(0, nextHeaderIndex)
          : afterHeader

      // Match card inner elements inside today section
      const cardMatches =
        todaySection.match(
          /<div[^>]*class="[^"]*RWPCC-CalendarItems-CardControl-Inner[^"]*"[^>]*>([\s\S]*?)<\/div>/gi
        ) || []

      const trackedTitles: string[] = []
      for (const card of cardMatches) {
        const clean = card
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
        const titleClean = clean
          .replace(/PC\d*Today$/i, '')
          .replace(/Today$/i, '')
          .replace(/\s+PC$/i, '')
          .trim()
        if (titleClean) {
          trackedTitles.push(titleClean)
        }
      }

      if (trackedTitles.length > 0 && Notification.isSupported()) {
        try {
          const gameNames = trackedTitles.join(', ')
          const notif = new Notification({
            title: '👻 Ghost - Lançamento Hoje!',
            body:
              trackedTitles.length === 1
                ? `${gameNames} foi lançado hoje!`
                : `${trackedTitles.length} jogos monitorados foram lançados hoje: ${gameNames}`,
            icon: ensurePermanentAppIcon()
          })
          notif.show()
        } catch (notifErr) {
          logError(
            `Erro ao disparar notificação do Windows: ${notifErr}`,
            LogPrefix.Backend
          )
        }
      }

      return {
        count: trackedTitles.length,
        titles: trackedTitles
      }
    } catch (err) {
      logError(
        `Error checking today tracked releases: ${err}`,
        LogPrefix.Backend
      )
      return { count: 0, titles: [] }
    }
  }
)

addHandler('downloadLauncherUpdate', async (event, assets: any[]) => {
  const { downloadFile } = await import('./utils')
  const exePath = getPermanentAppExecutable()
  const currentExeName = path.basename(exePath).toLowerCase()
  const isPortable = currentExeName.includes('portable')

  // Find matching asset
  let selectedAsset = assets.find((asset) => {
    const assetName = asset.name.toLowerCase()
    if (isPortable) {
      return assetName.includes('portable') && assetName.endsWith('.exe')
    } else {
      return assetName.includes('setup') && assetName.endsWith('.exe')
    }
  })

  // Fallback to first .exe if no match
  if (!selectedAsset) {
    selectedAsset = assets.find((asset) =>
      asset.name.toLowerCase().endsWith('.exe')
    )
  }

  if (!selectedAsset) {
    logError(
      'No executable asset found in release for download.',
      LogPrefix.Backend
    )
    return {
      success: false,
      error: 'Nenhum arquivo executável (.exe) encontrado para download.'
    }
  }

  let installDir = app.getPath('downloads')
  if (process.platform === 'win32') {
    const localAppData =
      process.env.LOCALAPPDATA ||
      path.join(app.getPath('home'), 'AppData', 'Local')
    installDir = path.join(localAppData, 'Programs', 'Ghost Games Launcher')
    if (!existsSync(installDir)) {
      mkdirSync(installDir, { recursive: true })
    }
  }

  const safeAssetName = path.basename(String(selectedAsset.name || ''))
  if (!safeAssetName.toLowerCase().endsWith('.exe')) {
    return { success: false, error: 'Nome de arquivo de atualização inválido.' }
  }
  let parsedDownloadUrl: URL
  try {
    parsedDownloadUrl = new URL(
      String(selectedAsset.browser_download_url || '')
    )
  } catch {
    return { success: false, error: 'URL de atualização inválida.' }
  }
  const allowedUpdateHosts = [
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com'
  ]
  if (
    parsedDownloadUrl.protocol !== 'https:' ||
    !allowedUpdateHosts.some(
      (h) =>
        parsedDownloadUrl.hostname === h ||
        parsedDownloadUrl.hostname.endsWith(`.${h}`)
    )
  ) {
    return { success: false, error: 'Domínio de atualização não autorizado.' }
  }

  const destPath = path.join(installDir, safeAssetName)

  try {
    await downloadFile({
      url: parsedDownloadUrl.href,
      dest: destPath,
      progressCallback: (bytes, speed, percentage, writingSpeed) => {
        sendFrontendMessage('download-launcher-update-progress', {
          bytes,
          speed,
          percentage,
          writingSpeed
        })
      }
    })

    // Create or Update Desktop Shortcuts on Windows
    if (process.platform === 'win32') {
      try {
        const desktopFolder = app.getPath('desktop')

        // Remove old Ghost.lnk shortcut
        try {
          const oldShortcut = path.join(desktopFolder, 'Ghost.lnk')
          if (existsSync(oldShortcut)) {
            unlinkSync(oldShortcut)
          }
        } catch {}

        const iconToUse = ensurePermanentAppIcon()

        const shortcutPath = path.join(
          desktopFolder,
          'Ghost Games Launcher.lnk'
        )
        shell.writeShortcutLink(shortcutPath, 'create', {
          target: destPath,
          description: 'Ghost Games Launcher',
          icon: iconToUse,
          iconIndex: 0,
          appUserModelId: 'com.ghostgameslauncher.ghost'
        })
        updateTaskbarPins(destPath, iconToUse)
      } catch (err) {
        logError(
          ['Failed to create desktop shortcut for update:', err],
          LogPrefix.Backend
        )
      }
    }

    // A nova versão só é aberta no fim do encerramento (ver handleExit), e não
    // antes: abrir junto deixava duas instâncias brigando enquanto esta ainda
    // fazia o backup em nuvem de saída, e a nova não chegava a abrir.
    const { setLaunchAfterExit } = await import('./utils')
    setLaunchAfterExit(destPath)
    void handleExit().finally(() => {
      // Só chega aqui se o encerramento foi cancelado pelo usuário.
      setLaunchAfterExit(undefined)
    })

    return { success: true, destPath }
  } catch (error) {
    logError(['Failed to download launcher update:', error], LogPrefix.Backend)
    return { success: false, error: String(error) }
  }
})

const syncBackupPreferences = createBackupPreferenceSync((snapshot) => {
  const { bytesWritten } = preferencesBackupStore.write(snapshot)
  if (bytesWritten) {
    logInfo(
      `Preferences backup updated (${Math.ceil(bytesWritten / 1024)} KB written)`,
      LogPrefix.Backend
    )
  }
})

addHandler('syncLocalStorageBackup', async (_event, data) => {
  await syncBackupPreferences(data)
})

addHandler(
  'exportGhostBackup',
  async (
    event,
    frontendData?: { localStorageData?: Record<string, string> }
  ) => {
    const mainWindow = getMainWindow()
    const now = new Date()
    const dd = String(now.getDate()).padStart(2, '0')
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const yyyy = now.getFullYear()
    const defaultBackupName = `${dd}-${mm}-${yyyy}.GhostBackup.zip`

    const { filePath, canceled } = await dialog.showSaveDialog(mainWindow!, {
      title: 'Exportar Backup do Ghost Games Launcher',
      defaultPath: defaultBackupName,
      filters: [{ name: 'Ghost Backup (*.zip)', extensions: ['zip'] }]
    })

    if (canceled || !filePath) {
      return { success: false, error: 'Exportação cancelada.' }
    }

    try {
      if (frontendData?.localStorageData) {
        await syncBackupPreferences(frontendData.localStorageData)
      }
      const backupData = await getBackupPayload()

      // .zip único com configurações e todos os saves, sem limite de tamanho.
      await writeLocalBackup(filePath, backupData)
      return { success: true, filePath }
    } catch (error) {
      logError(['Failed to export backup:', error], LogPrefix.Backend)
      return { success: false, error: String(error) }
    }
  }
)

addHandler('importGhostBackup', async (event, source) => {
  let opened: OpenedBackup | undefined
  try {
    let backupData: any

    if (typeof source === 'string') {
      backupData = JSON.parse(source)
    } else if (source?.cloud) {
      // Baixa e restaura no backend: o backup não passa mais pela interface.
      const cloud = await openCloudBackup()
      if (!cloud.success) return { success: false, error: cloud.error }
      opened = cloud.backup
      backupData = opened.backupData
    } else {
      const mainWindow = getMainWindow()
      const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow!, {
        title: 'Importar Backup do Ghost Games Launcher',
        filters: [
          {
            name: 'Ghost Backup (*.zip, *.GhostBackup, *.json)',
            extensions: [
              'zip',
              'GhostBackup',
              'Ghost.Backup',
              'ghostbackup',
              'json'
            ]
          }
        ],
        properties: ['openFile']
      })

      if (canceled || filePaths.length === 0) {
        return { success: false, error: 'Importação cancelada.' }
      }

      opened = await openLocalBackup(filePaths[0])
      backupData = opened.backupData
    }
    const restoreSave = opened?.restoreSave
    const failedSaves: string[] = []
    const restoredSaves: string[] = []
    let savesSummary: string | undefined

    // Validate and merge protected release history before changing any other settings.
    if (backupData.releaseArchive !== undefined) {
      validateReleaseArchive(backupData.releaseArchive)
      await (await getReleaseArchive()).merge(backupData.releaseArchive)
    }
    // Backups antigos trazem a cópia das preferências dentro das configurações.
    const { localStorageBackup: legacyPreferences, ...restoredSettings } =
      backupData.settings || {}
    const restoredPreferences =
      backupData.localStorageData || legacyPreferences || {}
    if (backupData.settings) {
      configStore.set('settings', restoredSettings)
    }
    if (backupData.windowProps) {
      configStore.set('window-props', backupData.windowProps)
    }
    if (backupData.zoomPercent !== undefined) {
      configStore.set('zoomPercent', backupData.zoomPercent)
    }
    if (typeof backupData.theme === 'string' && backupData.theme) {
      configStore.set('theme', backupData.theme)
    }
    if (Array.isArray(backupData.hiddenGames)) {
      configStore.set('games.hidden', backupData.hiddenGames)
    }
    if (Array.isArray(backupData.favouriteGames)) {
      configStore.set('games.favourites', backupData.favouriteGames)
    }
    if (
      backupData.customCategories &&
      typeof backupData.customCategories === 'object'
    ) {
      configStore.set('games.customCategories', backupData.customCategories)
    }
    if (Array.isArray(backupData.recentGames)) {
      configStore.set('games.recent', backupData.recentGames)
    }
    if (Array.isArray(backupData.sideloadedGames)) {
      libraryStore.set('games', backupData.sideloadedGames)
    }
    if (Array.isArray(backupData.steamGames)) {
      try {
        const { libraryStore: steamLibraryStore } =
          await import('./storeManagers/steam/electronStores')
        steamLibraryStore.set('games', backupData.steamGames)
      } catch (err) {
        logWarning(
          ['Failed to restore steam games from backup:', err],
          LogPrefix.Backend
        )
      }
    }
    if (
      backupData.gameOverrides &&
      typeof backupData.gameOverrides === 'object'
    ) {
      // Capas personalizadas: o backup traz o caminho do PC de origem.
      const { relocateCustomCover } = await import('./backup/filePacks')
      for (const override of Object.values(backupData.gameOverrides))
        if (override && typeof override === 'object')
          for (const [key, value] of Object.entries(override))
            (override as Record<string, unknown>)[key] =
              relocateCustomCover(value)
      gameOverridesStore.set('overrides', backupData.gameOverrides)
      sendFrontendMessage('metadataChanged', backupData.gameOverrides)
    }
    if (backupData.coversBackup) {
      try {
        const { userDataPath } = await import('./constants/paths')
        const coversBackupPath = join(
          userDataPath,
          'store',
          'covers-backup.json'
        )
        writeFileSync(
          coversBackupPath,
          JSON.stringify(backupData.coversBackup, null, 2),
          'utf8'
        )
      } catch (err) {
        logWarning(
          ['Failed to restore covers backup file:', err],
          LogPrefix.Backend
        )
      }
    }
    if (Array.isArray(backupData.blacklist)) {
      const dedupedBlacklist: Array<{ title: string; executable: string }> = []
      for (const item of backupData.blacklist) {
        if (
          item?.executable &&
          !dedupedBlacklist.some(
            (b) =>
              b.executable.toLowerCase() ===
              String(item.executable).toLowerCase()
          )
        ) {
          dedupedBlacklist.push({
            title: String(item.title || ''),
            executable: String(item.executable)
          })
        }
      }
      libraryStore.set('blacklist', dedupedBlacklist)
    }
    if (backupData.playtimes && typeof backupData.playtimes === 'object') {
      ;(tsStore as any).set(backupData.playtimes)
    }

    // Restaurar metadados e snapshots de saves da Loja Piratas
    if (backupData.externalGames) {
      try {
        const { ExternalGames } = await import('./plugins/externalGames')
        const { userDataPath } = await import('./constants/paths')

        if (backupData.externalGames.state) {
          // Troca o estado em memória: gravar só o state.json não bastava,
          // o GhostShield já aberto o sobrescrevia com o estado anterior.
          ExternalGames.getInstance().restoreState(
            backupData.externalGames.state
          )
        }

        if (Array.isArray(backupData.externalGames.snapshots)) {
          const backupsDir = path.resolve(
            userDataPath,
            'external-games',
            'backups'
          )
          for (const pack of backupData.externalGames.snapshots) {
            const safeBackupId = String(pack.backupId || '').replace(
              /[^a-zA-Z0-9_-]/g,
              ''
            )
            if (safeBackupId && Array.isArray(pack.files)) {
              restoredSaves.push(safeBackupId)
              const targetFolder = path.resolve(backupsDir, safeBackupId)
              if (!targetFolder.startsWith(backupsDir + path.sep)) continue
              mkdirSync(targetFolder, { recursive: true })
              for (const file of pack.files) {
                if (file.relativePath && file.contentBase64) {
                  const targetFile = path.resolve(
                    targetFolder,
                    String(file.relativePath)
                  )
                  if (!targetFile.startsWith(targetFolder + path.sep)) continue
                  const fileDir = path.dirname(targetFile)
                  mkdirSync(fileDir, { recursive: true })
                  writeFileSync(
                    targetFile,
                    Buffer.from(file.contentBase64, 'base64')
                  )
                }
              }
            }
          }
        }
        // Formato .zip: cada save vem inteiro, extraído direto para a pasta
        // do snapshot (da nuvem, um .zip por jogo; do arquivo, saves/<id>/).
        if (
          backupData.externalGames.savesFormat === 'zip' &&
          Array.isArray(backupData.externalGames.saves)
        ) {
          const backupsDir = path.resolve(
            userDataPath,
            'external-games',
            'backups'
          )
          for (const save of backupData.externalGames.saves) {
            if (!isSafeBackupId(save?.backupId)) continue
            try {
              if (!restoreSave) throw new Error('backup sem saves')
              await restoreSave(
                save.backupId,
                path.resolve(backupsDir, save.backupId)
              )
              restoredSaves.push(save.backupId)
            } catch (err) {
              failedSaves.push(save.backupId)
              logWarning(
                [`Failed to restore save ${save.backupId}:`, err],
                LogPrefix.Backend
              )
            }
          }
        }
        // Coloca os saves de volta nas pastas dos jogos instalados.
        const { applied, pending, failed, declined } =
          await ExternalGames.getInstance().applyRestoredSaves(
            restoredSaves,
            async (titles) => {
              const list = titles.slice(0, 15).join('\n• ')
              const more =
                titles.length > 15 ? `\n…e mais ${titles.length - 15}` : ''
              const options = {
                type: 'question' as const,
                title: 'Restaurar saves dos jogos',
                message: `Aplicar os saves do backup em ${titles.length} jogo(s) instalado(s)?`,
                detail:
                  `O save que está hoje na pasta destes jogos será substituído pelo do backup:\n• ${list}${more}\n\n` +
                  'Por segurança, o Ghost guarda uma cópia do save atual no GhostShield antes de substituir. ' +
                  'Se escolher manter, os saves do backup ficam no GhostShield e podem ser aplicados depois em Restaurar.',
                buttons: ['Substituir saves', 'Manter os saves atuais'],
                defaultId: 0,
                cancelId: 1,
                noLink: true
              }
              const window = getMainWindow()
              const { response } = window
                ? await dialog.showMessageBox(window, options)
                : await dialog.showMessageBox(options)
              return response === 0
            }
          )
        const parts = [
          applied.length && `${applied.length} save(s) aplicados nos jogos`,
          declined.length &&
            `${declined.length} save(s) mantidos no GhostShield, como você escolheu`,
          pending.length &&
            `${pending.length} guardado(s) no GhostShield até o jogo ser instalado`,
          failed.length && `${failed.length} não aplicado(s), veja o log`
        ].filter(Boolean)
        if (parts.length) savesSummary = parts.join('; ') + '.'
        logInfo(
          `[Backup] Saves: aplicados ${applied.join(', ') || 'nenhum'}; aguardando instalação ${pending.join(', ') || 'nenhum'}; mantidos por escolha ${declined.join(', ') || 'nenhum'}; falharam ${failed.join(', ') || 'nenhum'}.`,
          LogPrefix.Backend
        )
        sendFrontendMessage(
          'external-games-updated',
          ExternalGames.getInstance().snapshot()
        )
      } catch (err) {
        logWarning(
          ['Failed to restore external games saves from backup:', err],
          LogPrefix.Backend
        )
      }
    }

    // Pastas inteiras: capas, configurações por jogo, recomps, endereços
    // das fontes e plugins. Vêm antes dos dados dos plugins abaixo.
    const failedPacks: string[] = []
    const replacedPlugins: string[] = []
    if (Array.isArray(backupData.filePacks) && opened?.restorePack) {
      const { isKnownPack, restoreFilePack } =
        await import('./backup/filePacks')
      for (const pack of backupData.filePacks) {
        if (!isKnownPack(pack)) continue
        try {
          const { replaced } = await restoreFilePack(pack, (target, skip) =>
            opened!.restorePack!(pack, target, skip)
          )
          if (pack.id === 'plugins') replacedPlugins.push(...replaced)
          if (pack.id === 'games-config') GameConfig.forgetLoaded()
          else if (pack.id === 'source-addresses') {
            const { initializeSourceSettings } =
              await import('./plugins/sourceSettings')
            const { userDataPath } = await import('./constants/paths')
            initializeSourceSettings(userDataPath)
          } else if (pack.id === 'plugin-updates') {
            const { userDataPath } = await import('./constants/paths')
            const { initializeNuvioAddonUpdate } =
              await import('./plugins/nuvioAddonUpdate')
            const { initializeGhostIptvUpdate } =
              await import('./plugins/ghostIptvUpdate')
            initializeNuvioAddonUpdate(userDataPath)
            initializeGhostIptvUpdate(userDataPath)
          } else if (pack.id === 'recomp') {
            const { RecompManager } = await import('./recomp/manager')
            if (!RecompManager.get().reloadAfterRestore())
              throw new Error('recomp instalando agora; tente de novo depois')
          }
        } catch (err) {
          failedPacks.push(pack.id)
          logWarning(
            [`Failed to restore ${pack.id} from backup:`, err],
            LogPrefix.Backend
          )
        }
      }
    }

    // Restaurar dados de Plugins (Alazterflix playback_history, filmes assistidos, catálogo, addons Stremio e IPTV)
    try {
      const { userDataPath } = await import('./constants/paths')
      // Antes vinha de `await import('graceful-fs')`, que no build devolve o
      // módulo sem as funções ("mkdirSync is not a function"): plugins,
      // Stremio e IPTV nunca eram restaurados.

      const writeAtomicJson = (targetPath: string, payload: unknown) => {
        mkdirSync(path.dirname(targetPath), { recursive: true })
        const tmpPath = `${targetPath}.tmp`
        const content = JSON.stringify(payload, null, 2)
        try {
          writeFileSync(tmpPath, content, 'utf8')
          renameSync(tmpPath, targetPath)
        } catch {
          writeFileSync(targetPath, content, 'utf8')
        }
      }

      if (
        backupData.pluginsData &&
        typeof backupData.pluginsData === 'object'
      ) {
        const { restoredPluginData } = await import('./security/tmdbToken')
        const pluginsDataDir = path.resolve(userDataPath, 'plugins_data')
        mkdirSync(pluginsDataDir, { recursive: true })
        for (const [pluginId, pluginPayload] of Object.entries(
          backupData.pluginsData
        )) {
          const safeId = path
            .basename(String(pluginId || ''))
            .replace(/[^a-zA-Z0-9._-]/g, '')
          if (!safeId || !pluginPayload || typeof pluginPayload !== 'object')
            continue
          const targetFile = path.resolve(pluginsDataDir, `${safeId}.json`)
          if (!targetFile.startsWith(pluginsDataDir + path.sep)) continue
          writeAtomicJson(targetFile, restoredPluginData(safeId, pluginPayload))
        }
      }

      if (
        backupData.ghostIptvSources ||
        Array.isArray(backupData.ghostIptvAddons)
      ) {
        try {
          const { restoreGhostIptvBackupData } =
            await import('./backup/ghostIptvBackup')
          const { getGhostIptvServerPort } =
            await import('./plugins/ghostIptvServer')
          const iptvRestoreRes = restoreGhostIptvBackupData({
            userDataPath,
            backupData,
            serverPort: getGhostIptvServerPort()
          })
          if (iptvRestoreRes.restored) {
            logInfo(
              `[Backup] Fontes & Listas do Ghost IPTV restauradas (${iptvRestoreRes.addonsCount} fontes, ${iptvRestoreRes.customM3uCount} arquivos M3U, ${iptvRestoreRes.nativePlaylistsCount} playlists nativas).`,
              LogPrefix.Backend
            )
          }
        } catch (iptvErr) {
          logWarning(
            ['Failed to restore Ghost IPTV sources from backup:', iptvErr],
            LogPrefix.Backend
          )
        }
      }

      if (
        backupData.pluginsState &&
        typeof backupData.pluginsState === 'object'
      ) {
        const statePath = path.resolve(userDataPath, 'plugins_state.json')
        writeAtomicJson(statePath, backupData.pluginsState)
      }

      if (
        backupData.sourceEnginesState &&
        typeof backupData.sourceEnginesState === 'object'
      ) {
        const enginesStatePath = path.resolve(
          userDataPath,
          'source-engines',
          'state.json'
        )
        writeAtomicJson(enginesStatePath, backupData.sourceEnginesState)
      }

      if (
        backupData.sourceSettings &&
        typeof backupData.sourceSettings === 'object'
      ) {
        const sourceSettingsPath = path.resolve(
          userDataPath,
          'source-settings.json'
        )
        writeAtomicJson(sourceSettingsPath, backupData.sourceSettings)
      }

      if (
        backupData.stremioData &&
        typeof backupData.stremioData === 'object'
      ) {
        const stremioDir = path.resolve(userDataPath, 'stremio_data')
        mkdirSync(stremioDir, { recursive: true })
        if (Array.isArray(backupData.stremioData.library)) {
          writeAtomicJson(
            path.resolve(stremioDir, 'stremio_library.json'),
            backupData.stremioData.library
          )
        }
        if (
          backupData.stremioData.calendarCache &&
          typeof backupData.stremioData.calendarCache === 'object'
        ) {
          writeAtomicJson(
            path.resolve(stremioDir, 'stremio_calendar_cache.json'),
            backupData.stremioData.calendarCache
          )
        }
        if (backupData.stremioData.account !== undefined) {
          writeAtomicJson(
            path.resolve(stremioDir, 'stremio_account.json'),
            backupData.stremioData.account
          )
        }
        if (
          backupData.stremioData.cinemaDownloadDirectories &&
          typeof backupData.stremioData.cinemaDownloadDirectories === 'object'
        ) {
          writeAtomicJson(
            path.resolve(userDataPath, 'cinema_download_directories.json'),
            backupData.stremioData.cinemaDownloadDirectories
          )
        }
        try {
          const { getStremioLibraryService } =
            await import('./plugins/stremioLibraryService')
          getStremioLibraryService().reloadFromDisk()
        } catch {}
      }

      PluginManager.getInstance().reloadAllHostStorages()
      await PluginManager.getInstance().startRestoredPlugins(replacedPlugins)
    } catch (err) {
      logWarning(
        ['Failed to restore plugins data from backup:', err],
        LogPrefix.Backend
      )
    }

    let credentialsLocked = false
    try {
      const { restoreProtectedCredentials } =
        await import('./backup/credentialBackup')
      credentialsLocked = await restoreProtectedCredentials(
        backupData.protectedCredentials
      )
    } catch (err) {
      failedPacks.push('contas')
      logWarning(
        ['Failed to restore accounts from backup:', err],
        LogPrefix.Backend
      )
    }

    sendFrontendMessage('refreshLibrary')
    return {
      success: true,
      localStorageData: restoredPreferences,
      savesSummary,
      credentialsLocked,
      ...(failedSaves.length || failedPacks.length
        ? {
            warning: [
              failedSaves.length &&
                `${failedSaves.length} save(s) não puderam ser restaurados.`,
              failedPacks.length &&
                `Não foi possível restaurar: ${failedPacks.join(', ')}.`,
              'Veja o log.'
            ]
              .filter(Boolean)
              .join(' ')
          }
        : {})
    }
  } catch (error) {
    logError(['Failed to import backup:', error], LogPrefix.Backend)
    return { success: false, error: String(error) }
  } finally {
    opened?.close()
  }
})

addHandler('connectCloudProvider', async (event, provider) => {
  return connectCloudProvider(provider)
})

addHandler('disconnectCloudProvider', async () => {
  clearCloudTokens()
})

addHandler('getCloudProviderStatus', async () => {
  return getCloudProviderStatus()
})

addHandler('getGoogleCredentials', async () => {
  return getGoogleCredentials()
})

addHandler('setGoogleCredentials', async (event, clientId, clientSecret) => {
  setGoogleCredentials(clientId, clientSecret)
})

addHandler(
  'uploadBackupToCloud',
  async (
    event,
    frontendData?: {
      localStorageData?: Record<string, string>
      automatic?: boolean
    }
  ) => {
    try {
      if (frontendData?.localStorageData) {
        await syncBackupPreferences(frontendData.localStorageData)
      }
      const backupData = await getBackupPayload()
      return await uploadBackupToCloud(backupData, undefined, {
        skipIfUnchanged: frontendData?.automatic === true
      })
    } catch (error) {
      logError(['Failed to upload backup to cloud:', error], LogPrefix.Backend)
      return { success: false, error: String(error) }
    }
  }
)

addHandler('detectGameVersion', async (_event, game) => {
  const { ExternalGames } = await import('./plugins/externalGames')
  const installed = ExternalGames.getInstance()
    .snapshot()
    .installations.find((item) => item.appName === game.app_name)
  if (installed)
    return installed.game.version
      ? {
          version: installed.game.version,
          source: 'manifest' as const,
          details: `Versão instalada registrada pelo Ghost · ${installed.game.providerName}`
        }
      : null
  return detectPirateGameVersion(game)
})

addHandler('resolveDateVersionOnline', async (_event, title, dateStr) => {
  return await resolveDateVersionOnline(title, dateStr)
})

addHandler('setGameVersion', async (_event, appName, version) => {
  const { ExternalGames } = await import('./plugins/externalGames')
  ExternalGames.getInstance().setInstalledVersion(appName, version)
  return setGameVersion(appName, version)
})

addListener('clearCache', (event, showDialog, fromVersionChange = false) => {
  clearCache(undefined, fromVersionChange)
  sendFrontendMessage('refreshLibrary')

  if (showDialog) {
    showDialogBoxModalAuto({
      event,
      title: i18next.t('box.cache-cleared.title', 'Cache Cleared'),
      message: i18next.t(
        'box.cache-cleared.message',
        'Heroic Cache Was Cleared!'
      ),
      type: 'MESSAGE',
      buttons: [{ text: i18next.t('box.ok', 'Ok') }]
    })
  }
})

addListener('clearAchievementCache', (event, appName: string) => {
  clearAchievementCache(appName)
  logInfo(
    'Achievement cache was cleared for game: ' + appName,
    LogPrefix.Backend
  )
})

addListener('resetHeroic', () => resetHeroic())

addListener('createNewWindow', (e, url) => {
  try {
    const parsed = new URL(String(url || ''))
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return
    new BrowserWindow({
      height: 700,
      width: 1200,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    }).loadURL(parsed.href)
  } catch {}
})

addHandler('isGameAvailable', async (e, args) => {
  const { appName, runner } = args
  return libraryManagerMap[runner].getGame(appName).isGameAvailable()
})

addHandler('getGameInfo', async (event, appName, runner) => {
  // Fastpath since we sometimes have to request info for a GOG game as Legendary because we don't know it's a GOG game yet
  if (
    runner === 'legendary' &&
    !libraryManagerMap['legendary'].hasGame(appName)
  ) {
    return null
  }
  const tempGameInfo = libraryManagerMap[runner].getGame(appName).getGameInfo()
  // The game managers return an empty object if they couldn't fetch the game
  // info, since most of the backend assumes getting it can never fail (and
  // an empty object is a little easier to work with than `null`)
  // The frontend can however handle being passed an explicit `null` value, so
  // we return that here instead if the game info is empty
  if (!Object.keys(tempGameInfo).length) return null
  return attachOverrides(tempGameInfo)
})

addHandler(
  'getAchievements',
  async (event, appName, runner, lang = 'en-US') => {
    return getGame(appName, runner).getAchievements?.(lang) ?? []
  }
)

addHandler('getExtraInfo', async (event, appName, runner) => {
  // Fastpath since we sometimes have to request info for a GOG game as Legendary because we don't know it's a GOG game yet
  if (
    runner === 'legendary' &&
    !libraryManagerMap['legendary'].hasGame(appName)
  ) {
    return null
  }
  return libraryManagerMap[runner].getGame(appName).getExtraInfo()
})

addHandler('getGameSettings', async (event, appName, runner) => {
  try {
    return await libraryManagerMap[runner].getGame(appName).getSettings()
  } catch (error) {
    logError(error, LogPrefix.Backend)
    return null
  }
})

addHandler('getGOGLinuxInstallersLangs', async (event, appName) =>
  libraryManagerMap['gog'].getLinuxInstallersLanguages(appName)
)

addHandler(
  'getInstallInfo',
  async (event, appName, runner, installPlatform, build, branch) => {
    try {
      const info = await libraryManagerMap[runner].getInstallInfo(
        appName,
        installPlatform,
        {
          branch,
          build
        }
      )
      if (info === undefined) return null
      return info
    } catch (error) {
      logError(
        error,
        runner === 'legendary' ? LogPrefix.Legendary : LogPrefix.Gog
      )
      return null
    }
  }
)

addHandler('getUserInfo', async () => {
  return LegendaryUser.getUserInfo()
})

addHandler('getAmazonUserInfo', async () => NileUser.getUserData())

// Checks if the user have logged in with Legendary already
addHandler('isLoggedIn', () => LegendaryUser.isLoggedIn())

addHandler('login', async (event, sid) => LegendaryUser.login(sid))
addHandler('authGOG', async (event, code) => GOGUser.login(code))
addHandler('logoutLegendary', () => LegendaryUser.logout())
addListener('logoutGOG', () => GOGUser.logout())

addHandler('getAmazonLoginData', () => NileUser.getLoginData())
addHandler('authAmazon', async (event, data) => NileUser.login(data))
addHandler('logoutAmazon', () => NileUser.logout())

addHandler('authZoom', async (event, url) => {
  const login = await ZoomUser.login(url)
  if (login.status === 'done') {
    await ZoomUser.getUserDetails()
  }
  return login
})

addListener('logoutZoom', () => ZoomUser.logout())
addHandler('getZoomUserInfo', async () => ZoomUser.getUserDetails())

addListener('logoutSteam', () => SteamUser.logout())
addHandler('loginSteam', async () => SteamUser.login())
addHandler('getSteamUserInfo', async () => SteamUser.getUserDetails())

addHandler('getAlternativeWine', async () =>
  GlobalConfig.get().getAlternativeWine()
)

addHandler('readConfig', async (event, configClass) => {
  if (configClass === 'library') {
    await refreshRunner('legendary')
    return libraryManagerMap['legendary'].getListOfGames()
  }
  const userInfo = LegendaryUser.getUserInfo()
  return userInfo?.displayName ?? ''
})

addHandler('requestAppSettings', () => {
  const settings = GlobalConfig.get().getSettings()
  if (!settings || !('localStorageBackup' in settings)) {
    return settings
  }
  const { localStorageBackup: _omit, ...uiSettings } = settings
  return uiSettings
})
addHandler(
  'requestGameSettings',
  async (_e, appName) => await GameConfig.get(appName).getSettings()
)

addHandler('toggleDXVK', async (event, { appName, action }) =>
  GameConfig.get(appName)
    .getSettings()
    .then(async (gameSettings) =>
      DXVK.installRemove(gameSettings, 'dxvk', action)
    )
)

addHandler('toggleDXVKNVAPI', async (event, { appName, action }) =>
  GameConfig.get(appName)
    .getSettings()
    .then(async (gameSettings) =>
      DXVK.installRemove(gameSettings, 'dxvk-nvapi', action)
    )
)

addHandler('toggleVKD3D', async (event, { appName, action }) =>
  GameConfig.get(appName)
    .getSettings()
    .then(async (gameSettings) =>
      DXVK.installRemove(gameSettings, 'vkd3d', action)
    )
)

addHandler('writeConfig', (event, { appName, config }) =>
  writeConfig(appName, config)
)

addListener('setSetting', (event, { appName, key, value }) => {
  if (appName === 'default') {
    GlobalConfig.get().setSetting(key, value)
    if (key === 'startAtLogin' || key === 'startInTray') {
      const curSettings = GlobalConfig.get().getSettings()
      syncAutoStartSettings(
        curSettings.startAtLogin === true,
        curSettings.startInTray === true
      )
    }
    if (key === 'autoUpdateGames' && value === false) {
      import('backend/downloadmanager/downloadqueue')
        .then(({ clearAutoUpdatesFromQueue }) => {
          clearAutoUpdatesFromQueue()
        })
        .catch(() => {})
    }
    if (key === 'monitorSteamDownloads') {
      import('backend/storeManagers/steam/queueWatcher')
        .then(({ SteamQueueWatcher }) => {
          if (value === false) {
            SteamQueueWatcher.stopWatcher()
          } else {
            SteamQueueWatcher.startWatcherIfNeeded()
          }
        })
        .catch(() => {})
    }
  } else {
    GameConfig.get(appName).setSetting(key, value)
  }
})

// Watch the installed games file and trigger a refresh on the installed games if something changes
if (existsSync(legendaryInstalled)) {
  let watchTimeout: NodeJS.Timeout | undefined
  watch(legendaryInstalled, () => {
    logInfo('installed.json updated, refreshing library', LogPrefix.Legendary)
    // `watch` might fire twice (while Legendary/we are still writing chunks of the file), which would in turn make LegendaryLibrary fail to
    // decode the JSON data. So instead of immediately calling LegendaryLibrary.get().refreshInstalled(), call it only after no writes happen
    // in a 500ms timespan
    if (watchTimeout) clearTimeout(watchTimeout)
    watchTimeout = setTimeout(
      () => libraryManagerMap['legendary'].refreshInstalled(),
      500
    )
  })
}

addHandler('refreshLibrary', async (e, library?) => {
  if (library !== undefined && library !== 'all') {
    await refreshRunner(library)
  } else {
    const allRefreshPromises = []
    for (const account of getAccountStatuses()) {
      if (account.connected)
        allRefreshPromises.push(syncAccount(account.provider))
    }
    for (const runner of Object.keys(libraryManagerMap) as Runner[]) {
      allRefreshPromises.push(refreshRunner(runner))
    }
    await Promise.allSettled(allRefreshPromises)
  }
  backendEvents.emit('libraryChanged')
})

addHandler('checkStoreForNewGames', async (_event, runner) =>
  checkStoreForNewGames(runner)
)
addHandler('checkAccountForNewGames', async (_event, provider) =>
  checkAccountForNewGames(provider)
)

addHandler('getConnectedAccounts', () => getAccountStatusesWithProfiles())
addHandler('connectAccount', (_event, provider) => connectAccount(provider))
addHandler('syncAccount', (_event, provider) => syncAccount(provider))
addHandler('disconnectAccount', (_event, provider) =>
  disconnectAccount(provider)
)
addHandler('getXboxClientId', () => getXboxClientId())
addHandler('setXboxClientId', (_event, clientId) => setXboxClientId(clientId))
addHandler('openAccountGame', (_event, appName) => openAccountGame(appName))

// get pid/tid on launch and inject
addHandler('launch', (event, args): StatusPromise => {
  return launchEventCallback(args)
})

addHandler('openDialog', async (e, args) => {
  const mainWindow = getMainWindow()
  if (!mainWindow) {
    return false
  }

  const { filePaths, canceled } = await dialog.showOpenDialog(mainWindow, args)
  if (!canceled) {
    return filePaths[0]
  }
  return false
})

addListener('showItemInFolder', async (e, item) => showItemInFolder(item))

addHandler('uninstall', uninstallGameCallback)
addHandler('bulkUninstall', bulkUninstallCallback)
addHandler('cleanupGameSettings', cleanupGameSettingsCallback)

addHandler('repair', async (event, appName, runner) => {
  if (!isOnline()) {
    logWarning(
      `App offline, skipping repair for game '${appName}'.`,
      LogPrefix.Backend
    )
    return
  }

  sendGameStatusUpdate({
    appName,
    runner,
    status: 'repairing'
  })

  const { title } = libraryManagerMap[runner].getGame(appName).getGameInfo()

  try {
    await libraryManagerMap[runner].getGame(appName).repair()
  } catch (error) {
    notify({
      title,
      body: i18next.t('notify.error.reparing', 'Error Repairing')
    })
    logError(error, LogPrefix.Backend)
  }
  notify({ title, body: i18next.t('notify.finished.reparing') })
  logInfo('Finished repairing', LogPrefix.Backend)

  sendGameStatusUpdate({
    appName,
    runner,
    status: 'done'
  })
})

addHandler('getGameFolderSize', async (_e, folderPath) =>
  getFolderSize(folderPath)
)

addHandler(
  'moveInstall',
  async (
    event,
    { appName, path, runner }
  ): Promise<
    | { status: 'done'; installPath?: string }
    | { status: 'error'; error?: string }
  > => {
    sendGameStatusUpdate({
      appName,
      runner,
      status: 'moving'
    })

    const { title } = libraryManagerMap[runner].getGame(appName).getGameInfo()
    notify({ title, body: i18next.t('notify.moving', 'Moving Game') })

    const moveRes = await libraryManagerMap[runner]
      .getGame(appName)
      .moveInstall(path)
    if (moveRes.status === 'error') {
      notify({
        title,
        body: i18next.t('notify.error.move', 'Error Moving Game')
      })
      logError(
        `Error while moving ${appName} to ${path}: ${moveRes.error} `,
        LogPrefix.Backend
      )

      showDialogBoxModalAuto({
        event,
        title: i18next.t('box.error.title', 'Error'),
        message: i18next.t('box.error.moving', 'Error Moving Game {{error}}', {
          error: moveRes.error
        }),
        type: 'ERROR'
      })
    }

    if (moveRes.status === 'done') {
      notify({ title, body: i18next.t('notify.moved') })
      logInfo(`Finished moving ${appName} to ${path}.`, LogPrefix.Backend)
      sendFrontendMessage('refreshLibrary', runner)
    }

    sendGameStatusUpdate({
      appName,
      runner,
      status: 'done'
    })

    return moveRes as
      | {
          status: 'done'
          installPath?: string
        }
      | {
          status: 'error'
          error?: string
        }
  }
)

addHandler(
  'importGame',
  async (
    event,
    {
      appName,
      path,
      runner,
      platform,
      winePrefix,
      wineVersion,
      wineCrossoverBottle
    }
  ): StatusPromise => {
    if (runner === 'legendary') {
      const epicOffline = await isEpicServiceOffline()
      if (epicOffline) {
        showDialogBoxModalAuto({
          event,
          title: i18next.t('box.warning.title', 'Warning'),
          message: i18next.t(
            'box.warning.epic.import',
            'Epic Servers are having major outage right now, the game cannot be imported!'
          ),
          type: 'ERROR'
        })
        return { status: 'error' }
      }
    }

    const { title } = libraryManagerMap[runner].getGame(appName).getGameInfo()
    sendGameStatusUpdate({
      appName,
      runner,
      status: 'importing'
    })

    const abortMessage = () => {
      notify({
        title,
        body: i18next.t('notify.import.failed', 'Importing Failed')
      })
      sendGameStatusUpdate({
        appName,
        runner,
        status: 'done'
      })
    }

    try {
      const { abort, error } = await libraryManagerMap[runner]
        .getGame(appName)
        .importGame(path, platform)
      if (abort || error) {
        abortMessage()
        return { status: 'done' }
      }
    } catch (error) {
      abortMessage()
      logError(error, LogPrefix.Backend)
      return { status: 'error' }
    }

    if (winePrefix && wineVersion) {
      const gameSettings = await getGame(appName, runner).getSettings()
      writeConfig(appName, {
        ...gameSettings,
        winePrefix,
        wineVersion,
        wineCrossoverBottle
      })
    }

    notify({
      title,
      body: i18next.t('notify.install.imported', 'Game Imported')
    })
    sendGameStatusUpdate({
      appName,
      runner,
      status: 'done'
    })
    logInfo(`imported ${title}`, LogPrefix.Backend)
    return { status: 'done' }
  }
)

addHandler('kill', async (event, appName, runner) => {
  callAbortController(appName)
  sendGameStatusUpdate({ appName, runner, status: 'done' })
  const res = await libraryManagerMap[runner].getGame(appName).stop()
  sendGameStatusUpdate({ appName, runner, status: 'done' })
  return res
})

addHandler('changeInstallPath', async (event, { appName, path, runner }) => {
  await libraryManagerMap[runner].changeGameInstallPath(appName, path)
  logInfo(
    `Finished changing install path of ${appName} to ${path}.`,
    LogPrefix.Backend
  )
})

addHandler('egsSync', async (event, args) => {
  return libraryManagerMap['legendary'].toggleGamesSync(args)
})

addHandler('syncGOGSaves', async (event, gogSaves, appName, arg) =>
  libraryManagerMap['gog'].getGame(appName).syncSaves(arg, '', gogSaves)
)

addHandler('getLaunchOptions', async (event, appName, runner) => {
  const availableLaunchOptions =
    await libraryManagerMap[runner].getLaunchOptions(appName)

  // add a default option if there are other options but no default
  if (
    availableLaunchOptions.length > 0 &&
    !availableLaunchOptions.some(
      (option) =>
        (option.type === undefined || option.type === 'basic') &&
        option.name === 'Default' &&
        option.parameters === ''
    )
  ) {
    availableLaunchOptions.unshift({
      name: i18next.t('launch.default', 'Default', {
        ns: 'gamepage'
      }),
      parameters: '',
      type: 'basic'
    })
  }

  return availableLaunchOptions
})

addHandler('syncSaves', async (event, { arg = '', path, appName, runner }) => {
  if (runner === 'legendary') {
    const epicOffline = await isEpicServiceOffline()
    if (epicOffline) {
      logWarning(
        'Epic is offline right now, cannot sync saves!',
        LogPrefix.Backend
      )
      return 'Epic is offline right now, cannot sync saves!'
    }
  }
  if (!isOnline()) {
    logWarning('App is offline, cannot sync saves!', LogPrefix.Backend)
    return 'App is offline, cannot sync saves!'
  }

  const output = await libraryManagerMap[runner]
    .getGame(appName)
    .syncSaves(arg, path)
  logInfo(output, LogPrefix.Backend)
  return output
})

addHandler(
  'getDefaultSavePath',
  async (event, appName, runner, alreadyDefinedGogSaves) =>
    getDefaultSavePath(appName, runner, alreadyDefinedGogSaves)
)

addHandler('startGamepadExitCapture', async () => {
  const { startGamepadExitCapture } = await import('./gamepadExitWatcher')
  await startGamepadExitCapture((state) => {
    sendFrontendMessage('gamepad-exit-capture', state)
  })
})

addHandler('stopGamepadExitCapture', async () => {
  const { stopGamepadExitCapture } = await import('./gamepadExitWatcher')
  stopGamepadExitCapture()
})

addHandler('triggerGamepadExitActiveGame', async () => {
  const { triggerActiveGamepadExitFromRenderer } =
    await import('./gamepadExitWatcher')
  await triggerActiveGamepadExitFromRenderer()
})

// Simulate keyboard and mouse actions as if the real input device is used
addHandler('gamepadAction', async (event, args) => {
  // we can only receive gamepad events if the main window exists
  const mainWindow = getMainWindow()!

  const { action, metadata } = args
  const inputEvents: (
    | Electron.MouseInputEvent
    | Electron.MouseWheelInputEvent
    | Electron.KeyboardInputEvent
  )[] = []

  /*
   * How to extend:
   *
   * Valid values for type are 'keyDown', 'keyUp' and 'char'
   * Valid values for keyCode are defined here:
   * https://www.electronjs.org/docs/latest/api/accelerator#available-key-codes
   *
   */
  switch (action) {
    case 'rightStickUp':
      inputEvents.push({
        type: 'mouseWheel',
        deltaY: 50,
        x: mainWindow.getBounds().width / 2,
        y: mainWindow.getBounds().height / 2
      })
      break
    case 'rightStickDown':
      inputEvents.push({
        type: 'mouseWheel',
        deltaY: -50,
        x: mainWindow.getBounds().width / 2,
        y: mainWindow.getBounds().height / 2
      })
      break
    case 'leftStickUp':
    case 'leftStickDown':
    case 'leftStickLeft':
    case 'leftStickRight':
    case 'padUp':
    case 'padDown':
    case 'padLeft':
    case 'padRight':
      // spatial navigation
      inputEvents.push({
        type: 'keyDown',
        keyCode: action.replace(/pad|leftStick/, '')
      })
      inputEvents.push({
        type: 'keyUp',
        keyCode: action.replace(/pad|leftStick/, '')
      })
      break
    case 'leftClick':
      inputEvents.push({
        type: 'mouseDown',
        button: 'left',
        x: metadata.x,
        y: metadata.y
      })
      inputEvents.push({
        type: 'mouseUp',
        button: 'left',
        x: metadata.x,
        y: metadata.y
      })
      break
    case 'rightClick':
      inputEvents.push({
        type: 'mouseDown',
        button: 'right',
        x: metadata.x,
        y: metadata.y
      })
      inputEvents.push({
        type: 'mouseUp',
        button: 'right',
        x: metadata.x,
        y: metadata.y
      })
      break
    case 'back':
      mainWindow.webContents.goBack()
      break
    case 'esc':
      inputEvents.push({
        type: 'keyDown',
        keyCode: 'Esc'
      })
      inputEvents.push({
        type: 'keyUp',
        keyCode: 'Esc'
      })
      break
    case 'tab':
      inputEvents.push(
        {
          type: 'keyDown',
          keyCode: 'Tab'
        },
        {
          type: 'keyUp',
          keyCode: 'Tab'
        }
      )
      break
    case 'shiftTab':
      inputEvents.push(
        {
          type: 'keyDown',
          keyCode: 'Tab',
          modifiers: ['shift']
        },
        {
          type: 'keyUp',
          keyCode: 'Tab',
          modifiers: ['shift']
        }
      )
      break
  }

  if (inputEvents.length) {
    inputEvents.forEach((event) => mainWindow.webContents.sendInputEvent(event))
  }
})

addHandler('getShellPath', async (event, path) => getShellPath(path))

addHandler('getWebviewPreloadPath', () => webviewPreloadPath)

addHandler('clipboardReadText', () => clipboard.readText())

addListener('clipboardWriteText', (e, text) => clipboard.writeText(text))

addHandler('getCustomThemes', async () => {
  const { customThemesPath } = GlobalConfig.get().getSettings()

  if (!existsSync(customThemesPath)) {
    return []
  }

  return readdirSync(customThemesPath).filter((fileName) =>
    fileName.endsWith('.css')
  )
})

addHandler('getThemeCSS', async (event, theme) => {
  const { customThemesPath = '' } = GlobalConfig.get().getSettings()
  const safeTheme = path.basename(String(theme || ''))
  if (!customThemesPath || !safeTheme.endsWith('.css')) {
    return ''
  }

  const cssPath = path.join(customThemesPath, safeTheme)

  if (!existsSync(cssPath)) {
    return ''
  }

  return readFileSync(cssPath, 'utf-8')
})

addHandler('getCustomCSS', async () => {
  return GlobalConfig.get().getSettings().customCSS
})

addListener('setTitleBarOverlay', (e, args) => {
  const mainWindow = getMainWindow()
  if (typeof mainWindow?.['setTitleBarOverlay'] === 'function') {
    logDebug(`Setting titlebar overlay options ${JSON.stringify(args)}`)
    mainWindow?.setTitleBarOverlay(args)
  }
})

addHandler('addNewApp', (_e, args) =>
  libraryManagerMap['sideload'].addNewApp(args)
)
addHandler('scanInstalledGames', () => scanInstalledGames())
addHandler('discoverInstalledGames', () => discoverInstalledGames())
addHandler('discoverAllGames', (e, searchTitles, selectedDrives) =>
  discoverAllGames(searchTitles, selectedDrives)
)
addHandler('abortScan', () => abortScan())
addHandler('getLogicalDrives', () => getDrives())
addHandler('importSelectedGames', (e, args) => importSelectedGames(args))
addHandler('undoImport', (e, args) => undoImport(args))
addHandler('addGameToBlacklist', (e, args) => addGameToBlacklist(args))
addHandler('clearBlacklist', () => clearBlacklist())
addHandler('getBlacklist', () => getBlacklist())
addHandler('removeGameFromBlacklist', (e, executable: string) =>
  removeGameFromBlacklist(executable)
)
addHandler('exportScanLog', async (e, text: string) => {
  const mainWindow = getMainWindow()
  if (!mainWindow) return false

  const { filePath, canceled } = await dialog.showSaveDialog(mainWindow, {
    title: 'Salvar Log do PC Game Scanner',
    defaultPath: 'sideload_scan_log.txt',
    filters: [{ name: 'Text Files', extensions: ['txt'] }]
  })

  if (!canceled && filePath) {
    try {
      writeFileSync(filePath, text, 'utf-8')
      return true
    } catch (err) {
      logError(['Failed to write scan log file:', err])
      return false
    }
  }
  return false
})

let metadataBackupTouchTimer: NodeJS.Timeout | null = null
const scheduleBackupLastModifiedTouch = () => {
  if (metadataBackupTouchTimer) {
    clearTimeout(metadataBackupTouchTimer)
  }
  metadataBackupTouchTimer = setTimeout(() => {
    metadataBackupTouchTimer = null
    try {
      ;(configStore as any).set('backup.lastModified', Date.now())
    } catch {
      /* ignora erro de disco durante encerramento */
    }
  }, 1500)
  metadataBackupTouchTimer.unref?.()
}

addListener('setGameMetadataOverride', (e, args) => {
  const { appName, title, art_cover, art_square, art_background, is_manual } =
    args
  const existing = getGameOverrides(appName)
  setGameOverrides(appName, {
    ...(existing || {}),
    title: title !== undefined ? title : existing?.title,
    art_cover: art_cover !== undefined ? art_cover : existing?.art_cover,
    art_square: art_square !== undefined ? art_square : existing?.art_square,
    art_background:
      art_background !== undefined ? art_background : existing?.art_background,
    is_manual: is_manual ?? true
  })
  if (typeof title === 'string' && title.trim()) {
    updateSideloadGameTitle(appName, title)
  }
  scheduleBackupLastModifiedTouch()
  sendFrontendMessage('metadataChanged', getAllGameOverrides())
})

addListener('setAllGameOverrides', (e, overrides) => {
  setAllGameOverrides(overrides)
  sendFrontendMessage('metadataChanged', overrides)
})

addListener('updateSideloadedApps', (e, apps) => {
  updateSideloadedApps(apps)
})

addHandler('getGameMetadataOverride', async (_e, appName) => {
  return getGameOverrides(appName)
})

addHandler('getAllGameOverrides', async () => {
  return getAllGameOverrides()
})

addHandler('isNative', (e, { appName, runner }) => {
  return libraryManagerMap[runner].getGame(appName).isNative()
})

addHandler('pathExists', async (e, path: string) => {
  return existsSync(path)
})

addListener('processShortcut', async (e, combination: string) => {
  const mainWindow = getMainWindow()

  switch (combination) {
    // hotkey to reload the app
    case 'ctrl+r':
      mainWindow?.reload()
      break
    // hotkey to quit the app
    case 'ctrl+q':
      handleExit()
      break
    // hotkey to open the settings on frontend
    case 'ctrl+k':
      sendFrontendMessage('openScreen', '/settings/general')
      break
    // hotkey to open the downloads screen on frontend
    case 'ctrl+j':
      sendFrontendMessage('openScreen', '/download-manager')
      break
    // hotkey to open the library screen on frontend
    case 'ctrl+l':
      sendFrontendMessage('openScreen', '/library')
      break
    case 'ctrl+shift+i':
      mainWindow?.webContents?.openDevTools()
      break
  }
})

addHandler(
  'getPlaytimeFromRunner',
  async (e, runner, appName): Promise<number | undefined> => {
    const { disablePlaytimeSync } = GlobalConfig.get().getSettings()
    if (disablePlaytimeSync) {
      return
    }
    if (runner === 'gog') {
      return libraryManagerMap[runner].getGame(appName).getGOGPlaytime()
    }

    return
  }
)

addHandler('getPrivateBranchPassword', (e, appName) =>
  libraryManagerMap['gog'].getGame(appName).getBranchPassword()
)
addHandler('setPrivateBranchPassword', (e, appName, password) =>
  libraryManagerMap['gog'].getGame(appName).setBranchPassword(password)
)

addHandler('getAvailableCyberpunkMods', async () =>
  libraryManagerMap['gog'].getCyberpunkMods()
)
addHandler('setCyberpunkModConfig', async (e, props) =>
  libraryManagerMap['gog'].setCyberpunkModConfig(props)
)

addListener('changeGameVersionPinnedStatus', (e, appName, runner, status) => {
  libraryManagerMap[runner].changeVersionPinnedStatus(appName, status)
})

addHandler('getKnownFixes', (e, appName, runner) =>
  readKnownFixes(appName, runner)
)

addHandler('wine.isValidVersion', async (e, wineVersion: WineInstallation) =>
  validWine(wineVersion)
)

/*
  Other Keys that should go into translation files:
  t('box.error.generic.title')
  t('box.error.generic.message')
 */

/*
 * INSERT OTHER IPC HANDLERS HERE
 */
import './logger/ipc_handler'
import './wine/manager/ipc_handler'
import './shortcuts/ipc_handler'
import './anticheat/ipc_handler'
import './storeManagers/legendary/eos_overlay/ipc_handler'
import './wine/runtimes/ipc_handler'
import './downloadmanager/ipc_handler'
import './utils/ipc_handler'
import './wiki_game_info/ipc_handler'
import './recent_games/ipc_handler'
import './tools/ipc_handler'
import './progress_bar'
import './steamgrid/ipc_handler'
