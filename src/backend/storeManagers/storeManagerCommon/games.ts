import { GameInfo, GameSettings } from 'common/types'
import { GameConfig } from '../../game_config'
import { GlobalConfig } from 'backend/config'
import { prepareRomLaunch } from 'backend/plugins/romLauncher'
import { logInfo, LogPrefix, logWarning } from 'backend/logger'
import { basename, dirname, join } from 'path'
import { constants as FS_CONSTANTS, existsSync, readdirSync } from 'graceful-fs'
import i18next from 'i18next'
import {
  callRunner,
  getKnownFixesEnvVariables,
  launchCleanup,
  prepareLaunch,
  prepareWineLaunch,
  runWineCommand,
  setupEnvVars,
  setupWrapperEnvVars,
  setupWrappers
} from '../../launcher'
import { access, chmod } from 'fs/promises'
import shlex from 'shlex'
import { exec } from 'child_process'
import { promisify } from 'util'

const execAsync = promisify(exec)
import { showDialogBoxModalAuto } from '../../dialog/dialog'
import {
  createAbortController,
  deleteAbortController
} from '../../utils/aborthandler/aborthandler'
import { BrowserWindow, dialog, Menu } from 'electron'
import { sendGameStatusUpdate } from 'backend/utils'
import { isLinux, isMac, isWindows } from 'backend/constants/environment'
import { windowIcon } from 'backend/constants/paths'

import type LogWriter from 'backend/logger/log_writer'
import { Game } from '../../../common/types/game_manager'

async function getAppSettings(appName: string): Promise<GameSettings> {
  return (
    GameConfig.get(appName).config ||
    (await GameConfig.get(appName).getSettings())
  )
}

type BrowserGameOptions = {
  browserUrl: string
  abortId: string
  customUserAgent?: string
  launchFullScreen?: boolean
}

const openNewBrowserGameWindow = async ({
  browserUrl,
  abortId,
  customUserAgent,
  launchFullScreen
}: BrowserGameOptions): Promise<boolean> => {
  const hostname = new URL(browserUrl).hostname

  return new Promise((res) => {
    const browserGame = new BrowserWindow({
      icon: windowIcon,
      fullscreen: launchFullScreen ?? false,
      autoHideMenuBar: true,
      webPreferences: {
        partition: `persist:${hostname}`
      }
    })

    browserGame.setMenu(
      Menu.buildFromTemplate([
        { role: 'close' },
        { role: 'reload' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ])
    )

    const defaultUserAgent =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36'
    browserGame.webContents.userAgent = customUserAgent ?? defaultUserAgent

    browserGame.menuBarVisible = false
    browserGame.loadURL(browserUrl)
    browserGame.on('ready-to-show', () => browserGame.show())

    const abortController = createAbortController(abortId)

    abortController.signal.addEventListener('abort', () => {
      browserGame.close()
    })

    browserGame.webContents.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(browserGame, {
        type: 'question',
        buttons: ['Yes', 'No'],
        title: i18next.t(
          'box.warning.sideload.confirmExit.title',
          'Are you sure you want to quit?'
        ),
        message: i18next.t(
          'box.warning.sideload.confirmExit.message',
          'Any unsaved progress might be lost'
        ),
        defaultId: 0,
        cancelId: 1
      })
      const leave = choice === 0
      if (leave) {
        event.preventDefault()
      }
    })

    browserGame.on('closed', () => {
      deleteAbortController(abortId)
      res(true)
    })
  })
}

