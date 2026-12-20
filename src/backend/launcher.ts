import {
  CallRunnerOptions,
  GameInfo,
  Runner,
  EnviromentVariable,
  WrapperEnv,
  WrapperVariable,
  ExecResult,
  LaunchPreperationResult,
  RpcClient,
  WineInstallation,
  WineCommandArgs,
  SteamRuntime,
  GameSettings,
  KnowFixesInfo,
  LaunchParams,
  StatusPromise
} from 'common/types'
// This handles launching games, prefix creation etc..

import i18next from 'i18next'
import { existsSync, mkdirSync, readdirSync, statSync } from 'graceful-fs'
import { join, dirname, isAbsolute, extname, basename } from 'path'

import {
  constructAndUpdateRPC,
  getSteamRuntime,
  isEpicServiceOffline,
  quoteIfNecessary,
  errorHandler,
  removeQuoteIfNecessary,
  memoryLog,
  sendGameStatusUpdate,
  checkWineBeforeLaunch,
  isMacSonomaOrHigher,
  askForceUninstall,
  getGame,
  killPattern
} from './utils'
import {
  formatGamepadExitCombo,
  resolveEffectiveGamepadExitCombo
} from 'common/gamepadExitCombo'
import {
  registerActiveGamepadExitTrigger,
  startGamepadExitWatcher
} from './gamepadExitWatcher'
import {
  createGameLogWriter,
  getRunnerLogWriter,
  logDebug,
  logError,
  logInfo,
  LogPrefix,
  logWarning
} from './logger'
import { GlobalConfig } from './config'
import { DXVK, runWineCommandOnGame, Winetricks } from './tools'
import gogSetup from './storeManagers/gog/setup'
import nileSetup from './storeManagers/nile/setup'
import { spawn, spawnSync } from 'child_process'
import shlex from 'shlex'
import { isOnline } from './online_monitor'
import { showDialogBoxModalAuto } from './dialog/dialog'
import { legendarySetup } from './storeManagers/legendary/setup'
import { libraryManagerMap } from 'backend/storeManagers'
import * as VDF from '@node-steam/vdf'
import { readFileSync, writeFileSync } from 'fs'
import { LegendaryCommand } from './storeManagers/legendary/commands'
import { searchForExecutableOnPath } from './utils/os/path'
import {
  createAbortController,
  deleteAbortController
} from './utils/aborthandler/aborthandler'
import { download, isInstalled } from './wine/runtimes/runtimes'
import { storeMap } from 'common/utils'
import { getMainWindow } from './main_window'
import { sendFrontendMessage } from './ipc'
import { getUmuPath, isUmuSupported } from './utils/compatibility_layers'
import { copyFile } from 'fs/promises'
import { app, powerSaveBlocker } from 'electron'
import gogPresence from './storeManagers/gog/presence'
import { addRecentGame } from './recent_games/recent_games'
import { tsStore } from './constants/key_value_stores'
import {
  defaultUmuPath,
  sharedWinePrefix,
  fixesPath,
  flatpakHome,
  galaxyCommunicationExePath,
  gamesConfigPath,
  runtimePath,
  userHome
} from './constants/paths'
import {
  isCLINoGui,
  isLinux,
  isMac,
  isSteamDeckGameMode,
  isWindows,
  isIntelMac,
  isSteamDeck,
  isFlatpak,
  flatpakRuntimeVersion
} from './constants/environment'
import { formatSystemInfo, getSystemInfo } from './utils/systeminfo'
import { gameAnticheatInfo } from './anticheat/utils'

import type { PartialDeep } from 'type-fest'
import type LogWriter from './logger/log_writer'
import { isEnabled } from './storeManagers/legendary/eos_overlay/eos_overlay'
import { Game } from 'common/types/game_manager'

let powerDisplayId: number | null

const launchEventCallback: (args: LaunchParams) => StatusPromise = async ({
  appName,
  launchArguments,
  runner,
  skipVersionCheck,
  args
}) => {
  const game = libraryManagerMap[runner].getGame(appName)
  const gameInfo = game.getGameInfo()

  if (gameInfo.accountProvider) {
    try {
      const { openAccountGame } =
        await import('./storeManagers/connectedAccounts/service')
      await openAccountGame(appName)
      return { status: 'done' }
    } catch {
      return { status: 'error' }
    }
  }

  if (
    gameInfo.install.install_path &&
    !existsSync(gameInfo.install.install_path)
  ) {
    await askForceUninstall(game)

    sendGameStatusUpdate({
      appName,
      runner,
      status: 'done'
    })

    return { status: 'abort' }
  }

  const gameSettings = await game.getSettings()
  const { autoSyncSaves, savesPath, gogSaves = [] } = gameSettings

  if (!launchArguments && gameSettings.lastUsedLaunchOption) {
    launchArguments = gameSettings.lastUsedLaunchOption
  }

  const { title } = gameInfo

  const { minimizeOnLaunch, noTrayIcon } = GlobalConfig.get().getSettings()

  const startPlayingDate = new Date()

  if (!tsStore.has(appName)) {
    tsStore.set(`${appName}.firstPlayed`, startPlayingDate.toISOString())
  }

  logInfo(`Launching ${title} (${appName})`, LogPrefix.Backend)

  if (autoSyncSaves && isOnline()) {
    sendGameStatusUpdate({
      appName,
      runner,
      status: 'syncing-saves'
    })
    logInfo(`Downloading saves for ${title}`, LogPrefix.Backend)
    try {
      await game.syncSaves('--skip-upload', savesPath, gogSaves)
      logInfo(`Saves for ${title} downloaded`, LogPrefix.Backend)
    } catch (error) {
      logError(
        `Error while downloading saves for ${title}. ${error}`,
        LogPrefix.Backend
      )
    }
  }

  sendGameStatusUpdate({
    appName,
    runner,
    status: 'launching'
  })

  const mainWindow = getMainWindow()
  if (minimizeOnLaunch && !noTrayIcon) {
    mainWindow?.hide()
  }

  // Prevent display from sleep
  if (!powerDisplayId) {
    logInfo('Preventing display from sleep', LogPrefix.Backend)
    powerDisplayId = powerSaveBlocker.start('prevent-display-sleep')
  }

  const logWriter = await createGameLogWriter(appName, runner)

  if (!gameSettings.verboseLogs) {
    await logWriter.logWarning('IMPORTANT: Logs are disabled', {
      forceLog: true
    })
    await logWriter.logWarning(
      "Enable verbose logs in Game's settings > Advanced tab > 'Enable verbose logs' before reporting an issue.",
      { forceLog: true }
    )
  }

  const isNative = game.isNative()

  // check if isNative, if not, check if wine is valid
  if (!isNative) {
    const isWineOkToLaunch = await checkWineBeforeLaunch(
      gameInfo,
      gameSettings,
      logWriter
    )

    if (!isWineOkToLaunch) {
      logError(
        `Was not possible to launch using ${gameSettings.wineVersion.name}`,
        LogPrefix.Backend
      )

      sendGameStatusUpdate({
        appName,
        runner,
        status: 'done'
      })

      if (powerDisplayId !== null) {
        powerSaveBlocker.stop(powerDisplayId)
        powerDisplayId = null
      }

      await logWriter.close()

      return { status: 'error' }
    }
  }

  try {
    await runBeforeLaunchScript(gameInfo, gameSettings, logWriter)
  } catch (error) {
    logError(
      ['Error running before launch script/software:', error],
      LogPrefix.Backend
    )
    await logWriter.logError([
      'Error running before launch script/software:',
      error
    ])
  }

  sendGameStatusUpdate({
    appName,
    runner,
    status: 'launching'
  })

  // O atalho é relido das configurações atuais enquanto o jogo roda: mudar
  // para "Desativado", "Por jogo" ou trocar os botões vale na hora, sem
  // precisar fechar e abrir o jogo de novo.
  const resolveCurrentGamepadExitCombo = async (): Promise<string[]> => {
    const latest = await game.getSettings().catch(() => gameSettings)
    const globalSettings = GlobalConfig.get().getSettings()
    return resolveEffectiveGamepadExitCombo(
      latest?.gamepadExitShortcut,
      globalSettings.globalGamepadExitCombo,
      globalSettings.globalGamepadExitEnabled !== false
    )
  }
  let effectiveGamepadExitCombo = await resolveCurrentGamepadExitCombo()
  const gamepadHoldMs = 120
  let gamepadExitTriggered = false
  let gamepadExitFinished = false
  const triggerGamepadExit = async (source: 'native' | 'renderer-wgi') => {
    if (gamepadExitTriggered || gamepadExitFinished) return
    // Confere a configuração do momento: se o atalho foi desativado ou trocado
    // com o jogo aberto, não encerra com a combinação antiga.
    const current = await resolveCurrentGamepadExitCombo()
    if (current.join(',') !== effectiveGamepadExitCombo.join(',')) {
      logInfo(
        `[GamepadExit] Atalho antigo ignorado: configuração mudou para ${current.length >= 2 ? formatGamepadExitCombo(current) : 'desativado'} com o jogo aberto`,
        LogPrefix.Backend
      )
      refreshGamepadExitWatcher(current)
      return
    }
    if (gamepadExitTriggered || gamepadExitFinished) return
    gamepadExitTriggered = true
    registerActiveGamepadExitTrigger(null)
    sendFrontendMessage('gamepad-exit-watch-active', null)
    logInfo(
      `[GamepadExit] Atalho ${formatGamepadExitCombo(effectiveGamepadExitCombo)} acionado via ${source} — encerrando ${title} (${appName})`,
      LogPrefix.Backend
    )
    await game.stop().catch((err) => {
      logError(
        ['[GamepadExit] Falha ao encerrar jogo via stop():', err],
        LogPrefix.Backend
      )
    })
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
    }
  }

  let disabledBgThrottling = false
  let gamepadExitWatcher: ReturnType<typeof startGamepadExitWatcher> | null =
    null
  let gamepadExitWatcherKey = ''
  // (Re)liga ou desliga o monitor conforme a combinação atual. Sem combinação
  // (desativado), para o monitor nativo e o do renderer (WGI).
  const refreshGamepadExitWatcher = (combo: string[]) => {
    if (gamepadExitFinished || gamepadExitTriggered) return
    const key = combo.length >= 2 ? combo.join(',') : ''
    if (key === gamepadExitWatcherKey && (gamepadExitWatcher || !key)) return
    gamepadExitWatcher?.stop()
    gamepadExitWatcher = null
    gamepadExitWatcherKey = key
    effectiveGamepadExitCombo = combo
    if (!key) {
      registerActiveGamepadExitTrigger(null)
      sendFrontendMessage('gamepad-exit-watch-active', null)
      logInfo(
        `[GamepadExit] Atalho desativado com ${title} aberto; monitor parado`,
        LogPrefix.Backend
      )
      return
    }
    registerActiveGamepadExitTrigger(() => triggerGamepadExit('renderer-wgi'))
    if (!disabledBgThrottling && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.webContents.setBackgroundThrottling(false)
        disabledBgThrottling = true
      } catch {
        /* ignora se indisponível */
      }
    }
    sendFrontendMessage('gamepad-exit-watch-active', {
      appName,
      title,
      buttons: combo,
      holdMs: gamepadHoldMs
    })
    gamepadExitWatcher = startGamepadExitWatcher(
      combo,
      () => triggerGamepadExit('native'),
      { holdMs: gamepadHoldMs, gameLabel: title }
    )
  }
  if (effectiveGamepadExitCombo.length >= 2) {
    refreshGamepadExitWatcher(effectiveGamepadExitCombo)
  }
  // Acompanha mudanças feitas com o jogo aberto (leitura em memória, barata).
  let gamepadExitCheckBusy = false
  const gamepadExitSettingsTimer = setInterval(() => {
    if (gamepadExitCheckBusy || gamepadExitFinished) return
    gamepadExitCheckBusy = true
    void resolveCurrentGamepadExitCombo()
      .then((combo) => refreshGamepadExitWatcher(combo))
      .catch(() => undefined)
      .finally(() => {
        gamepadExitCheckBusy = false
      })
  }, 1500)

  let launchResult: boolean
  try {
    const command = game.launch(
      logWriter,
      launchArguments,
      args,
      skipVersionCheck
    )

    if (runner === 'gog') {
      gogPresence.setCurrentGame(appName)
      await gogPresence.setPresence()
    }

    launchResult = await command.catch(async (exception) => {
      logError(exception, LogPrefix.Backend)
      await logWriter.logError([
        `An exception occurred when launching the game:`
      ])
      await logWriter.logError(exception)

      return false
    })
  } finally {
    gamepadExitFinished = true
    clearInterval(gamepadExitSettingsTimer)
    // Atribuído dentro de closure; o TS estreita para `null` aqui sem o cast.
    ;(
      gamepadExitWatcher as ReturnType<typeof startGamepadExitWatcher> | null
    )?.stop()
    gamepadExitWatcher = null
    if (gamepadExitWatcherKey || disabledBgThrottling) {
      registerActiveGamepadExitTrigger(null)
      sendFrontendMessage('gamepad-exit-watch-active', null)
      if (disabledBgThrottling && mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.webContents.setBackgroundThrottling(true)
        } catch {
          /* ignora se janela já fechou */
        }
      }
    }
  }

  try {
    const latestGameSettings = await game
      .getSettings()
      .catch(() => gameSettings)
    await stopBeforeLaunchScript(gameInfo, latestGameSettings, logWriter)
  } catch (error) {
    logError(
      ['Error stopping before launch script/software:', error],
      LogPrefix.Backend
    )
    await logWriter.logError([
      'Error stopping before launch script/software:',
      error
    ])
  }

  if (launchResult !== false) {
    try {
      await runAfterLaunchScript(gameInfo, gameSettings, logWriter)
    } catch (error) {
      logError(
        ['Error running after launch script/software:', error],
        LogPrefix.Backend
      )
      await logWriter.logError([
        'Error running after launch script/software:',
        error
      ])
    }
  }
  await logWriter.close()

  if (runner === 'gog') {
    gogPresence.setCurrentGame('')
    await gogPresence.setPresence()
  }
  // Stop display sleep blocker
  if (powerDisplayId !== null) {
    logInfo('Stopping Display Power Saver Blocker', LogPrefix.Backend)
    powerSaveBlocker.stop(powerDisplayId)
    powerDisplayId = null
  }

  // Update playtime and last played date
  const finishedPlayingDate = new Date()
  // Playtime of this session in minutes
  const sessionPlaytime =
    (finishedPlayingDate.getTime() - startPlayingDate.getTime()) / 1000 / 60
  const totalPlaytime =
    sessionPlaytime + tsStore.get(`${appName}.totalPlayed`, 0)
  const currentTsEntry = (tsStore.get_nodefault(appName as any) ||
    {}) as Record<string, unknown>
  tsStore.set(
    appName as any,
    {
      ...currentTsEntry,
      lastPlayed: finishedPlayingDate.toISOString(),
      totalPlayed: Math.floor(totalPlaytime)
    } as any
  )

  const { disablePlaytimeSync } = GlobalConfig.get().getSettings()
  if (runner === 'gog') {
    if (!disablePlaytimeSync) {
      await libraryManagerMap['gog']
        .getGame(appName)
        .updateGOGPlaytime(startPlayingDate, finishedPlayingDate)
    } else {
      logWarning(
        'Posting playtime session to server skipped - playtime sync disabled',
        { prefix: LogPrefix.Backend }
      )
    }
  }
  await addRecentGame(gameInfo)

  if (autoSyncSaves && isOnline()) {
    sendGameStatusUpdate({
      appName,
      runner,
      status: 'done'
    })

    sendGameStatusUpdate({
      appName,
      runner,
      status: 'syncing-saves'
    })

    logInfo(`Uploading saves for ${title}`, LogPrefix.Backend)
    try {
      await game.syncSaves('--skip-download', savesPath, gogSaves)
      logInfo(`Saves uploaded for ${title}`, LogPrefix.Backend)
    } catch (error) {
      logError(
        `Error uploading saves for ${title}. Error: ${error}`,
        LogPrefix.Backend
      )
    }
  }

  sendGameStatusUpdate({
    appName,
    runner,
    status: 'done'
  })

  // Exit if we've been launched without UI
  if (isCLINoGui) {
    app.exit()
  }

  return { status: launchResult ? 'done' : 'error' }
}

