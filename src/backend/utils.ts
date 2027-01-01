import { callAllAbortControllers } from './utils/aborthandler/aborthandler'
import {
  Runner,
  WineInstallation,
  RpcClient,
  SteamRuntime,
  Release,
  GameInfo,
  GameSettings,
  GameStatus
} from 'common/types'
import axios from 'axios'
import https from 'node:https'
import { gt as semverGtOriginal } from 'semver'
import { app, dialog, shell, Notification, BrowserWindow } from 'electron'
import { exec, spawn, SpawnOptions, spawnSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'graceful-fs'
import { promisify } from 'util'
import i18next, { t } from 'i18next'

import {
  logError,
  logInfo,
  LogPrefix,
  logWarning,
  logDebug
} from 'backend/logger'
import { basename, dirname, join, normalize } from 'path'
import {
  gameInfoStore,
  installStore,
  libraryStore
} from 'backend/storeManagers/legendary/electronStores'
import {
  achievementStore as GOGAchievementStore,
  apiInfoCache as GOGapiInfoCache,
  installInfoStore as GOGinstallInfoStore,
  libraryStore as GOGlibraryStore
} from './storeManagers/gog/electronStores'
import gogPresence from './storeManagers/gog/presence'
import {
  installStore as nileInstallStore,
  libraryStore as nileLibraryStore
} from './storeManagers/nile/electronStores'
import * as fileSize from 'filesize'
import type { Client as DiscordClient } from '@xhayper/discord-rpc'
import { notify, showDialogBoxModalAuto } from './dialog/dialog'
import { getMainWindow } from './main_window'
import { sendFrontendMessage } from './ipc'
import { GlobalConfig } from './config'
import { getBackupPayload } from './backup/backupHelper'
import { uploadBackupToCloud } from './backup/cloudBackup'
import { createExitHandler, ExitDeadlineError } from './applicationExit'
import { GameConfig } from './game_config'
import { validWine, runWineCommand } from './launcher'
import { libraryManagerMap } from 'backend/storeManagers'
import {
  installWineVersion,
  updateWineVersionInfos,
  wineDownloaderInfoStore
} from './wine/manager/utils'
import { readdir, lstat } from 'fs/promises'
import { getHeroicVersion } from './utils/systeminfo/heroicVersion'
import { backendEvents } from './backend_events'
import { wikiGameInfoStore } from './wiki_game_info/electronStore'
import EasyDl from 'easydl'

import {
  deviceNameCache,
  vendorNameCache
} from './utils/systeminfo/gpu/pci_ids'
import type { AppSettings, WineManagerStatus } from 'common/types'
import { isUmuSupported } from './utils/compatibility_layers'
import { getSystemInfo } from './utils/systeminfo'
import { configStore } from './constants/key_value_stores'
import { GITHUB_API } from './constants/urls'
import { getPermanentAppExecutable } from './autostart'
import { repairStartMenuShortcut } from './launcherShortcuts'
import {
  fetchReleaseAssetsFromWeb,
  fetchReleasesFromWeb
} from './utils/launcherReleases'
import { isLinux, isMac, isIntelMac, isWindows } from './constants/environment'
import {
  configPath,
  fixAsarPath,
  gamesConfigPath,
  heroicIconFolder,
  publicDir,
  toolsPath,
  windowIcon
} from './constants/paths'
import { parse } from '@node-steam/vdf'

import type LogWriter from 'backend/logger/log_writer'
import { isRunning } from './downloadmanager/downloadqueue'
import { getManagedStoreRunnerPath } from './storeManagers/storeRunnersUpdater'
import type { StoreRunnerId } from 'common/types/storeRunners'
import { LegendaryUser } from './storeManagers/legendary/user'
import { isOnline } from './online_monitor'
import type { Game } from 'common/types/game_manager'

const execAsync = promisify(exec)

function getGame(id: string, runner: Runner): Game {
  return libraryManagerMap[runner].getGame(id)
}

/**
 * Compares 2 SemVer strings following "major.minor.patch".
 * Checks if target is newer than base.
 */
function semverGt(target: string, base: string) {
  if (!target || !base) {
    return false
  }
  try {
    return semverGtOriginal(target, base)
  } catch {
    return false
  }
}

const getFileSize = fileSize.partial({ base: 2 }) as (arg: unknown) => string

async function getWineFromProton(
  gameSettings: GameSettings
): Promise<{ winePrefix: string; wineVersion: WineInstallation }> {
  const wineVersion = gameSettings.wineVersion
  let winePrefix = gameSettings.winePrefix

  if (wineVersion.type !== 'proton' || (await isUmuSupported(gameSettings))) {
    return { winePrefix, wineVersion }
  }

  winePrefix = join(winePrefix, 'pfx')

  // GE-Proton & Proton Experimental use 'files', Proton 7 and below use 'dist'
  for (const distPath of ['dist', 'files']) {
    const protonBaseDir = dirname(wineVersion.bin)
    const wineBin = join(protonBaseDir, distPath, 'bin', 'wine')
    if (!existsSync(wineBin)) continue

    const wineserverBin = join(protonBaseDir, distPath, 'bin', 'wineserver')
    return {
      winePrefix,
      wineVersion: {
        ...wineVersion,
        type: 'wine',
        bin: wineBin,
        wineserver: existsSync(wineserverBin) ? wineserverBin : undefined
      }
    }
  }

  logError(
    [
      'Proton',
      wineVersion.name,
      'has an abnormal structure, unable to supply Wine binary!'
    ],
    LogPrefix.Backend
  )

  return { wineVersion, winePrefix }
}

async function isEpicServiceOffline(
  type: 'Epic Games Store' | 'Fortnite' | 'Rocket League' = 'Epic Games Store'
) {
  if (!isOnline()) return true

  const epicStatusApi = 'https://status.epicgames.com/api/v2/components.json'
  const notification = new Notification({
    title: `${type} ${t('epic.offline-notification-title', 'offline')}`,
    body: t(
      'epic.offline-notification-body',
      'Heroic will maybe not work probably!'
    ),
    urgency: 'normal',
    timeoutType: 'default',
    silent: false
  })

  try {
    const { data } = await axiosClient.get(epicStatusApi)

    for (const component of data.components) {
      const { name: name, status: indicator } = component

      // found component and checking status
      if (name === type) {
        const isOffline = indicator === 'major'
        if (isOffline) {
          notification.show()
        }
        return isOffline
      }
    }

    notification.show()
    return false
  } catch (error) {
    logError(
      ['Failed to get epic service status with', error],
      LogPrefix.Backend
    )
    return false
  }
}

const showAboutWindow = () => {
  app.setAboutPanelOptions({
    applicationName: 'Ghost Games Launcher',
    applicationVersion: getHeroicVersion(),
    copyright: 'GPL V3',
    iconPath: windowIcon,
    website: 'https://heroicgameslauncher.com'
  })
  return app.showAboutPanel()
}

const handleExit = createExitHandler({
  confirm: async () => {
    const isLocked = existsSync(join(gamesConfigPath, 'lock'))
    const mainWindow = getMainWindow()

    if ((isLocked || isRunning()) && mainWindow) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        buttons: [i18next.t('box.no'), i18next.t('box.yes')],
        message: i18next.t(
          'box.quit.message',
          'There are pending operations, are you sure?'
        ),
        title: i18next.t('box.quit.title', 'Exit')
      })

      if (response === 0) {
        return false
      }

      // This is very hacky and can be removed if bineries handle SIGTERM and SIGKILL
      // FIXME: we should keep track of what we are doing and kill just that
      // this is really dangerous cause we can be killing other processes unrelated
      // to what we are doing x_x
      const possibleChildren = ['legendary', 'gogdl', 'nile']
      possibleChildren.forEach((procName) => {
        try {
          killPattern(procName)
        } catch (error) {
          logInfo([`Unable to kill ${procName}, ignoring.`, error])
        }
      })

      // Kill all child processes
      callAllAbortControllers()
    }

    return true
  },
  hide: () => {
    getMainWindow()?.hide()
    // Sem ícone na bandeja durante o encerramento: um clique nele enquanto a
    // janela é destruída gerava "Object has been destroyed".
    import('./tray_icon/tray_icon')
      .then(({ destroyTrayIcon }) => destroyTrayIcon())
      .catch(() => {})
    import('./plugins/ghostIptvServer')
      .then(({ stopGhostIptvServer }) => stopGhostIptvServer())
      .catch(() => {})
    import('./storeManagers/steam/queueWatcher')
      .then(({ SteamQueueWatcher }) => SteamQueueWatcher.stopWatcher())
      .catch(() => {})
    import('./plugins/mediaStreamServer')
      .then(({ MediaStreamServer }) => MediaStreamServer.getInstance().stop())
      .catch(() => {})
    import('./plugins/nuvioTorrentEngine')
      .then(({ stopTorrentStream }) => stopTorrentStream())
      .catch(() => {})
  },
  presence: (signal) => gogPresence.deletePresence(false, signal),
  backup: async (signal) => {
    const settings = GlobalConfig.get().getSettings()
    const provider = settings.cloudBackupProvider || 'none'
    const autoBackup = settings.cloudBackupOnExit === true
    if (autoBackup && provider !== 'none') {
      logInfo(
        `Running automatic cloud backup on exit to ${provider}...`,
        LogPrefix.Backend
      )
      const backupData = await getBackupPayload()
      // Mesmo se o prazo já estourou, uploadBackupToCloud vê o abort antes de
      // qualquer rede e marca o backup como pendente para a próxima abertura.
      const result = await uploadBackupToCloud(backupData, signal, {
        skipIfUnchanged: true
      })
      if (!result.success)
        throw new Error(result.error || 'O backup não foi concluído.')
    }
  },
  report: (task, error) => {
    if (error instanceof ExitDeadlineError) {
      // O backup grande não cabe no prazo de saída: fica pendente e é
      // enviado na próxima abertura (ver uploadBackupToCloud).
      logWarning(
        `${task} on exit did not finish in time; postponed to next start.`,
        LogPrefix.Backend
      )
      return
    }
    logError(`${task} on exit failed: ${String(error)}`, LogPrefix.Backend)
  },
  exit: () => {
    repairStartMenuShortcut(getPermanentAppExecutable())
    const target = launchAfterExitPath
    if (target) {
      // Só abre a nova versão depois que esta instância terminou a limpeza
      // (backup em nuvem, presença GOG), para as duas não disputarem a trava
      // de instância única nem a pasta de dados.
      try {
        app.releaseSingleInstanceLock()
        spawn(target, [], {
          cwd: dirname(target),
          detached: true,
          stdio: 'ignore'
        }).unref()
        logInfo(`Launching updated launcher: ${target}`, LogPrefix.Backend)
      } catch (error) {
        logError(['Failed to launch update file:', error], LogPrefix.Backend)
      }
    }
    app.exit()
  }
})

