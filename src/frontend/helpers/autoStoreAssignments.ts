import { GameInfo } from 'common/types'
import { AccountProvider } from 'common/types/connectedAccounts'
import { isPiratasDefaultStoreSource } from 'common/piratasSources'
import { ensureConnectedAccountCustomStore } from 'frontend/helpers/connectedAccountStores'

export function syncAutoStoreAssignments(
  epicGames: GameInfo[] = [],
  gogGames: GameInfo[] = [],
  amazonGames: GameInfo[] = [],
  zoomGames: GameInfo[] = [],
  steamGames: GameInfo[] = [],
  accountGames: GameInfo[] = []
) {
  try {
    const rawCustomStores = localStorage.getItem('heroic_custom_stores') || '[]'
    let customStores: Array<{ id: string; name: string }> = []
    try {
      customStores = JSON.parse(rawCustomStores)
    } catch {
      customStores = []
    }

    // Helper to find custom store id by name/alias or fallback
    const findStoreId = (
      matcher: (name: string, id: string) => boolean,
      fallback: string
    ): string => {
      const found = customStores.find((s) => {
        const nameLower = (s.name || '').toLowerCase()
        const idLower = (s.id || '').toLowerCase()
        return matcher(nameLower, idLower)
      })
      return found ? found.id : fallback
    }

    const epicStoreId = findStoreId(
      (n, id) => n.includes('epic') || id === 'epic',
      'epic'
    )
    const gogStoreId = findStoreId(
      (n, id) => n.includes('gog') || id === 'gog',
      'gog'
    )
    const amazonStoreId = findStoreId(
      (n, id) => n.includes('amazon') || id === 'amazon' || id === 'nile',
      'amazon'
    )
    const zoomStoreId = findStoreId(
      (n, id) => n.includes('zoom') || id === 'zoom',
      'zoom'
    )
    const steamStoreId = findStoreId(
      (n, id) => n.includes('steam') || id === 'steam',
      'steam'
    )

    const rawAssignments =
      localStorage.getItem('heroic_game_assignments') || '{}'
    let currentAssignments: Record<string, string> = {}
    try {
      currentAssignments = JSON.parse(rawAssignments)
    } catch {
      currentAssignments = {}
    }

    let hasChanges = false

    for (const game of accountGames) {
      const provider = (game.accountProvider ||
        (game.app_name?.startsWith('account-')
          ? game.app_name.split('-')[1]
          : null)) as AccountProvider | null
      if (!provider) continue

      const storeId = ensureConnectedAccountCustomStore(provider)
      if (currentAssignments[game.app_name] !== storeId) {
        currentAssignments[game.app_name] = storeId
        hasChanges = true
      }
    }

    // Recomps instalados pelo Ghost vão por padrão para a página "Recomps" (se ela existir),
    // preservando qualquer loja definida manualmente pelo usuário (ex.: Edição em Massa).
    const recompStoreId = findStoreId(
      (n, id) => n.includes('recomp') || id.includes('recomp'),
      ''
    )
    if (recompStoreId) {
      for (const game of accountGames) {
        if (!game.install?.recompId) continue
        if (!currentAssignments[game.app_name]) {
          currentAssignments[game.app_name] = recompStoreId
          hasChanges = true
        }
      }
    }

    // Process Epic Games -> epicStoreId
    epicGames.forEach((game) => {
      const appName = game.app_name || (game as any).appName
      if (appName && currentAssignments[appName] !== epicStoreId) {
        currentAssignments[appName] = epicStoreId
        hasChanges = true
      }
    })

    // Process GOG Games -> gogStoreId
    gogGames.forEach((game) => {
      const appName = game.app_name || (game as any).appName
      if (appName && currentAssignments[appName] !== gogStoreId) {
        currentAssignments[appName] = gogStoreId
        hasChanges = true
      }
    })

    // Process Amazon Games -> amazonStoreId
    amazonGames.forEach((game) => {
      const appName = game.app_name || (game as any).appName
      if (appName && currentAssignments[appName] !== amazonStoreId) {
        currentAssignments[appName] = amazonStoreId
        hasChanges = true
      }
    })

    // Process Zoom Games -> zoomStoreId
    zoomGames.forEach((game) => {
      const appName = game.app_name || (game as any).appName
      if (appName && currentAssignments[appName] !== zoomStoreId) {
        currentAssignments[appName] = zoomStoreId
        hasChanges = true
      }
    })

    // Process Steam Games -> steamStoreId
    steamGames.forEach((game) => {
      const appName = game.app_name || (game as any).appName
      if (appName && currentAssignments[appName] !== steamStoreId) {
        currentAssignments[appName] = steamStoreId
        hasChanges = true
      }
    })

    if (hasChanges) {
      localStorage.setItem(
        'heroic_game_assignments',
        JSON.stringify(currentAssignments)
      )
      window.dispatchEvent(new Event('gameAssignmentsChanged'))
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'heroic_game_assignments' })
      )
    }

    // Also sync Piratas store assignments for SteamRIP, AnkerGames and Online-Fix
    void syncPiratasStoreAssignments()
  } catch (e) {
    console.error('Error syncing auto store assignments:', e)
  }
}

