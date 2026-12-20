import SideloadLibraryManager from 'backend/storeManagers/sideload/library'
import GOGLibraryManager from 'backend/storeManagers/gog/library'
import LegendaryLibraryManager from 'backend/storeManagers/legendary/library'
import NileLibraryManager from 'backend/storeManagers/nile/library'
import ZoomLibraryManager from 'backend/storeManagers/zoom/library'
import SteamLibraryManager from 'backend/storeManagers/steam/library'

import { existsSync } from 'fs'
import { join } from 'path'
import {
  logError,
  logInfo,
  LogPrefix,
  logWarning,
  RunnerToLogPrefixMap
} from 'backend/logger'
import {
  addToQueue,
  getActiveDownloadRunner
} from 'backend/downloadmanager/downloadqueue'
import { GlobalConfig } from 'backend/config'
import { fixAsarPath, publicDir, userDataPath } from 'backend/constants/paths'
import { getBundledStoreRunnerPath } from 'backend/utils'
import { initializeStoreRunners } from 'backend/storeManagers/storeRunnersUpdater'

import type { DMQueueElement, GameInfo, Runner } from 'common/types'
import type { LibraryManager } from 'common/types/game_manager'
import type { StoreRunnerId } from 'common/types/storeRunners'

export const libraryManagerMap = {
  sideload: new SideloadLibraryManager(),
  gog: new GOGLibraryManager(),
  legendary: new LegendaryLibraryManager(),
  nile: new NileLibraryManager(),
  zoom: new ZoomLibraryManager(),
  steam: new SteamLibraryManager()
} satisfies Record<Runner, LibraryManager>

function getDMElement(gameInfo: GameInfo, appName: string) {
  const platform = gameInfo.install?.platform || 'Windows'
  const install_path = gameInfo.install?.install_path || ''
  const runner = gameInfo.runner

  const dmQueueElement: DMQueueElement = {
    params: {
      appName,
      gameInfo,
      runner,
      path: install_path,
      platformToInstall: platform
    },
    type: 'update',
    addToQueueTime: Date.now(),
    endTime: 0,
    startTime: 0
  }
  return dmQueueElement
}

export function autoUpdate(runner: Runner, gamesToUpdate: string[]) {
  const { autoUpdateGames } = GlobalConfig.get().getSettings()
  const logPrefix = RunnerToLogPrefixMap[runner]

  if (!autoUpdateGames) {
    logInfo('Auto-update disabled in settings, skipping.', logPrefix)
    return gamesToUpdate
  }

  gamesToUpdate.forEach(async (appName) => {
    const game = libraryManagerMap[runner].getGame(appName)
    const { ignoreGameUpdates } = await game.getSettings()
    const gameInfo = game.getGameInfo()
    const gameIsAvailable = await game.isGameAvailable()
    if (!ignoreGameUpdates && gameIsAvailable) {
      logInfo(`Auto-Updating ${gameInfo.title}`, logPrefix)
      const dmQueueElement: DMQueueElement = getDMElement(gameInfo, appName)
      addToQueue(dmQueueElement)
      // remove from the array to avoid downloading the same game twice
      gamesToUpdate = gamesToUpdate.filter((game) => game !== appName)
    } else {
      logInfo(`Skipping auto-update for ${gameInfo.title}`, logPrefix)
    }
  })
  return gamesToUpdate
}

export async function initStoreManagers() {
  try {
    initializeStoreRunners(userDataPath, {
      getCustomBinaryPath: (id: StoreRunnerId) => {
        const settings = GlobalConfig.get().getSettings()
        switch (id) {
          case 'gogdl':
            return settings?.altGogdlBin
          case 'legendary':
            return settings?.altLegendaryBin
          case 'nile':
            return settings?.altNileBin
          case 'comet':
            return settings?.altCometBin
        }
      },
      getBundledBinaryPath: (id: StoreRunnerId) =>
        getBundledStoreRunnerPath(id),
      getBundledReleaseTagsPath: () => {
        const visibleTags = fixAsarPath(
          join(publicDir, 'bin', 'release_tags.json')
        )
        if (existsSync(visibleTags)) return visibleTags
        return fixAsarPath(join(publicDir, 'bin', '.release_tags'))
      },
      getActiveDownloadRunner: () => getActiveDownloadRunner(),
      logger: {
        info: (message) => logInfo(message, LogPrefix.Backend),
        warn: (message) => logWarning(message, LogPrefix.Backend),
        error: (message) => logError(message, LogPrefix.Backend)
      }
    })
  } catch (error) {
    logWarning(
      `[StoreRunners] Falha ao inicializar atualizador de motores das lojas: ${String(error)}`,
      LogPrefix.Backend
    )
  }

  return Promise.all(
    Object.values(libraryManagerMap).map((manager) => manager.init())
  )
}