let launchAfterExitPath: string | undefined

/** Executável a abrir assim que o app terminar de encerrar (auto-update). */
function setLaunchAfterExit(path: string | undefined) {
  launchAfterExitPath = path
}

export async function askForceUninstall(game: Game) {
  const { title } = game.getGameInfo()
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title,
    message: i18next.t(
      'box.error.folder-not-found.title',
      'Game folder appears to be deleted, do you want to remove the game from the installed list?'
    ),
    buttons: [i18next.t('box.no'), i18next.t('box.yes')]
  })

  if (response === 1) {
    await game.forceUninstall()
  }
  return response
}

async function errorHandler(
  error: string,
  appName: string,
  runner: Runner
): Promise<void> {
  const plat = runner === 'legendary' ? 'Legendary (Epic Games)' : runner
  const deletedFolderMsg = 'appears to be deleted'
  const expiredCredentials = 'No saved credentials'
  const legendaryRegex = /legendary.*\.py/
  const ignoreMessages = [
    // this message appears on macOS when no Crossover was found in the system, but it's a false alarm
    'IndexError: list index out of range',
    // Happens with the Zipapp build of Legendary on Linux, if the user updates
    // dependencies requests relies on
    'RequestsDependencyWarning',
    '502 Server Error',
    '503 Server Error',
    '504 Server Error',
    'Gateway Timeout',
    'ConnectionError',
    'ReadTimeout'
  ]

  if (!error) return

  if (ignoreMessages.some((msg) => error.includes(msg))) return

  if (error.includes(deletedFolderMsg) && appName) {
    await askForceUninstall(getGame(appName, runner))
    return
  }

  if (legendaryRegex.test(error)) {
    if (error.includes(expiredCredentials)) {
      LegendaryUser.clearInvalidCredentials()
      if (
        LegendaryUser.isAuthTransitioning() ||
        !LegendaryUser.isLoggedIn() ||
        !appName
      ) {
        logWarning(
          'Suppressed Legendary "No saved credentials" modal during background sync or auth transition.',
          LogPrefix.Legendary
        )
        return
      }
      return showDialogBoxModalAuto({
        title: plat,
        message: i18next.t(
          'box.error.credentials.message',
          'Your Crendentials have expired, Logout and Login Again!'
        ),
        type: 'ERROR'
      })
    }
    const MemoryError = 'MemoryError: '
    if (error.includes(MemoryError)) {
      return
    }

    return showDialogBoxModalAuto({
      title: plat,
      message: i18next.t(
        'box.error.legendary.generic',
        'An error has occurred! Try to Logout and Login on your Epic account. {{newline}}  {{error}}',
        { error, newline: '\n' }
      ),
      type: 'ERROR'
    })
  }

  if (error.includes(expiredCredentials)) {
    return showDialogBoxModalAuto({
      title: plat,
      message: i18next.t(
        'box.error.credentials.message',
        'Your Crendentials have expired, Logout and Login Again!'
      ),
      type: 'ERROR'
    })
  }
}

// If you ever modify this range of characters, please also add them to nile
// source as this function is used to determine how game directory will be named
function removeSpecialcharacters(text: string): string {
  const regexp = new RegExp(/[:|/|*|?|<|>|\\|&|{|}|%|$|@|`|!|™|+|'|"|®]/, 'gi')
  return text.replaceAll(regexp, '')
}

async function openUrlOrFile(url: string): Promise<string | void> {
  if (url.startsWith('http') || url.includes('://')) {
    try {
      await shell.openExternal(url)
      return
    } catch {
      if (isWindows && !/["&|<>^`\r\n]/.test(url)) {
        spawn('cmd.exe', ['/c', 'start', '""', url], {
          windowsHide: true,
          stdio: 'ignore'
        }).unref()
      }
      return
    }
  }
  return shell.openPath(url)
}

