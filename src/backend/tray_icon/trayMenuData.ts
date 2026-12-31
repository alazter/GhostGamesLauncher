import i18next from 'i18next'
import type { GameInfo, InstalledInfo, Runner } from 'common/types'
import type { PluginLibraryGame } from 'common/types/plugins'
import {
  MAX_TRAY_FAVOURITES,
  type TrayFavourite,
  type TrayGame,
  type TrayLabels,
  type TrayMenuHome
} from 'common/trayMenu'
import { TypeCheckedStoreBackend } from 'backend/electron_store'
import { configStore, tsStore } from 'backend/constants/key_value_stores'
import { gameOverridesStore } from 'backend/game_overrides/electronStores'
import {
  getRecentGames,
  maxRecentGames
} from 'backend/recent_games/recent_games'
import { libraryStore as legendaryLibrary } from 'backend/storeManagers/legendary/electronStores'
import { libraryStore as nileLibrary } from 'backend/storeManagers/nile/electronStores'
import {
  libraryStore as gogLibrary,
  installedGamesStore as gogInstalled
} from 'backend/storeManagers/gog/electronStores'
import {
  libraryStore as zoomLibrary,
  installedGamesStore as zoomInstalled
} from 'backend/storeManagers/zoom/electronStores'
import {
  configStore as steamConfig,
  libraryStore as steamLibrary
} from 'backend/storeManagers/steam/electronStores'
import { libraryStore as sideloadLibrary } from 'backend/storeManagers/sideload/electronStores'

const RUNNER_NAMES: Record<Runner, string> = {
  legendary: 'Epic Games',
  gog: 'GOG',
  nile: 'Amazon',
  zoom: 'Zoom',
  steam: 'Steam',
  sideload: ''
}

/** Nome da loja que a pessoa atribuiu a cada jogo na Biblioteca. */
export type AssignedStores = Record<string, string>

/** O pouco que a bandeja precisa de cada jogo; a biblioteca inteira tem MBs. */
interface IndexedGame {
  appName: string
  title: string
  runner: Runner
  installed: boolean
  recomp: boolean
  installPath: string
  executable: string
}

// Arquivo próprio e pequeno: gravar um favorito não regrava as configurações.
// Só é aberto quando o menu é usado pela primeira vez.
let favouritesStore: TypeCheckedStoreBackend<'trayMenuStore'> | undefined
const favourites = () =>
  (favouritesStore ??= new TypeCheckedStoreBackend('trayMenuStore', {
    cwd: 'store',
    name: 'tray-menu'
  }))

const compact = (games: GameInfo[], runner: Runner): IndexedGame[] =>
  games
    .filter((game) => game?.app_name && game.title)
    .map((game) => ({
      appName: game.app_name,
      title: game.title,
      runner,
      installed: Boolean(game.is_installed),
      recomp: Boolean(game.install?.recompId),
      installPath: game.install?.install_path || '',
      executable: game.install?.executable || ''
    }))

const indexes = new Map<Runner, { file?: string; games: IndexedGame[] }>()

/** Só relê o arquivo de uma biblioteca quando ele mudou desde a última vez. */
function readLibrary(
  runner: Runner,
  store: { fileSignature: () => string | undefined },
  read: () => GameInfo[]
): IndexedGame[] {
  const file = store.fileSignature()
  const known = indexes.get(runner)
  if (file && known?.file === file) return known.games
  const games = compact(read(), runner)
  indexes.set(runner, { file, games })
  return games
}

function withInstalled(
  games: IndexedGame[],
  installed: InstalledInfo[]
): IndexedGame[] {
  const known = new Map(installed.map((info) => [info.appName, info]))
  return games
    .filter((game) => game.installed || known.has(game.appName))
    .map((game) => ({
      ...game,
      installPath: known.get(game.appName)?.install_path || game.installPath,
      executable: known.get(game.appName)?.executable || game.executable
    }))
}

