import type { GhostSearchResult } from 'common/types/plugins'
import { parseDateToIso } from 'common/utils'
import { libraryStore } from 'backend/storeManagers/sideload/electronStores'
import { gameOverridesStore } from 'backend/game_overrides/electronStores'
import { sendFrontendMessage } from 'backend/ipc'

/** Installed provenance is authoritative; preserve unrelated custom metadata. */
export function synchronizeExternalVersion(appName: string, version?: string) {
  synchronizeExternalVersions([{ appName, version }])
}

/**
 * Mesmo efeito de chamar synchronizeExternalVersion para cada item, lendo e
 * gravando a biblioteca e os overrides uma vez só (na abertura isso rodava uma
 * vez por instalação, relendo a biblioteca inteira a cada jogo).
 */
export function synchronizeExternalVersions(
  entries: Array<{ appName: string; version?: string }>
) {
  if (!entries.length) return
  let games = libraryStore.get('games', [])
  let gamesChanged = false
  let overrides = gameOverridesStore.get('overrides', {}) || {}
  let overridesChanged = false
  for (const { appName, version } of entries) {
    const game = games.find(
      (item) => item.app_name === appName && item.runner === 'sideload'
    )
    if (!game) continue
    if (game.version !== version) {
      games = games.map((item) =>
        item === game ? { ...item, version } : item
      )
      gamesChanged = true
    }
    const override = overrides[appName]
    if (override?.version !== undefined && override.version !== version) {
      const { version: _staleVersion, ...metadata } = override
      overrides = { ...overrides, [appName]: metadata }
      overridesChanged = true
    }
  }
  if (gamesChanged) libraryStore.set('games', games)
  if (overridesChanged) {
    gameOverridesStore.set('overrides', overrides)
    sendFrontendMessage('metadataChanged', overrides)
  }
}

export async function refreshExternalRelease(
  cached: GhostSearchResult,
  getDetails: (id: string) => Promise<GhostSearchResult>
): Promise<GhostSearchResult> {
  const latest = await getDetails(cached.id)
  if (
    latest.id !== cached.id ||
    latest.platform !== cached.platform ||
    latest.edition !== cached.edition
  )
    throw new Error(
      'A edição da fonte mudou. Busque o jogo novamente antes de baixar.'
    )
  return {
    ...cached,
    ...latest,
    version: latest.version,
    sourceDate:
      parseDateToIso(latest.sourceDate) || parseDateToIso(latest.uploadDate),
    uploadDate: latest.uploadDate
  }
}