function clearCache(
  library?: 'gog' | 'legendary' | 'nile' | 'zoom',
  fromVersionChange = false
) {
  wikiGameInfoStore.clear()
  if (library === 'gog' || !library) {
    GOGapiInfoCache.clear()
    GOGlibraryStore.clear()
    GOGinstallInfoStore.clear()
    GOGAchievementStore.clear()
  }
  if (library === 'legendary' || !library) {
    installStore.clear()
    libraryStore.clear()
    gameInfoStore.clear()
    // Never alongside a refresh: cleanup deletes metadata the refresh is reading
    void import('./storeManagers/libraryRefresh').then(({ runExclusive }) =>
      runExclusive('legendary', () =>
        libraryManagerMap['legendary'].runRunnerCommand(
          { subcommand: 'cleanup' },
          { abortId: 'legandary-cleanup' }
        )
      )
    )
  }
  if (library === 'nile' || !library) {
    nileInstallStore.clear()
    nileLibraryStore.clear()
  }

  if (!fromVersionChange) {
    deviceNameCache.clear()
    vendorNameCache.clear()
  }
}

function clearAchievementCache(appName: string) {
  GOGAchievementStore.delete(appName)
}

function resetHeroic() {
  const appFolders = [gamesConfigPath, configPath]
  appFolders.forEach((folder) => {
    rmSync(folder, { recursive: true, force: true })
  })
  // wait a sec to avoid racing conditions
  setTimeout(() => {
    app.relaunch()
    app.quit()
  }, 1000)
}

function showItemInFolder(item: string) {
  if (existsSync(item)) {
    try {
      shell.showItemInFolder(item)
    } catch (error) {
      logError(
        ['Failed to show item in folder with:', error],
        LogPrefix.Backend
      )
    }
  }
}

function splitPathAndName(fullPath: string): { dir: string; bin: string } {
  const dir = dirname(fullPath)
  const bin = basename(fullPath)
  // Make sure to always return this as `dir, bin` to not break path
  // resolution when using `join(...Object.values(...))`
  return { dir, bin }
}

function archSpecificBinary(binaryName: string) {
  // On Windows the helper binaries have .exe extension
  if (process.platform === 'win32') binaryName += '.exe'

  // Try to use the arch-native binary first, if that doesn't exist fall back to
  // the x64 version (assume a compatibility layer like box64 is installed)
  const archSpecificPath = join(
    publicDir,
    'bin',
    process.arch,
    process.platform,
    binaryName
  )
  if (existsSync(archSpecificPath)) return archSpecificPath
  return join(publicDir, 'bin', 'x64', process.platform, binaryName)
}

function getBundledStoreRunnerPath(id: StoreRunnerId): string {
  return fixAsarPath(archSpecificBinary(id))
}

let defaultLegendaryPath: string | undefined = undefined
function getLegendaryBin(): { dir: string; bin: string } {
  const settings = GlobalConfig.get().getSettings()
  if (settings?.altLegendaryBin) {
    return splitPathAndName(settings.altLegendaryBin)
  }

  const managed = getManagedStoreRunnerPath('legendary')
  if (managed) {
    return splitPathAndName(managed)
  }

  if (!defaultLegendaryPath)
    defaultLegendaryPath = archSpecificBinary('legendary')

  return splitPathAndName(fixAsarPath(defaultLegendaryPath))
}

let defaultGogdlPath: string | undefined = undefined
function getGOGdlBin(): { dir: string; bin: string } {
  const settings = GlobalConfig.get().getSettings()
  if (settings?.altGogdlBin) {
    return splitPathAndName(settings.altGogdlBin)
  }

  const managed = getManagedStoreRunnerPath('gogdl')
  if (managed) {
    return splitPathAndName(managed)
  }

  if (!defaultGogdlPath) defaultGogdlPath = archSpecificBinary('gogdl')

  return splitPathAndName(fixAsarPath(defaultGogdlPath))
}

let defaultCometPath: string | undefined = undefined
function getCometBin(): { dir: string; bin: string } {
  const settings = GlobalConfig.get().getSettings()
  if (settings?.altCometBin) {
    return splitPathAndName(settings.altCometBin)
  }

  const managed = getManagedStoreRunnerPath('comet')
  if (managed) {
    return splitPathAndName(managed)
  }

  if (!defaultCometPath) defaultCometPath = archSpecificBinary('comet')

  return splitPathAndName(fixAsarPath(defaultCometPath))
}

let defaultNilePath: string | undefined = undefined
function getNileBin(): { dir: string; bin: string } {
  const settings = GlobalConfig.get().getSettings()
  if (settings?.altNileBin) {
    return splitPathAndName(settings.altNileBin)
  }

  const managed = getManagedStoreRunnerPath('nile')
  if (managed) {
    return splitPathAndName(managed)
  }

  if (!defaultNilePath) defaultNilePath = archSpecificBinary('nile')

  return splitPathAndName(fixAsarPath(defaultNilePath))
}

export function createNecessaryFolders() {
  const defaultFolders = [gamesConfigPath, heroicIconFolder]

  const necessaryFoldersByPlatform = {
    win32: [...defaultFolders],
    linux: [...defaultFolders, toolsPath],
    darwin: [...defaultFolders, toolsPath]
  }

  necessaryFoldersByPlatform[process.platform].forEach((folder: string) => {
    if (!existsSync(folder)) {
      mkdirSync(folder)
    }
  })
}

function getFormattedOsName(): string {
  switch (process.platform) {
    case 'linux':
      return 'Linux'
    case 'win32':
      return 'Windows'
    case 'darwin':
      return 'macOS'
    default:
      return 'Unknown OS'
  }
}

export async function getSteamLibraries(): Promise<string[]> {
  const { defaultSteamPath } = GlobalConfig.get().getSettings()
  const path = defaultSteamPath.replaceAll("'", '')
  const vdfFile = join(path, 'steamapps', 'libraryfolders.vdf')
  const libraries = ['/usr/share/steam']

  if (existsSync(vdfFile)) {
    const json = parse(readFileSync(vdfFile, 'utf-8'))
    if (!json.libraryfolders) {
      return libraries
    }
    const folders: { path: string }[] = Object.values(json.libraryfolders)
    return [...libraries, ...folders.map((folder) => folder.path)].filter(
      (path) => existsSync(path)
    )
  }
  logDebug(
    'Unable to load Steam Libraries, libraryfolders.vdf not found',
    LogPrefix.Backend
  )
  return libraries
}

async function getSteamRuntime(
  requestedType: SteamRuntime['type']
): Promise<SteamRuntime> {
  const steamLibraries = await getSteamLibraries()
  const runtimeTypes: SteamRuntime[] = [
    {
      path: 'steamapps/common/SteamLinuxRuntime_sniper/_v2-entry-point',
      type: 'sniper',
      args: ['--']
    },
    {
      path: 'steamapps/common/SteamLinuxRuntime_soldier/_v2-entry-point',
      type: 'soldier',
      args: ['--']
    },
    {
      path: 'ubuntu12_32/steam-runtime/run.sh',
      type: 'scout',
      args: []
    }
  ]
  const allAvailableRuntimes: SteamRuntime[] = []
  steamLibraries.forEach((library) => {
    runtimeTypes.forEach(({ path, type, args }) => {
      const fullPath = join(library, path)
      if (existsSync(fullPath)) {
        allAvailableRuntimes.push({ path: fullPath, type, args })
      }
    })
  })
  // Add dummy runtime at the end to not return `undefined`
  allAvailableRuntimes.push({ path: '', type: 'scout', args: [] })
  const requestedRuntime = allAvailableRuntimes.find(({ type }) => {
    return type === requestedType
  })
  if (requestedRuntime) {
    return requestedRuntime
  }
  logWarning(
    [
      'No runtimes of type',
      requestedType,
      'could be found, returning first available one'
    ],
    LogPrefix.Backend
  )
  return allAvailableRuntimes.pop()!
}

// Carregado só quando um jogo abre com o Discord ativo: o pacote custava
// ~0,2 s na abertura do Ghost mesmo para quem nunca usa o Rich Presence.
function loadDiscordClient(): typeof DiscordClient {
  const discordRpc =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@xhayper/discord-rpc') as typeof import('@xhayper/discord-rpc')
  return discordRpc.Client
}