function filterGameSettingsForLog(
  originalSettings: GameSettings,
  notNative: boolean
): PartialDeep<GameSettings> {
  const gameSettings: PartialDeep<GameSettings> =
    structuredClone(originalSettings)

  // this is irrelevant for support
  delete gameSettings.enableQuickSavesMenu
  // if this is visible, it means verboseLogs is true, no need to print it
  delete gameSettings.verboseLogs

  // remove gamescope settings if it's disabled
  if (gameSettings.gamescope) {
    if (!gameSettings.gamescope.enableLimiter) {
      delete gameSettings.gamescope.fpsLimiter
      delete gameSettings.gamescope.fpsLimiterNoFocus
    }
    if (!gameSettings.gamescope.enableUpscaling) {
      delete gameSettings.gamescope.upscaleMethod
      delete gameSettings.gamescope.upscaleHeight
      delete gameSettings.gamescope.upscaleWidth
      delete gameSettings.gamescope.gameHeight
      delete gameSettings.gamescope.gameWidth
      delete gameSettings.gamescope.windowType
    }
  }

  // remove settings that are not used on Linux
  if (isLinux) {
    delete gameSettings.enableMsync
    delete gameSettings.wineCrossoverBottle
    delete gameSettings.advertiseAvxForRosetta

    if (notNative) {
      const wineVersion = gameSettings.wineVersion
      if (wineVersion) {
        if (wineVersion.type === 'proton') {
          delete gameSettings.autoInstallDxvk
          delete gameSettings.autoInstallVkd3d
        } else {
          delete gameSettings.useSteamRuntime
        }
      }

      if (isSteamDeck) {
        delete gameSettings.autoInstallDxvkNvapi
      }
    } else {
      // remove settings that are not used on native Linux games
      delete gameSettings.wineVersion
      delete gameSettings.winePrefix
      delete gameSettings.autoInstallDxvk
      delete gameSettings.autoInstallDxvkNvapi
      delete gameSettings.autoInstallVkd3d
      delete gameSettings.enableFsync
      delete gameSettings.enableEsync
      delete gameSettings.enableFSR
      delete gameSettings.enableWineWayland
      delete gameSettings.enableHDR
      delete gameSettings.enableWoW64
      delete gameSettings.showFps
      delete gameSettings.enableDXVKFpsLimit
      delete gameSettings.eacRuntime
      delete gameSettings.battlEyeRuntime
      delete gameSettings.useGameMode
    }
  }

  // remove settings that are not used on Mac
  if (isMac) {
    delete gameSettings.useGameMode
    delete gameSettings.gamescope
    delete gameSettings.nvidiaPrime
    delete gameSettings.battlEyeRuntime
    delete gameSettings.eacRuntime
    delete gameSettings.enableFSR
    delete gameSettings.enableWineWayland
    delete gameSettings.enableHDR
    delete gameSettings.enableWoW64
    delete gameSettings.showMangohud
    delete gameSettings.disableUMU
    delete gameSettings.useSteamRuntime
    delete gameSettings.enableFsync

    if (notNative) {
      const wineType = gameSettings.wineVersion
      delete gameSettings.preferSystemLibs
      delete gameSettings.autoInstallVkd3d
      delete gameSettings.autoInstallDxvkNvapi
      if (wineType) {
        if (wineType.type === 'wine') {
          delete gameSettings.wineCrossoverBottle
          delete gameSettings.advertiseAvxForRosetta
          if (wineType.name?.includes('DXMT')) {
            delete gameSettings.autoInstallDxvk
          }
        }

        if (wineType.type === 'toolkit') {
          delete gameSettings.autoInstallDxvk
          delete gameSettings.wineCrossoverBottle
        }

        if (wineType.type === 'crossover') {
          delete gameSettings.autoInstallDxvk
          delete gameSettings.winePrefix
        }
      }
    } else {
      // remove settings that are not used on native Mac games
      delete gameSettings.enableDXVKFpsLimit
      delete gameSettings.wineVersion
      delete gameSettings.winePrefix
      delete gameSettings.wineCrossoverBottle
      delete gameSettings.advertiseAvxForRosetta
      delete gameSettings.autoInstallDxvk
      delete gameSettings.autoInstallDxvkNvapi
      delete gameSettings.autoInstallVkd3d
    }
  }

  // remove settings that are not used on Windows
  if (isWindows) {
    delete gameSettings.enableMsync
    delete gameSettings.enableFSR
    delete gameSettings.enableEsync
    delete gameSettings.enableFsync
    delete gameSettings.enableWineWayland
    delete gameSettings.enableHDR
    delete gameSettings.enableWoW64
    delete gameSettings.enableDXVKFpsLimit
    delete gameSettings.DXVKFpsCap
    delete gameSettings.autoInstallDxvk
    delete gameSettings.autoInstallDxvkNvapi
    delete gameSettings.autoInstallVkd3d
    delete gameSettings.gamescope
    delete gameSettings.useGameMode
    delete gameSettings.showMangohud
    delete gameSettings.showFps
    delete gameSettings.preferSystemLibs
    delete gameSettings.wineCrossoverBottle
    delete gameSettings.winePrefix
    delete gameSettings.wineVersion
    delete gameSettings.battlEyeRuntime
    delete gameSettings.eacRuntime
    delete gameSettings.nvidiaPrime
    delete gameSettings.disableUMU
    delete gameSettings.advertiseAvxForRosetta
    delete gameSettings.useSteamRuntime
  }

  return gameSettings
}

