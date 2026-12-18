import {
  CONNECTED_ACCOUNT_STORES,
  ensureConnectedAccountCustomStore
} from 'frontend/helpers/connectedAccountStores'
import { isGameAssignedToStore } from 'frontend/helpers/customStoreFiltering'
import {
  assignGameToPiratasStore,
  isAssignedToNonRecompStore,
  syncAutoStoreAssignments,
  syncPiratasStoreAssignments
} from 'frontend/helpers/autoStoreAssignments'
import { isPiratasDefaultStoreSource } from 'common/piratasSources'
import {
  clearUpdatesOnlyFromAllStoreFilters,
  loadStoreFilterSettings,
  saveStoreFilterSettings
} from 'frontend/helpers/storeFiltersStorage'
import { GameInfo } from 'common/types'

describe('Connected Account Custom Stores', () => {
  let localStorageMock: Record<string, string> = {}

  beforeAll(() => {
    ;(global as any).window = global
    ;(global as any).Event = class Event {
      type: string
      constructor(type: string) {
        this.type = type
      }
    }
    ;(global as any).StorageEvent = class StorageEvent {
      type: string
      key?: string
      constructor(type: string, init?: any) {
        this.type = type
        this.key = init?.key
      }
    }
  })

  beforeEach(() => {
    localStorageMock = {}
    ;(global as any).localStorage = {
      getItem: jest.fn((key: string) => localStorageMock[key] ?? null),
      setItem: jest.fn((key: string, value: string) => {
        localStorageMock[key] = value
      }),
      removeItem: jest.fn((key: string) => {
        delete localStorageMock[key]
      }),
      clear: jest.fn(() => {
        localStorageMock = {}
      }),
      key: jest.fn((idx: number) => Object.keys(localStorageMock)[idx] ?? null),
      get length() {
        return Object.keys(localStorageMock).length
      }
    }
    ;(global as any).window.dispatchEvent = jest.fn()
  })

  it('defines canonical store configs with exact names and base64 PNG icons for Xbox, EA Games, Battle.net and Ubisoft', () => {
    expect(CONNECTED_ACCOUNT_STORES.xbox.name).toBe('Xbox')
    expect(CONNECTED_ACCOUNT_STORES.xbox.id).toBe('store-1782835258378')
    expect(CONNECTED_ACCOUNT_STORES.xbox.icon).toMatch(
      /^data:image\/png;base64,/
    )
    expect(CONNECTED_ACCOUNT_STORES.xbox.aliases).toContain('xbox')

    expect(CONNECTED_ACCOUNT_STORES.ea.name).toBe('EA Games')
    expect(CONNECTED_ACCOUNT_STORES.ea.id).toBe('store-1782833766006')
    expect(CONNECTED_ACCOUNT_STORES.ea.icon).toMatch(/^data:image\/png;base64,/)
    expect(CONNECTED_ACCOUNT_STORES.ea.aliases).toEqual(
      expect.arrayContaining(['ea', 'ea games', 'origin'])
    )

    expect(CONNECTED_ACCOUNT_STORES.battlenet.name).toBe('Battle.net')
    expect(CONNECTED_ACCOUNT_STORES.battlenet.id).toBe('store-1790309300464')
    expect(CONNECTED_ACCOUNT_STORES.battlenet.icon).toMatch(
      /^data:image\/png;base64,/
    )
    expect(CONNECTED_ACCOUNT_STORES.battlenet.aliases).toEqual(
      expect.arrayContaining(['battlenet', 'battle.net', 'blizzard'])
    )

    expect(CONNECTED_ACCOUNT_STORES.ubisoft.name).toBe('Ubisoft')
    expect(CONNECTED_ACCOUNT_STORES.ubisoft.id).toBe('store-1790309448685')
    expect(CONNECTED_ACCOUNT_STORES.ubisoft.icon).toMatch(
      /^data:image\/png;base64,/
    )
    expect(CONNECTED_ACCOUNT_STORES.ubisoft.aliases).toEqual(
      expect.arrayContaining(['ubisoft', 'ubisoft connect', 'uplay'])
    )
  })

  it('automatically creates custom store on demand and dispatches customStoresChanged', () => {
    const storeId = ensureConnectedAccountCustomStore('battlenet')
    expect(storeId).toBe('store-1790309300464')

    const savedStores = JSON.parse(localStorageMock['heroic_custom_stores'])
    expect(savedStores).toHaveLength(1)
    expect(savedStores[0].id).toBe('store-1790309300464')
    expect(savedStores[0].name).toBe('Battle.net')
    expect(savedStores[0].icon).toBe(CONNECTED_ACCOUNT_STORES.battlenet.icon)
    expect(savedStores[0].isVisible).toBe(true)

    expect((global as any).window.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'customStoresChanged' })
    )
  })

  it('does not duplicate existing stores when matched by id or alias', () => {
    localStorageMock['heroic_custom_stores'] = JSON.stringify([
      {
        id: 'existing-xbox-id',
        name: 'Xbox',
        icon: 'data:image/png;base64,sample',
        isVisible: true
      }
    ])

    const storeId = ensureConnectedAccountCustomStore('xbox')
    expect(storeId).toBe('existing-xbox-id')

    const savedStores = JSON.parse(localStorageMock['heroic_custom_stores'])
    expect(savedStores).toHaveLength(1)
  })

  it('filters connected account games properly in isGameAssignedToStore', () => {
    const bnetGame: GameInfo = {
      app_name: 'account-battlenet-5730135',
      title: 'World of Warcraft',
      runner: 'sideload',
      accountProvider: 'battlenet'
    } as any

    const bnetStore = {
      id: 'store-1790309300464',
      name: 'Battle.net'
    }

    // 1. Explicit assignment
    const assignments: Record<string, string> = {
      'account-battlenet-5730135': 'store-1790309300464'
    }
    expect(isGameAssignedToStore(bnetGame, bnetStore, assignments)).toBe(true)

    // 2. Unassigned fallback matching via accountProvider
    expect(isGameAssignedToStore(bnetGame, bnetStore, {})).toBe(true)

    // 3. Different store
    const steamStore = { id: 'store-steam', name: 'Steam' }
    expect(isGameAssignedToStore(bnetGame, steamStore, {})).toBe(false)
  })

  it('syncAutoStoreAssignments creates missing stores and assigns connected account games to them', () => {
    const games: GameInfo[] = [
      {
        app_name: 'account-ea-10042',
        title: 'Battlefield 2042',
        runner: 'sideload',
        accountProvider: 'ea'
      } as any,
      {
        app_name: 'account-ubisoft-99',
        title: 'Far Cry 6',
        runner: 'sideload',
        accountProvider: 'ubisoft'
      } as any
    ]

    syncAutoStoreAssignments([], [], [], [], [], games)

    const savedStores = JSON.parse(localStorageMock['heroic_custom_stores'])
    expect(savedStores.map((s: any) => s.name)).toContain('EA Games')
    expect(savedStores.map((s: any) => s.name)).toContain('Ubisoft')

    const savedAssignments = JSON.parse(
      localStorageMock['heroic_game_assignments']
    )
    expect(savedAssignments['account-ea-10042']).toBe(
      CONNECTED_ACCOUNT_STORES.ea.id
    )
    expect(savedAssignments['account-ubisoft-99']).toBe(
      CONNECTED_ACCOUNT_STORES.ubisoft.id
    )

    expect((global as any).window.dispatchEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'gameAssignmentsChanged' })
    )
  })

  it('clears showUpdatesOnly across all store filter scopes when updates are completed', () => {
    saveStoreFilterSettings(null, { showUpdatesOnly: true })
    saveStoreFilterSettings('store-piratas', { showUpdatesOnly: true })
    saveStoreFilterSettings('epic', { showUpdatesOnly: true })

    expect(loadStoreFilterSettings(null).showUpdatesOnly).toBe(true)
    expect(loadStoreFilterSettings('store-piratas').showUpdatesOnly).toBe(true)
    expect(loadStoreFilterSettings('epic').showUpdatesOnly).toBe(true)
    expect(localStorageMock['show_updates_only']).toBe('true')

    // Clearing updates-only on one store or globally resets all stuck showUpdatesOnly flags
    saveStoreFilterSettings('store-piratas', { showUpdatesOnly: false })
    clearUpdatesOnlyFromAllStoreFilters()

    expect(loadStoreFilterSettings(null).showUpdatesOnly).toBe(false)
    expect(loadStoreFilterSettings('store-piratas').showUpdatesOnly).toBe(false)
    expect(loadStoreFilterSettings('epic').showUpdatesOnly).toBe(false)
    expect(localStorageMock['show_updates_only']).toBe('false')
  })

  it('auto-assigns new Recomp games to Recomps store without overwriting manual store reassignments', () => {
    const recompStore = {
      id: 'store-recomp-1',
      name: 'Recomps',
      icon: null,
      isVisible: true
    }
    const switchStore = {
      id: 'store-switch-2',
      name: 'Nintendo Switch',
      icon: null,
      isVisible: true
    }
    localStorageMock['heroic_custom_stores'] = JSON.stringify([
      recompStore,
      switchStore
    ])

    const recompGame: GameInfo = {
      app_name: 'recomp-mario-wonder',
      title: 'Super Mario Bros. Wonder',
      runner: 'sideload',
      install: {
        recompId: 'mario-wonder',
        platform: 'windows'
      }
    } as any

    // 1. Primeira sincronização sem atribuição prévia: vai por padrão para Recomps
    syncAutoStoreAssignments([], [], [], [], [], [recompGame])
    let savedAssignments = JSON.parse(
      localStorageMock['heroic_game_assignments']
    )
    expect(savedAssignments['recomp-mario-wonder']).toBe('store-recomp-1')
    expect(isGameAssignedToStore(recompGame, recompStore, savedAssignments)).toBe(
      true
    )
    expect(
      isAssignedToNonRecompStore(
        recompGame.app_name,
        savedAssignments['recomp-mario-wonder']
      )
    ).toBe(false)

    // 2. Usuário move o jogo para outra loja via Edição em Massa
    localStorageMock['heroic_game_assignments'] = JSON.stringify({
      'recomp-mario-wonder': 'store-switch-2'
    })

    // 3. Nova sincronização automática NÃO pode sobrescrever a loja escolhida pelo usuário
    syncAutoStoreAssignments([], [], [], [], [], [recompGame])
    savedAssignments = JSON.parse(localStorageMock['heroic_game_assignments'])
    expect(savedAssignments['recomp-mario-wonder']).toBe('store-switch-2')
    expect(isGameAssignedToStore(recompGame, recompStore, savedAssignments)).toBe(
      false
    )
    expect(isGameAssignedToStore(recompGame, switchStore, savedAssignments)).toBe(
      true
    )
    expect(
      isAssignedToNonRecompStore(
        recompGame.app_name,
        savedAssignments['recomp-mario-wonder']
      )
    ).toBe(true)
  })

  it('assigns ZeiGames, Ziperto, WiiUDownloader and ORBISPatches games to Piratas by default while allowing manual reallocation', async () => {
    expect(
      isPiratasDefaultStoreSource('com.ghost.zeigames-source', 'ZeiGames')
    ).toBe(true)
    expect(
      isPiratasDefaultStoreSource('com.ghost.ziperto-source', 'Ziperto')
    ).toBe(true)
    expect(
      isPiratasDefaultStoreSource(
        'com.ghost.wiiudownloader-source',
        'WiiUDownloader'
      )
    ).toBe(true)
    expect(
      isPiratasDefaultStoreSource(
        'com.ghost.orbispatches-source',
        'ORBISPatches'
      )
    ).toBe(true)

    const piratasStore = {
      id: 'store-1781341526849',
      name: 'Piratas',
      icon: null,
      isVisible: true
    }
    const wiiuStore = {
      id: 'store-wiiu-custom',
      name: 'Wii U',
      icon: null,
      isVisible: true
    }
    localStorageMock['heroic_custom_stores'] = JSON.stringify([
      piratasStore,
      wiiuStore
    ])

    ;(global as any).window.api = {
      externalGamesState: jest.fn().mockResolvedValue({
        installations: [
          {
            appName: 'ext-zeigames-1',
            game: {
              providerId: 'com.ghost.zeigames-source',
              providerName: 'ZeiGames'
            }
          },
          {
            appName: 'ext-ziperto-1',
            game: {
              providerId: 'com.ghost.ziperto-source',
              providerName: 'Ziperto'
            }
          },
          {
            appName: 'ext-wiiu-1',
            game: {
              providerId: 'com.ghost.wiiudownloader-source',
              providerName: 'WiiUDownloader'
            }
          },
          {
            appName: 'ext-orbis-1',
            game: {
              providerId: 'com.ghost.orbispatches-source',
              providerName: 'ORBISPatches'
            }
          }
        ]
      })
    }

    // 1. Primeira sincronização coloca os 4 jogos na loja Piratas por padrão
    await syncPiratasStoreAssignments(true)
    let savedAssignments = JSON.parse(
      localStorageMock['heroic_game_assignments']
    )
    expect(savedAssignments['ext-zeigames-1']).toBe(piratasStore.id)
    expect(savedAssignments['ext-ziperto-1']).toBe(piratasStore.id)
    expect(savedAssignments['ext-wiiu-1']).toBe(piratasStore.id)
    expect(savedAssignments['ext-orbis-1']).toBe(piratasStore.id)

    // 2. Usuário realoca o jogo do WiiUDownloader para outra loja customizada
    savedAssignments['ext-wiiu-1'] = wiiuStore.id
    localStorageMock['heroic_game_assignments'] =
      JSON.stringify(savedAssignments)

    // 3. Nem assignGameToPiratasStore (evento de atualização/re-registro) nem syncPiratasStoreAssignments sobrescrevem
    expect(assignGameToPiratasStore('ext-wiiu-1')).toBe(false)
    await syncPiratasStoreAssignments(true)

    savedAssignments = JSON.parse(localStorageMock['heroic_game_assignments'])
    expect(savedAssignments['ext-wiiu-1']).toBe(wiiuStore.id)
    expect(savedAssignments['ext-zeigames-1']).toBe(piratasStore.id)
    expect(savedAssignments['ext-ziperto-1']).toBe(piratasStore.id)
    expect(savedAssignments['ext-orbis-1']).toBe(piratasStore.id)

    // 4. Novo jogo ainda sem atribuição recebe Piratas por padrão ao disparar o evento
    expect(assignGameToPiratasStore('ext-orbis-novo')).toBe(true)
    savedAssignments = JSON.parse(localStorageMock['heroic_game_assignments'])
    expect(savedAssignments['ext-orbis-novo']).toBe(piratasStore.id)
  })
})