function constructAndUpdateRPC(gameInfo: GameInfo): RpcClient {
  const discordClient = loadDiscordClient()
  const client = new discordClient({
    clientId: '852942976564723722'
  })

  const versionText = `Heroic ${app.getVersion()}`

  const image = gameInfo.art_icon || gameInfo.art_square
  const title = gameInfo.title

  const overrides = image.startsWith('http')
    ? {
        largeImageKey: image,
        smallImageKey: 'icon_new',
        largeImageText: title,
        smallImageText: versionText
      }
    : {
        largeImageKey: 'icon_new',
        largeImageText: versionText
      }

  client.on('ready', async () => {
    await client.user?.setActivity({
      name: title,
      type: 0,
      startTimestamp: Date.now(),
      state: 'via Heroic on ' + getFormattedOsName(),
      statusDisplayType: 0, // Use game title for name plate
      ...overrides
    })
  })

  client.login()
  logInfo('Started Discord Rich Presence', LogPrefix.Backend)
  return client
}

const specialCharactersRegex =
  /('\w)|(\\(\w|\d){5})|(\\"(\\.|[^"])*")|[^((0-9)|(a-z)|(A-Z)|\s)]/g // addeed regex for capturings "'s" + unicodes + remove subtitles in quotes
const cleanTitle = (title: string) =>
  title
    .replaceAll(specialCharactersRegex, '')
    .replaceAll(' ', '-')
    .replaceAll('®', '')
    .toLowerCase()
    .split('--definitive')[0]

const formatEpicStoreUrl = (title: string) => {
  const storeUrl = `https://www.epicgames.com/store/product/`
  return `${storeUrl}${cleanTitle(title)}`
}

function quoteIfNecessary(stringToQuote: string) {
  const shouldQuote =
    typeof stringToQuote === 'string' &&
    !(stringToQuote.startsWith('"') && stringToQuote.endsWith('"')) &&
    stringToQuote.includes(' ')

  if (shouldQuote) {
    return `"${stringToQuote}"`
  }

  return String(stringToQuote)
}

function removeQuoteIfNecessary(stringToUnquote: string) {
  if (
    stringToUnquote &&
    stringToUnquote.startsWith('"') &&
    stringToUnquote.endsWith('"')
  ) {
    return stringToUnquote.replace(/^"+/, '').replace(/"+$/, '')
  }

  return String(stringToUnquote)
}

/**
 * Detects MS Visual C++ Redistributable and prompts for its installation if it's not found
 * Many games require this while not actually specifying it, so it's good to have
 *
 * Only works on Windows of course
 */
function detectVCRedist(mainWindow: BrowserWindow) {
  if (!isWindows) {
    return
  }

  const skip = configStore.get('skipVcRuntime', false)

  if (skip) {
    return
  }

  // According to this article avoid using wmic and Win32_Product
  // https://xkln.net/blog/please-stop-using-win32product-to-find-installed-software-alternatives-inside/
  // wmic is also deprecated
  const detectedVCRInstallations: string[] = []
  let stderr = ''

  // get applications
  const child = spawn('powershell.exe', [
    'Get-ItemProperty',
    'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*,',
    'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
    '|',
    'Select-Object',
    'DisplayName',
    '|',
    'Format-Table',
    '-AutoSize'
  ])

  child.stdout.setEncoding('utf-8')
  child.stdout.on('data', (data: string) => {
    const splitData = data.split('\n')
    for (const installation of splitData) {
      if (installation && installation.includes('Microsoft Visual C++ 2022')) {
        detectedVCRInstallations.push(installation)
      }
    }
  })

  child.stderr.setEncoding('utf-8')
  child.stderr.on('data', (data: string) => {
    stderr += data
  })

  child.on('error', (error: Error) => {
    logError(['Check of VCRuntime crashed with:', error], LogPrefix.Backend)
    return
  })

  child.on('close', async (code: number) => {
    if (code) {
      logError(
        `Failed to check for VCRuntime installations\n${stderr}`,
        LogPrefix.Backend
      )
      return
    }
    // VCR installers install both the "Minimal" and "Additional" runtime, and we have 2 installers (x86 and x64) -> 4 installations in total
    if (detectedVCRInstallations.length < 4) {
      const { response } = await dialog.showMessageBox(mainWindow, {
        title: t('box.vcruntime.notfound.title', 'VCRuntime not installed'),
        message: t(
          'box.vcruntime.notfound.message',
          'The Microsoft Visual C++ Runtimes are not installed, which are required by some games'
        ),
        buttons: [
          t('box.downloadNow', 'Download now'),
          t('box.ok', 'Ok'),
          t('box.dontShowAgain', "Don't show again")
        ]
      })

      if (response === 2) {
        return configStore.set('skipVcRuntime', true)
      }

      if (response === 0) {
        openUrlOrFile('https://aka.ms/vs/17/release/vc_redist.x86.exe')
        openUrlOrFile('https://aka.ms/vs/17/release/vc_redist.x64.exe')
        dialog.showMessageBox(mainWindow, {
          message: t(
            'box.vcruntime.install.message',
            'The download links for the Visual C++ Runtimes have been opened. Please install both the x86 and x64 versions.'
          )
        })
      }
    } else {
      logInfo('VCRuntime is installed', LogPrefix.Backend)
    }
  })
}

const fetchGitHubPage = async (url: string): Promise<string> => {
  const { data } = await axiosClient.get<string>(url, { responseType: 'text' })
  return data
}

let lastNotifiedRelease: string | undefined

/**
 * @param throwOnError Na busca manual a falha precisa chegar à tela; devolver
 * uma lista vazia aparecia como "você já está na versão mais recente".
 */
const getLatestReleases = async (throwOnError = false): Promise<Release[]> => {
  if (process.env.CI === 'e2e') return []

  const newReleases: Release[] = []
  logInfo('Checking for new Heroic Updates', LogPrefix.Backend)

  try {
    let fromWeb = false
    const releases = await axiosClient
      .get<Release[]>(GITHUB_API)
      .then(({ data }) => data)
      .catch(async (error) => {
        // A API do GitHub responde 403 quando o IP passa de 60 consultas/hora
        logWarning(
          ['GitHub API unavailable, checking the releases page', error],
          LogPrefix.Backend
        )
        fromWeb = true
        return fetchReleasesFromWeb(fetchGitHubPage)
      })
    const latestStable = releases
      .filter(
        (rel) =>
          rel.prerelease === false && !rel.tag_name.startsWith('engines-')
      )
      .at(0)
    const latestBeta = releases
      .filter(
        (rel) => rel.prerelease === true && !rel.tag_name.startsWith('engines-')
      )
      .at(0)

    const current = app.getVersion()

    const thereIsNewStable =
      latestStable && semverGt(latestStable.tag_name, current)
    const thereIsNewBeta = latestBeta && semverGt(latestBeta.tag_name, current)

    if (thereIsNewStable) {
      newReleases.push({ ...latestStable, type: 'stable' })
    }
    if (thereIsNewBeta) {
      newReleases.push({ ...latestBeta, type: 'beta' })
    }

    if (fromWeb) {
      for (const release of newReleases) {
        release.assets = await fetchReleaseAssetsFromWeb(
          release.tag_name,
          fetchGitHubPage
        )
      }
    }

    // A busca se repete com o app aberto: avisa uma vez por versão
    const newestTag = newReleases.at(0)?.tag_name
    if (newestTag && newestTag !== lastNotifiedRelease) {
      lastNotifiedRelease = newestTag
      notify({
        title: t('Update Available!'),
        body: t(
          'notify.new-heroic-version',
          'A new Heroic version was released!'
        )
      })
    }

    return newReleases
  } catch (error) {
    logError(
      ['Error when checking for Heroic updates', error],
      LogPrefix.Backend
    )
    if (throwOnError) throw error
    return []
  }
}

const getCurrentChangelog = async (): Promise<Release | null> => {
  if (process.env.CI === 'e2e') return null

  logInfo('Checking for current version changelog', LogPrefix.Backend)

  try {
    const current = app.getVersion()

    const release = await axiosClient
      .get<Release>(`${GITHUB_API}/tags/v${current}`)
      .then(({ data }) => data)
      .catch(async () =>
        (await fetchReleasesFromWeb(fetchGitHubPage)).find(
          ({ tag_name }) => tag_name === `v${current}`
        )
      )

    return release ?? null
  } catch (error) {
    logError(
      ['Error when checking for current Heroic changelog:', error],
      LogPrefix.Backend
    )
    return null
  }
}

// can be removed if legendary and gogdl handle SIGTERM and SIGKILL
// for us
function killPattern(pattern: string) {
  if (!pattern) return
  logInfo(['Trying to kill', pattern], LogPrefix.Backend)
  let ret
  if (isWindows) {
    const cleanPattern = pattern.replace(/\.exe$/i, '')
    const exePattern = `${cleanPattern}.exe`
    ret = spawnSync('taskkill', ['/F', '/T', '/IM', exePattern])
    if (ret.status !== 0) {
      spawnSync('taskkill', ['/F', '/T', '/IM', cleanPattern])
    }
  } else {
    ret = spawnSync('pkill', ['-f', pattern])
  }
  logInfo(['Killed', pattern], LogPrefix.Backend)
  return ret
}

/**
 * Versão em lote e assíncrona do `killPattern`: encerra vários executáveis em
 * uma única chamada de `taskkill` (Windows) ou `pkill` em paralelo (Linux/macOS),
 * sem bloquear o processo principal do Electron. Com `spawnSync` por nome, um
 * recomp com ~25 executáveis na pasta (clang, llvm, python...) congelava a
 * interface por ~20s ao encerrar o jogo pelo gamepad, e às vezes não voltava
 * quando um `taskkill` travava. Mesmos nomes do `killPattern` (com e sem `.exe`).
 */
async function killPatternsAsync(
  patterns: readonly string[],
  timeoutMs = 15000
): Promise<void> {
  const clean = Array.from(
    new Set(patterns.map((p) => String(p || '').trim()).filter(Boolean))
  )
  if (!clean.length) return
  logInfo(['Trying to kill', clean.join(', ')], LogPrefix.Backend)

  const run = (command: string, args: string[]) =>
    new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve()
      }
      let child: ReturnType<typeof spawn> | null = null
      try {
        child = spawn(command, args, { windowsHide: true, stdio: 'ignore' })
      } catch {
        finish()
        return
      }
      const timer = setTimeout(() => {
        logWarning(
          [`${command} demorou mais de ${timeoutMs}ms; seguindo sem esperar.`],
          LogPrefix.Backend
        )
        try {
          child?.kill()
        } catch {
          /* já encerrado */
        }
        finish()
      }, timeoutMs)
      child.on('error', finish)
      child.on('close', finish)
    })

  if (isWindows) {
    const names = new Set<string>()
    for (const pattern of clean) {
      const base = pattern.replace(/\.exe$/i, '')
      names.add(`${base}.exe`)
      names.add(base)
    }
    const args = ['/F', '/T']
    for (const name of names) args.push('/IM', name)
    await run('taskkill', args)
  } else {
    await Promise.all(clean.map(async (p) => run('pkill', ['-f', p])))
  }
  logInfo(['Killed', clean.join(', ')], LogPrefix.Backend)
}