export async function launchGame(
  game: Game,
  logWriter: LogWriter,
  args: string[] = []
): Promise<boolean> {
  const gameInfo = game.getGameInfo()
  const appName = gameInfo.app_name
  const runner = gameInfo.runner

  let {
    install: { executable }
  } = gameInfo

  const { browserUrl, customUserAgent, launchFullScreen } = gameInfo

  const gameSettingsOverrides = await GameConfig.get(appName).getSettings()
  const isSteamLaunchWithMonitor =
    executable &&
    runner === 'sideload' &&
    gameSettingsOverrides.targetExe !== undefined &&
    gameSettingsOverrides.targetExe !== ''

  if (
    gameSettingsOverrides.targetExe !== undefined &&
    gameSettingsOverrides.targetExe !== '' &&
    !isSteamLaunchWithMonitor
  ) {
    executable = gameSettingsOverrides.targetExe
  }

  if (browserUrl) {
    return openNewBrowserGameWindow({
      browserUrl,
      abortId: appName,
      customUserAgent,
      launchFullScreen
    })
  }

  const gameSettings = await getAppSettings(appName)
  const { launcherArgs } = gameSettings
  const extraArgs = [...shlex.split(launcherArgs ?? ''), ...args]
  if (gameInfo.install.romPlatform === 'switch') {
    try {
      const settings = GlobalConfig.get().getSettings()
      const launch = await prepareRomLaunch(
        gameInfo.install.executable!,
        settings.switchEmulatorPath || '',
        settings.switchEmulatorArgs
      )
      executable = launch.executable
      extraArgs.splice(0, extraArgs.length, ...launch.args, ...args)
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Não foi possível abrir a ROM.'
      logWriter.logError([message])
      showDialogBoxModalAuto({
        title: 'Emulador de Nintendo Switch',
        message,
        type: 'ERROR'
      })
      return false
    }
  }
  let recompEnv: Record<string, string> = {}
  if (gameInfo.install.recompId) {
    try {
      const { RecompManager } = await import('backend/recomp/manager')
      const launch = await RecompManager.get().launchCommand(
        gameInfo.install.recompId
      )
      executable = launch.executable
      extraArgs.unshift(...launch.args)
      recompEnv = launch.env
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Não foi possível iniciar o recomp.'
      logWriter.logError([message])
      showDialogBoxModalAuto({ title: 'Recomp', message, type: 'ERROR' })
      return false
    }
  }
  const extraArgsJoined = extraArgs.join(' ')

  if (executable) {
    const isNative = game.isNative()
    const {
      success: launchPrepSuccess,
      failureReason: launchPrepFailReason,
      rpcClient,
      mangoHudCommand,
      gameScopeCommand,
      gameModeBin,
      steamRuntime
    } = await prepareLaunch(gameSettings, logWriter, gameInfo, isNative)

    if (!isNative) {
      await prepareWineLaunch(game, logWriter)
    }

    const wrappers = setupWrappers(
      gameSettings,
      mangoHudCommand,
      gameModeBin,
      gameScopeCommand,
      steamRuntime?.length ? [...steamRuntime] : undefined
    )

    if (!launchPrepSuccess) {
      logWriter.logError(['Launch aborted:', launchPrepFailReason])
      launchCleanup()
      showDialogBoxModalAuto({
        title: i18next.t('box.error.launchAborted', 'Launch aborted'),
        message: launchPrepFailReason!,
        type: 'ERROR'
      })
      return false
    }

    sendGameStatusUpdate({
      appName,
      runner: gameInfo.runner,
      status: 'playing'
    })

    // Native
    if (isNative) {
      logInfo(
        `launching native sideloaded game: ${executable} ${extraArgsJoined}`,
        LogPrefix.Backend
      )

      try {
        await access(executable, FS_CONSTANTS.X_OK)
      } catch {
        logWarning(
          'File not executable, changing permissions temporarily',
          LogPrefix.Backend
        )
        // On Mac, it gives an error when changing the permissions of the file inside the app bundle. But we need it for other executables like scripts.
        if (isLinux || (isMac && !executable.endsWith('.app'))) {
          await chmod(executable, 0o775)
        }
      }

      const env = {
        ...setupWrapperEnvVars({ appName, appRunner: runner }),
        ...setupEnvVars(gameSettings, gameInfo.install.install_path),
        ...getKnownFixesEnvVariables(appName, runner),
        ...recompEnv
      }

      if (wrappers.length > 0) {
        extraArgs.unshift(...wrappers, executable)
        executable = extraArgs.shift()!
      }

      const callStartTime = Date.now()
      await callRunner(
        extraArgs,
        {
          name: runner,
          logPrefix: LogPrefix.Backend,
          bin: basename(executable),
          dir: dirname(executable)
        },
        {
          env,
          wrappers,
          logWriters: [logWriter],
          logMessagePrefix: LogPrefix.Backend,
          directSpawn: isWindows || gameInfo.install.romPlatform === 'switch'
        }
      )

      if (isSteamLaunchWithMonitor && !gameInfo.install.romPlatform) {
        await waitForProcessToExit(gameSettingsOverrides.targetExe, logWriter)
      } else if (isWindows && !gameInfo.install.romPlatform) {
        await waitForChildGameProcessInFolder(
          gameInfo,
          gameSettings,
          executable,
          callStartTime,
          logWriter
        )
      }

      launchCleanup(rpcClient)
      // TODO: check and revert to previous permissions
      if (isLinux || (isMac && !executable.endsWith('.app'))) {
        await chmod(executable, 0o775)
      }
      return true
    }

    logInfo(
      `launching non-native sideloaded: ${executable} ${extraArgsJoined}`,
      LogPrefix.Backend
    )

    await runWineCommand({
      commandParts: [executable, ...extraArgs],
      gameSettings,
      wait: true,
      protonVerb: 'waitforexitandrun',
      startFolder: dirname(executable),
      options: {
        wrappers,
        logWriters: [logWriter],
        logMessagePrefix: LogPrefix.Backend
      }
    })

    if (isSteamLaunchWithMonitor) {
      await waitForProcessToExit(gameSettingsOverrides.targetExe, logWriter)
    }

    launchCleanup(rpcClient)

    return true
  }
  return false
}

