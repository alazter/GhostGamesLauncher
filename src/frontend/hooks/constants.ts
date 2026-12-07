import { Runner, Status } from 'common/types'
import { TFunction } from 'i18next'

type StatusArgs = {
  status: Status
  t: TFunction<'gamepage', undefined>
  runner: Runner
  statusContext?: string
  percent?: number
  size?: string
}

export function getStatusLabel({
  status,
  statusContext,
  t,
  runner,
  size,
  percent
}: StatusArgs): string {
  const statusMap: Partial<Record<Status, string>> = {
    notSupportedGame: t('gamepage:status.notSupportedGame', 'Not Supported'),
    notAvailable: t(
      'gamepage:status.gameNotAvailable',
      'Arquivos indisponíveis'
    ),
    playing: t('gamepage:status.playing', 'Playing'),
    queued: `${t('gamepage:status.queued', 'Queued')}`,
    uninstalling: t('gamepage:status.uninstalling', 'Uninstalling'),
    updating: `${t('gamepage:status.updating')} ${Math.ceil(percent || 0)}%`,
    installing: `${t('gamepage:status.downloading', 'Downloading')} ${Math.ceil(
      percent || 0
    )}%`,
    extracting: t('gamepage:status.extracting', 'Extracting'),
    'syncing-saves': t('gamepage:status.syncingSaves', 'Syncing Saves'),
    moving: t('gamepage:gamecard.moving', 'Moving'),
    repairing: t('gamepage:gamecard.repairing', 'Repairing'),
    installed: `${t('gamepage:status.installed')} ${
      runner === 'sideload' ? '' : size
    }`,
    notInstalled: t('gamepage:status.notinstalled'),
    launching: t('gamepage:status.launching', 'Launching'),
    winetricks: t('gamepage:status.winetricks', 'Applying Winetricks fixes'),
    redist: t(
      'gamepage:status.redist',
      'Installing Redistributables ({{redist}})',
      { redist: statusContext || '' }
    )
  }

  return statusMap[status] || t('gamepage:status.notinstalled')
}

const storage = window.localStorage
const availabilityCache = new Map<string, boolean>()

export async function handleNonAvailableGames(appName: string, runner: Runner) {
  const gameId = `${appName}_${runner}`
  if (availabilityCache.has(gameId)) {
    return availabilityCache.get(gameId)!
  }

  // Defer checks to avoid freezing during render spikes
  await new Promise((resolve) => setTimeout(resolve, Math.random() * 800 + 200))

  const gameAvailable = await window.api.isGameAvailable({
    appName,
    runner
  })

  availabilityCache.set(gameId, gameAvailable)

  const nonAvailbleGames = storage.getItem('nonAvailableGames') || '[]'
  const nonAvailbleGamesArray = JSON.parse(nonAvailbleGames) as string[]

  if (!gameAvailable) {
    if (!nonAvailbleGamesArray.includes(appName)) {
      nonAvailbleGamesArray.push(appName)
      storage.setItem(
        'nonAvailableGames',
        JSON.stringify(nonAvailbleGamesArray)
      )
    }
  } else {
    if (nonAvailbleGamesArray.includes(appName)) {
      nonAvailbleGamesArray.splice(nonAvailbleGamesArray.indexOf(appName), 1)
      storage.setItem(
        'nonAvailableGames',
        JSON.stringify(nonAvailbleGamesArray)
      )
    }
  }
  return gameAvailable
}

export function clearAvailabilityCache(appName?: string, runner?: Runner) {
  if (appName && runner) {
    availabilityCache.delete(`${appName}_${runner}`)
  } else if (appName) {
    for (const key of availabilityCache.keys()) {
      if (key.startsWith(`${appName}_`)) {
        availabilityCache.delete(key)
      }
    }
  } else {
    availabilityCache.clear()
  }

  if (appName) {
    const nonAvailbleGames = storage.getItem('nonAvailableGames') || '[]'
    try {
      const nonAvailbleGamesArray = JSON.parse(nonAvailbleGames) as string[]
      if (nonAvailbleGamesArray.includes(appName)) {
        const filtered = nonAvailbleGamesArray.filter((id) => id !== appName)
        storage.setItem('nonAvailableGames', JSON.stringify(filtered))
      }
    } catch {
      // ignore
    }
  }
}

export function markGameAsUnavailable(appName: string, runner: Runner) {
  const gameId = `${appName}_${runner}`
  availabilityCache.set(gameId, false)
  const nonAvailbleGames = storage.getItem('nonAvailableGames') || '[]'
  try {
    const nonAvailbleGamesArray = JSON.parse(nonAvailbleGames) as string[]
    if (!nonAvailbleGamesArray.includes(appName)) {
      nonAvailbleGamesArray.push(appName)
      storage.setItem(
        'nonAvailableGames',
        JSON.stringify(nonAvailbleGamesArray)
      )
    }
  } catch {
    storage.setItem('nonAvailableGames', JSON.stringify([appName]))
  }
}