async function shutdownWine(gameSettings: GameSettings) {
  if (gameSettings.wineVersion.wineserver) {
    spawnSync(gameSettings.wineVersion.wineserver, ['-k'], {
      env: { WINEPREFIX: gameSettings.winePrefix }
    })
  } else {
    await runWineCommand({
      gameSettings,
      commandParts: ['wineboot', '-k'],
      wait: true,
      protonVerb: 'run'
    })
  }
}

const getShellPath = async (rawPath: string): Promise<string> => {
  const expanded = String(rawPath || '')
    .replace(/^~(?=$|[\\/])/, process.env.USERPROFILE || process.env.HOME || '')
    .replace(/%([^%]+)%/g, (_, name) => process.env[name] ?? `%${name}%`)
    .replace(
      /\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g,
      (_, name) => process.env[name] ?? ''
    )
  return normalize(expanded.trim())
}

export const spawnAsync = async (
  command: string,
  args: string[],
  options: SpawnOptions = {},
  onOutput?: (data: string) => void
): Promise<{ code: number | null; stdout: string; stderr: string }> => {
  const child = spawn(command, args, options)
  const stdout = memoryLog()
  const stderr = memoryLog()

  if (child.stdout) {
    child.stdout.on('data', (data) => {
      if (onOutput) {
        onOutput(data.toString())
      }
      stdout.push(data.toString())
    })
  }

  if (child.stderr) {
    child.stderr.on('data', (data) => {
      if (onOutput) {
        onOutput(data.toString())
      }
      stderr.push(data.toString())
    })
  }

  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({
        code,
        stdout: stdout.join(''),
        stderr: stderr.join('')
      })
    })
  })
}

async function ContinueWithFoundWine(
  selectedWine: string,
  foundWine: string
): Promise<{ response: number }> {
  const { response } = await dialog.showMessageBox({
    title: i18next.t('box.warning.wine-change.title', 'Wine not found!'),
    message: i18next.t('box.warning.wine-change.message', {
      defaultValue:
        'We could not find the selected wine version to launch this title ({{selectedWine}}). {{newline}} We found another one, do you want to continue launching using {{foundWine}} ?',
      newline: '\n',
      selectedWine: selectedWine,
      foundWine: foundWine
    }),
    buttons: [i18next.t('box.yes'), i18next.t('box.no')]
  })

  return { response }
}

export async function downloadDefaultWine() {
  if (isWindows) return null
  // refresh wine list
  await updateWineVersionInfos(true)
  // get list of wines on wineDownloaderInfoStore
  const availableWine = wineDownloaderInfoStore.get('wine-releases', [])
  const isMacOSUpToDate = await isMacSonomaOrHigher()
  const release = availableWine.find((version) => {
    if (isLinux) {
      return version.type === 'Proton-CachyOS'
    } else if (isMac) {
      if (isIntelMac || !isMacOSUpToDate) {
        return version.type === 'Wine-Crossover'
      } else {
        return version.type === 'Game-Porting-Toolkit'
      }
    }
    return false
  })

  if (!release) {
    logError('Could not find default wine version', LogPrefix.Backend)
    return null
  }

  // download the latest version
  const onProgress = (state: WineManagerStatus) => {
    sendFrontendMessage('progressOfWineManager', release.version, state)
  }
  const result = await installWineVersion(release, onProgress)

  if (result === 'success') {
    let downloadedWine = null
    try {
      const wineList = await GlobalConfig.get().getAlternativeWine()
      // update the game config to use that wine
      downloadedWine = wineList[0]
      logInfo(`Changing wine version to ${downloadedWine.name}`)
      GlobalConfig.get().setSetting('wineVersion', downloadedWine)
    } catch (error) {
      logError(
        ['Error when changing wine version to default', error],
        LogPrefix.Backend
      )
    }
    return downloadedWine
  }
  return null
}

