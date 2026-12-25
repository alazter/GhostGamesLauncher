import React, { PureComponent } from 'react'

import {
  ConnectivityStatus,
  FavouriteGame,
  GameInfo,
  GameStatus,
  HiddenGame,
  RefreshOptions,
  Runner,
  WineVersionInfo,
  LibraryTopSectionOptions,
  ExperimentalFeatures,
  Status
} from 'common/types'
import {
  DialogModalOptions,
  ExternalLinkDialogOptions,
  HelpItem
} from 'frontend/types'
import { withTranslation } from 'react-i18next'
import { getGameInfo, getLegendaryConfig } from '../helpers'
import { i18n, t, TFunction } from 'i18next'

import ContextProvider from './ContextProvider'
import { clearAvailabilityCache } from 'frontend/hooks/constants'
import { syncLocalStorageToBackend } from 'frontend/utils/localStorageBackup'
import { watchForNewGames } from 'frontend/helpers/newGamesWatcher'
import { syncAutoStoreAssignments } from 'frontend/helpers/autoStoreAssignments'

import {
  configStore,
  gogConfigStore,
  gogInstalledGamesStore,
  gogLibraryStore,
  libraryStore,
  nileConfigStore,
  nileLibraryStore,
  wineDownloaderInfoStore,
  sideloadLibrary,
  zoomConfigStore,
  zoomInstalledGamesStore,
  zoomLibraryStore,
  steamConfigStore,
  steamLibraryStore,
  gameOverridesStore
} from '../helpers/electronStores'
import { IpcRendererEvent } from 'electron'
import { NileRegisterData } from 'common/types/nile'
import useGlobalState from './GlobalStateV2'
import type { ExternalGamesState } from 'common/types/plugins'

const storage: Storage = window.localStorage
const globalSettings = configStore.get_nodefault('settings')

const RTL_LANGUAGES = ['fa', 'ar']