const IGNORED_HELPER_EXE_PATTERNS = [
  /unitycrashhandler/i,
  /crashreportclient/i,
  /crashpad_handler/i,
  /ue4prereqsetup/i,
  /ueprereqsetup/i,
  /^unins\d*\.exe$/i,
  /uninstall/i,
  /vc_redist/i,
  /vcredist/i,
  /dxsetup/i,
  /directx/i,
  /dotnet/i,
  /physx/i,
  /easyanticheat/i,
  /battleye/i
]

export function findCandidateGameExesInFolder(
  rootDir: string,
  excludeNames: Set<string>,
  maxDepth = 4
): string[] {
  const results = new Set<string>()

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || !dir || !existsSync(dir)) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walk(join(dir, entry.name), depth + 1)
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.exe')) {
        const lowerName = entry.name.toLowerCase()
        if (excludeNames.has(lowerName)) continue
        if (IGNORED_HELPER_EXE_PATTERNS.some((re) => re.test(lowerName))) {
          continue
        }
        results.add(entry.name)
      }
    }
  }

  walk(rootDir, 0)
  return Array.from(results)
}

async function waitForChildGameProcessInFolder(
  gameInfo: GameInfo,
  gameSettings: GameSettings,
  launchedExe: string,
  callStartTime: number,
  logWriter: LogWriter
): Promise<void> {
  if (process.platform !== 'win32') return

  const installDir =
    gameInfo.folder_name ||
    gameInfo.install?.install_path ||
    dirname(launchedExe)
  if (!installDir || !existsSync(installDir)) return

  const excludeNames = new Set<string>([basename(launchedExe).toLowerCase()])
  if (gameSettings.beforeLaunchScriptPath) {
    excludeNames.add(
      basename(gameSettings.beforeLaunchScriptPath).toLowerCase()
    )
  }
  if (gameSettings.afterLaunchScriptPath) {
    excludeNames.add(basename(gameSettings.afterLaunchScriptPath).toLowerCase())
  }

  const candidateExes = findCandidateGameExesInFolder(installDir, excludeNames)
  if (candidateExes.length === 0) return

  // If the bootstrapper exited quickly (< 15s), give the child game executable 1.5s to appear in tasklist
  if (Date.now() - callStartTime < 15000) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }

  try {
    const { stdout } = await execAsync('tasklist /FO CSV /NH')
    const lowerStdout = stdout.toLowerCase()
    const runningChildExe = candidateExes.find((exe) =>
      lowerStdout.includes(`"${exe.toLowerCase()}"`)
    )

    if (runningChildExe) {
      logInfo(
        `Game bootstrapper exited, monitoring active game process: ${runningChildExe}`,
        LogPrefix.Backend
      )
      await waitForProcessToExit(runningChildExe, logWriter)
    }
  } catch {
    // Ignore errors from tasklist
  }
}

async function isProcessRunning(processName: string): Promise<boolean> {
  let name = basename(processName).replace(/["'`$\\;\r\n]/g, '')
  if (!name) return false
  if (process.platform === 'win32' && !name.toLowerCase().endsWith('.exe')) {
    name += '.exe'
  }
  try {
    if (process.platform === 'win32') {
      const { stdout } = await execAsync(
        `tasklist /FI "IMAGENAME eq ${name}" /NH`
      )
      return stdout.toLowerCase().includes(name.toLowerCase())
    } else {
      const { stdout } = await execAsync(`pgrep -f "${name}"`)
      return stdout.trim().length > 0
    }
  } catch {
    return false
  }
}

async function waitForProcessToExit(targetExe: string, logWriter: LogWriter) {
  let name = basename(targetExe)
  if (process.platform === 'win32' && !name.toLowerCase().endsWith('.exe')) {
    name += '.exe'
  }
  logInfo(
    `Game launch with monitor: waiting for process ${name} to start...`,
    LogPrefix.Backend
  )
  logWriter.logInfo(
    `Game launch with monitor: waiting for process ${name} to start...`
  )

  // 1. Wait for the process to start (up to 300 seconds, polling every 2 seconds)
  let started = false
  const maxAttempts = 150
  for (let i = 0; i < maxAttempts; i++) {
    if (await isProcessRunning(name)) {
      started = true
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }

  if (!started) {
    logWarning(
      `Game launch with monitor: process ${name} did not start within 300 seconds.`,
      LogPrefix.Backend
    )
    logWriter.logWarning(
      `Game launch with monitor: process ${name} did not start within 300 seconds.`
    )
    return
  }

  logInfo(
    `Game launch with monitor: process ${name} detected. Monitoring...`,
    LogPrefix.Backend
  )
  logWriter.logInfo(
    `Game launch with monitor: process ${name} detected. Monitoring...`
  )

  // 2. Poll every 2 seconds until the process is no longer running
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    if (!(await isProcessRunning(name))) {
      break
    }
  }

  logInfo(
    `Game launch with monitor: process ${name} has exited.`,
    LogPrefix.Backend
  )
  logWriter.logInfo(`Game launch with monitor: process ${name} has exited.`)
}