export async function checkWineBeforeLaunch(
  gameInfo: GameInfo,
  gameSettings: GameSettings,
  logWriter: LogWriter
): Promise<boolean> {
  const wineIsValid = await validWine(gameSettings.wineVersion)

  if (wineIsValid) {
    return true
  } else {
    const { disableLogs } = GlobalConfig.get().getSettings()
    if (!disableLogs) {
      logError(
        `Wine version ${gameSettings.wineVersion.name} is not valid, trying another one.`,
        LogPrefix.Backend
      )
    }

    if (gameSettings.verboseLogs) {
      logWriter.logWarning([
        'Wine version',
        gameSettings.wineVersion.name,
        'is not valid, trying another one.\n'
      ])
    }

    // check if the default wine is valid now
    const { wineVersion: defaultwine } = GlobalConfig.get().getSettings()
    const defaultWineIsValid = await validWine(defaultwine)
    if (defaultWineIsValid) {
      const { response } = await ContinueWithFoundWine(
        gameSettings.wineVersion.name,
        defaultwine.name
      )

      if (response === 0) {
        logInfo(`Changing wine version to ${defaultwine.name}`)
        if (gameSettings.verboseLogs) {
          logWriter.logInfo([
            'Changing wine version to',
            defaultwine.name,
            '\n'
          ])
        }
        gameSettings.wineVersion = defaultwine
        GameConfig.get(gameInfo.app_name).setSetting('wineVersion', defaultwine)
        return true
      } else {
        logInfo('User canceled the launch', LogPrefix.Backend)
        return false
      }
    } else {
      const wineList = await GlobalConfig.get().getAlternativeWine()
      const firstFoundWine = wineList[0]

      const isValidWine = await validWine(firstFoundWine)

      if (!wineList.length || !firstFoundWine || !isValidWine) {
        const firstFoundWine = await downloadDefaultWine()
        if (firstFoundWine) {
          logInfo(`Changing wine version to ${firstFoundWine.name}`)
          gameSettings.wineVersion = firstFoundWine
          GameConfig.get(gameInfo.app_name).setSetting(
            'wineVersion',
            firstFoundWine
          )
          return true
        }
      }

      if (firstFoundWine && isValidWine) {
        const { response } = await ContinueWithFoundWine(
          gameSettings.wineVersion.name,
          firstFoundWine.name
        )

        if (response === 0) {
          logInfo(`Changing wine version to ${firstFoundWine.name}`)
          gameSettings.wineVersion = firstFoundWine
          GameConfig.get(gameInfo.app_name).setSetting(
            'wineVersion',
            firstFoundWine
          )
          return true
        } else {
          logInfo('User canceled the launch', LogPrefix.Backend)
          return false
        }
      }
    }
  }
  return false
}

export async function moveOnWindows(
  newInstallPath: string,
  gameInfo: GameInfo
): Promise<
  { status: 'done'; installPath: string } | { status: 'error'; error: string }
> {
  const sourcePath =
    gameInfo.install?.install_path ||
    gameInfo.folder_name ||
    (gameInfo.install?.executable ? dirname(gameInfo.install.executable) : '')
  const { title } = gameInfo

  if (!sourcePath || !existsSync(sourcePath)) {
    return {
      status: 'error',
      error: 'Pasta de instalação original não encontrada no disco.'
    }
  }

  const targetDirName = basename(normalize(sourcePath))
  const normalizedDestParent = normalize(newInstallPath)
  const destinationPath =
    basename(normalizedDestParent).toLowerCase() === targetDirName.toLowerCase()
      ? normalizedDestParent
      : join(normalizedDestParent, targetDirName)

  if (
    normalize(sourcePath).toLowerCase() ===
    normalize(destinationPath).toLowerCase()
  ) {
    return {
      status: 'error',
      error: 'O jogo já está instalado nesta mesma pasta.'
    }
  }

  try {
    mkdirSync(dirname(destinationPath), { recursive: true })
  } catch {}

  let currentFile = ''

  sendFrontendMessage('progressUpdate', {
    appName: gameInfo.app_name,
    runner: gameInfo.runner,
    status: 'moving',
    progress: {
      percent: 1,
      file: basename(sourcePath),
      bytes: '',
      eta: ''
    }
  })

  // move using robocopy and show progress of the current file being copied
  const { code, stderr } = await spawnAsync(
    'robocopy',
    [
      sourcePath,
      destinationPath,
      '/MOVE',
      '/E',
      '/R:2',
      '/W:1',
      '/NJH',
      '/NJS',
      '/NDL'
    ],
    { stdio: 'pipe' },
    (data) => {
      let percent = 0
      const percentMatch = data.match(/(\d+)(?:\.\d+)?%/)?.[1]
      if (percentMatch) percent = Number(percentMatch)

      const filenameMatch = data.match(/([\w.:\\ -]+)$/)?.[1]?.trim()
      if (filenameMatch) currentFile = filenameMatch

      sendFrontendMessage('progressUpdate', {
        appName: gameInfo.app_name,
        runner: gameInfo.runner,
        status: 'moving',
        progress: {
          percent,
          file: currentFile,
          bytes: '',
          eta: ''
        }
      })
    }
  )

  // Robocopy exit codes 0-7 indicate success; >= 8 indicates an error
  if (code !== null && code >= 8) {
    logError(
      `Error moving ${title} (robocopy exit code ${code}): ${stderr}`,
      LogPrefix.Backend
    )
    return {
      status: 'error',
      error:
        stderr?.trim() ||
        `Não foi possível mover todos os arquivos (código ${code}). Verifique se o jogo está fechado e se há espaço livre suficiente no HD de destino.`
    }
  }

  sendFrontendMessage('progressUpdate', {
    appName: gameInfo.app_name,
    runner: gameInfo.runner,
    status: 'moving',
    progress: {
      percent: 100,
      file: currentFile,
      bytes: '',
      eta: ''
    }
  })

  logInfo(`Finished Moving ${title} to ${destinationPath}`, LogPrefix.Backend)
  return { status: 'done', installPath: destinationPath }
}

export async function moveOnUnix(
  newInstallPath: string,
  gameInfo: GameInfo
): Promise<
  { status: 'done'; installPath: string } | { status: 'error'; error: string }