/**
 * Indica se o jogo possui atribuição explícita para uma loja diferente de "Recomp".
 * Permite exibir o ícone da loja definida pelo usuário em vez de forçar o logo Recomp.
 */
export function isAssignedToNonRecompStore(
  appName?: string | null,
  explicitStoreId?: string | null
): boolean {
  try {
    let storeId = explicitStoreId ?? ''
    if (!storeId && appName) {
      const raw = localStorage.getItem('heroic_game_assignments')
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>
        storeId = parsed[appName] || ''
      }
    }
    if (!storeId) return false
    const idLower = storeId.toLowerCase()
    if (idLower.includes('recomp')) return false
    const rawStores = localStorage.getItem('heroic_custom_stores')
    if (rawStores) {
      const stores = JSON.parse(rawStores) as Array<{
        id?: string
        name?: string
      }>
      const match = stores.find((s) => (s.id || '').toLowerCase() === idLower)
      if (match && (match.name || '').toLowerCase().includes('recomp')) {
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

const DEFAULT_DOWNLOAD_STORE_KEY = 'ghost_default_download_store_id'
const UPDATE_CHECK_SCOPE_KEY = 'ghost_update_check_scope'
const UPDATE_CHECK_SCOPES_KEY = 'ghost_update_check_scopes'

export interface UpdateCheckScopeInfo {
  /** 'all' ou os ids das páginas marcadas, separados por vírgula */
  scope: string
  /** Páginas marcadas (vazio = Busca Completa) */
  scopes: string[]
  name: string
  isAll: boolean
  icon?: string | null
}

export function findPiratasStoreInfo(): { id: string; name: string } {
  try {
    const rawCustomStores = localStorage.getItem('heroic_custom_stores') || '[]'
    const customStores: Array<{ id: string; name: string }> =
      JSON.parse(rawCustomStores)
    const savedDefault = localStorage.getItem(DEFAULT_DOWNLOAD_STORE_KEY)

    // 1. Loja explicitamente configurada pelo usuário como padrão de download
    if (savedDefault) {
      const match = customStores.find((s) => s.id === savedDefault)
      if (match) return { id: match.id, name: match.name }
    }

    // 2. Loja por nome ou id contendo "pirata"
    const found = customStores.find((s) => {
      const nameLower = (s.name || '').toLowerCase()
      const idLower = (s.id || '').toLowerCase()
      return nameLower.includes('pirata') || idLower === 'piratas'
    })
    if (found) return { id: found.id, name: found.name }

    // 3. Loja canônica "store-1781341526849" (Piratas em DEFAULT_GHOST_CUSTOM_STORES)
    const canonical = customStores.find((s) => s.id === 'store-1781341526849')
    if (canonical) return { id: canonical.id, name: canonical.name }

    // 4. Se houver alguma loja customizada
    if (customStores.length > 0) {
      return { id: customStores[0].id, name: customStores[0].name }
    }
    return { id: 'piratas', name: 'Piratas' }
  } catch {
    return { id: 'piratas', name: 'Piratas' }
  }
}

export function findPiratasStoreId(): string {
  return findPiratasStoreInfo().id
}

export function getDefaultDownloadStoreId(): string {
  try {
    const saved = localStorage.getItem(DEFAULT_DOWNLOAD_STORE_KEY)
    if (saved) return saved
    return findPiratasStoreId()
  } catch {
    return findPiratasStoreId()
  }
}

export function setDefaultDownloadStoreId(storeId: string): void {
  try {
    localStorage.setItem(DEFAULT_DOWNLOAD_STORE_KEY, storeId)
    window.dispatchEvent(new Event('defaultDownloadStoreChanged'))
    window.dispatchEvent(new Event('gameAssignmentsChanged'))
  } catch (e) {
    console.error('Error setting default download store id:', e)
  }
}

export function getAvailableCustomStores(): Array<{
  id: string
  name: string
  icon?: string | null
}> {
  try {
    const rawCustomStores = localStorage.getItem('heroic_custom_stores') || '[]'
    const customStores = JSON.parse(rawCustomStores)
    if (Array.isArray(customStores) && customStores.length > 0) {
      return customStores
    }
    return []
  } catch {
    return []
  }
}

/**
 * Páginas marcadas no Escopo de Atualizações. Lista vazia = Busca Completa.
 * Migra o valor antigo (uma página só, em UPDATE_CHECK_SCOPE_KEY).
 */
export function getUpdateCheckScopes(): string[] {
  try {
    const saved = localStorage.getItem(UPDATE_CHECK_SCOPES_KEY)
    if (saved) {
      const parsed: unknown = JSON.parse(saved)
      if (Array.isArray(parsed)) {
        return (parsed as unknown[]).filter(
          (id): id is string => typeof id === 'string' && !!id && id !== 'all'
        )
      }
    }
    const legacy = localStorage.getItem(UPDATE_CHECK_SCOPE_KEY)
    if (legacy && legacy !== 'all') return [legacy]
  } catch {}
  // Por padrão, Busca Completa em todos os jogos não-oficiais para máxima cobertura
  return []
}

export function setUpdateCheckScopes(scopes: string[]): void {
  try {
    const unique = Array.from(
      new Set(scopes.filter((id) => !!id && id !== 'all'))
    )
    localStorage.setItem(UPDATE_CHECK_SCOPES_KEY, JSON.stringify(unique))
    localStorage.setItem(
      UPDATE_CHECK_SCOPE_KEY,
      unique.length ? unique.join(',') : 'all'
    )
    window.dispatchEvent(
      new CustomEvent('ghostUpdateCheckScopeChanged', {
        detail: { scopes: unique }
      })
    )
  } catch (e) {
    console.error('Error setting update check scope:', e)
  }
}

/** Mantido por compatibilidade: 'all' = Busca Completa, senão marca só essa página. */
export function setUpdateCheckScope(scope: string): void {
  setUpdateCheckScopes(scope === 'all' ? [] : [scope])
}

/** Marca ou desmarca uma página no escopo. Desmarcar a última volta para a Busca Completa. */
export function toggleUpdateCheckScope(storeId: string): string[] {
  const current = getUpdateCheckScopeInfo().scopes
  const next = current.includes(storeId)
    ? current.filter((id) => id !== storeId)
    : [...current, storeId]
  setUpdateCheckScopes(next)
  return next
}

export function getUpdateCheckScopeInfo(): UpdateCheckScopeInfo {
  const stores = getAvailableCustomStores()
  const selected = getUpdateCheckScopes()
    .map((id) => stores.find((s) => s.id === id))
    .filter((s): s is NonNullable<typeof s> => Boolean(s))

  if (!selected.length) {
    return {
      scope: 'all',
      scopes: [],
      name: 'Todos os Jogos Fora das Lojas Oficiais',
      isAll: true,
      icon: null
    }
  }

  const name =
    selected.length === 1
      ? selected[0].name
      : selected.length <= 3
        ? selected.map((s) => s.name).join(', ')
        : `${selected.length} páginas`
  return {
    scope: selected.map((s) => s.id).join(','),
    scopes: selected.map((s) => s.id),
    name,
    isAll: false,
    icon: selected.length === 1 ? selected[0].icon : null
  }
}

/**
 * Quem cuida da atualização de um jogo:
 * - 'ghost': loja pirata e sideloads, verificados pelo Ghost;
 * - 'recomp': recomps, verificados pelo catálogo do RecompLauncher;
 * - 'official': Steam, Epic, GOG, Amazon e contas Xbox/EA/Ubisoft/Battle.net,
 *   que atualizam pelo launcher original (o Ghost só mostra o aviso).
 */
export type UpdateTrackingKind = 'ghost' | 'recomp' | 'official'

export function getUpdateTrackingKind(
  game: Pick<GameInfo, 'runner' | 'accountProvider' | 'install'>
): UpdateTrackingKind {
  if (game.runner !== 'sideload' || game.accountProvider) return 'official'
  if (game.install?.recompId) return 'recomp'
  return 'ghost'
}

/** Página em que o jogo aparece para o escopo (sem atribuição = página padrão da loja pirata). */
export function getScopePageForGame(
  appName: string,
  assignments: Record<string, string>
): string {
  return assignments[appName] || findPiratasStoreId()
}

function assignGameToDefaultStore(appName: string): boolean {
  if (!appName) return false
  try {
    const targetStoreId = getDefaultDownloadStoreId()
    const rawAssignments =
      localStorage.getItem('heroic_game_assignments') || '{}'
    let currentAssignments: Record<string, string> = {}
    try {
      currentAssignments = JSON.parse(rawAssignments)
    } catch {
      currentAssignments = {}
    }

    // Atribui à loja padrão (Piratas) apenas se o jogo ainda não possuir loja definida,
    // permitindo que o usuário realoque o jogo livremente depois sem sobrescrita.
    if (!currentAssignments[appName]) {
      currentAssignments[appName] = targetStoreId
      localStorage.setItem(
        'heroic_game_assignments',
        JSON.stringify(currentAssignments)
      )
      window.dispatchEvent(new Event('gameAssignmentsChanged'))
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'heroic_game_assignments' })
      )
      return true
    }
  } catch (e) {
    console.error('Error assigning game to default store:', e)
  }
  return false
}