function deduplicateSideloadGames(games: GameInfo[]): GameInfo[] {
  const seen = new Set<string>()
  return games.filter((g) => {
    const key = g.app_name
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

type T = TFunction<'gamepage'> & TFunction<'translations'>

interface Props {
  children: React.ReactNode
  i18n: i18n
  t: T
}

interface StateProps {
  epic: {
    library: GameInfo[]
    username?: string
  }
  gog: {
    library: GameInfo[]
    username?: string
  }
  amazon: {
    library: GameInfo[]
    user_id?: string
    username?: string
  }
  zoom: {
    library: GameInfo[]
    username?: string
    enabled: boolean
  }
  steam: {
    library: GameInfo[]
    username?: string
    steamId?: string
    steamId32?: string
    enabled: boolean
  }
  wineVersions: WineVersionInfo[]
  error: boolean
  gameUpdates: string[]
  language: string
  libraryStatus: GameStatus[]
  libraryTopSection: string
  platform: NodeJS.Platform
  isIntelMac: boolean
  refreshing: boolean
  refreshingInTheBackground: boolean
  hiddenGames: HiddenGame[]
  favouriteGames: FavouriteGame[]
  customCategories: Record<string, string[]>
  currentCustomCategories: string[]
  theme: string
  isFullscreen: boolean
  isFrameless: boolean
  zoomPercent: number
  primaryFontFamily: string
  secondaryFontFamily: string
  allTilesInColor: boolean
  titlesAlwaysVisible: boolean
  sidebarCollapsed: boolean
  activeController: string
  connectivity: { status: ConnectivityStatus; retryIn: number }
  dialogModalOptions: DialogModalOptions
  externalLinkDialogOptions: ExternalLinkDialogOptions
  sideloadedLibrary: GameInfo[]
  hideChangelogsOnStartup: boolean
  lastChangelogShown: string | null
  showInstallModal: {
    show: boolean
    gameInfo: GameInfo | null
    appName: string
    runner: Runner
  }
  helpItems: { [key: string]: HelpItem }
  experimentalFeatures: ExperimentalFeatures
  disableDialogBackdropClose: boolean
  disableAnimations: boolean
}

// function to load the new key or fallback to the old one
const loadCurrentCategories = () => {
  const currentCategories = storage.getItem('current_custom_categories') || null
  if (!currentCategories) {
    const currentCategory = storage.getItem('current_custom_category') || null
    if (!currentCategory) {
      return []
    } else {
      return [currentCategory]
    }
  } else {
    return JSON.parse(currentCategories) as string[]
  }
}

import { attachGameOverrides } from '../helpers/gameOverrides'
import {
  GAME_DISK_SIZE_CHANGING_STATUSES,
  gameDiskSizeKey,
  invalidateGameDiskSize
} from '../helpers/gameDiskSizeCache'

type GameOverride = NonNullable<GameInfo['overrides']>

const currentOverrides = () => useGlobalState.getState().gameOverrides

const applyGameOverrides = (
  lib: GameInfo[],
  overrides: Record<string, GameOverride> = currentOverrides(),
  syncSideloadTitle = false
) => attachGameOverrides(lib, overrides, { syncSideloadTitle })

const lastRunnerFetch: Record<string, number> = {
  legendary: 0,
  gog: 0,
  zoom: 0,
  steam: 0,
  nile: 0
}

export class GlobalState extends PureComponent<Props> {
  private updateCheckRequest = 0
  private externalSnapshotRevision = 0
  private externalUpdateAvailability = new Map<string, boolean>()
  private removeExternalGamesListener?: () => void
  private removeRecompListener?: () => void
  /** Recomps com versão nova no catálogo do RecompLauncher (app_name), fora do rastreio do ExternalGames. */
  private recompUpdates = new Set<string>()

  private mergeExternalGameUpdates = (updates: string[]): string[] => {
    const merged = new Set(
      updates.filter(
        (appName) => this.externalUpdateAvailability.get(appName) !== false
      )
    )
    for (const [appName, available] of this.externalUpdateAvailability) {
      if (available) merged.add(appName)
    }
    // Recomps: quem diz se há versão nova é o catálogo do RecompLauncher.
    for (const appName of [...merged])
      if (appName.startsWith('recomp-') && !this.recompUpdates.has(appName))
        merged.delete(appName)
    for (const appName of this.recompUpdates) merged.add(appName)
    return [...merged]
  }

  refreshRecompUpdates = async (): Promise<void> => {
    try {
      const pending = (await window.api.recompPendingUpdates?.()) || []
      const next = new Set(pending)
      if (
        next.size === this.recompUpdates.size &&
        [...next].every((appName) => this.recompUpdates.has(appName))
      )
        return
      this.recompUpdates = next
      this.setState((previous: StateProps) => ({
        gameUpdates: this.mergeExternalGameUpdates(previous.gameUpdates)
      }))
    } catch (error) {
      window.api.logError(`Recomp update state failed: ${String(error)}`)
    }
  }

  handleExternalGamesUpdated = (snapshot: ExternalGamesState): void => {
    this.externalSnapshotRevision++
    // Retain removed IDs so an older in-flight check cannot resurrect them.
    for (const appName of this.externalUpdateAvailability.keys()) {
      this.externalUpdateAvailability.set(appName, false)
    }
    for (const installation of snapshot.installations) {
      if (installation.appName) {
        this.externalUpdateAvailability.set(
          installation.appName,
          Boolean(installation.availableUpdate)
        )
      }
    }
    this.setState((previous: StateProps) => {
      const gameUpdates = this.mergeExternalGameUpdates(previous.gameUpdates)
      if (
        gameUpdates.length === previous.gameUpdates.length &&
        gameUpdates.every(
          (appName, index) => appName === previous.gameUpdates[index]
        )
      ) {
        return null
      }
      return { gameUpdates }
    })
  }

  refreshGameUpdates = async (): Promise<void> => {
    const request = ++this.updateCheckRequest
    try {
      const updates = await window.api.checkGameUpdates()
      if (request !== this.updateCheckRequest) return
      this.setState({ gameUpdates: this.mergeExternalGameUpdates(updates) })
    } catch (error) {
      window.api.logError(`Game update check failed: ${String(error)}`)
    }
  }

  loadLegendaryLibrary = (
    overrides: Record<string, GameOverride> = currentOverrides()
  ): Array<GameInfo> => {
    const games = libraryStore.get('library', [])
    return applyGameOverrides(games, overrides)
  }

  loadGOGLibrary = (
    overrides: Record<string, GameOverride> = currentOverrides()
  ): Array<GameInfo> => {
    const games = gogLibraryStore.get('games', [])

    const installedGames = gogInstalledGamesStore.get('installed', [])
    for (const game of games) {
      for (const installedGame of installedGames) {
        if (installedGame.appName === game.app_name) {
          game.install = installedGame
          game.is_installed = true
        }
      }
    }

    return applyGameOverrides(games, overrides)
  }
  loadAmazonLibrary = (
    overrides: Record<string, GameOverride> = currentOverrides()
  ): Array<GameInfo> => {
    const games = nileLibraryStore.get('library', [])

    return applyGameOverrides(games, overrides)
  }

  loadZoomLibrary = (
    overrides: Record<string, GameOverride> = currentOverrides()
  ): Array<GameInfo> => {
    const games = zoomLibraryStore.get('games', [])
    const installedGames = zoomInstalledGamesStore.get('installed', [])
    for (const game of games) {
      const igame = installedGames.find(
        (igame) => igame.appName === game.app_name
      )
      if (igame) {
        game.install = igame
        game.is_installed = true
      }
    }
    return applyGameOverrides(games, overrides)
  }

  loadSteamLibrary = (
    overrides: Record<string, GameOverride> = currentOverrides()
  ): Array<GameInfo> => {
    const isLoggedIn = steamConfigStore.get('isLoggedIn', false)
    if (!isLoggedIn) {
      return []
    }
    const games = steamLibraryStore.get('games', [])
    return applyGameOverrides(games, overrides)
  }

  state: StateProps = {
    epic: {
      library: this.loadLegendaryLibrary(),
      username: configStore.get_nodefault('userInfo.displayName')
    },
    gog: {
      library: this.loadGOGLibrary(),
      username: gogConfigStore.get_nodefault('userData.username')
    },
    amazon: {
      library: this.loadAmazonLibrary(),
      user_id: nileConfigStore.get_nodefault('userData.user_id'),
      username: nileConfigStore.get_nodefault('userData.name')
    },
    zoom: {
      library: this.loadZoomLibrary(),
      username: zoomConfigStore.get_nodefault('username'),
      enabled: !!globalSettings?.experimentalFeatures?.zoomPlatform
    },
    steam: {
      library: steamConfigStore.get('isLoggedIn', false)
        ? this.loadSteamLibrary()
        : [],
      username: steamConfigStore.get('isLoggedIn', false)
        ? steamConfigStore.get_nodefault('username') || 'Alazter'
        : undefined,
      steamId: steamConfigStore.get('isLoggedIn', false)
        ? steamConfigStore.get_nodefault('steamId')
        : undefined,
      steamId32: steamConfigStore.get('isLoggedIn', false)
        ? steamConfigStore.get_nodefault('steamId32')
        : undefined,
      enabled: true
    },
    wineVersions: wineDownloaderInfoStore.get('wine-releases', []),
    error: false,
    gameUpdates: [],
    language: this.props.i18n.language,
    libraryStatus: [],
    libraryTopSection: globalSettings?.libraryTopSection || 'disabled',
    platform: window.platform,
    isIntelMac: false,
    refreshing: false,
    refreshingInTheBackground: true,
    hiddenGames: configStore.get('games.hidden', []),
    currentCustomCategories: loadCurrentCategories(),
    sidebarCollapsed: JSON.parse(
      storage.getItem('sidebar_collapsed') || 'true'
    ),
    favouriteGames: configStore.get('games.favourites', []),
    customCategories: configStore.get('games.customCategories', {}),
    theme: configStore.get('theme', 'midnightMirage'),
    isFullscreen: false,
    isFrameless: false,
    zoomPercent: configStore.get('zoomPercent', 100),
    secondaryFontFamily:
      configStore.get_nodefault('contentFontFamily') ||
      getComputedStyle(document.documentElement).getPropertyValue(
        '--default-secondary-font-family'
      ),
    primaryFontFamily:
      configStore.get_nodefault('actionsFontFamily') ||
      getComputedStyle(document.documentElement).getPropertyValue(
        '--default-primary-font-family'
      ),
    allTilesInColor: configStore.get('allTilesInColor', false),
    titlesAlwaysVisible: configStore.get('titlesAlwaysVisible', false),
    activeController: '',
    connectivity: { status: 'offline', retryIn: 0 },
    showInstallModal: {
      show: false,
      appName: '',
      runner: 'legendary',
      gameInfo: null
    },
    sideloadedLibrary: applyGameOverrides(
      deduplicateSideloadGames(sideloadLibrary.get('games', []))
    ),
    dialogModalOptions: { showDialog: false },
    externalLinkDialogOptions: { showDialog: false },
    hideChangelogsOnStartup: globalSettings?.hideChangelogsOnStartup || false,
    lastChangelogShown: JSON.parse(storage.getItem('last_changelog') || 'null'),
    helpItems: {},
    experimentalFeatures: {
      enableHelp: false,
      cometSupport: true,
      zoomPlatform: false,
      ...(globalSettings?.experimentalFeatures || {})
    },
    disableDialogBackdropClose: configStore.get(
      'disableDialogBackdropClose',
      false
    ),
    disableAnimations: configStore.get('disableAnimations', false)
  }

  setCurrentCustomCategories = (newCustomCategories: string[]) => {
    storage.setItem(
      'current_custom_categories',
      JSON.stringify(newCustomCategories)
    )
    this.setState({ currentCustomCategories: newCustomCategories })
  }

  setLanguage = (newLanguage: string) => {
    this.setState({ language: newLanguage })
    document.querySelector('html')?.setAttribute('lang', newLanguage)
  }

  setTheme = (newThemeName: string) => {
    configStore.set('theme', newThemeName)
    this.setState({ theme: newThemeName })
    window.setTheme(newThemeName)
  }

  zoomTimer: NodeJS.Timeout | undefined = undefined
  setZoomPercent = (newZoomPercent: number) => {
    if (this.zoomTimer) clearTimeout(this.zoomTimer)

    configStore.set('zoomPercent', newZoomPercent)
    this.setState({ zoomPercent: newZoomPercent })

    this.zoomTimer = setTimeout(() => {
      window.api.setZoomFactor((newZoomPercent / 100).toString())
    }, 500)
  }

  setPrimaryFontFamily = (newFontFamily: string, saveToFile = true) => {
    if (saveToFile) configStore.set('actionsFontFamily', newFontFamily)
    document.documentElement.style.setProperty(
      '--primary-font-family',
      newFontFamily
    )
  }

  setSecondaryFontFamily = (newFontFamily: string, saveToFile = true) => {
    if (saveToFile) configStore.set('contentFontFamily', newFontFamily)
    document.documentElement.style.setProperty(
      '--secondary-font-family',
      newFontFamily
    )
  }

  setAllTilesInColor = (value: boolean) => {
    configStore.set('allTilesInColor', value)
    this.setState({ allTilesInColor: value })
  }

  setTitlesAlwaysVisible = (value: boolean) => {
    configStore.set('titlesAlwaysVisible', value)
    this.setState({ titlesAlwaysVisible: value })
  }

  setDisableDialogBackdropClose = (value: boolean) => {
    configStore.set('disableDialogBackdropClose', value)
    this.setState({ disableDialogBackdropClose: value })
  }

  setDisableAnimations = (value: boolean) => {
    configStore.set('disableAnimations', value)
    this.setState({ disableAnimations: value })
  }

  setSideBarCollapsed = (value: boolean) => {
    this.setState({ sidebarCollapsed: value })
  }

  setHideChangelogsOnStartup = (value: boolean) => {
    this.setState({ hideChangelogsOnStartup: value })
  }

  setLastChangelogShown = (value: string) => {
    this.setState({ lastChangelogShown: value })
  }

  getGameActiveCoverAndRunner = (
    id: string,
    providedRunner?: string,
    providedArtCover?: string,
    providedArtSquare?: string
  ): { runner?: string; art_cover?: string; art_square?: string } => {
    let runner = providedRunner
    let art_cover = providedArtCover
    let art_square = providedArtSquare

    const gameOverrides =
      (gameOverridesStore.get('overrides', {}) as Record<string, any>) || {}
    const override = gameOverrides[id]

    if (!runner || !art_cover || !art_square) {
      const allGames: GameInfo[] = [
        ...(this.state?.epic?.library ?? []),
        ...(this.state?.gog?.library ?? []),
        ...(this.state?.sideloadedLibrary ?? []),
        ...(this.state?.amazon?.library ?? []),
        ...(this.state?.zoom?.library ?? []),
        ...(this.state?.steam?.library ?? [])
      ]
      const found = allGames.find((g) => g && String(g.app_name) === id)
      if (found) {
        runner = runner || found.runner
        const foundOverride = gameOverrides[found.app_name] || override
        art_cover =
          art_cover ||
          foundOverride?.art_cover ||
          found.overrides?.art_cover ||
          found.art_cover
        art_square =
          art_square ||
          foundOverride?.art_square ||
          found.overrides?.art_square ||
          found.art_square
      }
    }

    if (override) {
      if (!art_cover && override.art_cover) art_cover = override.art_cover
      if (!art_square && override.art_square) art_square = override.art_square
    }

    return { runner, art_cover, art_square }
  }

  hideGame = (
    appNameToHide: string,
    appTitle: string,
    runner?: string,
    art_cover?: string,
    art_square?: string
  ) => {
    const id = String(appNameToHide)
    const filtered = this.state.hiddenGames.filter(
      (g) => String(g.appName) !== id
    )

    const resolved = this.getGameActiveCoverAndRunner(
      id,
      runner,
      art_cover,
      art_square
    )

    const newHiddenGames: HiddenGame[] = [
      ...filtered,
      {
        appName: id,
        title: appTitle,
        runner: resolved.runner,
        art_cover: resolved.art_cover,
        art_square: resolved.art_square,
        hiddenAt: Date.now()
      }
    ]

    this.setState({
      hiddenGames: newHiddenGames
    })
    configStore.set('games.hidden', newHiddenGames)
    ;(configStore as any).set('backup.lastModified', Date.now())
    window.dispatchEvent(new Event('backupStateChanged'))
    window.dispatchEvent(new Event('heroicHiddenGamesChanged'))
  }

  unhideGame = (appNameToUnhide: string) => {
    const id = String(appNameToUnhide)
    const newHiddenGames = this.state.hiddenGames.filter(
      ({ appName }) => String(appName) !== id
    )

    this.setState({
      hiddenGames: newHiddenGames
    })
    configStore.set('games.hidden', newHiddenGames)
    ;(configStore as any).set('backup.lastModified', Date.now())
    window.dispatchEvent(new Event('backupStateChanged'))
    window.dispatchEvent(new Event('heroicHiddenGamesChanged'))
  }

  hideMultipleGames = (
    gamesToHide: Array<{
      appName: string
      title: string
      runner?: string
      art_cover?: string
      art_square?: string
    }>
  ) => {
    const map = new Map<string, HiddenGame>()
    this.state.hiddenGames.forEach((g) => map.set(String(g.appName), g))
    gamesToHide.forEach((g) => {
      const id = String(g.appName)
      const resolved = this.getGameActiveCoverAndRunner(
        id,
        g.runner,
        g.art_cover,
        g.art_square
      )
      map.set(id, {
        appName: id,
        title: g.title,
        runner: resolved.runner,
        art_cover: resolved.art_cover,
        art_square: resolved.art_square,
        hiddenAt: Date.now()
      })
    })

    const newHiddenGames = Array.from(map.values())
    this.setState({
      hiddenGames: newHiddenGames
    })
    configStore.set('games.hidden', newHiddenGames)
    ;(configStore as any).set('backup.lastModified', Date.now())
    window.dispatchEvent(new Event('backupStateChanged'))
    window.dispatchEvent(new Event('heroicHiddenGamesChanged'))
  }

  unhideMultipleGames = (appNamesToUnhide: string[]) => {
    const set = new Set(appNamesToUnhide.map((id) => String(id)))
    const newHiddenGames = this.state.hiddenGames.filter(
      ({ appName }) => !set.has(String(appName))
    )

    this.setState({
      hiddenGames: newHiddenGames
    })
    configStore.set('games.hidden', newHiddenGames)
    ;(configStore as any).set('backup.lastModified', Date.now())
    window.dispatchEvent(new Event('backupStateChanged'))
    window.dispatchEvent(new Event('heroicHiddenGamesChanged'))
  }

  addGameToFavourites = (appNameToAdd: string, appTitle: string) => {
    const newFavouriteGames = [
      ...this.state.favouriteGames.filter(
        (fav) => fav.appName !== appNameToAdd
      ),
      { appName: appNameToAdd, title: appTitle }
    ]

    this.setState({
      favouriteGames: newFavouriteGames
    })
    configStore.set('games.favourites', newFavouriteGames)
  }

  removeGameFromFavourites = (appNameToRemove: string) => {
    const newFavouriteGames = this.state.favouriteGames.filter(
      ({ appName }) => appName !== appNameToRemove
    )

    this.setState({
      favouriteGames: newFavouriteGames
    })
    configStore.set('games.favourites', newFavouriteGames)
  }

  getCustomCategories = () =>
    Array.from(new Set(Object.keys(this.state.customCategories))).sort()

  getCurrentCustomCategories = () =>
    Array.from(new Set(this.state.currentCustomCategories)).sort()

  setCustomCategory = (newCategory: string) => {
    const newCustomCategories = this.state.customCategories
    newCustomCategories[newCategory] = []

    // when adding a new category, if there are categories selected, select the new
    // one too so the game doesn't disappear form the library
    let newCurrentCustomCategories = this.state.currentCustomCategories
    if (this.state.currentCustomCategories.length > 0) {
      newCurrentCustomCategories = [...newCurrentCustomCategories, newCategory]
    }

    this.setState({
      customCategories: newCustomCategories,
      currentCustomCategories: newCurrentCustomCategories
    })
    configStore.set('games.customCategories', newCustomCategories)
  }

  removeCustomCategory = (category: string) => {
    if (!this.state.customCategories[category]) return

    const newCustomCategories = this.state.customCategories
    delete newCustomCategories[category]
    this.setState({ customCategories: { ...newCustomCategories } })

    const updatedCategories = this.getCurrentCustomCategories().filter(
      (cat) => cat !== category
    )
    this.setCurrentCustomCategories(updatedCategories)
    const numberOfCategories = updatedCategories.length

    if (numberOfCategories < 1) {
      this.setCurrentCustomCategories(['preset_uncategorized'])
    }
    configStore.set('games.customCategories', newCustomCategories)
  }

  renameCustomCategory = (oldName: string, newName: string) => {
    if (!this.state.customCategories[oldName]) return

    const newCustomCategories = this.state.customCategories
    newCustomCategories[newName] = newCustomCategories[oldName]
    delete newCustomCategories[oldName]

    this.setState({ customCategories: { ...newCustomCategories } })
    configStore.set('games.customCategories', newCustomCategories)

    const newCurrentCustomCategories = this.state.currentCustomCategories.map(
      (cat) => (cat === oldName ? newName : cat)
    )
    this.setCurrentCustomCategories(newCurrentCustomCategories)
  }

  setCustomCategoriesBatch = (
    newCustomCategories: Record<string, string[]>
  ) => {
    this.setState({
      customCategories: newCustomCategories
    })
    configStore.set('games.customCategories', newCustomCategories)
  }

  addGameToCustomCategory = (category: string, appName: string) => {
    const gamesInCategory = this.state.customCategories[category] || []
    gamesInCategory.push(appName)

    const newCustomCategories = {
      ...this.state.customCategories,
      [category]: gamesInCategory
    }

    this.setState({
      customCategories: newCustomCategories
    })
    configStore.set('games.customCategories', newCustomCategories)
  }

  removeGameFromCustomCategory = (category: string, appName: string) => {
    if (!this.state.customCategories[category]) return

    const newCustomCategories: Record<string, string[]> = {}
    for (const [key, games] of Object.entries(this.state.customCategories)) {
      if (key === category)
        newCustomCategories[key] = games.filter((game) => game !== appName)
      else newCustomCategories[key] = this.state.customCategories[key]
    }

    this.setState({
      customCategories: newCustomCategories
    })
    configStore.set('games.customCategories', newCustomCategories)
  }

  handleShowDialogModal = ({
    showDialog = true,
    ...options
  }: DialogModalOptions) => {
    this.setState({
      dialogModalOptions: { showDialog, ...options }
    })
  }

  showResetDialog = (() => {
    this.handleShowDialogModal({
      title: t('box.reset-heroic.question.title', 'Reset Heroic'),
      message: t(
        'box.reset-heroic.question.message',
        "Are you sure you want to reset Heroic? This will remove all Settings and Caching but won't remove your Installed games or your Epic credentials. Portable versions (AppImage, WinPortable, ...) of Heroic needs to be restarted manually afterwards."
      ),
      buttons: [
        { text: t('box.yes'), onClick: window.api.resetHeroic },
        { text: t('box.no') }
      ]
    })
  }).bind(this)

  handleExternalLinkDialog = (value: ExternalLinkDialogOptions) => {
    this.setState({ externalLinkDialogOptions: value })
  }

  handleLibraryTopSection = (value: LibraryTopSectionOptions) => {
    this.setState({ libraryTopSection: value })
  }

  handleExperimentalFeatures = (value: ExperimentalFeatures) => {
    this.setState({
      experimentalFeatures: value,
      zoom: { ...this.state.zoom, enabled: value }
    })
  }

  handleSuccessfulLogin = (runner: Runner) => {
    storage.setItem('category', 'all')
    lastRunnerFetch[runner] = 0
    this.refreshLibrary({
      runInBackground: false,
      library: runner
    })
  }

  epicLogin = async (sid: string) => {
    console.log('logging epic')
    const response = await window.api.login(sid)

    if (response.status === 'done') {
      lastRunnerFetch['legendary'] = 0
      this.setState({
        epic: {
          library: [],
          username: response.data?.displayName
        }
      })

      this.handleSuccessfulLogin('legendary')
    }

    return response.status
  }

  epicLogout = async () => {
    lastRunnerFetch['legendary'] = 0
    this.setState({ refreshing: true })
    await window.api.logoutLegendary().finally(() => {
      this.setState({
        epic: {
          library: [],
          username: null
        }
      })
    })
    console.log('Logging out from epic')
    this.setState({ refreshing: false })
    window.location.reload()
  }

  gogLogin = async (token: string) => {
    console.log('logging gog')
    const response = await window.api.authGOG(token)

    if (response.status === 'done') {
      lastRunnerFetch['gog'] = 0
      this.setState({
        gog: {
          library: [],
          username: response.data?.username
        }
      })

      this.handleSuccessfulLogin('gog')
    }

    return response.status
  }

  gogLogout = async () => {
    lastRunnerFetch['gog'] = 0
    window.api.logoutGOG()
    this.setState({
      gog: {
        library: [],
        username: null
      }
    })
    console.log('Logging out from gog')
    window.location.reload()
  }

  amazonLogin = async (data: NileRegisterData) => {
    console.log('logging amazon')
    const response = await window.api.authAmazon(data)

    if (response.status === 'done') {
      lastRunnerFetch['nile'] = 0
      if (response.user) {
        nileConfigStore.set('userData', response.user)
      }
      this.setState({
        amazon: {
          library: [],
          user_id: response.user?.user_id,
          username: response.user?.name
        }
      })

      this.handleSuccessfulLogin('nile')
    }

    return response.status
  }

  amazonLogout = async () => {
    lastRunnerFetch['nile'] = 0
    await window.api.logoutAmazon()
    nileConfigStore.delete('userData')
    this.setState({
      amazon: {
        library: [],
        user_id: null,
        username: null
      }
    })
    console.log('Logging out from amazon')
    window.location.reload()
  }

  getAmazonLoginData = async () => window.api.getAmazonLoginData()

  zoomLogin = async (url: string) => {
    console.log('logging zoom')
    const response = await window.api.authZoom(url)

    if (response.status === 'done') {
      const userInfo = await window.api.getZoomUserInfo()
      this.setState({
        zoom: {
          library: [],
          username: userInfo?.username,
          enabled: true
        }
      })

      this.handleSuccessfulLogin('zoom')
    }

    return response.status
  }

  zoomLogout = async () => {
    window.api.logoutZoom()
    this.setState({
      zoom: {
        library: [],
        username: null,
        enabled: true
      }
    })
    console.log('Logging out from zoom')
    window.location.reload()
  }

  steamLogin = async () => {
    console.log('Connecting Steam account via WebView / Auth')
    const success = await window.api.steamLoginWebView()

    if (success) {
      const userInfo = await window.api.getSteamUserInfo()
      await window.api.refreshLibrary('steam')
      const steamLibrary = this.loadSteamLibrary()
      this.setState({
        steam: {
          library: steamLibrary,
          username: userInfo?.username || 'Steam User',
          steamId: userInfo?.steamId,
          steamId32: userInfo?.steamId32,
          enabled: true
        }
      })

      try {
        const { epic, gog, amazon, zoom, sideloadedLibrary } = this.state
        syncAutoStoreAssignments(
          epic.library,
          gog.library,
          amazon.library,
          zoom.library,
          steamLibrary,
          sideloadedLibrary
        )
      } catch (e) {
        console.error('Error syncing steam store assignments:', e)
      }
    }

    return success
  }

  steamLogout = async () => {
    steamConfigStore.set('isLoggedIn', false)
    steamConfigStore.delete('username')
    steamConfigStore.delete('steamId')
    steamConfigStore.delete('steamId32')
    steamConfigStore.delete('apiKey')
    steamConfigStore.delete('sessionCookie')
    steamLibraryStore.set('games', [])
    try {
      await window.api.steamLogout()
      window.api.logoutSteam()
    } catch {}
    this.setState({
      steam: {
        library: [],
        username: undefined,
        steamId: undefined,
        steamId32: undefined,
        enabled: true
      }
    })
    console.log('Logged out from steam and cleared library')
  }

  updateGameOverrides = (overrides: Record<string, GameOverride>) => {
    useGlobalState.getState().setGameOverrides(overrides)
    this.setState((prev: StateProps) => {
      const nextEpic = applyGameOverrides(prev.epic.library, overrides)
      const nextGog = applyGameOverrides(prev.gog.library, overrides)
      const nextZoom = applyGameOverrides(prev.zoom.library, overrides)
      const nextSteam = applyGameOverrides(prev.steam.library, overrides)
      const nextAmazon = applyGameOverrides(prev.amazon.library, overrides)
      const nextSideload = applyGameOverrides(
        prev.sideloadedLibrary,
        overrides,
        true
      )

      const patch: Partial<StateProps> = {}
      let hasChange = false

      if (nextEpic !== prev.epic.library) {
        patch.epic = { ...prev.epic, library: nextEpic }
        hasChange = true
      }
      if (nextGog !== prev.gog.library) {
        patch.gog = { ...prev.gog, library: nextGog }
        hasChange = true
      }
      if (nextZoom !== prev.zoom.library) {
        patch.zoom = { ...prev.zoom, library: nextZoom }
        hasChange = true
      }
      if (nextSteam !== prev.steam.library) {
        patch.steam = { ...prev.steam, library: nextSteam }
        hasChange = true
      }
      if (nextAmazon !== prev.amazon.library) {
        patch.amazon = { ...prev.amazon, library: nextAmazon }
        hasChange = true
      }
      if (nextSideload !== prev.sideloadedLibrary) {
        patch.sideloadedLibrary = nextSideload
        hasChange = true
      }

      return hasChange ? patch : null
    })
  }

  refresh = async (
    library?: Runner | 'all',
    checkUpdates = false,
    overridesArg?: Record<string, GameOverride>
  ): Promise<void> => {
    console.log('refreshing')

    const { epic, gog, amazon, zoom, steam, sideloadedLibrary } = this.state

    const overrides = overridesArg || currentOverrides()

    if (checkUpdates) {
      await this.refreshGameUpdates()
    }

    const currentLibraryLength = epic.library?.length

    const shouldCheckAll = !library || library === 'all'
    const shouldReloadLegendary = shouldCheckAll || library === 'legendary'
    const shouldReloadGog = shouldCheckAll || library === 'gog'
    const shouldReloadZoom = shouldCheckAll || library === 'zoom'
    const shouldReloadSteam = shouldCheckAll || library === 'steam'
    const shouldReloadAmazon = shouldCheckAll || library === 'nile'
    const shouldReloadSideload = shouldCheckAll || library === 'sideload'
    const now = Date.now()

    let epicLibrary = shouldReloadLegendary
      ? libraryStore.get('library', [])
      : epic.library
    if (
      shouldReloadLegendary &&
      epic.username &&
      (!epicLibrary.length || !epic.library.length) &&
      now - (lastRunnerFetch['legendary'] || 0) > 60000
    ) {
      lastRunnerFetch['legendary'] = now
      window.api.logInfo('No cache found, getting data from legendary...')
      const { library: legendaryLibrary } = await getLegendaryConfig()
      epicLibrary = legendaryLibrary
    }

    let gogLibrary = shouldReloadGog
      ? this.loadGOGLibrary(overrides)
      : applyGameOverrides(gog.library, overrides)
    if (
      shouldReloadGog &&
      gog.username &&
      (!gogLibrary.length || !gog.library.length) &&
      now - (lastRunnerFetch['gog'] || 0) > 60000
    ) {
      lastRunnerFetch['gog'] = now
      window.api.logInfo('No cache found, getting data from gog...')
      await window.api.refreshLibrary('gog')
      gogLibrary = this.loadGOGLibrary(overrides)
    }

    let zoomLibrary: GameInfo[] = []
    if (zoom.enabled) {
      zoomLibrary = shouldReloadZoom
        ? this.loadZoomLibrary(overrides)
        : applyGameOverrides(zoom.library, overrides)
      if (
        shouldReloadZoom &&
        zoom.username &&
        (!zoomLibrary.length || !zoom.library.length) &&
        now - (lastRunnerFetch['zoom'] || 0) > 60000
      ) {
        lastRunnerFetch['zoom'] = now
        window.api.logInfo('No cache found, getting data from zoom...')
        await window.api.refreshLibrary('zoom')
        zoomLibrary = this.loadZoomLibrary(overrides)
      }
    }

    let steamLibrary: GameInfo[] = []
    const isSteamLoggedIn = steamConfigStore.get('isLoggedIn', false)
    if (steam.enabled && isSteamLoggedIn) {
      steamLibrary = shouldReloadSteam
        ? this.loadSteamLibrary(overrides)
        : applyGameOverrides(steam.library, overrides)
      if (
        shouldReloadSteam &&
        !steamLibrary.length &&
        now - (lastRunnerFetch['steam'] || 0) > 60000
      ) {
        lastRunnerFetch['steam'] = now
        window.api.logInfo('No cache found, getting data from steam...')
        await window.api.refreshLibrary('steam')
        steamLibrary = this.loadSteamLibrary(overrides)
      }
    }

    let amazonLibrary = shouldReloadAmazon
      ? nileLibraryStore.get('library', [])
      : amazon.library
    if (
      shouldReloadAmazon &&
      amazon.user_id &&
      (!amazonLibrary.length || !amazon.library.length) &&
      now - (lastRunnerFetch['nile'] || 0) > 60000
    ) {
      lastRunnerFetch['nile'] = now
      window.api.logInfo('No cache found, getting data from nile...')
      try {
        await window.api.refreshLibrary('nile')
        amazonLibrary = this.loadAmazonLibrary(overrides)
      } catch (err) {
        window.api.logError(`Nile refresh failed: ${String(err)}`)
      }
    }

    const updatedSideload = shouldReloadSideload
      ? deduplicateSideloadGames(sideloadLibrary.get('games', []))
      : sideloadedLibrary

    const nextEpicLibrary = shouldReloadLegendary
      ? applyGameOverrides(epicLibrary, overrides)
      : applyGameOverrides(epic.library, overrides)
    const nextAmazonLibrary = shouldReloadAmazon
      ? applyGameOverrides(amazonLibrary, overrides)
      : applyGameOverrides(amazon.library, overrides)
    const nextSideloadLibrary = shouldReloadSideload
      ? applyGameOverrides(updatedSideload, overrides, true)
      : applyGameOverrides(sideloadedLibrary, overrides, true)

    this.setState({
      epic:
        nextEpicLibrary !== epic.library
          ? {
              library: nextEpicLibrary,
              username: epic.username
            }
          : epic,
      gog:
        gogLibrary !== gog.library
          ? {
              library: gogLibrary,
              username: gog.username
            }
          : gog,
      zoom:
        zoomLibrary !== zoom.library
          ? {
              library: zoomLibrary,
              username: zoom.username,
              enabled: zoom.enabled
            }
          : zoom,
      steam:
        steamLibrary !== steam.library
          ? {
              library: steamLibrary,
              username: steam.username,
              steamId: steam.steamId,
              steamId32: steam.steamId32,
              enabled: steam.enabled
            }
          : steam,
      amazon:
        nextAmazonLibrary !== amazon.library
          ? {
              library: nextAmazonLibrary,
              user_id: amazon.user_id,
              username: amazon.username
            }
          : amazon,
      refreshing: false,
      refreshingInTheBackground: true,
      sideloadedLibrary: nextSideloadLibrary
    })

    if (shouldReloadLegendary && currentLibraryLength !== epicLibrary.length) {
      window.api.logInfo('Force Update')
      this.forceUpdate()
    }

    try {
      syncAutoStoreAssignments(
        nextEpicLibrary,
        gogLibrary,
        nextAmazonLibrary,
        zoomLibrary,
        steamLibrary,
        nextSideloadLibrary
      )
    } catch (e) {
      console.error('Error syncing auto store assignments:', e)
    }
  }

  refreshLibrary = async ({
    checkForUpdates,
    runInBackground = true,
    library = undefined
  }: RefreshOptions): Promise<void> => {
    if (this.state.refreshing) return

    if (
      library === 'steam' &&
      (!this.state.steam.username || !steamConfigStore.get('isLoggedIn', false))
    ) {
      return
    }

    clearAvailabilityCache()

    this.setState({
      refreshing: true,
      refreshingInTheBackground: runInBackground
    })
    window.api.logInfo(`Refreshing ${library} Library`)
    try {
      if (library !== 'sideload') {
        await window.api.refreshLibrary(library)
      }
      await this.refresh(library, checkForUpdates)
    } catch (error) {
      window.api.logError(`Library refresh failed: ${String(error)}`)
    } finally {
      this.setState({ refreshing: false })
    }
  }

  handleGameStatus = async ({
    appName,
    status,
    folder,
    context,
    progress,
    runner
  }: GameStatus) => {
    const { libraryStatus } = this.state
    const currentApp = libraryStatus.find((game) => game.appName === appName)

    // Instalar/atualizar/mover/reparar muda o tamanho em disco: invalida o
    // valor salvo para o card "Tamanho" remedir na próxima abertura.
    if (GAME_DISK_SIZE_CHANGING_STATUSES.includes(status)) {
      invalidateGameDiskSize(gameDiskSizeKey(runner, appName))
    }

    if (['error', 'done'].includes(status)) {
      this.setState((previous: StateProps) => ({
        libraryStatus: previous.libraryStatus.filter(
          (game) => game.appName !== appName
        )
      }))
      if (
        !currentApp ||
        ['queued', 'installing', 'updating', 'extracting'].includes(
          currentApp.status
        )
      ) {
        // A terminal status can also mean cancellation. Ask the backend instead
        // of hiding an update that is still pending. This runs even during refresh.
        void this.refreshGameUpdates()
      }
      void this.refreshLibrary({ runInBackground: true, library: runner })
      return
    }

    // add app to libraryStatus if it was not present
    if (!currentApp) {
      return this.setState({
        libraryStatus: [
          ...libraryStatus,
          { appName, status, folder, context, progress, runner }
        ]
      })
    }

    // if the app's status didn't change, do nothing
    if (currentApp.status === status && currentApp.context === context) {
      return
    }

    // if the app's status did change, remove it from the current list and then handle the new status
    const newLibraryStatus = libraryStatus.filter(
      (game) => game.appName !== appName
    )

    // in these cases we just add the new status
    if (
      [
        'installing',
        'updating',
        'playing',
        'extracting',
        'launching',
        'winetricks',
        'redist',
        'queued'
      ].includes(status)
    ) {
      newLibraryStatus.push({
        appName,
        status,
        folder,
        context,
        progress,
        runner
      })
      this.setState({ libraryStatus: newLibraryStatus })
    }
  }

  async componentDidMount() {
    const startZoomPercent = configStore.get('zoomPercent', 100)
    if (startZoomPercent !== 100) {
      window.api.setZoomFactor((startZoomPercent / 100).toString())
    }
    const {
      epic,
      gog,
      amazon,
      zoom,
      gameUpdates = [],
      libraryStatus,
      platform
    } = this.state

    const shouldCheckSteam = steamConfigStore.get('isLoggedIn', false)
    if (shouldCheckSteam) {
      void window.api.getSteamUserInfo().then((steamUserInfo) => {
        if (steamUserInfo && steamUserInfo.username) {
          steamConfigStore.set('username', steamUserInfo.username)
          steamConfigStore.set('steamId', steamUserInfo.steamId)
          steamConfigStore.set('steamId32', steamUserInfo.steamId32)
          this.setState({
            steam: {
              ...this.state.steam,
              username: steamUserInfo.username,
              steamId: steamUserInfo.steamId,
              steamId32: steamUserInfo.steamId32,
              enabled: true
            }
          })
        }
      })
    }

    window.api.handleInstallGame(async (e, appName, runner) => {
      const currentApp = libraryStatus.filter(
        (game) => game.appName === appName
      )[0]
      if (!currentApp || (currentApp && currentApp.status !== 'installing')) {
        const gameInfo = await getGameInfo(appName, runner)
        if (!gameInfo || gameInfo.runner === 'sideload') {
          return
        }
        return this.setState({
          showInstallModal: {
            show: true,
            appName,
            runner,
            gameInfo
          }
        })
      }
    })

    window.api.handleGameStatus((e, args) => {
      this.handleGameStatus({ ...args })
    })

    window.api.handleRefreshLibrary((e, runner) => {
      if (
        runner === 'steam' &&
        (!this.state.steam.username ||
          !steamConfigStore.get('isLoggedIn', false))
      ) {
        return
      }
      this.refreshLibrary({
        checkForUpdates: false,
        runInBackground: true,
        library: runner
      })
    })

    let lastSteamFocusRefresh = 0
    this.handleWindowFocus = () => {
      const now = Date.now()
      if (now - lastSteamFocusRefresh < 30000) {
        return
      }
      if (
        this.state.steam.enabled &&
        this.state.steam.username &&
        steamConfigStore.get('isLoggedIn', false)
      ) {
        lastSteamFocusRefresh = now
        this.refresh('steam')
      }
    }
    window.addEventListener('focus', this.handleWindowFocus)
    this.removeNewGamesWatcher = watchForNewGames((runner) =>
      this.refresh(runner)
    )

    window.api.handleMetadataChanged((e, overrides) => {
      this.updateGameOverrides(overrides)
    })

    window.api.handleGamePush((e: IpcRendererEvent, args: GameInfo) => {
      if (!args.app_name) return
      if (args.runner === 'gog') {
        const library = [...this.state.gog.library]
        const index = library.findIndex(
          (game) => game.app_name === args.app_name
        )
        if (index !== -1) {
          library[index] = args
        } else {
          library.push(args)
        }
        this.setState({
          gog: {
            library: [...library],
            username: this.state.gog.username
          }
        })
      } else if (args.runner === 'zoom') {
        // Handle Zoom game push
        const library = [...this.state.zoom.library]
        const index = library.findIndex(
          (game) => game.app_name === args.app_name
        )
        if (index !== -1) {
          library[index] = args
        } else {
          library.push(args)
        }
        this.setState({
          zoom: {
            library: [...library],
            username: this.state.zoom.username,
            enabled: true
          }
        })
      } else if (args.runner === 'steam') {
        const library = [...this.state.steam.library]
        const index = library.findIndex(
          (game) => game.app_name === args.app_name
        )
        if (index !== -1) {
          library[index] = args
        } else {
          library.push(args)
        }
        this.setState({
          steam: {
            ...this.state.steam,
            library: [...library]
          }
        })
      }
    })

    if (platform === 'darwin') {
      this.setState({ isIntelMac: await window.api.isIntelMac() })
    }

    this.setState({
      isFullscreen: await window.api.isFullscreen(),
      isFrameless: await window.api.isFrameless()
    })
    window.api.handleFullscreen(
      (e: IpcRendererEvent, isFullscreen: boolean) => {
        this.setState({ isFullscreen })
      }
    )

    const legendaryUser = configStore.has('userInfo')
    const gogUser = gogConfigStore.has('userData')
    let amazonUser = nileConfigStore.has('userData')
    const zoomUser = zoomConfigStore.has('isLoggedIn')
    const steamUser =
      steamConfigStore.get('isLoggedIn', false) &&
      Boolean(steamConfigStore.get_nodefault('username'))

    if (legendaryUser) {
      await window.api.getUserInfo()
    }

    try {
      const aUser = await window.api.getAmazonUserInfo()
      if (aUser && aUser.user_id) {
        amazonUser = true
        nileConfigStore.set('userData', aUser)
        this.setState({
          amazon: {
            ...this.state.amazon,
            user_id: aUser.user_id,
            username: aUser.name
          }
        })
      } else if (!aUser && !amazonUser) {
        this.setState({
          amazon: {
            ...this.state.amazon,
            user_id: null,
            username: null
          }
        })
      }
    } catch (e) {
      window.api.logError(`Failed to fetch Amazon user info: ${String(e)}`)
    }

    if (zoom.enabled && zoomUser) {
      await window.api.getZoomUserInfo()
    }

    if (this.state.steam.enabled) {
      try {
        const sUser = await window.api.getSteamUserInfo()
        if (sUser && sUser.isLoggedIn) {
          this.setState({
            steam: {
              ...this.state.steam,
              username: sUser.username,
              steamId: sUser.steamId,
              steamId32: sUser.steamId32
            }
          })
        } else {
          this.setState({
            steam: {
              ...this.state.steam,
              library: [],
              username: undefined,
              steamId: undefined,
              steamId32: undefined
            }
          })
        }
      } catch {}
    }

    if (!gameUpdates.length) {
      const storedGameUpdates = JSON.parse(storage.getItem('updates') || '[]')
      this.setState({ gameUpdates: storedGameUpdates })
    }

    this.removeExternalGamesListener = window.api.onExternalGamesUpdated(
      (_event, snapshot) => {
        this.handleExternalGamesUpdated(snapshot)
      }
    )
    const snapshotRevision = this.externalSnapshotRevision
    void window.api
      .externalGamesState()
      .then((snapshot) => {
        if (snapshotRevision === this.externalSnapshotRevision) {
          this.handleExternalGamesUpdated(snapshot)
        }
      })
      .catch((error) => {
        window.api.logError(
          `External game update state failed: ${String(error)}`
        )
      })
    void this.refreshGameUpdates()
    // Recomps: o card e o filtro "com atualização" seguem o catálogo do RecompLauncher.
    this.removeRecompListener = window.api.onRecompUpdated?.(
      () => void this.refreshRecompUpdates()
    )
    void this.refreshRecompUpdates()

    if (
      legendaryUser ||
      gogUser ||
      amazonUser ||
      (zoom.enabled && zoomUser) ||
      steamUser
    ) {
      this.refreshLibrary({
        checkForUpdates: true,
        runInBackground:
          epic.library.length !== 0 ||
          gog.library.length !== 0 ||
          amazon.library.length !== 0 ||
          ((this.state.zoom.enabled && zoom.library) || []).length !== 0 ||
          (this.state.steam.library || []).length !== 0
      })
    }

    this.handleControllerChanged = ((
      e: CustomEvent<{ controllerId: string }>
    ) => {
      document.body.classList.toggle(
        'controllerLayout',
        e.detail.controllerId !== ''
      )
      this.setState({ activeController: e.detail.controllerId })
    }) as EventListener
    window.addEventListener('controller-changed', this.handleControllerChanged)

    // listen to custom connectivity-changed event to update state
    window.api.onConnectivityChanged((_, connectivity) => {
      this.setState({ connectivity })
    })

    // get the current status
    window.api
      .getConnectivityStatus()
      .then((connectivity) => this.setState({ connectivity }))

    this.setPrimaryFontFamily(this.state.primaryFontFamily, false)
    this.setSecondaryFontFamily(this.state.secondaryFontFamily, false)

    // Listen for background cover synchronization finished event
    if ((window.api as any).onCoversSyncFinished) {
      ;(window.api as any).onCoversSyncFinished(() => {
        void this.refreshLibrary({ runInBackground: true })
      })
    }

    this.handleBackupStateDirty = () => {
      const restoredTheme = configStore.get('theme', 'midnightMirage')
      this.setState({
        hiddenGames: configStore.get('games.hidden', []),
        favouriteGames: configStore.get('games.favourites', []),
        customCategories: configStore.get('games.customCategories', {}),
        theme: restoredTheme
      })
      if (typeof window.setTheme === 'function') {
        window.setTheme(restoredTheme)
      }
      ;(configStore as any).set('backup.lastModified', Date.now())
      window.dispatchEvent(new Event('backupStateChanged'))
    }
    window.addEventListener(
      'heroicSettingsChanged',
      this.handleBackupStateDirty
    )
    window.addEventListener('customBgChanged', this.handleBackupStateDirty)

    // Delayed daily automatic upload routine (runs after 2 minutes of startup)
    this.autoBackupTimer = setTimeout(() => {
      const runAutoBackup = async () => {
        try {
          const settings = (configStore as any).get('settings', {})
          const provider = settings?.cloudBackupProvider || 'none'
          if (provider === 'none') return

          const lastSuccess = (configStore as any).get(
            'backup.lastSuccess',
            0
          ) as number
          const lastModified = (configStore as any).get(
            'backup.lastModified',
            0
          ) as number

          // Backup que não coube no prazo de saída (ou falhou) fica pendente e
          // é retomado aqui, sem esperar o intervalo diário.
          const pendingUpload = (configStore as any).get(
            'backup.pendingUpload',
            false
          ) as boolean

          if (pendingUpload || lastModified > lastSuccess) {
            const oneDay = 24 * 60 * 60 * 1000
            if (pendingUpload || Date.now() - lastSuccess >= oneDay) {
              window.api.logInfo(
                '[Cloud Backup] Running daily automatic background backup upload...'
              )
              window.dispatchEvent(
                new CustomEvent('backupStateChanged', {
                  detail: { uploading: true }
                })
              )

              await syncLocalStorageToBackend()

              const res = await window.api.uploadBackupToCloud({
                automatic: true
              })
              if (res.success) {
                window.api.logInfo(
                  '[Cloud Backup] Daily automatic background backup completed successfully'
                )
              } else {
                window.api.logError(
                  `[Cloud Backup] Daily automatic backup failed: ${res.error}`
                )
              }

              window.dispatchEvent(
                new CustomEvent('backupStateChanged', {
                  detail: { uploading: false }
                })
              )
            }
          }
        } catch (err) {
          window.api.logError(
            `[Cloud Backup] Failed during auto-backup checks: ${err}`
          )
          window.dispatchEvent(
            new CustomEvent('backupStateChanged', {
              detail: { uploading: false }
            })
          )
        }
      }

      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        ;(window as any).requestIdleCallback(() => void runAutoBackup(), {
          timeout: 10000
        })
      } else {
        void runAutoBackup()
      }
    }, 120000)

    window.api.frontendReady()
  }

  private handleWindowFocus?: () => void
  private removeNewGamesWatcher?: () => void
  private handleControllerChanged?: EventListener
  private handleBackupStateDirty?: () => void
  private autoBackupTimer?: ReturnType<typeof setTimeout>
  private lastLockState: { locked: boolean; playing: boolean } | null = null
  private lastStorageSnapshot: {
    language?: string
    updates?: string
    sidebar?: string
    hideChangelogs?: string
    lastChangelog?: string
  } = {}

  componentWillUnmount() {
    this.removeNewGamesWatcher?.()
    this.removeExternalGamesListener?.()
    this.removeRecompListener?.()
    if (this.handleWindowFocus) {
      window.removeEventListener('focus', this.handleWindowFocus)
    }
    if (this.handleControllerChanged) {
      window.removeEventListener(
        'controller-changed',
        this.handleControllerChanged
      )
    }
    if (this.handleBackupStateDirty) {
      window.removeEventListener(
        'heroicSettingsChanged',
        this.handleBackupStateDirty
      )
      window.removeEventListener('customBgChanged', this.handleBackupStateDirty)
    }
    if (this.autoBackupTimer) {
      clearTimeout(this.autoBackupTimer)
    }
    if (this.zoomTimer) {
      clearTimeout(this.zoomTimer)
    }
    this.updateCheckRequest++
    this.externalSnapshotRevision++
  }

  componentDidUpdate() {
    const {
      gameUpdates,
      libraryStatus,
      sidebarCollapsed,
      hideChangelogsOnStartup,
      lastChangelogShown,
      language
    } = this.state

    if (this.lastStorageSnapshot.language !== language) {
      this.lastStorageSnapshot.language = language
      const isRTL = RTL_LANGUAGES.includes(language)
      document.body.classList.toggle('isRTL', isRTL)
    }

    const updatesJson = JSON.stringify(gameUpdates)
    if (this.lastStorageSnapshot.updates !== updatesJson) {
      this.lastStorageSnapshot.updates = updatesJson
      storage.setItem('updates', updatesJson)
    }

    const sidebarJson = JSON.stringify(sidebarCollapsed)
    if (this.lastStorageSnapshot.sidebar !== sidebarJson) {
      this.lastStorageSnapshot.sidebar = sidebarJson
      storage.setItem('sidebar_collapsed', sidebarJson)
    }

    const hideChangelogsJson = JSON.stringify(hideChangelogsOnStartup)
    if (this.lastStorageSnapshot.hideChangelogs !== hideChangelogsJson) {
      this.lastStorageSnapshot.hideChangelogs = hideChangelogsJson
      storage.setItem('hide_changelogs', hideChangelogsJson)
    }

    const lastChangelogJson = JSON.stringify(lastChangelogShown)
    if (this.lastStorageSnapshot.lastChangelog !== lastChangelogJson) {
      this.lastStorageSnapshot.lastChangelog = lastChangelogJson
      storage.setItem('last_changelog', lastChangelogJson)
    }

    const allowedPendingOps: Status[] = [
      'installing',
      'updating',
      'launching',
      'playing',
      'redist',
      'winetricks',
      'extracting',
      'repairing',
      'moving',
      'syncing-saves',
      'uninstalling'
    ]

    const pendingOps = libraryStatus.filter((game) =>
      allowedPendingOps.includes(game.status)
    ).length
    const playing =
      libraryStatus.filter((game) => game.status === 'playing').length > 0
    const shouldLock = pendingOps > 0

    if (
      !this.lastLockState ||
      this.lastLockState.locked !== shouldLock ||
      this.lastLockState.playing !== playing
    ) {
      this.lastLockState = { locked: shouldLock, playing }
      if (shouldLock) {
        window.api.lock(playing)
      } else {
        window.api.unlock()
      }
    }
  }

  addHelpItem = (helpItemId: string, helpItem: HelpItem) => {
    this.setState((previous: StateProps) => {
      const newItems = { ...previous.helpItems }
      newItems[helpItemId] = helpItem
      return { helpItems: newItems }
    })
  }

  removeHelpItem = (helpItemId: string) => {
    this.setState((previous: StateProps) => {
      delete previous.helpItems[helpItemId]
      return { helpItems: { ...previous.helpItems } }
    })
  }

  render() {
    const {
      language,
      epic,
      gog,
      amazon,
      zoom,
      steam,
      favouriteGames,
      customCategories,
      hiddenGames,
      hideChangelogsOnStartup,
      lastChangelogShown,
      libraryStatus
    } = this.state
    const isRTL = RTL_LANGUAGES.includes(language)

    const installingEpicGame = libraryStatus.some(
      (game) => game.status === 'installing' && game.runner === 'legendary'
    )

    return (
      <ContextProvider.Provider
        value={{
          ...this.state,
          epic: {
            library: epic.library,
            username: epic.username,
            login: this.epicLogin,
            logout: this.epicLogout
          },
          gog: {
            library: gog.library,
            username: gog.username,
            login: this.gogLogin,
            logout: this.gogLogout
          },
          amazon: {
            library: amazon.library,
            user_id: amazon.user_id,
            username: amazon.username,
            getLoginData: this.getAmazonLoginData,
            login: this.amazonLogin,
            logout: this.amazonLogout
          },
          zoom: {
            library: this.state.zoom.enabled ? zoom.library : [],
            username: this.state.zoom.enabled ? zoom.username : undefined,
            login: this.zoomLogin,
            logout: this.zoomLogout,
            enabled: this.state.zoom.enabled
          },
          steam: {
            library: this.state.steam.enabled ? steam.library : [],
            username: this.state.steam.enabled ? steam.username : undefined,
            steamId: this.state.steam.enabled ? steam.steamId : undefined,
            steamId32: this.state.steam.enabled ? steam.steamId32 : undefined,
            login: this.steamLogin,
            logout: this.steamLogout,
            enabled: this.state.steam.enabled
          },
          installingEpicGame,
          setLanguage: this.setLanguage,
          isRTL,
          refresh: this.refresh,
          refreshLibrary: this.refreshLibrary,
          hiddenGames: {
            list: hiddenGames,
            add: this.hideGame,
            remove: this.unhideGame,
            addMultiple: this.hideMultipleGames,
            removeMultiple: this.unhideMultipleGames
          },
          favouriteGames: {
            list: favouriteGames,
            add: this.addGameToFavourites,
            remove: this.removeGameFromFavourites
          },
          customCategories: {
            list: customCategories,
            listCategories: this.getCustomCategories,
            addToGame: this.addGameToCustomCategory,
            removeFromGame: this.removeGameFromCustomCategory,
            addCategory: this.setCustomCategory,
            removeCategory: this.removeCustomCategory,
            renameCategory: this.renameCustomCategory
          },
          handleLibraryTopSection: this.handleLibraryTopSection,
          handleExperimentalFeatures: this.handleExperimentalFeatures,
          setTheme: this.setTheme,
          setZoomPercent: this.setZoomPercent,
          setAllTilesInColor: this.setAllTilesInColor,
          setTitlesAlwaysVisible: this.setTitlesAlwaysVisible,
          setSideBarCollapsed: this.setSideBarCollapsed,
          setPrimaryFontFamily: this.setPrimaryFontFamily,
          setSecondaryFontFamily: this.setSecondaryFontFamily,
          showDialogModal: this.handleShowDialogModal,
          showResetDialog: this.showResetDialog,
          handleExternalLinkDialog: this.handleExternalLinkDialog,
          hideChangelogsOnStartup: hideChangelogsOnStartup,
          setHideChangelogsOnStartup: this.setHideChangelogsOnStartup,
          lastChangelogShown: lastChangelogShown,
          setLastChangelogShown: this.setLastChangelogShown,
          setCurrentCustomCategories: this.setCurrentCustomCategories,
          help: {
            items: this.state.helpItems,
            addHelpItem: this.addHelpItem,
            removeHelpItem: this.removeHelpItem
          },
          setDisableDialogBackdropClose: this.setDisableDialogBackdropClose,
          disableAnimations: this.state.disableAnimations,
          setDisableAnimations: this.setDisableAnimations
        }}
      >
        {this.props.children}
      </ContextProvider.Provider>
    )
  }
}

export default withTranslation()(GlobalState)