> {
  const install_path =
    gameInfo.install?.install_path ||
    gameInfo.folder_name ||
    (gameInfo.install?.executable ? dirname(gameInfo.install.executable) : '')
  const { title } = gameInfo
  if (!install_path) {
    return { status: 'error', error: 'No install path found' }
  }

  const targetDirName = basename(normalize(install_path))
  const normalizedDestParent = normalize(newInstallPath)
  const destination =
    basename(normalizedDestParent).toLowerCase() === targetDirName.toLowerCase()
      ? normalizedDestParent
      : join(normalizedDestParent, targetDirName)

  let currentFile = ''

  let rsyncExists = false
  try {
    await execAsync('which rsync')
    rsyncExists = true
  } catch (error) {
    logError(error, LogPrefix.Gog)
  }
  if (rsyncExists) {
    const origin = install_path + '/'
    logInfo(
      `moving command: rsync --archive --compress --no-human-readable --remove-source-files --info=name,progress ${origin} ${destination} `,
      LogPrefix.Backend
    )
    const { code, stderr } = await spawnAsync(
      'rsync',
      [
        '--archive',
        '--compress',
        '--no-human-readable',
        '--remove-source-files',
        '--info=name,progress',
        origin,
        destination
      ],
      { stdio: 'pipe' },
      (data) => {
        let percent = 0
        let eta = ''
        let bytes = '0'

        // Multiple output lines might be buffered into a single `data`, so
        // we have to iterate over every line (we can't just look at the last
        // one since that might skip new files)
        for (const outLine of data.trim().split('\n')) {
          // Rsync outputs either the file currently being transferred or a
          // progress report. To know which one of those `outLine` is, we check
          // if it includes a %, :, and starts with a space
          // If all of these aren't the case, it's *most likely* a filename
          // FIXME: This is pretty hacky, but I don't see an obvious way to
          //        "divide" the two output types other than that
          const isFilenameOutput =
            !outLine.includes('%') &&
            !outLine.includes(':') &&
            !outLine.startsWith(' ')

          if (isFilenameOutput) {
            // If we have a filename output, set `lastFile` and reset all
            // other metrics. Either there'll be a progress update in the next
            // line of `data`, or we've just started copying and thus start at 0
            currentFile = outLine
            percent = 0
            eta = ''
            bytes = '0'
          } else {
            // If we got the progress update, try to read out the bytes, ETA and
            // percent
            const bytesMatch = outLine.match(/^\s+(\d+)/)?.[1]
            const etaMatch = outLine.match(/(\d+:\d{2}:\d{2})/)?.[1]
            const percentMatch = outLine.match(/(\d+)%/)?.[1]
            if (bytesMatch) bytes = getFileSize(Number(bytesMatch))
            if (etaMatch) eta = etaMatch
            if (percentMatch) percent = Number(percentMatch)
          }
        }

        sendFrontendMessage('progressUpdate', {
          appName: gameInfo.app_name,
          runner: gameInfo.runner,
          status: 'moving',
          progress: {
            percent,
            eta,
            bytes,
            file: currentFile
          }
        })
      }
    )
    if (code !== 1) {
      logInfo(`Finished Moving ${title}`, LogPrefix.Backend)
      // remove the old install path
      await spawnAsync('rm', ['-rf', install_path])
    } else {
      logError(`Error: ${stderr}`, LogPrefix.Backend)
      return { status: 'error', error: stderr }
    }
  } else {
    const { code, stderr } = await spawnAsync('mv', [
      '-f',
      install_path,
      destination
    ])
    if (code !== 1) {
      return { status: 'done', installPath: destination }
    } else {
      logError(`Error: ${stderr}`, LogPrefix.Backend)
      return { status: 'error', error: stderr }
    }
  }
  return { status: 'done', installPath: destination }
}

// helper object for an array with a length limit
// this is used when calling system processes to not store the complete output in memory
//
// the `limit` is the number of messages, it doesn't mean it will be exactly `limit` lines since a message can be multi-line
const memoryLog = (limit = 50) => {
  const lines: string[] = []

  return {
    push: (newLine: string) => {
      lines.unshift(newLine)
      if (lines.length > limit) {
        lines.length = limit
      }
    },
    join: (separator = '') => {
      return lines.toReversed().join(separator)
    }
  }
}

function removeFolder(path: string, folderName: string) {
  if (path === 'default') {
    const { defaultInstallPath } = GlobalConfig.get().getSettings()
    const path = defaultInstallPath.replaceAll("'", '')
    const folderToDelete = `${path}/${folderName}`
    if (existsSync(folderToDelete)) {
      return setTimeout(() => {
        rmSync(folderToDelete, { recursive: true })
      }, 5000)
    }
    return
  }

  const folderToDelete = `${path}/${folderName}`.replaceAll("'", '')
  if (existsSync(folderToDelete)) {
    return setTimeout(() => {
      rmSync(folderToDelete, { recursive: true })
    }, 2000)
  }
  return
}

async function getPathDiskSize(path: string): Promise<number> {
  const statData = await lstat(path)
  let size = 0
  if (statData.isSymbolicLink()) {
    return 0
  }
  if (statData.isDirectory()) {
    const contents = await readdir(path)

    for (const item of contents) {
      const itemPath = join(path, item)
      size += await getPathDiskSize(itemPath)
    }
    return size
  }

  return statData.size
}

export async function checkRosettaInstall() {
  if (isIntelMac) {
    return
  }

  // the spawn itself fails when Rosetta is not installed
  const result = await execAsync(
    'arch -x86_64 /usr/sbin/sysctl sysctl.proc_translated'
  )
    .then(() => true)
    .catch(() => false)

  logInfo(
    `Rosetta is ${result ? 'available' : 'not available'} on this system.`,
    LogPrefix.Backend
  )

  if (!result) {
    // show a dialog saying that Heroic wont run without rosetta and add information on how to install it
    await dialog.showMessageBox({
      title: i18next.t('box.warning.rosetta.title', 'Rosetta not found'),
      message: i18next.t(
        'box.warning.rosetta.message',
        'Heroic requires Rosetta to run correctly on macOS with Apple Silicon chips. Please install it from the macOS terminal using the following command: "softwareupdate --install-rosetta" and restart Heroic. '
      ),
      buttons: ['OK'],
      icon: windowIcon
    })

    logInfo(
      'Rosetta is not available, install it with: softwareupdate --install-rosetta from the terminal',
      LogPrefix.Backend
    )
  }
}

export async function isMacSonomaOrHigher() {
  if (!isMac) return false
  logInfo('Checking if macOS is Sonoma or higher', LogPrefix.Backend)

  const release = (await getSystemInfo(true)).OS.version
  const [major] = release.split('.').map(Number)
  const isMacSonomaOrHigher = major >= 14

  logInfo(
    `macOS is ${
      isMacSonomaOrHigher ? 'Sonoma or higher' : 'not Sonoma or higher'
    }`,
    LogPrefix.Backend
  )

  return isMacSonomaOrHigher
}

function sendGameStatusUpdate(payload: GameStatus) {
  sendFrontendMessage('gameStatusUpdate', payload)
  backendEvents.emit('gameStatusUpdate', payload)
}

function sendProgressUpdate(payload: GameStatus) {
  sendFrontendMessage('progressUpdate', payload)
  backendEvents.emit(`progressUpdate-${payload.appName}`, payload)
}

interface ProgressCallback {
  (
    downloadedBytes: number,
    downloadSpeed: number,
    progress: number,
    diskWriteSpeed: number
  ): void
}

interface DownloadArgs {
  url: string
  dest: string
  abortSignal?: AbortSignal
  progressCallback?: ProgressCallback
  ignoreFailure?: boolean
}

/**
 * Downloads a file from a given URL to a specified destination path.
 * @param {string} url - The URL of the file to download.
 * @param {string} dest - The destination path to save the downloaded file.
 * @param {AbortSignal} abortSignal - The AbortSignal instance to cancel the download.
 * @param {ProgressCallback} [progressCallback] - An optional callback function to track the download progress.
 * @param {boolean} ignoreFailure - When "true", failure to download the file is ignore (no log and no thrown error).
 * @returns {Promise<void>} - A Promise that resolves when the download is complete.
 * @throws {Error} - If the download fails or is incomplete.
 */