async function prepareLaunch(
  gameSettings: GameSettings,
  logWriter: LogWriter,
  gameInfo: GameInfo,
  isNative: boolean
): Promise<LaunchPreperationResult> {
  const globalSettings = GlobalConfig.get().getSettings()

  let offlineMode = gameSettings.offlineMode || !isOnline()

  if (!offlineMode && gameInfo.runner === 'legendary') {
    offlineMode = await isEpicServiceOffline()
  }

  // Check if the game needs an internet connection
  if (!gameInfo.canRunOffline && offlineMode) {
    logWriter.logWarning(
      'Offline Mode is on but the game does not allow offline mode explicitly.'
    )
  }

  // Update Discord RPC if enabled
  let rpcClient = undefined
  if (globalSettings.discordRPC) {
    rpcClient = constructAndUpdateRPC(gameInfo)
  }

  await logWriter.logInfo([
    'Launching',
    `"${gameInfo.title}" (${gameInfo.runner})`
  ])
  const native = libraryManagerMap[gameInfo.runner]
    .getGame(gameInfo.app_name)
    .isNative()
  await logWriter.logInfo(['Native?', native])

  const isThirdPartyManagedApp = gameInfo && !!gameInfo.thirdPartyManagedApp

  if (isThirdPartyManagedApp) {
    if (!isWindows) {
      let prefixOrBottleFolder: string | null = gameSettings.winePrefix
      if (isMac && gameSettings.wineVersion.type === 'crossover') {
        prefixOrBottleFolder = await getCrossoverBottleFolder(gameSettings)
      }
      if (prefixOrBottleFolder)
        await logWriter.logInfo(['Installed in:', prefixOrBottleFolder])
    }

    await logWriter.logInfo([
      'Managed by a third-party app:',
      gameInfo.thirdPartyManagedApp,
      '\n\n'
    ])
  } else {
    const installPath =
      gameInfo.runner === 'sideload'
        ? gameInfo.folder_name
        : gameInfo.install.install_path

    await logWriter.logInfo(['Installed in:', installPath, '\n\n'])
  }

  await logWriter.logInfo([
    'System Info:',
    getSystemInfo()
      .then(formatSystemInfo)
      .then((s) => `\n${s}\n\n`)
  ])

  await logWriter.logInfo([
    'Game Settings:',
    filterGameSettingsForLog(gameSettings, !native),
    '\n',
    `Stored at: ${join(gamesConfigPath, gameInfo.app_name + '.json')}`,
    '\n\n'
  ])

  const acInfoPromise = gameAnticheatInfo(gameInfo.namespace)
  logWriter.logInfo(
    acInfoPromise.then((info) =>
      info?.status ? `Anticheat Status: ${info.status}` : ''
    )
  )
  logWriter.logInfo([
    acInfoPromise.then((info) =>
      info?.anticheats ? `Anticheats: ${info.anticheats}\n\n` : ''
    )
  ])

  // If we're not on Linux, we can return here
  if (!isLinux) {
    return { success: true, rpcClient, offlineMode }
  }

  // Figure out where MangoHud/GameMode/Gamescope are located, if they're enabled
  let mangoHudCommand: string[] = []
  let gameModeBin: string | null = null
  const gameScopeCommand: string[] = []
  if (gameSettings.showMangohud && !isSteamDeckGameMode) {
    const mangoHudBin = await searchForExecutableOnPath('mangohud')
    if (!mangoHudBin) {
      let reason =
        'Mangohud is enabled, but `mangohud` executable could not be found on $PATH'
      if (isFlatpak) {
        reason = `${reason}. Make sure to install Mangohud's flatpak package with runtime ${flatpakRuntimeVersion} and restart Heroic.`
      }
      return {
        success: false,
        failureReason: reason
      }
    }

    mangoHudCommand = [mangoHudBin, '--dlsym']
  }

  if (gameSettings.useGameMode) {
    gameModeBin = await searchForExecutableOnPath('gamemoderun')
    if (!gameModeBin) {
      return {
        success: false,
        failureReason:
          'GameMode is enabled, but `gamemoderun` executable could not be found on $PATH'
      }
    }
  }

  if (
    (gameSettings.gamescope?.enableLimiter ||
      gameSettings.gamescope?.enableUpscaling) &&
    !isSteamDeckGameMode
  ) {
    const gameScopeBin = await searchForExecutableOnPath('gamescope')
    if (!gameScopeBin) {
      let warningMessage =
        'Gamescope is enabled, but `gamescope` executable could not be found on $PATH'
      if (isFlatpak) {
        warningMessage = `${warningMessage}. Make sure to install Gamescope's flatpak package with runtime ${flatpakRuntimeVersion}`
      }

      logWarning(warningMessage)
    } else {
      // Gamescope does not provide a version option and they changed
      // cli options on version 3.12. So we do what lutris does.
      let oldVersion = true // < 3.12
      const { stderr } = spawnSync(gameScopeBin, ['--help'], {
        encoding: 'utf-8'
      })
      if (stderr && stderr.includes('-F, --filter')) {
        oldVersion = false
      }

      gameScopeCommand.push(gameScopeBin)

      if (gameSettings.gamescope.enableUpscaling) {
        // game res
        if (gameSettings.gamescope.gameWidth) {
          gameScopeCommand.push('-w', gameSettings.gamescope.gameWidth)
        }
        if (gameSettings.gamescope.gameHeight) {
          gameScopeCommand.push('-h', gameSettings.gamescope.gameHeight)
        }

        // gamescope res
        if (gameSettings.gamescope.upscaleWidth) {
          gameScopeCommand.push('-W', gameSettings.gamescope.upscaleWidth)
        }
        if (gameSettings.gamescope.upscaleHeight) {
          gameScopeCommand.push('-H', gameSettings.gamescope.upscaleHeight)
        }

        // upscale method
        if (gameSettings.gamescope.upscaleMethod === 'fsr') {
          if (oldVersion) gameScopeCommand.push('-U')
          else gameScopeCommand.push('-F', 'fsr')
        }
        if (gameSettings.gamescope.upscaleMethod === 'nis') {
          if (oldVersion) gameScopeCommand.push('-Y')
          else gameScopeCommand.push('-F', 'nis')
        }
        if (gameSettings.gamescope.upscaleMethod === 'integer') {
          if (oldVersion) gameScopeCommand.push('-i')
          else gameScopeCommand.push('-S', 'integer')
        }
        // didn't find stretch in old version
        if (gameSettings.gamescope.upscaleMethod === 'stretch' && !oldVersion) {
          gameScopeCommand.push('-S', 'stretch')
        }

        // window type
        if (gameSettings.gamescope.windowType === 'fullscreen') {
          gameScopeCommand.push('-f')
        }
        if (gameSettings.gamescope.windowType === 'borderless') {
          gameScopeCommand.push('-b')
        }
      }

      if (gameSettings.gamescope.enableLimiter) {
        if (gameSettings.gamescope.fpsLimiter) {
          gameScopeCommand.push('-r', gameSettings.gamescope.fpsLimiter)
        }
        if (gameSettings.gamescope.fpsLimiterNoFocus) {
          gameScopeCommand.push('-o', gameSettings.gamescope.fpsLimiterNoFocus)
        }
      }

      if (gameSettings.gamescope.enableForceGrabCursor) {
        gameScopeCommand.push('--force-grab-cursor')
      }

      if (gameSettings.showMangohud) {
        gameScopeCommand.push('--mangoapp')
      }

      gameScopeCommand.push(
        ...shlex.split(gameSettings.gamescope.additionalOptions ?? '')
      )

      // Note: needs to be the last option
      gameScopeCommand.push('--')
    }
  }

  if (
    (await isUmuSupported(gameSettings, false)) &&
    isOnline() &&
    !(await isInstalled('umu')) &&
    (await getUmuPath()) === defaultUmuPath
  ) {
    await download('umu')
  }

  // If the Steam Runtime is enabled, find a valid one
  let steamRuntime: string[] = []
  const shouldUseRuntime =
    gameSettings.useSteamRuntime &&
    (isNative ||
      (!(await isUmuSupported(gameSettings)) &&
        gameSettings.wineVersion.type === 'proton'))

  if (shouldUseRuntime) {
    // Determine which runtime to use based on toolmanifest.vdf which is shipped with proton
    let nonNativeRuntime: SteamRuntime['type'] = 'soldier'
    if (!isNative) {
      try {
        const parentPath = dirname(gameSettings.wineVersion.bin)
        const requiredAppId = VDF.parse(
          readFileSync(join(parentPath, 'toolmanifest.vdf'), 'utf-8')
        ).manifest?.require_tool_appid
        if (requiredAppId === 1628350) nonNativeRuntime = 'sniper'
      } catch (error) {
        logError(
          ['Failed to parse toolmanifest.vdf:', error],
          LogPrefix.Backend
        )
      }
    }

    const runtimeType = isNative ? 'scout' : nonNativeRuntime
    const { path, args } = await getSteamRuntime(runtimeType)
    if (!path) {
      return {
        success: false,
        failureReason:
          'Steam Runtime is enabled, but no runtimes could be found\n' +
          `Make sure Steam ${
            isNative
              ? 'is'
              : `and the SteamLinuxRuntime - ${
                  nonNativeRuntime === 'sniper' ? 'Sniper' : 'Soldier'
                } are`
          } installed`
      }
    }

    logInfo(`Using Steam ${runtimeType} Runtime`, LogPrefix.Backend)

    steamRuntime = [path, ...args]
  }

  return {
    success: true,
    rpcClient,
    mangoHudCommand,
    gameModeBin: gameModeBin ?? undefined,
    gameScopeCommand,
    steamRuntime,
    offlineMode
  }
}

// Use Crossover's verbose output to extract the path of the game's configured bottle
async function getCrossoverBottleFolder(gameSettings: GameSettings) {
  const command = runWineCommand({
    commandParts: [
      '--bottle',
      gameSettings.wineCrossoverBottle,
      '--verbose', // so it prints the WINEPREFIX env value
      'whoami' // using whoami because we have to call a command
    ],
    gameSettings,
    skipPrefixCheckIKnowWhatImDoing: true
  })

  return command
    .then((result) => {
      // match the `WINEPREFIX = .....` line to extract the bottle folder
      const match = result.stderr.match(/WINEPREFIX = "(.*)"\n/)
      if (match) return match[1]

      return null
    })
    .catch(() => {
      return null
    })
}