export function assignGameToPiratasStore(appName: string): boolean {
  return assignGameToDefaultStore(appName)
}

let activePiratasSyncPromise: Promise<void> | null = null
let lastPiratasSyncTime = 0
const PIRATAS_SYNC_COOLDOWN_MS = 30 * 1000

export async function syncPiratasStoreAssignments(
  force = false
): Promise<void> {
  const now = Date.now()
  if (!force && now - lastPiratasSyncTime < PIRATAS_SYNC_COOLDOWN_MS) {
    return
  }
  if (activePiratasSyncPromise) {
    return activePiratasSyncPromise
  }

  if (!window.api?.externalGamesState) {
    return
  }

  const run = (async () => {
    try {
      const state = await window.api.externalGamesState()
      if (!state?.installations?.length) return

      const targetStoreId = getDefaultDownloadStoreId()
      const rawAssignments =
        localStorage.getItem('heroic_game_assignments') || '{}'
      let currentAssignments: Record<string, string> = {}
      try {
        currentAssignments = JSON.parse(rawAssignments)
      } catch {
        currentAssignments = {}
      }

      let hasChanges = false
      for (const inst of state.installations) {
        const isEligible = isPiratasDefaultStoreSource(
          inst.game?.providerId,
          inst.game?.providerName
        )
        if (isEligible && inst.appName && !currentAssignments[inst.appName]) {
          currentAssignments[inst.appName] = targetStoreId
          hasChanges = true
        }
      }

      lastPiratasSyncTime = Date.now()

      if (hasChanges) {
        localStorage.setItem(
          'heroic_game_assignments',
          JSON.stringify(currentAssignments)
        )
        window.dispatchEvent(new Event('gameAssignmentsChanged'))
        window.dispatchEvent(
          new StorageEvent('storage', { key: 'heroic_game_assignments' })
        )
      }
    } catch (e) {
      console.error('Error syncing default store assignments:', e)
    }
  })()

  const tracked = run.finally(() => {
    if (activePiratasSyncPromise === tracked) {
      activePiratasSyncPromise = null
    }
  })
  activePiratasSyncPromise = tracked

  return tracked
}
