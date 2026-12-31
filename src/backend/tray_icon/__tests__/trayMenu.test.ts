import {
  formatPlaytime,
  MAX_TRAY_FAVOURITES,
  searchGames,
  type TrayGame
} from 'common/trayMenu'
import type { GameInfo } from 'common/types'
import { configStore, tsStore } from 'backend/constants/key_value_stores'
import { TypeCheckedStoreBackend } from 'backend/electron_store'
import { gameOverridesStore } from 'backend/game_overrides/electronStores'
import { libraryStore as sideload } from 'backend/storeManagers/sideload/electronStores'
import {
  installedGamesStore as gogInstalled,
  libraryStore as gog
} from 'backend/storeManagers/gog/electronStores'
import { libraryStore as steam } from 'backend/storeManagers/steam/electronStores'
import {
  getInstalledLibrary,
  getInstalledTrayGames,
  toggleTrayFavourite
} from '../trayMenuData'
import { trayMenuBounds } from '../trayMenuWindow'

jest.mock('backend/logger')
jest.mock('backend/config')
jest.mock('backend/protocol', () => ({ handleProtocol: jest.fn() }))

const games: TrayGame[] = [
  'Paper Mario: The Origami King',
  'Mario Kart Wii',
  'Grand Theft Auto VI',
  'Pokémon Sword'
].map((title) => ({ appName: title, title, minutes: 0 }))
const titles = (text: string) => searchGames(games, text).map((g) => g.title)

describe('Tray menu search', () => {
  it('puts titles that start with the text first', () => {
    expect(titles('mario')).toEqual([
      'Mario Kart Wii',
      'Paper Mario: The Origami King'
    ])
  })

  it('accepts initials, missing accents and words in any order', () => {
    expect(titles('gta')).toEqual(['Grand Theft Auto VI'])
    expect(titles('POKEMON')).toEqual(['Pokémon Sword'])
    expect(titles('king paper')).toEqual(['Paper Mario: The Origami King'])
  })

  it('finds nothing for unknown or blank text', () => {
    expect(titles('zelda')).toEqual([])
    expect(titles('  ')).toEqual([])
  })
})

describe('formatPlaytime', () => {
  it('uses minutes below one hour and whole hours above', () => {
    expect(formatPlaytime(0)).toBe('0 h')
    expect(formatPlaytime(45)).toBe('45 min')
    expect(formatPlaytime(119)).toBe('1 h')
    expect(formatPlaytime(75000, 'pt_BR')).toBe('1.250 h')
  })
})

describe('Tray menu position', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }

  it('stays above the taskbar and inside the screen', () => {
    expect(trayMenuBounds({ x: 1900, y: 1060 }, area, 580)).toEqual({
      x: 1552,
      y: 452,
      width: 360,
      height: 580
    })
  })

  it('opens downwards when the taskbar is on top', () => {
    const top = { x: 0, y: 40, width: 1920, height: 1040 }
    expect(trayMenuBounds({ x: 1000, y: 20 }, top, 580).y).toBe(48)
  })

  it('never gets taller than the screen', () => {
    const small = { x: 0, y: 0, width: 800, height: 400 }
    expect(trayMenuBounds({ x: 700, y: 390 }, small, 580)).toMatchObject({
      y: 8,
      height: 384
    })
  })
})

describe('Tray menu data', () => {
  const game = (app_name: string, extra: Partial<GameInfo> = {}) =>
    ({
      app_name,
      title: app_name,
      is_installed: true,
      install: {},
      ...extra
    }) as GameInfo

  beforeEach(() => {
    sideload.set('games', [])
    gog.set('games', [])
    gogInstalled.set('installed', [])
    configStore.set('games.hidden', [])
    gameOverridesStore.set('overrides', {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('gives plugins the title and folder of every installed game', () => {
    sideload.set('games', [
      game('mk', { install: { install_path: 'D:\\mk', executable: 'mk.exe' } }),
      game('gone', { is_installed: false })
    ])
    gog.set('games', [game('w3', { is_installed: false })])
    gogInstalled.set('installed', [
      { appName: 'w3', install_path: 'D:\\w3', executable: 'w3.exe' }
    ] as never)
    gameOverridesStore.set('overrides', { mk: { title: 'Mario Kart' } })

    expect(getInstalledLibrary()).toEqual([
      {
        id: 'sideload:mk',
        title: 'Mario Kart',
        runner: 'sideload',
        installPath: 'D:\\mk',
        executable: 'mk.exe'
      },
      {
        id: 'gog:w3',
        title: 'w3',
        runner: 'gog',
        installPath: 'D:\\w3',
        executable: 'w3.exe'
      }
    ])
  })

  it('lists installed games once, with Library titles and playtime', () => {
    sideload.set('games', [
      game('mk', { title: 'mkwii.exe', install: { recompId: 'r' } }),
      game('mk'),
      game('gone', { is_installed: false }),
      game('secret')
    ])
    gog.set('games', [
      game('w3', { is_installed: false }),
      game('no', { is_installed: false })
    ])
    gogInstalled.set('installed', [{ appName: 'w3' }] as never)
    steam.set('games', [game('logged out')])
    configStore.set('games.hidden', [{ appName: 'secret', title: 'secret' }])
    gameOverridesStore.set('overrides', { mk: { title: 'Mario Kart Wii' } })
    tsStore.set('mk', { firstPlayed: '', lastPlayed: '', totalPlayed: 90 })

    expect(getInstalledTrayGames({ w3: 'Minha loja' })).toEqual([
      {
        appName: 'mk',
        runner: 'sideload',
        title: 'Mario Kart Wii',
        minutes: 90,
        source: 'Recomp'
      },
      {
        appName: 'w3',
        runner: 'gog',
        title: 'w3',
        minutes: 0,
        source: 'Minha loja'
      }
    ])
  })

  it('reads a library file again only after it changes', () => {
    gog.set('games', [game('a')])
    const read = jest.spyOn(gog, 'get')
    getInstalledTrayGames()
    getInstalledTrayGames()
    expect(read).toHaveBeenCalledTimes(1)
    gog.set('games', [game('a'), game('second')])
    expect(getInstalledTrayGames()).toHaveLength(2)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reuses the finished list until some data changes', () => {
    sideload.set('games', [game('mk')])
    const first = getInstalledTrayGames()
    expect(getInstalledTrayGames()).toBe(first)

    tsStore.set('mk', { firstPlayed: '', lastPlayed: '', totalPlayed: 12345 })
    expect(getInstalledTrayGames()[0].minutes).toBe(12345)
    gameOverridesStore.set('overrides', { mk: { title: 'New title' } })
    expect(getInstalledTrayGames()[0].title).toBe('New title')
    configStore.set('games.hidden', [{ appName: 'mk', title: 'mk' }])
    expect(getInstalledTrayGames()).toEqual([])
  })

  it('keeps up to 5 favorites and only writes when the list changes', () => {
    const write = jest.spyOn(TypeCheckedStoreBackend.prototype, 'set')
    for (let i = 1; i <= MAX_TRAY_FAVOURITES + 1; i++) {
      toggleTrayFavourite({ appName: `g${i}`, title: `Game ${i}` })
    }
    expect(write).toHaveBeenCalledTimes(MAX_TRAY_FAVOURITES)
    const left = toggleTrayFavourite({ appName: 'g2', title: 'Game 2' })
    expect(left.map(({ appName }) => appName)).toEqual(['g1', 'g3', 'g4', 'g5'])
  })
})