async function prepareWineLaunch(
  game: Game,
  logWriter: LogWriter
): Promise<{
  success: boolean
  failureReason?: string
  envVars?: Record<string, string>
}> {
  const gameInfo = game.getGameInfo()

  const gameSettings = await game.getSettings()

  if (!(await validWine(gameSettings.wineVersion))) {
    const defaultWine = GlobalConfig.get().getSettings().wineVersion
    // now check if the default wine is valid as well
    if (!(await validWine(defaultWine))) {
      return { success: false }
    }
  }

  // Verify that the CrossOver bottle exists
  if (isMac && gameSettings.wineVersion.type === 'crossover') {
    const bottleExists = existsSync(
      join(
        userHome,
        'Library/Application Support/CrossOver/Bottles',
        gameSettings.wineCrossoverBottle,
        'cxbottle.conf'
      )
    )
    if (!bottleExists) {
      showDialogBoxModalAuto({
        title: i18next.t(
          'box.error.cx-bottle-not-found.title',
          'CrossOver bottle not found'
        ),
        message: i18next.t(
          'box.error.cx-bottle-not-found.message',
          `The CrossOver bottle "{{bottle_name}}" does not exist, can't launch!`,
          { bottle_name: gameSettings.wineCrossoverBottle }
        ),
        type: 'ERROR'
      })
      return {
        success: false,
        failureReason: `CrossOver bottle "${gameSettings.wineCrossoverBottle}" does not exist`
      }
    }
  }

  logWriter.logInfo(
    Winetricks.listInstalled(game).then((installedPackages) => {
      const packagesString = installedPackages.join(', ')
      return `Winetricks packages: ${packagesString}\n\n`
    })
  )

  // We only want to log this for legendary on Linux
  // On windows, the overlay is installed globally
  // On mac, the overlay doesn't work
  if (gameInfo.runner === 'legendary' && isLinux) {
    const checkEOSOverlayStatusPromise = isEnabled(gameInfo.app_name)

    // The first time a game runs, the overlay is not enabled yet at this point
    void logWriter.logInfo(
      checkEOSOverlayStatusPromise.then(
        (enabled) => `EOS Overlay: ${enabled ? 'Enabled' : 'Not enabled'}`
      )
    )
  }

  if (gameSettings.offlineMode && !gameInfo.canRunOffline) {
    void logWriter.logWarning(
      "Warning: 'offlineMode' is turned on but the game does not support offline mode. Disable 'offlineMode' in the game's settings."
    )
  }

  await verifyWinePrefix(gameSettings)
  const experimentalFeatures =
    GlobalConfig.get().getSettings().experimentalFeatures

  let hasUpdated = false

  let prefixOrBottleFolder: string | null = gameSettings.winePrefix
  if (isMac && gameSettings.wineVersion.type === 'crossover') {
    prefixOrBottleFolder = await getCrossoverBottleFolder(gameSettings)
  }

  // we check this because if the Crossover's bottle is not configured
  // properly, this path will be null
  if (prefixOrBottleFolder) {
    const appsNamesPath = join(prefixOrBottleFolder, 'installed_games')
    if (!existsSync(appsNamesPath)) {
      mkdirSync(prefixOrBottleFolder, { recursive: true })
      writeFileSync(appsNamesPath, JSON.stringify([gameInfo.app_name]), 'utf-8')
      hasUpdated = true
    } else {
      const installedGames: string[] = JSON.parse(
        readFileSync(appsNamesPath, 'utf-8')
      )
      if (!installedGames.includes(gameInfo.app_name)) {
        installedGames.push(gameInfo.app_name)
        writeFileSync(appsNamesPath, JSON.stringify(installedGames), 'utf-8')
        hasUpdated = true
      }
    }
  }

  if (hasUpdated) {
    logInfo(
      ['Created/Updated Wineprefix at', gameSettings.winePrefix],
      LogPrefix.Backend
    )
    if (gameInfo.runner === 'gog') {
      await gogSetup(gameInfo.app_name)
      sendFrontendMessage('gameStatusUpdate', {
        appName: gameInfo.app_name,
        runner: 'gog',
        status: 'launching'
      })
    }
    if (gameInfo.runner === 'nile') {
      await nileSetup(gameInfo.app_name)
    }
    if (gameInfo.runner === 'legendary') {
      await legendarySetup(gameInfo.app_name, logWriter)
    }

    await installFixes(gameInfo.app_name, gameInfo.runner)
  }

  try {
    if (
      gameInfo.runner === 'gog' &&
      experimentalFeatures?.cometSupport !== false
    ) {
      const galaxyCommWinePath =
        'C:\\ProgramData\\GOG.com\\Galaxy\\redists\\GalaxyCommunication.exe'
      const communicationDest = await getWinePath({
        path: galaxyCommWinePath,
        gameSettings,
        variant: 'unix'
      })

      if (!existsSync(communicationDest)) {
        mkdirSync(dirname(communicationDest), { recursive: true })
        await copyFile(galaxyCommunicationExePath, communicationDest)
        await runWineCommand({
          commandParts: [
            'sc',
            'create',
            'GalaxyCommunication',
            `binpath=${galaxyCommWinePath}`
          ],
          gameSettings,
          protonVerb: 'runinprefix'
        })
      }
    }
  } catch (err) {
    logError([
      'Failed to install GalaxyCommunication dummy into the prefix:',
      err
    ])
  }

  // If DXVK/VKD3D installation is enabled, install it
  if (gameSettings.wineVersion.type === 'wine') {
    if (gameSettings.autoInstallDxvk) {
      await DXVK.installRemove(gameSettings, 'dxvk', 'backup')
    }
    if (isLinux && gameSettings.autoInstallDxvkNvapi) {
      await DXVK.installRemove(gameSettings, 'dxvk-nvapi', 'backup')
    }
    if (isLinux && gameSettings.autoInstallVkd3d) {
      await DXVK.installRemove(gameSettings, 'vkd3d', 'backup')
    }
  }

  if (
    gameSettings.eacRuntime &&
    isOnline() &&
    !(await isInstalled('eac_runtime'))
  ) {
    await download('eac_runtime')
  }

  if (
    gameSettings.battlEyeRuntime &&
    isOnline() &&
    !(await isInstalled('battleye_runtime'))
  ) {
    await download('battleye_runtime')
  }

  const envVars = setupWineEnvVars(gameSettings, gameInfo.folder_name)

  return { success: true, envVars: envVars }
}

export function readKnownFixes(appName: string, runner: Runner) {
  const fixPath = join(fixesPath, `${appName}-${storeMap[runner]}.json`)

  if (!existsSync(fixPath)) return null

  try {
    const fixesContent = JSON.parse(
      readFileSync(fixPath).toString()
    ) as KnowFixesInfo

    return fixesContent
  } catch (error) {
    // if we fail to download the json file, it can be malformed causing
    // JSON.parse to throw an exception
    logWarning(`Known fixes could not be applied, ignoring.\n${error}`)
    return null
  }
}

async function installFixes(appName: string, runner: Runner) {
  const knownFixes = readKnownFixes(appName, runner)

  if (!knownFixes) return

  if (knownFixes.winetricks) {
    sendGameStatusUpdate({
      appName,
      runner: runner,
      status: 'winetricks'
    })

    for (const winetricksPackage of knownFixes.winetricks) {
      await Winetricks.install(runner, appName, winetricksPackage)
    }
  }

  if (knownFixes.runInPrefix) {
    const gameInfo = getGame(appName, runner).getGameInfo()

    sendGameStatusUpdate({
      appName,
      runner: runner,
      status: 'redist',
      context: 'FIXES'
    })

    for (const filePath of knownFixes.runInPrefix) {
      const fullPath = join(gameInfo.install.install_path!, filePath)
      await runWineCommandOnGame(runner, appName, {
        commandParts: [fullPath],
        wait: true,
        protonVerb: 'run'
      })
    }
  }
}

function getKnownFixesEnvVariables(appName: string, runner: Runner) {
  const knownFixes = readKnownFixes(appName, runner)

  return knownFixes?.envVariables || {}
}

/**
 * Maps general settings to environment variables
 * @param gameSettings The GameSettings to get the environment variables for
 * @returns A big string of environment variables, structured key=value
 */
function setupEnvVars(gameSettings: GameSettings, installPath?: string) {
  const ret: Record<string, string> = {}
  if (gameSettings.nvidiaPrime) {
    ret.DRI_PRIME = '1'
    ret.__NV_PRIME_RENDER_OFFLOAD = '1'
    ret.__GLX_VENDOR_LIBRARY_NAME = 'nvidia'
  }

  if (isMac && gameSettings.showFps) {
    ret.MTL_HUD_ENABLED = '1'
  }

  if (isLinux && installPath) {
    // Used by steam runtime to mount the game directory to the container
    ret.STEAM_COMPAT_INSTALL_PATH = installPath
  }

  if (gameSettings.enviromentOptions) {
    gameSettings.enviromentOptions.forEach((envEntry: EnviromentVariable) => {
      ret[envEntry.key] = removeQuoteIfNecessary(envEntry.value)
    })
  }

  // setup LD_PRELOAD if not defined
  // fixes the std::log_error for Fall Guys
  // thanks to https://github.com/Diyou
  if (!process.env.LD_PRELOAD && !ret.LD_PRELOAD) {
    ret.LD_PRELOAD = ''
  }

  return ret
}

/**
 * Maps launcher info to environment variables for consumption by wrappers
 * @param wrapperEnv The info to be added into the environment variables
 * @returns Environment variables
 */
function setupWrapperEnvVars(wrapperEnv: WrapperEnv) {
  const ret: Record<string, string> = {}

  ret.HEROIC_APP_NAME = wrapperEnv.appName
  ret.HEROIC_APP_RUNNER = wrapperEnv.appRunner
  ret.GAMEID = 'umu-0'

  switch (wrapperEnv.appRunner) {
    case 'gog':
      ret.HEROIC_APP_SOURCE = 'gog'
      ret.STORE = 'gog'
      break
    case 'legendary':
      ret.HEROIC_APP_SOURCE = 'epic'
      ret.STORE = 'egs'
      break
    case 'nile':
      ret.HEROIC_APP_SOURCE = 'amazon'
      ret.STORE = 'amazon'
      break
    case 'sideload':
      ret.HEROIC_APP_SOURCE = 'sideload'
      break
    case 'zoom':
      ret.HEROIC_APP_SOURCE = 'zoom'
      ret.STORE = 'zoomplatform'
      break
    case 'steam':
      ret.HEROIC_APP_SOURCE = 'steam'
      ret.STORE = 'steam'
      break
  }

  return ret
}

/**
 * Maps Wine-related settings to environment variables
 * @param gameSettings The GameSettings to get the environment variables for
 * @param gameId If Proton and the Steam Runtime are used, the SteamGameId variable will be set to `heroic-gameId` if it's unset
 * @returns A Record that can be passed to execAsync/spawn
 */
