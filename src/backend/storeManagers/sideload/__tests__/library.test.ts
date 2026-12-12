import SideloadLibraryManager, { updateSideloadGameTitle } from '../library'
import { libraryStore } from '../electronStores'
import { sanitizeExistingSideloadLibrary } from '../scanner'
import { GameInfo } from 'common/types'

jest.mock('backend/storeManagers', () => ({
  libraryManagerMap: {
    sideload: {
      addNewApp: jest.fn()
    }
  }
}))

let mockStore: Record<string, any> = { games: [] }

jest.mock('../electronStores', () => ({
  libraryStore: {
    get: (key: string, def: any) => mockStore[key] ?? def,
    set: (key: string, val: any) => {
      mockStore[key] = val
    }
  },
  sideloadConfigStore: {
    get: jest.fn(),
    set: jest.fn()
  }
}))

jest.mock('backend/logger', () => ({
  logWarning: jest.fn(),
  logInfo: jest.fn(),
  logError: jest.fn(),
  LogPrefix: { DownloadManager: 'DownloadManager' }
}))

jest.mock('backend/shortcuts/shortcuts/shortcuts', () => ({
  addShortcuts: jest.fn()
}))

jest.mock('backend/ipc', () => ({
  sendFrontendMessage: jest.fn(),
  addTestOnlyListener: jest.fn(),
  addListener: jest.fn(),
  addHandler: jest.fn(),
  addOneTimeListener: jest.fn()
}))

import gracefulFs from 'graceful-fs'