export async function downloadFile({
  url,
  dest,
  abortSignal,
  progressCallback,
  ignoreFailure
}: DownloadArgs): Promise<void> {
  let lastProgressUpdateTime = Date.now()
  let lastBytesWritten = 0
  let fileSize = 0

  const connections = 5
  try {
    const response = await axiosClient.head(url)
    fileSize = parseInt(String(response.headers['content-length'] ?? ''), 10)
  } catch (err) {
    if (!ignoreFailure) {
      logError(
        `Downloader: Failed to get headers for ${url}. \nError: ${err}`,
        LogPrefix.DownloadManager
      )
      throw new Error('Failed to get headers')
    } else {
      return
    }
  }

  try {
    const dl = new EasyDl(url, dest, {
      existBehavior: 'overwrite',
      connections
    }).start()

    abortSignal?.addEventListener('abort', () => {
      dl.destroy()
    })

    dl.on('error', (error) => {
      logError(error, LogPrefix.Backend)
    })

    dl.on('retry', (retry) => {
      logInfo(`Retrying download: ${retry}`, LogPrefix.Backend)
    })

    const throttledProgressCallback = throttle(
      (
        bytes: number,
        speed: number,
        percentage: number,
        writingSpeed: number
      ) => {
        if (progressCallback) {
          logInfo(
            `Downloaded: ${bytesToSize(bytes)} / ${bytesToSize(
              fileSize
            )}  @${bytesToSize(speed)}/s (${percentage.toFixed(2)}%)`,
            LogPrefix.Backend
          )
          progressCallback(bytes, speed, percentage, writingSpeed)
        }
      },
      1000
    ) // Throttle progress reporting to 1 second

    dl.on('progress', ({ total }) => {
      const { bytes = 0, speed = 0, percentage = 0 } = total
      const currentTime = Date.now()
      const timeElapsed = currentTime - lastProgressUpdateTime

      if (timeElapsed >= 1000) {
        const bytesWrittenSinceLastUpdate = bytes - lastBytesWritten
        const writingSpeed = bytesWrittenSinceLastUpdate / (timeElapsed / 1000) // Bytes per second

        throttledProgressCallback(bytes, speed, percentage, writingSpeed)

        lastProgressUpdateTime = currentTime
        lastBytesWritten = bytes
      }
    })

    const downloaded = await dl.wait()

    if (!downloaded) {
      logWarning(
        `Downloader: Download stopped or paused`,
        LogPrefix.DownloadManager
      )
      throw new Error('Download stopped or paused')
    }

    logInfo(
      `Downloader: Finished downloading ${url}`,
      LogPrefix.DownloadManager
    )
  } catch (err) {
    if (!ignoreFailure) {
      logError(
        `Downloader: Download Failed with: ${err}`,
        LogPrefix.DownloadManager
      )
      throw new Error(`Download failed with ${err}`)
    } else {
      return
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function throttle<T extends (...args: any[]) => any>(
  callback: T,
  limit: number
): (...args: Parameters<T>) => void {
  let lastCall = 0
  return (...args: Parameters<T>) => {
    const now = Date.now()
    if (now - lastCall >= limit) {
      lastCall = now
      callback(...args)
    }
  }
}

function bytesToSize(bytes: number) {
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB']
  if (bytes === 0) return `0 ${sizes[0]}`
  const i = Math.floor(Math.log(bytes) / Math.log(1024))
  return `${parseFloat((bytes / Math.pow(1024, i)).toFixed(2))} ${sizes[i]}`
}

function parseSize(size: string): number {
  const units = ['bytes', 'kb', 'mb', 'gb', 'tb', 'pb']
  let unit_index = 0
  size = size.trim().toLowerCase()
  for (const unit of units) {
    if (size.endsWith(unit)) {
      size = size.slice(0, -unit.length).trim()
      break
    }
    unit_index += 1
  }
  try {
    return Math.round(parseFloat(size) * 1024 ** unit_index)
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (error) {
    logWarning(`Invalid size value '${size}'`, LogPrefix.Backend)
    return 0
  }
}

function formatTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds - hours * 3600) / 60)
  const remainingSeconds = seconds - hours * 3600 - minutes * 60
  return `${hours.toString().padStart(2, '0')}:${minutes
    .toString()
    .padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`
}

function calculateEta(
  downloadedBytes: number,
  downloadSpeed: number,
  downloadSize: number,
  lastProgressTime: number = Date.now()
): string | null {
  // Calculate the remaining seconds
  const remainingBytes = downloadSize - downloadedBytes
  const elapsedSeconds = (Date.now() - lastProgressTime) / 1000
  const remainingSeconds = remainingBytes / downloadSpeed - elapsedSeconds

  // Check if the download has completed or failed
  if (remainingSeconds <= 0) {
    return '00:00:00'
  } else if (!isFinite(remainingSeconds)) {
    return null
  }

  // Format the remaining seconds as "hh:mm:ss"
  const eta = formatTime(Math.floor(remainingSeconds))
  return eta
}

interface ExtractOptions {
  path: string
  destination: string
  strip: number
}

async function extractFiles({ path, destination, strip = 0 }: ExtractOptions) {
  if (path.includes('.tar')) return extractTarFile({ path, destination, strip })

  logError(['extractFiles: Unsupported file', path], LogPrefix.Backend)
  return { status: 'error', error: 'Unsupported file type' }
}

async function extractTarFile({
  path,
  destination,
  strip = 0
}: ExtractOptions) {
  const { code, stderr } = await spawnAsync('tar', [
    '-xf',
    path,
    '-C',
    destination,
    `--strip-components=${strip}`
  ])
  if (code !== 0) {
    logError(`Extracting Error: ${stderr}`, LogPrefix.Backend)
    return { status: 'error', error: stderr }
  }
  return { status: 'done', installPath: destination }
}

const axiosClient = axios.create({
  timeout: 10 * 1000,
  httpsAgent: new https.Agent({ keepAlive: true })
})

export const writeConfig = (appName: string, config: Partial<AppSettings>) => {
  logInfo(
    `Writing config for ${appName === 'default' ? 'Heroic' : appName}`,
    LogPrefix.Backend
  )
  const oldConfig =
    appName === 'default'
      ? GlobalConfig.get().getSettings()
      : GameConfig.get(appName).config

  // log only the changed setting
  const sharedKeys = (
    Object.keys(oldConfig) as (keyof typeof oldConfig)[]
  ).filter((key) => key in config)
  const changedKeys = sharedKeys.filter(
    (key) => JSON.stringify(oldConfig[key]) !== JSON.stringify(config[key])
  )
  for (const key of changedKeys) {
    const oldValue = oldConfig[key]
    const newValue = config[key]
    logInfo(
      ['Changed config:', key, 'from', oldValue, 'to', newValue],
      LogPrefix.Backend
    )
  }

  if (appName === 'default') {
    GlobalConfig.get().set(config as AppSettings)
    GlobalConfig.get().flush()
    const currentConfigStore = configStore.get_nodefault('settings')
    if (currentConfigStore) {
      configStore.set('settings', { ...currentConfigStore, ...config })
    }
  } else {
    GameConfig.get(appName).config = config as GameSettings
    GameConfig.get(appName).flush()
  }
}

export {
  errorHandler,
  execAsync,
  getCurrentChangelog,
  handleExit,
  setLaunchAfterExit,
  isEpicServiceOffline,
  openUrlOrFile,
  showAboutWindow,
  showItemInFolder,
  removeSpecialcharacters,
  clearCache,
  clearAchievementCache,
  resetHeroic,
  getLegendaryBin,
  getGOGdlBin,
  getCometBin,
  getNileBin,
  getBundledStoreRunnerPath,
  formatEpicStoreUrl,
  getSteamRuntime,
  constructAndUpdateRPC,
  quoteIfNecessary,
  removeQuoteIfNecessary,
  detectVCRedist,
  killPattern,
  killPatternsAsync,
  shutdownWine,
  getShellPath,
  getLatestReleases,
  getWineFromProton,
  getFileSize,
  memoryLog,
  removeFolder,
  getPathDiskSize,
  sendGameStatusUpdate,
  sendProgressUpdate,
  calculateEta,
  extractFiles,
  axiosClient,
  parseSize,
  getGame
}

// Exported only for testing purpose
// ts-prune-ignore-next
export const testingExportsUtils = {
  semverGt
}