function setupWineEnvVars(gameSettings: GameSettings, gameId = '0') {
  const { wineVersion, winePrefix, wineCrossoverBottle } = gameSettings

  const ret: Record<string, string> = {}

  // Add WINEPREFIX / STEAM_COMPAT_DATA_PATH / CX_BOTTLE
  const steamInstallPath = join(flatpakHome, '.steam', 'steam')
  switch (wineVersion.type) {
    case 'wine': {
      ret.WINEPREFIX = winePrefix

      // Disable Winemenubuilder to not mess with file associations
      const wmbDisableString = 'winemenubuilder.exe=d'
      // If the user already set WINEDLLOVERRIDES, append to the end
      const dllOverridesVar = gameSettings.enviromentOptions.find(
        ({ key }) => key.toLowerCase() === 'winedlloverrides'
      )
      if (dllOverridesVar) {
        ret[dllOverridesVar.key] =
          dllOverridesVar.value + ';' + wmbDisableString
      } else {
        ret.WINEDLLOVERRIDES = wmbDisableString
      }

      break
    }
    case 'proton':
      ret.STEAM_COMPAT_CLIENT_INSTALL_PATH = steamInstallPath
      ret.WINEPREFIX = winePrefix
      ret.STEAM_COMPAT_DATA_PATH = winePrefix
      ret.PROTONPATH = dirname(gameSettings.wineVersion.bin)
      break
    case 'crossover':
      ret.CX_BOTTLE = wineCrossoverBottle
      break
    case 'toolkit':
      ret.WINEPREFIX = winePrefix
      break
  }

  if (gameSettings.showFps) {
    if (isMac) ret.MTL_HUD_ENABLED = '1'
    else ret.DXVK_HUD = 'fps'
  }
  if (gameSettings.enableDXVKFpsLimit) {
    ret.DXVK_FRAME_RATE = gameSettings.DXVKFpsCap
  }
  if (gameSettings.enableFSR) {
    ret.WINE_FULLSCREEN_FSR = '1'
    ret.WINE_FULLSCREEN_FSR_STRENGTH =
      gameSettings.maxSharpness?.toString() || '2'
  } else {
    ret.WINE_FULLSCREEN_FSR = '0'
  }
  if (gameSettings.enableEsync && wineVersion.type !== 'proton') {
    ret.WINEESYNC = '1'
  }
  if (!gameSettings.enableEsync && wineVersion.type === 'proton') {
    ret.PROTON_NO_ESYNC = '1'
  }
  if (
    isMac &&
    (gameSettings.enableMsync || wineVersion.name.endsWith('-DXMT'))
  ) {
    ret.WINEMSYNC = '1'
    // This is to solve a problem with d3dmetal
    if (wineVersion.type === 'toolkit') {
      ret.WINEESYNC = '1'
    }
  }
  if (isLinux && gameSettings.enableFsync && wineVersion.type !== 'proton') {
    ret.WINEFSYNC = '1'
  }
  if (isLinux && !gameSettings.enableFsync && wineVersion.type === 'proton') {
    ret.PROTON_NO_FSYNC = '1'
  }
  if (isLinux && gameSettings.enableWineWayland) {
    if (wineVersion.type === 'proton') {
      ret.PROTON_ENABLE_WAYLAND = '1'
      if (gameSettings.enableHDR) {
        ret.PROTON_ENABLE_HDR = '1'
      }
    } else {
      ret.DISPLAY = ''
      if (gameSettings.enableHDR) {
        ret.DXVK_HDR = '1'
      }
    }
  }
  if (isLinux && gameSettings.enableWoW64) {
    if (wineVersion.type === 'proton') {
      ret.PROTON_USE_WOW64 = '1'
    } else {
      ret.WINEARCH = 'wow64'
    }
  }
  if (wineVersion.type === 'proton') {
    if (gameSettings.autoInstallDxvkNvapi) {
      ret.PROTON_ENABLE_NVAPI = '1'
      ret.DXVK_NVAPI_ALLOW_OTHER_DRIVERS = '1'
    }
    // proton 9 enabled NVAPI by default
    else {
      ret.PROTON_DISABLE_NVAPI = '1'
    }
  }
  if (
    isLinux &&
    gameSettings.autoInstallDxvkNvapi &&
    wineVersion.type === 'wine'
  ) {
    ret.DXVK_ENABLE_NVAPI = '1'
    ret.DXVK_NVAPI_ALLOW_OTHER_DRIVERS = '1'
  }
  if (isLinux && gameSettings.eacRuntime) {
    ret.PROTON_EAC_RUNTIME = join(runtimePath, 'eac_runtime')
  }
  if (isLinux && gameSettings.battlEyeRuntime) {
    ret.PROTON_BATTLEYE_RUNTIME = join(runtimePath, 'battleye_runtime')
  }
  if (wineVersion.type === 'proton') {
    // If we don't set this, GE-Proton tries to guess the AppID from the prefix path, which doesn't work in our case
    ret.STEAM_COMPAT_APP_ID = process.env.STEAM_COMPAT_APP_ID || '0'
    ret.SteamAppId = process.env.SteamAppId || ret.STEAM_COMPAT_APP_ID
    // This sets the name of the log file given when setting PROTON_LOG=1
    ret.SteamGameId = process.env.SteamGameId || `heroic-${gameId}`
    ret.PROTON_LOG_DIR = flatpakHome
    // add back default wine/dxvk debug logging
    if (gameSettings?.verboseLogs) {
      if (
        !gameSettings?.enviromentOptions.find((env) => env.key === 'WINEDEBUG')
      )
        ret.WINEDEBUG = '+fixme'
      if (
        !gameSettings?.enviromentOptions.find(
          (env) => env.key === 'DXVK_LOG_LEVEL'
        )
      )
        ret.DXVK_LOG_LEVEL = 'info'
      if (
        !gameSettings?.enviromentOptions.find(
          (env) => env.key === 'VKD3D_DEBUG'
        )
      )
        ret.VKD3D_DEBUG = 'fixme'
    }
  }
  if (!gameSettings.preferSystemLibs && wineVersion.type === 'wine') {
    // https://github.com/ValveSoftware/Proton/blob/4221d9ef07cc38209ff93dbbbca9473581a38255/proton#L1091-L1093
    if (!process.env.ORIG_LD_LIBRARY_PATH) {
      ret.ORIG_LD_LIBRARY_PATH = process.env.LD_LIBRARY_PATH ?? ''
    }

    const { lib32, lib } = wineVersion
    if (lib32 && lib) {
      // append wine libs at the beginning
      ret.LD_LIBRARY_PATH = [lib, lib32, process.env.LD_LIBRARY_PATH]
        .filter(Boolean)
        .join(':')

      // https://github.com/ValveSoftware/Proton/blob/4221d9ef07cc38209ff93dbbbca9473581a38255/proton#L1099
      // NOTE: Proton does not make sure that these folders exist first, I believe we should :^)
      const gstp_path_lib64 = join(lib, 'gstreamer-1.0')
      const gstp_path_lib32 = join(lib32, 'gstreamer-1.0')
      if (existsSync(gstp_path_lib64) && existsSync(gstp_path_lib32)) {
        ret.GST_PLUGIN_SYSTEM_PATH_1_0 = gstp_path_lib64 + ':' + gstp_path_lib32
      }

      // https://github.com/ValveSoftware/Proton/blob/4221d9ef07cc38209ff93dbbbca9473581a38255/proton#L1097
      const winedll_path_lib64 = join(lib, 'wine')
      const winedll_path_lib32 = join(lib32, 'wine')
      if (existsSync(winedll_path_lib64) && existsSync(winedll_path_lib32)) {
        ret.WINEDLLPATH = winedll_path_lib64 + ':' + winedll_path_lib32
      }
    } else {
      logError(
        [
          `Couldn't find all library folders of ${wineVersion.name}!`,
          `Missing ${lib32} and/or ${lib}!`,
          `Falling back to system libraries!`
        ].join('\n')
      )
    }
  }
  if (
    gameSettings.advertiseAvxForRosetta &&
    isMac &&
    wineVersion.type === 'toolkit'
  ) {
    ret.ROSETTA_ADVERTISE_AVX = '1'
  }
  // Workaround for Steam Input virtual gamepad not working for games launched through HGL from Steam
  // using deprecated WineGE/ProtonGE releases (<= 8.x) following SDL behavior change on version >= 2.30
  // (included with flatpak Freedesktop runtime 24.08 or newer)
  // https://github.com/Heroic-Games-Launcher/HeroicGamesLauncher/issues/4708
  // https://github.com/libsdl-org/SDL/issues/14410
  // https://gitlab.com/freedesktop-sdk/freedesktop-sdk/-/issues/1818
  if (
    isLinux &&
    /(GE|Wine|Proton)-(Proton[7-8]|[4-7].*-GE|GE-4.[0-9]*)/.test(
      wineVersion.name
    )
  ) {
    ret.SteamVirtualGamepadInfo = ''
    logWarning(
      `Deprecated Wine-GE/Proton-GE release (<= 8.x) detected. Applying workaround for Steam Input virtual gamepad detection.`
    )
  }
  return ret
}

function setupWrappers(
  gameSettings: GameSettings,
  mangoHudCommand?: string[],
  gameModeBin?: string,
  gameScopeCommand?: string[],
  steamRuntime?: string[]
): Array<string> {
  const wrappers: string[] = []

  // let gamescope be first wrapper always
  if (gameScopeCommand) {
    wrappers.push(...gameScopeCommand)
  }

  if (gameSettings.wrapperOptions) {
    gameSettings.wrapperOptions.forEach((wrapperEntry: WrapperVariable) => {
      wrappers.push(wrapperEntry.exe)
      wrappers.push(...shlex.split(wrapperEntry.args ?? ''))
    })
  }
  if (mangoHudCommand && gameScopeCommand?.length === 0) {
    wrappers.push(...mangoHudCommand)
  }
  if (gameModeBin) {
    wrappers.push(gameModeBin)
  }
  if (steamRuntime) {
    wrappers.push(...steamRuntime)
  }
  return wrappers.filter((n) => n)
}

/**
 * Checks if the game's selected Wine version exists
 * @param wineVersion an object of type WineInstallation with binary path and name to check
 * @returns true if the wine version exists, false if it doesn't
 */
export async function validWine(
  wineVersion: WineInstallation
): Promise<boolean> {
  if (!wineVersion) {
    return false
  }

  logInfo(
    `Checking if wine version exists: ${wineVersion.name}`,
    LogPrefix.Backend
  )

  // verify if necessary binaries exist
  const { bin, wineserver, type } = wineVersion
  const necessary = type === 'wine' ? [bin, wineserver] : [bin]
  const haveAll = necessary.every((binary) => existsSync(binary as string))

  if (isMac && type === 'toolkit') {
    const isMacOSUpToDate = await isMacSonomaOrHigher()
    const isGPTKCompatible: boolean = isMacOSUpToDate && !isIntelMac
    if (!isGPTKCompatible) {
      return false
    }
  }

  // if wine version does not exist, use the default one
  if (!haveAll) {
    return false
  }

  return true
}

/**
 * Verifies that a Wineprefix exists by running 'wineboot --init'
 * @param gameSettings The settings of the game to verify the Wineprefix of
 * @returns stderr & stdout of 'wineboot --init'
 */
export async function verifyWinePrefix(
  settings: GameSettings
): Promise<{ res: ExecResult }> {
  const { winePrefix = sharedWinePrefix, wineVersion } = settings

  const isValidWine = await validWine(wineVersion)

  if (!isValidWine) {
    return { res: { stdout: '', stderr: '' } }
  }

  if (wineVersion.type === 'crossover') {
    return { res: { stdout: '', stderr: '' } }
  }

  if (!existsSync(winePrefix) && !(await isUmuSupported(settings))) {
    mkdirSync(winePrefix, { recursive: true })
  }

  // If the registry isn't available yet, things like DXVK installers might fail. So we have to wait on wineboot then
  const systemRegPath =
    wineVersion.type === 'proton'
      ? join(winePrefix, 'pfx', 'system.reg')
      : join(winePrefix, 'system.reg')
  const haveToWait = !existsSync(systemRegPath)

  const command = runWineCommand({
    commandParts: (await isUmuSupported(settings))
      ? ['createprefix']
      : ['wineboot', '--init'],
    wait: haveToWait,
    gameSettings: settings,
    protonVerb: 'run',
    skipPrefixCheckIKnowWhatImDoing: true
  })

  return command
    .then((result) => {
      return { res: result }
    })
    .catch((error) => {
      logError(['Unable to create Wineprefix: ', error], LogPrefix.Backend)
      throw error
    })
}