describe('SideloadLibraryManager - Connected Accounts & is_installed integrity', () => {
  let manager: SideloadLibraryManager

  beforeEach(() => {
    mockStore = { games: [] }
    manager = new SideloadLibraryManager()
    jest
      .spyOn(gracefulFs, 'existsSync')
      .mockImplementation((p: any) =>
        Boolean(p && String(p).includes('installed_game.exe'))
      )
    jest.spyOn(gracefulFs, 'readdirSync').mockImplementation(() => [])
  })

  test('Connected account game without executable must remain is_installed: false even if customized', () => {
    // 1. Initial connected account game imported from Battle.net (uninstalled)
    const initialGame: GameInfo = {
      runner: 'sideload',
      app_name: 'account-battlenet-5272175',
      title: 'Overwatch®',
      accountProvider: 'battlenet',
      accountGameId: '5272175',
      art_cover: '',
      art_square: '',
      canRunOffline: false,
      install: {
        executable: '',
        platform: 'windows',
        is_dlc: false
      },
      is_installed: false
    }
    libraryStore.set('games', [initialGame])

    // 2. User customizes the cover via SteamGridDB / inline settings
    // previously this passed is_installed: true (or omitted it, defaulting to true)
    manager.addNewApp({
      runner: 'sideload',
      app_name: 'account-battlenet-5272175',
      title: 'Overwatch®',
      install: {
        executable: '',
        platform: 'windows'
      },
      art_cover: 'https://cdn2.steamgriddb.com/grid/custom_cover.jpg',
      art_square: 'https://cdn2.steamgriddb.com/grid/custom_square.jpg',
      is_installed: true // Should be defensively rejected because it has no real executable!
    } as any)

    const updated = libraryStore.get('games', [])[0]
    expect(updated.is_installed).toBe(false)
    expect(updated.art_cover).toBe(
      'https://cdn2.steamgriddb.com/grid/custom_cover.jpg'
    )
    expect(updated.folder_name).toBeUndefined()
  })

  test('Connected account game with a real existing executable can be marked as is_installed: true', () => {
    const initialGame: GameInfo = {
      runner: 'sideload',
      app_name: 'account-battlenet-12345',
      title: 'Diablo IV',
      accountProvider: 'battlenet',
      art_cover: '',
      art_square: '',
      canRunOffline: false,
      install: {},
      is_installed: false
    }
    libraryStore.set('games', [initialGame])

    manager.addNewApp({
      runner: 'sideload',
      app_name: 'account-battlenet-12345',
      title: 'Diablo IV',
      install: {
        executable: 'C:\\Games\\Diablo IV\\installed_game.exe',
        platform: 'windows'
      },
      art_cover: 'https://cdn.example.com/diablo.jpg',
      is_installed: true
    } as any)

    const updated = libraryStore.get('games', [])[0]
    expect(updated.is_installed).toBe(true)
    expect(updated.install.executable).toBe(
      'C:\\Games\\Diablo IV\\installed_game.exe'
    )
  })

  test('sanitizeExistingSideloadLibrary resets false installed connected accounts', () => {
    const corruptedGame: GameInfo = {
      runner: 'sideload',
      app_name: 'account-battlenet-999',
      title: 'Call of Duty: Cold War',
      accountProvider: 'battlenet',
      art_cover: 'https://cdn.example.com/coldwar.jpg',
      art_square: '',
      canRunOffline: false,
      install: {
        executable: ''
      },
      folder_name: '.',
      is_installed: true
    }
    libraryStore.set('games', [corruptedGame])

    sanitizeExistingSideloadLibrary()

    const sanitized = libraryStore.get('games', [])[0]
    expect(sanitized.is_installed).toBe(false)
    expect(sanitized.folder_name).toBeUndefined()
    expect(sanitized.art_cover).toBe('https://cdn.example.com/coldwar.jpg')
  })

  test('Adding two different softwares in the same directory creates two distinct cards without replacing', () => {
    // 1. User adds "DLSS 5 Swapper"
    manager.addNewApp({
      runner: 'sideload',
      app_name: 'swapper-id-123',
      title: 'DLSS 5 Swapper',
      install: {
        executable: 'T:\\Downloads\\Programs\\DLSS5-Swapper-2.2.5-portable.exe',
        platform: 'windows'
      },
      art_cover: 'cover-swapper.jpg',
      art_square: 'square-swapper.jpg',
      is_installed: true
    } as any)

    expect(libraryStore.get('games', [])).toHaveLength(1)
    expect(libraryStore.get('games', [])[0].title).toBe('DLSS 5 Swapper')

    // 2. User adds "DLSS 5 One Click" located in the SAME directory T:\Downloads\Programs\
    manager.addNewApp({
      runner: 'sideload',
      app_name: 'oneclick-id-456',
      title: 'DLSS 5 One Click',
      install: {
        executable: 'T:\\Downloads\\Programs\\dlss5oneclick.exe',
        platform: 'windows'
      },
      art_cover: 'cover-oneclick.jpg',
      art_square: 'square-oneclick.jpg',
      is_installed: true
    } as any)

    const allGames = libraryStore.get('games', [])
    expect(allGames).toHaveLength(2)

    const swapper = allGames.find((g: any) => g.app_name === 'swapper-id-123')
    const oneclick = allGames.find((g: any) => g.app_name === 'oneclick-id-456')

    expect(swapper).toBeDefined()
    expect(swapper!.title).toBe('DLSS 5 Swapper')
    expect(swapper!.install.executable).toBe(
      'T:\\Downloads\\Programs\\DLSS5-Swapper-2.2.5-portable.exe'
    )

    expect(oneclick).toBeDefined()
    expect(oneclick!.title).toBe('DLSS 5 One Click')
    expect(oneclick!.install.executable).toBe(
      'T:\\Downloads\\Programs\\dlss5oneclick.exe'
    )
  })

  test('Editing existing card preserves user-typed new title', () => {
    manager.addNewApp({
      runner: 'sideload',
      app_name: 'test-edit-id',
      title: 'Original Title',
      install: {
        executable: 'C:\\Games\\Test\\game.exe',
        platform: 'windows'
      },
      is_installed: true
    } as any)

    manager.addNewApp({
      runner: 'sideload',
      app_name: 'test-edit-id',
      title: 'Renamed New Title',
      install: {
        executable: 'C:\\Games\\Test\\game.exe',
        platform: 'windows'
      },
      is_installed: true
    } as any)

    const games = libraryStore.get('games', [])
    expect(games).toHaveLength(1)
    expect(games[0].title).toBe('Renamed New Title')
  })

  test('Manual add with allowDuplicateExecutable creates a separate card when title differs even with same executable', () => {
    const sharedExe =
      'T:\\Jogos\\Decompiladores\\Longshot (Zelda Ocarina of Time Switch 2)\\LongshotLauncher.exe'

    const zeldaId = manager.addNewApp({
      runner: 'sideload',
      app_name: 'zelda-id-1',
      title: 'Zelda Ocarina of Time',
      install: { executable: sharedExe, platform: 'Windows' },
      is_installed: true
    } as any)
    expect(zeldaId).toBe('zelda-id-1')

    const longshotId = manager.addNewApp({
      runner: 'sideload',
      app_name: 'longshot-id-2',
      title: 'Longshot Launcher',
      install: { executable: sharedExe, platform: 'Windows' },
      is_installed: true,
      allowDuplicateExecutable: true
    } as any)
    expect(longshotId).toBe('longshot-id-2')

    const games = libraryStore.get('games', [])
    expect(games).toHaveLength(2)
    expect(games.find((g: any) => g.app_name === 'zelda-id-1')?.title).toBe(
      'Zelda Ocarina of Time'
    )
    expect(games.find((g: any) => g.app_name === 'longshot-id-2')?.title).toBe(
      'Longshot Launcher'
    )
  })

  test('Manual add with same title and same executable returns existing app_name so store assignment is never orphaned', () => {
    const sharedExe =
      'T:\\Jogos\\Decompiladores\\Longshot (Zelda Ocarina of Time Switch 2)\\LongshotLauncher.exe'

    manager.addNewApp({
      runner: 'sideload',
      app_name: 'existing-longshot-id',
      title: 'Longshot Launcher',
      install: { executable: sharedExe, platform: 'Windows' },
      is_installed: true
    } as any)

    const returnedId = manager.addNewApp({
      runner: 'sideload',
      app_name: 'new-random-id',
      title: 'Longshot Launcher',
      install: { executable: sharedExe, platform: 'Windows' },
      is_installed: true,
      allowDuplicateExecutable: true
    } as any)

    expect(returnedId).toBe('existing-longshot-id')
    expect(libraryStore.get('games', [])).toHaveLength(1)
  })

  test('updateSideloadGameTitle updates title in-place without triggering refreshLibrary or dropping recomp metadata', () => {
    const { sendFrontendMessage } = jest.requireMock('backend/ipc')
    sendFrontendMessage.mockClear()

    libraryStore.set('games', [
      {
        runner: 'sideload',
        app_name: 'recomp-mk8-online',
        title: 'Mario Kart 8 Online',
        art_cover: 'https://cdn.example.com/mk8.jpg',
        art_square: 'https://cdn.example.com/mk8.jpg',
        canRunOffline: true,
        is_installed: true,
        folder_name: 'D:\\Recomps\\mk8',
        install: {
          executable: 'D:\\Recomps\\mk8\\mk8.exe',
          install_path: 'D:\\Recomps\\mk8',
          recompId: 'mk8-online',
          romPlatform: 'wiiu',
          platform: 'Windows'
        }
      } as any
    ])

    expect(updateSideloadGameTitle('recomp-mk8-online', 'Mario Kart 8')).toBe(
      true
    )
    const updated = libraryStore.get('games', [])[0]
    expect(updated.title).toBe('Mario Kart 8')
    expect(updated.install.recompId).toBe('mk8-online')
    expect(updated.install.romPlatform).toBe('wiiu')
    expect(updated.folder_name).toBe('D:\\Recomps\\mk8')
    expect(sendFrontendMessage).not.toHaveBeenCalled()

    // Chamada idempotente com o mesmo título não regrava nem emite evento
    expect(updateSideloadGameTitle('recomp-mk8-online', 'Mario Kart 8')).toBe(
      false
    )
  })

  test('SideloadLibraryManager.refresh returns null without warning spam', async () => {
    const { logWarning } = jest.requireMock('backend/logger')
    logWarning.mockClear()

    await expect(manager.refresh()).resolves.toBeNull()
    expect(logWarning).not.toHaveBeenCalled()
  })
})