function installedGames(): IndexedGame[] {
  const all = [
    ...readLibrary('sideload', sideloadLibrary, () =>
      sideloadLibrary.get('games', [])
    ),
    ...readLibrary('legendary', legendaryLibrary, () =>
      legendaryLibrary.get('library', [])
    ),
    ...withInstalled(
      readLibrary('gog', gogLibrary, () => gogLibrary.get('games', [])),
      gogInstalled.get('installed', [])
    ).map((game) => ({ ...game, installed: true })),
    ...readLibrary('nile', nileLibrary, () => nileLibrary.get('library', [])),
    ...withInstalled(
      readLibrary('zoom', zoomLibrary, () => zoomLibrary.get('games', [])),
      zoomInstalled.get('installed', [])
    ).map((game) => ({ ...game, installed: true })),
    ...(steamConfig.get('isLoggedIn', false)
      ? readLibrary('steam', steamLibrary, () => steamLibrary.get('games', []))
      : [])
  ]
  const seen = new Set<string>()
  return all.filter(({ appName, runner, installed }) => {
    const id = `${runner}:${appName}`
    if (!installed || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

const minutesPlayed = (appName: string) =>
  tsStore.get_nodefault(appName)?.totalPlayed || 0

const titleOverrides = () => gameOverridesStore.get('overrides', {})

const { compare } = new Intl.Collator()

let ready: { version: string; games: TrayGame[] } | undefined

/** Muda quando qualquer arquivo usado na lista muda; custa só alguns `stat`. */
const dataVersion = (stores: AssignedStores) =>
  [
    ...[
      sideloadLibrary,
      legendaryLibrary,
      gogLibrary,
      gogInstalled,
      nileLibrary,
      zoomLibrary,
      zoomInstalled,
      steamConfig,
      steamLibrary,
      gameOverridesStore,
      tsStore,
      configStore
    ].map((store) => store.fileSignature() ?? ''),
    JSON.stringify(stores)
  ].join('|')

/** Todos os jogos instalados, com os títulos da Biblioteca e sem os ocultos. */
export function getInstalledTrayGames(stores: AssignedStores = {}): TrayGame[] {
  const version = dataVersion(stores)
  if (ready?.version !== version) {
    ready = { version, games: listInstalledGames(stores) }
  }
  return ready.games
}

function listInstalledGames(stores: AssignedStores): TrayGame[] {
  const overrides = titleOverrides()
  const hidden = new Set(
    configStore.get('games.hidden', []).map(({ appName }) => appName)
  )
  return installedGames()
    .filter(({ appName }) => !hidden.has(appName))
    .map(({ appName, title, runner, recomp }) => ({
      appName,
      runner,
      title: overrides[appName]?.title || title,
      minutes: minutesPlayed(appName),
      source:
        stores[appName] || (recomp ? 'Recomp' : RUNNER_NAMES[runner]) || ''
    }))
    .sort((a, b) => compare(a.title, b.title))
}

/** Jogos instalados com título e pasta, para plugins com `library:read`. */
export function getInstalledLibrary(): PluginLibraryGame[] {
  const overrides = titleOverrides()
  return installedGames()
    .map(({ appName, title, runner, installPath, executable }) => ({
      id: `${runner}:${appName}`,
      title: overrides[appName]?.title || title,
      runner,
      installPath,
      executable
    }))
    .sort((a, b) => compare(a.title, b.title))
}

const withDetails = (games: TrayFavourite[]): TrayGame[] => {
  const overrides = titleOverrides()
  return games.map(({ appName, title, runner }) => ({
    appName,
    runner,
    title: overrides[appName]?.title || title,
    minutes: minutesPlayed(appName)
  }))
}

export const getTrayFavourites = () =>
  withDetails(favourites().get('favourites', []))

/**
 * Marca ou desmarca um favorito. É a única gravação feita pelo menu da bandeja.
 * Com a lista cheia, nada muda.
 */
export function toggleTrayFavourite(game: TrayFavourite): TrayGame[] {
  const current = favourites().get('favourites', [])
  const others = current.filter(({ appName }) => appName !== game.appName)
  const removing = others.length < current.length
  if (removing || current.length < MAX_TRAY_FAVOURITES) {
    const { appName, title, runner } = game
    favourites().set(
      'favourites',
      removing ? others : [...current, { appName, title, runner }]
    )
  }
  return getTrayFavourites()
}

const labels = (): TrayLabels => ({
  search: i18next.t('tray.search', 'Search game'),
  clear: i18next.t('tray.clear', 'Clear search'),
  recent: i18next.t('tray.recent', 'Recently Played'),
  favourites: i18next.t('tray.favourites', 'Favorite Games'),
  results: i18next.t('tray.results', 'Results'),
  hours: i18next.t('tray.hours', 'Hours Played'),
  empty: i18next.t('tray.empty', 'No installed game found.'),
  more: i18next.t('tray.more', 'More games found. Keep typing.'),
  full: i18next.t(
    'tray.full',
    'You already have 5 favorites. Remove one to add another.'
  ),
  addFavourite: i18next.t('tray.addFavourite', 'Add to favorites'),
  removeFavourite: i18next.t('tray.removeFavourite', 'Remove from favorites'),
  show: i18next.t('tray.show'),
  about: i18next.t('tray.about', 'About'),
  reload: i18next.t('tray.reload', 'Reload'),
  debug: 'Debug',
  quit: i18next.t('tray.quit', 'Quit')
})

export async function getTrayHome(): Promise<TrayMenuHome> {
  const maxRecents = await maxRecentGames()
  const recents = await getRecentGames()
  return {
    recents: withDetails(recents.slice(0, maxRecents + MAX_TRAY_FAVOURITES)),
    maxRecents,
    favourites: getTrayFavourites(),
    labels: labels(),
    language: i18next.language || 'en'
  }
}