function launchCleanup(rpcClient?: RpcClient) {
  if (rpcClient) {
    rpcClient.destroy()
    logInfo('Stopped Discord Rich Presence', LogPrefix.Backend)
  }
}

async function runWineCommand({
  gameSettings,
  commandParts,
  wait,
  protonVerb = 'run',
  installFolderName,
  gameInstallPath,
  options,
  startFolder,
  skipPrefixCheckIKnowWhatImDoing = false,
  ignoreLogging = false
}: WineCommandArgs): Promise<{
  stderr: string
  stdout: string
  code?: number
}> {
  const settings = gameSettings
    ? gameSettings
    : GlobalConfig.get().getSettings()
  const { wineVersion, winePrefix } = settings

  if (!skipPrefixCheckIKnowWhatImDoing && wineVersion.type !== 'crossover') {
    let requiredPrefixFiles = [
      'dosdevices',
      'drive_c',
      'system.reg',
      'user.reg',
      'userdef.reg'
    ]
    if (wineVersion.type === 'proton') {
      requiredPrefixFiles = [
        'pfx.lock',
        'tracked_files',
        'version',
        'config_info',
        ...requiredPrefixFiles.map((path) => join('pfx', path))
      ]
    }
    requiredPrefixFiles = requiredPrefixFiles.map((path) =>
      join(winePrefix, path)
    )
    requiredPrefixFiles.push(winePrefix)

    if (!requiredPrefixFiles.every((path) => existsSync(path))) {
      logWarning(
        'Required prefix files are missing, running `verifyWinePrefix` to create prefix',
        LogPrefix.Backend
      )
      mkdirSync(winePrefix, { recursive: true })
      await verifyWinePrefix(settings)
    }
  }

  if (!(await validWine(wineVersion))) {
    return { stdout: '', stderr: 'Invalid wine' }
  }

  const env_vars: Record<string, string> = {
    ...process.env,
    ...options?.env,
    ...setupEnvVars(settings, gameInstallPath),
    ...setupWineEnvVars(settings, installFolderName),
    PROTON_VERB: protonVerb
  }

  if (ignoreLogging) {
    delete env_vars['PROTON_LOG']
  }

  const wineBin = wineVersion.bin.replaceAll("'", '')
  const umuSupported = await isUmuSupported(settings)
  const runnerBin = umuSupported ? await getUmuPath() : wineBin

  if (wineVersion.type === 'proton' && !umuSupported) {
    commandParts.unshift(protonVerb)
  }

  logDebug(['Running Wine command:', commandParts.join(' ')], LogPrefix.Backend)

  return new Promise<{ stderr: string; stdout: string }>((res) => {
    const wrappers = options?.wrappers || []
    let bin = runnerBin

    if (wrappers.length) {
      bin = wrappers.shift()!
      commandParts.unshift(...wrappers, runnerBin)
    }

    const child = spawn(bin, commandParts, {
      env: env_vars,
      cwd: startFolder
    })
    child.stdout.setEncoding('utf-8')
    child.stderr.setEncoding('utf-8')

    if (options?.logWriters) {
      options.logWriters.forEach((writer) =>
        writer.writeString(
          `Wine Command: ${bin} ${commandParts.join(' ')}\n\nGame Log:\n`
        )
      )
    }

    const stdout = memoryLog()
    const stderr = memoryLog()

    child.stdout.on('data', (data: string) => {
      options?.logWriters?.forEach((writer) => writer.writeString(data))

      if (options?.onOutput) {
        options.onOutput(data, child)
      }

      stdout.push(data)
    })

    child.stderr.on('data', (data: string) => {
      options?.logWriters?.forEach((writer) => writer.writeString(data))

      if (options?.onOutput) {
        options.onOutput(data, child)
      }

      stderr.push(data)
    })

    child.on('close', async (code) => {
      const response = {
        stderr: stderr.join(''),
        stdout: stdout.join(''),
        code
      }

      if (wait && wineVersion.wineserver) {
        await new Promise<void>((res_wait) => {
          const wait_child = spawn(wineVersion.wineserver!, ['--wait'], {
            env: env_vars,
            cwd: startFolder
          })

          wait_child.on('close', () => {
            res_wait()
          })
        })
      }

      res(response)
    })

    child.on('error', (error) => {
      console.log(error)
    })
  })
}

interface RunnerProps {
  name: Runner
  logPrefix: LogPrefix
  bin: string
  dir?: string
}

const commandsRunning: Record<string, Promise<ExecResult>> = {}

let shouldUsePowerShell: boolean | null = null

function appNameFromCommandParts(commandParts: string[], runner: Runner) {
  let appNameIndex = -1
  let idx = -1

  switch (runner) {
    case 'gog':
      idx = commandParts.findIndex((value) => value === 'launch')
      if (idx > -1) {
        // for GOGdl, between `launch` and the app name there's another element
        appNameIndex = idx + 2
      } else {
        // for the `download`, `repair` and `update` command it's right after
        idx = commandParts.findIndex((value) =>
          ['download', 'repair', 'update'].includes(value)
        )
        if (idx > -1) {
          appNameIndex = idx + 1
        }
      }
      break
    case 'legendary':
      // for legendary, the appName comes right after the commands
      idx = commandParts.findIndex((value) =>
        ['launch', 'install', 'repair', 'update'].includes(value)
      )
      if (idx > -1) {
        appNameIndex = idx + 1
      }
      break
    case 'nile':
      // for nile, we pass the appName as the last command part
      idx = commandParts.findIndex((value) =>
        ['launch', 'install', 'update', 'verify'].includes(value)
      )
      if (idx > -1) {
        appNameIndex = commandParts.length - 1
      }
      break
  }

  return appNameIndex > -1 ? commandParts[appNameIndex] : ''
}

async function callRunner(
  commandParts: string[],
  runner: RunnerProps,
  options: CallRunnerOptions
): Promise<ExecResult> {
  const appName = appNameFromCommandParts(commandParts, runner.name)

  // Automatically add the relevant LogWriter for the runner
  options.logWriters ??= []
  options.logWriters.push(getRunnerLogWriter(runner.name))

  // Necessary to get rid of possible undefined or null entries, else
  // TypeError is triggered
  commandParts = commandParts.filter(Boolean)

  let bin = runner.bin
  let fullRunnerPath = runner.dir ? join(runner.dir, bin) : bin

  // macOS/Linux: `spawn`ing an executable in the current working directory
  // requires a "./"
  if (!isWindows && !isAbsolute(bin) && runner.dir) bin = './' + bin
  if (isWindows && !isAbsolute(bin) && runner.dir) bin = fullRunnerPath

  // On Windows: Sideload native games must use direct spawn to avoid
  // PowerShell -NoNewWindow breaking DirectX device allocation (D3DERR_INVALIDCALL)
  if (isWindows && runner.name === 'sideload') {
    options.directSpawn = true
  }

  // On Windows: Use PowerShell's `Start-Process` to wait for the process and
  // its children to exit, provided PowerShell is available
  if (shouldUsePowerShell === null)
    shouldUsePowerShell =
      isWindows && !!(await searchForExecutableOnPath('powershell'))

  if (shouldUsePowerShell && !options.directSpawn) {
    const argsAsString = commandParts
      .map((part) => part.replaceAll('\\', '\\\\'))
      .map((part) => `"\`"${part}\`""`)
      .join(',')
    commandParts = [
      '-NoProfile',
      'Start-Process',
      `"\`"${fullRunnerPath}\`""`,
      '-Wait',
      '-NoNewWindow'
    ]
    if (argsAsString) commandParts.push('-ArgumentList', argsAsString)

    bin = fullRunnerPath = 'powershell'
  }

  const safeCommand = getRunnerCallWithoutCredentials(
    [...commandParts],
    options?.env,
    fullRunnerPath
  )

  const prefix = `${options.logMessagePrefix ?? 'Running command'}:`
  logInfo([prefix, safeCommand], runner.logPrefix)

  if (options?.logWriters) {
    for (const writer of options.logWriters) {
      await writer.logInfo(
        [prefix, safeCommand, '\n\n'].filter(Boolean).join(' ')
      )
      if (appName) await writer.logInfo('Game Output:')
    }
  }

  // check if the same command is currently running
  // if so, return the same promise instead of running it again
  const key = [runner.name, commandParts].join(' ')
  const currentPromise = commandsRunning[key]

  if (key in commandsRunning) {
    return currentPromise
  }

  const abortId = options?.abortId || appName || Math.random().toString()
  const abortController = createAbortController(abortId)

  let promise = new Promise<ExecResult>((res, rej) => {
    let handledByElevationFallback = false
    const child = spawn(bin, commandParts, {
      cwd: options?.cwd || runner.dir,
      env: { ...process.env, ...options?.env },
      signal: abortController.signal
    })

    const stdout = memoryLog()
    const stderr = memoryLog()

    child.stdout.setEncoding('utf-8')
    child.stdout.on('data', (data: string) => {
      const stringToLog = options?.logSanitizer
        ? options.logSanitizer(data)
        : data

      options?.logWriters?.forEach((writer) => writer.writeString(stringToLog))

      if (options?.onOutput) {
        options.onOutput(data, child)
      }

      stdout.push(data.trim())
    })

    child.stderr.setEncoding('utf-8')
    child.stderr.on('data', (data: string) => {
      const stringToLog = options?.logSanitizer
        ? options.logSanitizer(data)
        : data

      options?.logWriters?.forEach((writer) => writer.writeString(stringToLog))

      if (options?.onOutput) {
        options.onOutput(data, child)
      }

      stderr.push(data.trim())
    })

    child.on('close', (code, signal) => {
      if (handledByElevationFallback) {
        return
      }

      errorHandler(
        `${stdout.join().concat(stderr.join())}`,
        appName,
        runner.name
      )

      if (signal && !child.killed) {
        rej(new Error(`Process terminated with signal ${signal}`))
      }

      res({
        stdout: stdout.join(),
        stderr: stderr.join('\n')
      })
    })

    child.on('error', (error) => {
      if (
        isWindows &&
        (error as NodeJS.ErrnoException)?.code === 'EACCES' &&
        bin.toLowerCase() !== 'powershell' &&
        bin.toLowerCase() !== 'powershell.exe'
      ) {
        handledByElevationFallback = true
        const targetCwd = options?.cwd || runner.dir || process.cwd()
        const escapedFilePath = fullRunnerPath.replace(/'/g, "''")
        const escapedCwd = targetCwd.replace(/'/g, "''")
        const psCommand = [
          `Start-Process`,
          `-FilePath '${escapedFilePath}'`,
          `-WorkingDirectory '${escapedCwd}'`,
          ...(commandParts.length > 0
            ? [
                `-ArgumentList @(${commandParts
                  .map((a) => `'${a.replace(/'/g, "''")}'`)
                  .join(',')})`
              ]
            : []),
          `-Wait`
        ].join(' ')

        logInfo(
          [
            `Executable requires elevation (EACCES), launching via Start-Process:`,
            fullRunnerPath
          ],
          runner.logPrefix
        )

        try {
          const elevatedChild = spawn(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-ExecutionPolicy',
              'Bypass',
              '-WindowStyle',
              'Hidden',
              '-Command',
              psCommand
            ],
            {
              cwd: targetCwd,
              env: { ...process.env, ...options?.env },
              signal: abortController.signal,
              windowsHide: true
            }
          )

          elevatedChild.on('close', (code, signal) => {
            if (signal && !elevatedChild.killed) {
              rej(new Error(`Process terminated with signal ${signal}`))
              return
            }

            res({
              stdout: stdout.join(),
              stderr: stderr.join('\n')
            })
          })

          elevatedChild.on('error', (elevatedError) => {
            rej(elevatedError)
          })
          return
        } catch (fallbackErr) {
          rej(
            fallbackErr instanceof Error
              ? fallbackErr
              : new Error(String(fallbackErr))
          )
          return
        }
      }

      rej(error)
    })
  })

  promise = promise
    .then(({ stdout, stderr }) => {
      return { stdout, stderr, fullCommand: safeCommand }
    })
    .catch((error) => {
      if (abortController.signal.aborted) {
        logInfo(['Abort command', `"${safeCommand}"`], runner.logPrefix)

        return {
          stdout: '',
          stderr: '',
          fullCommand: safeCommand,
          abort: true
        }
      }

      errorHandler(error, appName, runner.name)

      logError(
        ['Error running', 'command', `"${safeCommand}":`, error],
        runner.logPrefix
      )

      return { stdout: '', stderr: `${error}`, fullCommand: safeCommand, error }
    })
    .finally(() => {
      // remove from list when done
      delete commandsRunning[key]
      deleteAbortController(abortId)
    })

  // keep track of which commands are running
  commandsRunning[key] = promise

  return promise
}

/**
 * Generates a formatted, safe command that can be logged
 * @param command The runner command that's executed, e.g. install, list, etc.
 * Note that this will be modified, so pass a copy of your actual command parts
 * @param env Enviroment variables to use
 * @param wrappers Wrappers to use (gamemode, steam runtime, etc.)
 * @param runnerPath The full path to the runner executable
 * @returns
 */
function getRunnerCallWithoutCredentials(
  command: string[] | LegendaryCommand,
  env: Record<string, string> | NodeJS.ProcessEnv = {},
  runnerPath: string
): string {
  if (!Array.isArray(command))
    command = libraryManagerMap['legendary'].commandToArgsArray(command)

  const modifiedCommand = [...command]
  // Redact sensitive arguments (Authorization Code for Legendary, token for GOGDL)
  for (const sensitiveArg of ['--code', '--token']) {
    // PowerShell's argument formatting is quite different, instead of having
    // arguments as members of `command`, they're all in one specific member
    // (the one after "-ArgumentList")
    if (runnerPath === 'powershell') {
      const argumentListIndex = modifiedCommand.indexOf('-ArgumentList') + 1
      if (!argumentListIndex) continue
      modifiedCommand[argumentListIndex] = modifiedCommand[
        argumentListIndex
      ].replace(
        new RegExp(`"${sensitiveArg}","(.*?)"`),
        `"${sensitiveArg}","<redacted>"`
      )
    } else {
      const sensitiveArgIndex = modifiedCommand.indexOf(sensitiveArg)
      if (sensitiveArgIndex === -1) {
        continue
      }
      modifiedCommand[sensitiveArgIndex + 1] = '<redacted>'
    }
  }

  const formattedEnvVars: string[] = []
  for (const [key, value] of Object.entries(env)) {
    // Only add variables if they aren't already defined in our own env
    if (key in process.env) {
      if (value === process.env[key]) {
        continue
      }
    }
    formattedEnvVars.push(`${key}=${quoteIfNecessary(value ?? '')}`)
  }

  return [
    ...formattedEnvVars,
    quoteIfNecessary(runnerPath),
    ...modifiedCommand.map(quoteIfNecessary)
  ].join(' ')
}

/**
 * Converts Unix paths to Windows ones or vice versa
 * @param path The Windows/Unix path you have
 * @param game Required for runWineCommand
 * @param variant The path variant (Windows/Unix) that you'd like to get (passed to `winepath` as -u/-w)
 * @returns The path returned by `winepath`
 */
async function getWinePath({
  path,
  gameSettings,
  variant = 'unix'
}: {
  path: string
  gameSettings: GameSettings
  variant?: 'win' | 'unix'
}): Promise<string> {
  logDebug(`Getting wine path for ${path}.`, LogPrefix.Backend)
  // TODO: Proton has a special verb for getting Unix paths, and another one for Windows ones. Use those instead
  //       Note that this would involve running `proton runinprefix cmd /c echo path` first to expand env vars
  //       https://github.com/ValveSoftware/Proton/blob/4221d9ef07cc38209ff93dbbbca9473581a38255/proton#L1526-L1533
  const { stdout, stderr } = await runWineCommand({
    gameSettings,
    commandParts: [
      'cmd',
      '/c',
      'winepath',
      variant === 'unix' ? '-u' : '-w',
      path
    ],
    wait: false,
    protonVerb: 'runinprefix',
    ignoreLogging: true
  })

  const result = stdout.trim()
  if (!result) {
    logError(
      `Couldn't get wine path for ${path}.\n${stderr}`,
      LogPrefix.Backend
    )
  }

  return result
}

async function runBeforeLaunchScript(
  gameInfo: GameInfo,
  gameSettings: GameSettings,
  logWriter: LogWriter
) {
  if (!gameSettings.beforeLaunchScriptPath) {
    return true
  }

  await logWriter.writeString(
    `Running script before ${gameInfo.title} (${gameSettings.beforeLaunchScriptPath})\n`
  )

  return runScriptForGame(gameInfo, gameSettings, 'before', logWriter)
}

async function runAfterLaunchScript(
  gameInfo: GameInfo,
  gameSettings: GameSettings,
  logWriter: LogWriter
) {
  if (!gameSettings.afterLaunchScriptPath) {
    return true
  }

  await logWriter.writeString(
    `Running script after ${gameInfo.title} (${gameSettings.afterLaunchScriptPath})\n`
  )
  return runScriptForGame(gameInfo, gameSettings, 'after', logWriter)
}

const runningBeforeScriptsByApp = new Map<
  string,
  { pid?: number; scriptPath: string }
>()

const SYSTEM_SHELL_EXECUTABLES = new Set([
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'explorer.exe',
  'conhost.exe',
  'wscript.exe',
  'cscript.exe',
  'bash.exe',
  'sh.exe'
])

async function stopBeforeLaunchScript(
  gameInfo: GameInfo,
  gameSettings: GameSettings,
  logWriter?: LogWriter
): Promise<void> {
  const tracked = runningBeforeScriptsByApp.get(gameInfo.app_name)
  runningBeforeScriptsByApp.delete(gameInfo.app_name)

  if (!gameSettings.closeBeforeLaunchScriptOnExit) {
    return
  }

  const rawScriptPath =
    tracked?.scriptPath || gameSettings.beforeLaunchScriptPath || ''
  const cleanScriptPath = rawScriptPath
    ? rawScriptPath.trim().replace(/^["']+|["']+$/g, '')
    : ''

  if (!cleanScriptPath) {
    return
  }

  const exeName = basename(cleanScriptPath)
  const ext = extname(cleanScriptPath).toLowerCase()
  const pid = tracked?.pid

  logInfo(
    [
      `Closing before-launch software/script for ${gameInfo.title}:`,
      exeName,
      pid ? `(PID: ${pid})` : ''
    ],
    LogPrefix.Backend
  )
  await logWriter?.writeString(
    `Closing before-launch software/script: ${exeName}${
      pid ? ` (PID: ${pid})` : ''
    }\n`
  )

  if (isWindows) {
    const canKillByImageName =
      ext === '.exe' && !SYSTEM_SHELL_EXECUTABLES.has(exeName.toLowerCase())

    if (pid && pid > 0) {
      try {
        spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], {
          windowsHide: true
        })
      } catch {}
    }

    if (canKillByImageName) {
      try {
        spawnSync('taskkill', ['/F', '/T', '/IM', exeName], {
          windowsHide: true
        })
      } catch {}
    }

    // Check if the process is still running (e.g. if it was started with UAC elevation)
    let stillRunning = false
    if (canKillByImageName) {
      try {
        const checkOut = spawnSync(
          'tasklist',
          ['/FI', `IMAGENAME eq ${exeName}`, '/NH'],
          { encoding: 'utf-8', windowsHide: true }
        )
        if (
          checkOut.stdout &&
          checkOut.stdout.toLowerCase().includes(exeName.toLowerCase())
        ) {
          stillRunning = true
        }
      } catch {}
    } else if (pid && pid > 0) {
      try {
        const checkPidOut = spawnSync(
          'tasklist',
          ['/FI', `PID eq ${pid}`, '/NH'],
          { encoding: 'utf-8', windowsHide: true }
        )
        if (checkPidOut.stdout && checkPidOut.stdout.includes(String(pid))) {
          stillRunning = true
        }
      } catch {}
    }

    if (stillRunning) {
      const killArgs: string[] = []
      if (canKillByImageName) {
        killArgs.push(
          "'/F'",
          "'/T'",
          "'/IM'",
          `'${exeName.replace(/'/g, "''")}'`
        )
      } else if (pid && pid > 0) {
        killArgs.push("'/F'", "'/T'", "'/PID'", `'${pid}'`)
      }

      if (killArgs.length > 0) {
        logInfo(
          [
            `Before-launch software (${exeName}) is running elevated, terminating via elevated taskkill...`
          ],
          LogPrefix.Backend
        )
        const psKillCmd = `Start-Process -FilePath 'taskkill.exe' -ArgumentList @(${killArgs.join(
          ','
        )}) -Verb RunAs -WindowStyle Hidden -Wait`
        try {
          spawnSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-ExecutionPolicy',
              'Bypass',
              '-WindowStyle',
              'Hidden',
              '-Command',
              psKillCmd
            ],
            { windowsHide: true }
          )
        } catch (err) {
          logError(
            [`Failed to terminate elevated software (${exeName}):`, err],
            LogPrefix.Backend
          )
        }
      }
    }
  } else {
    if (pid && pid > 0) {
      try {
        process.kill(-pid, 'SIGTERM')
      } catch {}
      try {
        process.kill(pid, 'SIGTERM')
      } catch {}
    }
    if (exeName) {
      killPattern(exeName)
    }
  }
}

/* Execute script before launch/after exit, wait until the script
 * exits to continue
 *
 * The script can start sub-processes with `bash another-command &`
 * if `another-command` should run asynchronously
 *
 * For example:
 *
 * ```
 * #!/bin/bash
 *
 * echo "this runs before/after the game"
 * bash ./another.bash & # this is launched before/after the game but is not waited
 * echo "this also runs before/after the game too" > someoutput.txt
 * ```
 *
 * Notes:
 * - Output and logs are printed in the game's log
 * - Make sure the script is executable
 * - Make sure any async process is not stuck running in the background forever,
 *   use the after script to kill any running process if that's the case
 */
function findAlternativeExecutableCandidate(targetPath: string): string | null {
  try {
    const targetDir = dirname(targetPath)
    if (!existsSync(targetDir)) {
      return null
    }

    const targetExt = extname(targetPath).toLowerCase()
    const targetBaseName = basename(targetPath, targetExt).toLowerCase()

    const entries = readdirSync(targetDir)
    const validCandidates: { path: string; mtime: number; score: number }[] = []

    const searchTerms = targetBaseName
      .replace(/([a-zA-Z])(?=[0-9])|([0-9])(?=[a-zA-Z])/g, '$& ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((term) => term.length >= 3)

    for (const entry of entries) {
      const entryExt = extname(entry).toLowerCase()
      if (entryExt !== '.exe' && entryExt !== targetExt) {
        continue
      }

      const fullCandidatePath = join(targetDir, entry)
      const entryBase = basename(entry, entryExt).toLowerCase()

      if (entry.toLowerCase() === basename(targetPath).toLowerCase()) {
        return fullCandidatePath
      }

      let matchScore = 0
      for (const term of searchTerms) {
        if (entryBase.includes(term)) {
          matchScore += term.length
        }
      }

      if (
        matchScore >= 3 ||
        (searchTerms.length === 0 &&
          targetBaseName.length >= 3 &&
          entryBase.startsWith(targetBaseName.slice(0, 3)))
      ) {
        try {
          const st = statSync(fullCandidatePath)
          validCandidates.push({
            path: fullCandidatePath,
            mtime: st.mtimeMs,
            score: matchScore
          })
        } catch {}
      }
    }

    if (validCandidates.length > 0) {
      validCandidates.sort((a, b) => {
        if (b.score !== a.score) {
          return b.score - a.score
        }
        return b.mtime - a.mtime
      })
      return validCandidates[0].path
    }
  } catch {}
  return null
}

async function runScriptForGame(
  gameInfo: GameInfo,
  gameSettings: GameSettings,
  scriptStage: 'before' | 'after',
  logWriter: LogWriter
): Promise<boolean | string> {
  return new Promise((resolve) => {
    const rawScriptPath = gameSettings[`${scriptStage}LaunchScriptPath`]
    let cleanScriptPath = rawScriptPath
      ? rawScriptPath.trim().replace(/^["']+|["']+$/g, '')
      : ''
    if (!cleanScriptPath) {
      resolve(true)
      return
    }

    if (!existsSync(cleanScriptPath)) {
      const candidate = findAlternativeExecutableCandidate(cleanScriptPath)
      if (candidate && existsSync(candidate)) {
        logInfo(
          [
            `Script/software executable "${cleanScriptPath}" not found. Auto-resolved candidate in folder:`,
            candidate
          ],
          LogPrefix.Backend
        )
        cleanScriptPath = candidate
      } else {
        const errorMsg = `Script/software executable not found at "${cleanScriptPath}". Please verify the path in Game Settings > Scripts e Softwares.`
        logError(errorMsg, LogPrefix.Backend)
        logWriter.logError(new Error(errorMsg))
        resolve(false)
        return
      }
    }

    let scriptCwd = process.cwd()
    if (existsSync(dirname(cleanScriptPath))) {
      scriptCwd = dirname(cleanScriptPath)
    } else if (
      gameInfo.install?.install_path &&
      existsSync(gameInfo.install.install_path)
    ) {
      scriptCwd = gameInfo.install.install_path
    }

    const scriptEnv: NodeJS.ProcessEnv = {
      HEROIC_GAME_APP_NAME: gameInfo.app_name,
      HEROIC_GAME_EXEC: gameInfo.install?.executable || '',
      HEROIC_GAME_INSTALL_PATH: gameInfo.install?.install_path || '',
      HEROIC_GAME_PREFIX: gameSettings.winePrefix,
      HEROIC_GAME_RUNNER: gameInfo.runner,
      HEROIC_GAME_SCRIPT_STAGE: scriptStage,
      HEROIC_GAME_TITLE: gameInfo.title,
      HEROIC_GAME_SETTINGS: JSON.stringify(gameSettings),
      HEROIC_GAME_INFO: JSON.stringify(gameInfo),
      ...process.env,
      ...(isWindows
        ? { __COMPAT_LAYER: process.env.__COMPAT_LAYER || 'RunAsInvoker' }
        : {})
    }

    const ext = extname(cleanScriptPath).toLowerCase()
    let bin = cleanScriptPath
    let args: string[] = []
    let useShell = false

    if (isWindows) {
      if (ext === '.bat' || ext === '.cmd') {
        bin = `"${cleanScriptPath}"`
        useShell = true
      } else if (ext === '.ps1') {
        bin = 'powershell.exe'
        args = [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          cleanScriptPath
        ]
      }
    } else {
      if (ext === '.sh' || ext === '.bash') {
        bin = 'bash'
        args = [cleanScriptPath]
      }
    }

    const shouldWait =
      scriptStage === 'before'
        ? Boolean(gameSettings.waitBeforeLaunchScript)
        : Boolean(gameSettings.waitAfterLaunchScript)

    let hasResolved = false
    let fallingBackToElevated = false
    let graceTimer: ReturnType<typeof setTimeout> | null = null

    const finishResolve = (val: boolean) => {
      if (!hasResolved) {
        hasResolved = true
        if (graceTimer) {
          clearTimeout(graceTimer)
          graceTimer = null
        }
        resolve(val)
      }
    }

    const launchElevatedFallback = () => {
      const escapedFilePath = cleanScriptPath.replace(/'/g, "''")
      const escapedCwd = scriptCwd.replace(/'/g, "''")
      const startProcCmd = [
        `Start-Process`,
        `-FilePath '${escapedFilePath}'`,
        `-WorkingDirectory '${escapedCwd}'`,
        ...(args.length > 0
          ? [
              `-ArgumentList @(${args
                .map((a) => `'${a.replace(/'/g, "''")}'`)
                .join(',')})`
            ]
          : []),
        ...(shouldWait ? ['-Wait'] : ['-PassThru'])
      ].join(' ')

      const psCommand = shouldWait
        ? startProcCmd
        : `$p = ${startProcCmd}; if ($p) { Write-Output $p.Id }`

      logInfo(
        [
          `Script/software (${scriptStage}) requires elevation (EACCES), launching via Start-Process:`,
          cleanScriptPath
        ],
        LogPrefix.Backend
      )

      const elevatedEnv = { ...scriptEnv }
      delete elevatedEnv.__COMPAT_LAYER

      let elevatedChild: ReturnType<typeof spawn>
      try {
        elevatedChild = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-Command',
            psCommand
          ],
          {
            cwd: scriptCwd,
            env: elevatedEnv,
            shell: false,
            detached: true,
            windowsHide: true
          }
        )
      } catch (fallbackErr) {
        logError(
          [
            `Failed to launch elevated script/software (${scriptStage}):`,
            fallbackErr
          ],
          LogPrefix.Backend
        )
        logWriter.logError(fallbackErr)
        finishResolve(false)
        return
      }

      if (scriptStage === 'before') {
        runningBeforeScriptsByApp.set(gameInfo.app_name, {
          scriptPath: cleanScriptPath
        })
      }

      elevatedChild.stdout?.setEncoding('utf-8')
      elevatedChild.stdout?.on('data', (data: string) => {
        const parsedPid = Number.parseInt(data.trim(), 10)
        if (
          scriptStage === 'before' &&
          !Number.isNaN(parsedPid) &&
          parsedPid > 0
        ) {
          runningBeforeScriptsByApp.set(gameInfo.app_name, {
            pid: parsedPid,
            scriptPath: cleanScriptPath
          })
        }
      })

      elevatedChild.on('error', (fallbackErr) => {
        logError(
          [`Error in elevated script/software (${scriptStage}):`, fallbackErr],
          LogPrefix.Backend
        )
        logWriter.logError(fallbackErr)
        finishResolve(false)
      })

      elevatedChild.on('exit', (code) => {
        if (gameSettings.verboseLogs) {
          logWriter.writeString(
            `Elevated script/software (${scriptStage}) exited with code ${code}\n`
          )
        }
        finishResolve(true)
      })

      if (!shouldWait) {
        graceTimer = setTimeout(() => {
          if (!hasResolved) {
            try {
              elevatedChild.unref()
            } catch {}
            if (gameSettings.verboseLogs) {
              logWriter.writeString(
                `Elevated script/software (${scriptStage}) launched in background. Proceeding...\n`
              )
            }
            finishResolve(true)
          }
        }, 500)
      }
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(bin, args, {
        cwd: scriptCwd,
        env: scriptEnv,
        shell: useShell,
        detached: true,
        windowsHide: false
      })
    } catch (err) {
      if (
        isWindows &&
        (err as NodeJS.ErrnoException)?.code === 'EACCES' &&
        bin.toLowerCase() !== 'powershell.exe'
      ) {
        fallingBackToElevated = true
        launchElevatedFallback()
        return
      }
      logError(
        [`Failed to spawn script/software (${scriptStage}):`, err],
        LogPrefix.Backend
      )
      logWriter.logError(err)
      finishResolve(false)
      return
    }

    if (scriptStage === 'before') {
      runningBeforeScriptsByApp.set(gameInfo.app_name, {
        pid: child.pid,
        scriptPath: cleanScriptPath
      })
    }

    child.stdout?.setEncoding('utf-8')
    child.stderr?.setEncoding('utf-8')

    if (gameSettings.verboseLogs) {
      child.stdout?.on('data', (data: string) => {
        logWriter.writeString(data)
      })

      child.stderr?.on('data', (data: string) => {
        logWriter.writeString(data)
      })
    }

    child.on('error', (err) => {
      if (
        isWindows &&
        (err as NodeJS.ErrnoException)?.code === 'EACCES' &&
        bin.toLowerCase() !== 'powershell.exe' &&
        !fallingBackToElevated
      ) {
        fallingBackToElevated = true
        if (graceTimer) {
          clearTimeout(graceTimer)
          graceTimer = null
        }
        launchElevatedFallback()
        return
      }
      logError(
        [`Error running script/software (${scriptStage}):`, err],
        LogPrefix.Backend
      )
      logWriter.logError(err)
      finishResolve(false)
    })

    child.on('exit', (code) => {
      if (fallingBackToElevated) {
        return
      }
      if (gameSettings.verboseLogs) {
        logWriter.writeString(
          `Script/software (${scriptStage}) exited with code ${code}\n`
        )
      }
      finishResolve(true)
    })

    if (!shouldWait) {
      // Grace period of 500ms to detect immediate spawn/path errors.
      // If process is still active (e.g. companion app/GUI software), unref and let game launch!
      graceTimer = setTimeout(() => {
        if (!hasResolved && !fallingBackToElevated) {
          try {
            child.unref()
          } catch {}
          if (gameSettings.verboseLogs) {
            logWriter.writeString(
              `Script/software (${scriptStage}) running in background (PID: ${child.pid}). Proceeding...\n`
            )
          }
          finishResolve(true)
        }
      }, 500)
    }
  })
}

export {
  prepareLaunch,
  launchCleanup,
  prepareWineLaunch,
  setupEnvVars,
  setupWrapperEnvVars,
  setupWineEnvVars,
  setupWrappers,
  runWineCommand,
  callRunner,
  getWinePath,
  launchEventCallback,
  getKnownFixesEnvVariables,
  stopBeforeLaunchScript,
  findAlternativeExecutableCandidate
}
