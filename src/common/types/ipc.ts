import type { OpenDialogOptions, TitleBarOverlay } from 'electron'
import type {
  ReleaseCatalog,
  ReleaseCollector,
  ReleaseProduct,
  ReleaseQuery,
  ReleaseRegion
} from './releases'
import type { ReleaseDrmReport } from '../releaseDrm'
import type {
  RecompVersionInfo,
  RecompFeedback,
  RecompListQuery,
  RecompListResult,
  RecompSettings,
  RecompSwitchFilesStatus,
  RecompContentPreview,
  RecompExtras,
  RecompInstalledMod,
  RecompState
} from './recomp'
import type {
  AccountProvider,
  AccountResult,
  ConnectedAccountStatus
} from './connectedAccounts'

import type { SystemInformation } from 'backend/utils/systeminfo'

import type {
  AntiCheatInfo,
  AppSettings,
  ButtonOptions,
  ConnectivityStatus,
  DialogType,
  DiskSpaceData,
  DMQueueElement,
  DownloadManagerState,
  ExecResult,
  ExtraInfo,
  GameAchievement,
  GameCandidate,
  GameInfo,
  GamepadActionArgs,
  GameSettings,
  GameStatus,
  ImportGameArgs,
  InstallInfo,
  InstallParams,
  InstallPlatform,
  KnowFixesInfo,
  LaunchOption,
  LaunchParams,
  MoveGameArgs,
  RecentGame,
  Release,
  Runner,
  RunnerCommandStub,
  RuntimeName,
  RunWineCommandArgs,
  SaveSyncArgs,
  StatusPromise,
  ToolArgs,
  Tools,
  UpdateParams,
  UploadedLogData,
  UserInfo,
  WikiInfo,
  WineCommandArgs,
  WineInstallation,
  WineManagerStatus,
  WineVersionInfo
} from '../types'
import type {
  CatalogLocaleSettings,
  CatalogProduct,
  GogDealsRegion
} from './discounts'
import type { GOGCloudSavesLocation, UserData } from './gog'
import type { NileLoginData, NileRegisterData, NileUserData } from './nile'
import type { GameOverride, SelectiveDownload } from './legendary'
import type { GamepadExitCaptureState } from '../gamepadExitCombo'
import type { GetLogFileArgs } from 'backend/logger/paths'
import type {
  PluginInfo,
  DownloadIntegrationsState,
  BackupCredentialsAction,
  BackupCredentialsState,
  DownloadIntegrationAction,
  PluginInstallResult,
  PluginPackResult,
  GhostSearchResult,
  GhostDownloadSource,
  ExternalGamesState,
  ExternalInstallation,
  ExternalActionResult,
  ExternalInstallRequest,
  ExternalGameAction,
  LocalCandidateGame,
  SourceSearchResponse,
  SourceSearchProgress,
  GhostMovie,
  StremioAddonManifest,
  StremioMetaPreview,
  StremioStreamItem,
  TorrentStreamRequest,
  TorrentStreamResult,
  StremioLibraryItem,
  StremioCalendarResult,
  StremioAccountStatus,
  CinemaLibraryState,
  CinemaMetadataCandidate,
  CinemaMetadataSettings,
  CinemaMetadataJob,
  CinemaUpdateOptions,
  CinemaMediaPreferences,
  GhostHomeContent,
  GhostTvPlaylist,
  GhostEpgSource,
  GhostEpgChannel,
  GhostEpgProgram,
  GhostTvChannel
} from './plugins'

// ts-prune-ignore-next
interface SyncIPCFunctions {
  setZoomFactor: (zoomFactor: string) => void
  changeLanguage: (language: string) => void
  notify: (args: { title: string; body: string }) => void
  frontendReady: () => void
  lock: (playing: boolean) => void
  unlock: () => void
  quit: () => void
  openExternalUrl: (url: string) => void
  openFolder: (folder: string) => void
  openSupportPage: () => void
  openReleases: () => void
  openWeblate: () => void
  showAboutWindow: () => void
  openLoginPage: () => void
  openDiscordLink: () => void
  openPatreonPage: () => void
  openKofiPage: () => void
  openGithubSponsorsPage: () => void
  openWinePrefixFAQ: () => void
  openWebviewPage: (url: string) => void
  openWikiLink: () => void
  openSidInfoPage: () => void
  openCustomThemesWiki: () => void
  showConfigFileInFolder: (appName: string) => void
  removeFolder: ([path, folderName]: [string, string]) => void
  clearCache: (showDialog?: boolean, fromVersionChange?: boolean) => void
  clearAchievementCache: (appName: string) => void
  resetHeroic: () => void
  createNewWindow: (url: string) => void
  logoutGOG: () => void
  logError: (message: unknown) => void
  logInfo: (message: unknown) => void
  showItemInFolder: (item: string) => void
  clipboardWriteText: (text: string) => void
  processShortcut: (combination: string) => void
  updateSideloadedApps: (apps: GameInfo[]) => void
  showLogFileInFolder: (args: GetLogFileArgs) => void
  addShortcut: (appName: string, runner: Runner, fromMenu: boolean) => void
  removeShortcut: (appName: string, runner: Runner) => void
  removeFromDMQueue: (appName: string) => void
  clearDMFinished: () => void
  abort: (id: string) => void
  'connectivity-changed': (newStatus: ConnectivityStatus) => void
  'set-connectivity-online': () => void
  changeTrayColor: () => void
  setSetting: (args: {
    appName: string
    key: keyof AppSettings
    value: unknown
  }) => void
  resumeCurrentDownload: () => void
  pauseCurrentDownload: () => void
  cancelDownload: (removeDownloaded: boolean) => void
  clearAutoUpdates: () => void
  copySystemInfoToClipboard: () => void
  minimizeWindow: () => void
  maximizeWindow: () => void
  unmaximizeWindow: () => void
  closeWindow: () => void
  setFullscreen: (enabled: boolean) => void
  setTitleBarOverlay: (options: TitleBarOverlay) => void
  winetricksInstall: (
    runner: Runner,
    appName: string,
    component: string
  ) => void
  changeGameVersionPinnedStatus: (
    appName: string,
    runner: Runner,
    status: boolean
  ) => void
  logoutZoom: () => void
  logoutSteam: () => void
  setGameMetadataOverride: (args: {
    appName: string
    title?: string
    art_cover?: string
    art_square?: string
    art_background?: string
    is_manual?: boolean
  }) => void
  setAllGameOverrides: (
    overrides: Record<
      string,
      {
        title?: string
        art_cover?: string
        art_square?: string
        art_background?: string
        is_manual?: boolean
      }
    >
  ) => void
}

/*
 * These events should only be used during tests to stub/mock
 *
 * We have to handle them in another interface because these
 * events don't have an IpcMainEvent first argument when handled
 */
interface TestSyncIPCFunctions {
  setLegendaryCommandStub: (stubs: RunnerCommandStub[]) => void
  resetLegendaryCommandStub: () => void
  setGogdlCommandStub: (stubs: RunnerCommandStub[]) => void
  resetGogdlCommandStub: () => void
  setNileCommandStub: (stubs: RunnerCommandStub[]) => void
  resetNileCommandStub: () => void
}

export interface StorageDrive {
  letter: string
  label: string
  name: string
  freeSpace: number
  totalSpace: number
  path: string
  isDefault?: boolean
}

// ts-prune-ignore-next
interface AsyncIPCFunctions {
  addNewApp: (args: GameInfo) => Promise<string>
  getConnectedAccounts: () => Promise<ConnectedAccountStatus[]>
  connectAccount: (provider: AccountProvider) => Promise<AccountResult>
  syncAccount: (provider: AccountProvider) => Promise<AccountResult>
  disconnectAccount: (provider: AccountProvider) => Promise<AccountResult>
  getXboxClientId: () => Promise<string>
  setXboxClientId: (clientId: string) => Promise<void>
  openAccountGame: (appName: string) => Promise<void>
  kill: (appName: string, runner: Runner) => Promise<void>
  checkDiskSpace: (folder: string) => Promise<DiskSpaceData>
  getAvailableStorageDrives: (runner?: Runner) => Promise<StorageDrive[]>
  getGameFolderSize: (folderPath: string) => Promise<number>
  steamLoginWebView: () => Promise<boolean>
  steamLogout: () => Promise<void>
  steamGetConfig: () => Promise<{
    syncMode: string
    apiKey?: string
    hasSession: boolean
  }>
  steamSaveConfig: (config: {
    syncMode?: string
    apiKey?: string
  }) => Promise<void>
  callTool: (args: Tools) => Promise<void>
  runWineCommand: (
    args: WineCommandArgs
  ) => Promise<{ stdout: string; stderr: string }>
  winetricksInstalled: (runner: Runner, appName: string) => Promise<string[]>
  winetricksAvailable: (runner: Runner, appName: string) => Promise<string[]>
  checkGameUpdates: (force?: boolean) => Promise<string[]>
  getEpicGamesStatus: () => Promise<boolean>
  updateAll: () => Promise<({ status: 'done' | 'error' | 'abort' } | null)[]>
  getMaxCpus: () => number
  getHeroicVersion: () => string
  getLegendaryVersion: () => Promise<string>
  getGogdlVersion: () => Promise<string>
  getCometVersion: () => Promise<string>
  getNileVersion: () => Promise<string>
  isFullscreen: () => boolean
  isFrameless: () => boolean
  isMaximized: () => boolean
  isMinimized: () => boolean
  showUpdateSetting: () => boolean
  getLatestReleases: (force?: boolean) => Promise<Release[]>
  getCurrentChangelog: () => Promise<Release | null>
  downloadLauncherUpdate: (
    assets: any[]
  ) => Promise<{ success: boolean; destPath?: string; error?: string }>
  checkTodayTrackedReleases: () => Promise<{ count: number; titles: string[] }>
  recompGetState: () => RecompState
  recompList: (query: RecompListQuery) => Promise<RecompListResult>
  recompSaveSettings: (
    settings: Partial<RecompSettings>
  ) => Promise<RecompState>
  recompPickFolder: (
    kind: 'install' | 'roms' | 'keys' | 'firmware' | 'ps4modules',
    current?: string
  ) => Promise<string | undefined>
  recompSwitchFilesStatus: (draft?: {
    prodKeys?: string
    switchFirmware?: string
    romsDirectory?: string
  }) => Promise<RecompSwitchFilesStatus>
  recompRefreshCatalog: () => Promise<RecompState>
  recompRescanRoms: () => RecompState
  recompCheckUpdates: (options?: { install?: boolean }) => Promise<RecompState>
  recompPendingUpdates: () => string[]
  recompCheckUpstream: () => Promise<RecompState>
  recompSyncUpstream: () => Promise<RecompState>
  recompInstall: (id: string, chosenFolder?: string) => RecompState
  recompInstallRoot: (chosenFolder?: string) => string
  recompMoveRoot: (chosenFolder?: string) => string
  recompMigrate: (toId: string, fromId: string) => RecompState
  recompQueueManual: (id: string, chosenFolder?: string) => RecompState
  recompRemoveManual: (id: string) => RecompState
  recompStartManual: (id: string) => RecompState
  recompReapply: (id: string) => RecompState
  recompCancel: (id: string) => RecompState
  recompDismissJob: (id: string) => RecompState
  recompInstallAnyway: (id: string) => RecompState
  recompExtras: (id: string) => Promise<RecompExtras>
  recompContentPreview: (id: string) => Promise<RecompContentPreview>
  recompInstallMod: (
    id: string,
    source?: string,
    folderIndex?: number
  ) => Promise<RecompInstalledMod | undefined>
  recompUninstall: (id: string, confirmed?: boolean) => Promise<RecompState>
  recompReinstall: (id: string) => RecompState
  recompSetRom: (id: string, path?: string) => Promise<RecompState>
  recompClearRom: (id: string) => Promise<RecompState>
  recompSetInput: (
    id: string,
    inputId: string,
    options?: { path?: string | null; pick?: 'file' | 'folder' }
  ) => Promise<RecompState>
  recompFeedback: (id: string) => Promise<RecompFeedback | null>
  recompJobReport: (id: string) => string
  recompVersionInfo: (id: string) => RecompVersionInfo | null
  recompLauncherPath: (id: string) => Promise<string | null>
  recompOpenLauncher: (id: string) => Promise<{ ok: boolean; error?: string }>
  recompExportJobReport: (id: string) => Promise<string | undefined>
  releasesCatalog: (query: ReleaseQuery) => Promise<ReleaseCatalog>
  releasesVerifyAccess: (region?: ReleaseRegion) => Promise<boolean>
  releasesWarmSearch: (region?: ReleaseRegion) => Promise<boolean>
  releasesProduct: (
    id: string,
    region: ReleaseRegion,
    collector?: ReleaseCollector
  ) => Promise<ReleaseProduct>
  releasesDrm: (query: {
    id: string
    title: string
    refresh?: boolean
    priority?: boolean
    manual?: 'general' | 'hiz'
  }) => Promise<ReleaseDrmReport>
  releasesDrmVerifyHiz: () => Promise<boolean>
  releasesDrmOpenSource: (query: {
    id: string
    title: string
    url: string
    source: import('common/releaseDrm').InteractiveDrmSource
  }) => Promise<ReleaseDrmReport>
  releasesDrmSetManual: (query: {
    id: string
    title: string
    status: import('common/releaseDrm').ManualDrmStatus | null
  }) => Promise<ReleaseDrmReport>
  releasesDrmEndManual: () => Promise<void>
  releasesNotifyToday: (
    entries: Array<{ id: string; title: string }>
  ) => Promise<void>
  syncLocalStorageBackup: (data: Record<string, string>) => Promise<void>
  getGameInfo: (appName: string, runner: Runner) => Promise<GameInfo | null>
  getAchievements: (
    appName: string,
    runner: Runner,
    lang?: string
  ) => Promise<GameAchievement[]>
  getExtraInfo: (appName: string, runner: Runner) => Promise<ExtraInfo | null>
  getGameSettings: (
    appName: string,
    runner: Runner
  ) => Promise<GameSettings | null>
  getGOGLinuxInstallersLangs: (appName: string) => Promise<string[]>
  getInstallInfo: (
    appName: string,
    runner: Runner,
    installPlatform: InstallPlatform,
    branch?: string,
    build?: string
  ) => Promise<InstallInfo | null>
  getUserInfo: () => Promise<UserInfo | undefined>
  getAmazonUserInfo: () => Promise<NileUserData | undefined>
  getZoomUserInfo: () => Promise<{ username: string } | undefined>
  isLoggedIn: () => boolean
  login: (sid: string) => Promise<{
    status: 'done' | 'failed'
    data: UserInfo | undefined
  }>
  authGOG: (code: string) => Promise<{
    status: 'done' | 'error'
    data?: UserData
  }>
  authAmazon: (data: NileRegisterData) => Promise<{
    status: 'done' | 'failed'
    user: NileUserData | undefined
  }>
  authZoom: (url: string) => Promise<{ status: 'done' | 'error' }>
  loginSteam: () => Promise<boolean>
  getSteamUserInfo: () => Promise<{
    username: string
    steamId: string
    steamId32: string
    isLoggedIn: boolean
  }>
  logoutLegendary: () => Promise<void>
  logoutAmazon: () => Promise<void>
  getAlternativeWine: () => Promise<WineInstallation[]>
  readConfig: (config_class: 'library' | 'user') => Promise<GameInfo[] | string>
  requestAppSettings: () => AppSettings
  requestGameSettings: (appName: string) => Promise<GameSettings>
  writeConfig: (args: { appName: string; config: Partial<AppSettings> }) => void
  refreshLibrary: (library?: Runner | 'all') => Promise<void>
  checkStoreForNewGames: (
    runner: Exclude<Runner, 'sideload'>
  ) => Promise<boolean>
  checkAccountForNewGames: (provider: AccountProvider) => Promise<void>
  launch: (args: LaunchParams) => StatusPromise
  openDialog: (args: OpenDialogOptions) => Promise<string | false>
  install: (args: InstallParams) => Promise<void>
  uninstall: (
    appName: string,
    runner: Runner,
    shouldRemovePrefix: boolean,
    shoudlRemoveSetting: boolean
  ) => Promise<void>
  bulkUninstall: (
    apps: { appName: string; runner: Runner }[],
    shouldRemovePrefix: boolean,
    shouldRemoveSetting: boolean
  ) => Promise<void>
  cleanupGameSettings: (
    appName: string,
    runner: Runner,
    shouldRemovePrefix: boolean,
    shouldRemoveSetting: boolean
  ) => Promise<void>
  repair: (appName: string, runner: Runner) => Promise<void>
  moveInstall: (
    args: MoveGameArgs
  ) => Promise<
    | { status: 'done'; installPath?: string }
    | { status: 'error'; error?: string }
    | void
  >
  importGame: (args: ImportGameArgs) => StatusPromise
  updateGame: (args: UpdateParams) => Promise<void>
  changeInstallPath: (args: MoveGameArgs) => Promise<void>
  egsSync: (arg: string) => Promise<string>
  syncGOGSaves: (
    gogSaves: GOGCloudSavesLocation[],
    appname: string,
    arg: string
  ) => Promise<string>
  syncSaves: (args: SaveSyncArgs) => Promise<string>
  gamepadAction: (args: GamepadActionArgs) => Promise<void>
  startGamepadExitCapture: () => Promise<void>
  stopGamepadExitCapture: () => Promise<void>
  triggerGamepadExitActiveGame: () => Promise<void>
  runWineCommandForGame: (args: RunWineCommandArgs) => Promise<ExecResult>
  getShellPath: (path: string) => Promise<string>
  getWebviewPreloadPath: () => string
  clipboardReadText: () => string
  getCustomThemes: () => Promise<string[]>
  getThemeCSS: (theme: string) => Promise<string>
  isNative: (args: { appName: string; runner: Runner }) => boolean
  getLogContent: (args: GetLogFileArgs) => string
  installWineVersion: (release: WineVersionInfo) => Promise<void>
  refreshWineVersionInfo: (fetch?: boolean) => Promise<void>
  removeWineVersion: (release: WineVersionInfo) => Promise<void>
  'wine.isValidVersion': (release: WineInstallation) => Promise<boolean>
  shortcutsExists: (appName: string, runner: Runner) => boolean
  addToSteam: (appName: string, runner: Runner) => Promise<boolean>
  removeFromSteam: (appName: string, runner: Runner) => Promise<void>
  isAddedToSteam: (appName: string, runner: Runner) => Promise<boolean>
  getAnticheatInfo: (appNamespace: string) => Promise<AntiCheatInfo | null>
  getKnownFixes: (appName: string, runner: Runner) => KnowFixesInfo | null
  getGameMetadataOverride: (appName: string) => Promise<{
    title?: string
    art_cover?: string
    art_square?: string
  } | null>
  getAllGameOverrides: () => Promise<
    Record<
      string,
      {
        title?: string
        art_cover?: string
        art_square?: string
      }
    >
  >
  getEosOverlayStatus: () => {
    isInstalled: boolean
    version?: string
    install_path?: string
  }
  getLatestEosOverlayVersion: () => Promise<string>
  updateEosOverlayInfo: () => Promise<void>
  installEosOverlay: () => Promise<string | undefined>
  removeEosOverlay: () => Promise<boolean>
  enableEosOverlay: (
    appName: string
  ) => Promise<{ wasEnabled: boolean; installNow?: boolean }>
  disableEosOverlay: (appName: string) => Promise<void>
  isEosOverlayEnabled: (appName?: string) => Promise<boolean>
  downloadRuntime: (runtime_name: RuntimeName) => Promise<boolean>
  isRuntimeInstalled: (runtime_name: RuntimeName) => Promise<boolean>
  getDMQueueInformation: () =>
    | Promise<{
        elements: DMQueueElement[]
        finished: DMQueueElement[]
        state: DownloadManagerState
      }>
    | {
        elements: DMQueueElement[]
        finished: DMQueueElement[]
        state: DownloadManagerState
      }
  'get-connectivity-status': () => {
    status: ConnectivityStatus
    retryIn: number
  }
  getSystemInfo: (cache?: boolean) => Promise<SystemInformation>
  removeRecent: (appName: string) => Promise<void>
  getWikiGameInfo: (
    title: string,
    appName: string,
    runner: Runner
  ) => Promise<WikiInfo | null>
  getDefaultSavePath: (
    appName: string,
    runner: Runner,
    alreadyDefinedGogSaves: GOGCloudSavesLocation[]
  ) => Promise<string | GOGCloudSavesLocation[]>
  isGameAvailable: (args: {
    appName: string
    runner: Runner
  }) => Promise<boolean>
  toggleDXVK: (args: ToolArgs) => Promise<boolean>
  toggleVKD3D: (args: ToolArgs) => Promise<boolean>
  toggleDXVKNVAPI: (args: ToolArgs) => Promise<boolean>
  pathExists: (path: string) => Promise<boolean>
  getLaunchOptions: (appName: string, runner: Runner) => Promise<LaunchOption[]>
  getGameOverride: () => Promise<GameOverride>
  getGameSdl: (appName: string) => Promise<SelectiveDownload[]>
  getPlaytimeFromRunner: (
    runner: Runner,
    appName: string
  ) => Promise<number | undefined>
  getAmazonLoginData: () => Promise<NileLoginData>
  hasExecutable: (executable: string) => Promise<boolean>

  setPrivateBranchPassword: (appName: string, password: string) => void
  getPrivateBranchPassword: (appName: string) => string

  getAvailableCyberpunkMods: () => Promise<string[]>
  setCyberpunkModConfig: (props: {
    enabled: boolean
    modsToLoad: string[]
  }) => Promise<void>

  uploadLogFile: (
    name: string,
    args: GetLogFileArgs
  ) => Promise<false | [string, UploadedLogData]>
  deleteUploadedLogFile: (url: string) => Promise<boolean>
  getUploadedLogFiles: () => Promise<Record<string, UploadedLogData>>
  getCustomCSS: () => Promise<string>
  isIntelMac: () => boolean
  getGogDealsRegion: () => Promise<GogDealsRegion | null>
  getGogDiscounts: (
    locale: CatalogLocaleSettings,
    hideOwned?: boolean,
    wishlistOnly?: boolean
  ) => Promise<CatalogProduct[]>
  getGmgDiscounts: (currencyCode?: string) => Promise<CatalogProduct[]>
  getHumbleDiscounts: (currencyCode?: string) => Promise<CatalogProduct[]>
  'steamgriddb.hasApiKey': () => Promise<boolean>
  'steamgriddb.setApiKey': (key: string) => Promise<void>
  'steamgriddb.searchGame': (
    query: string
  ) => Promise<Array<{ id: number; name: string }>>
  'steamgriddb.getGrids': (args: {
    gameId: number
    styles?: string[]
    dimensions?: string[]
    types?: string[]
    nsfw?: string
    page?: number
  }) => Promise<Array<{ id: number; url: string; thumb: string }>>
  'steamgriddb.getHeroes': (args: {
    gameId: number
    styles?: string[]
    dimensions?: string[]
    types?: string[]
    nsfw?: string
    page?: number
  }) => Promise<Array<{ id: number; url: string; thumb: string }>>
  'steamgriddb.downloadCover': (args: {
    url: string
    appName: string
    targetType: 'cover' | 'square'
  }) => Promise<string>
  'steamgriddb.getCoverForGame': (title: string) => Promise<string | null>
  'steamgriddb.syncMissingCovers': () => Promise<{ started: boolean }>
  'steamgriddb.batchReplaceAllCovers': (args?: {
    appNames?: string[]
    runner?: string
    scope?: 'all' | 'steam_only' | 'missing_only'
    dimensions?: string[]
  }) => Promise<{ total: number; updated: number; failed: number }>
  'steamgriddb.getCoversBackupInfo': () => Promise<{
    hasBackup: boolean
    timestamp?: number
    date?: string
    totalOverrides?: number
  }>
  'steamgriddb.restoreCoversBackup': () => Promise<{
    success: boolean
    date?: string
    totalOverrides?: number
    message?: string
  }>
  discoverInstalledGames: () => Promise<GameCandidate[]>
  discoverAllGames: (
    searchTitles?: string[],
    selectedDrives?: string[]
  ) => Promise<GameCandidate[]>
  abortScan: () => Promise<void>
  getLogicalDrives: () => Promise<string[]>
  importSelectedGames: (args: {
    gamesToImport: GameCandidate[]
    gamesToBlacklist: GameCandidate[]
  }) => Promise<string[]>
  undoImport: (appNames: string[]) => Promise<void>
  addGameToBlacklist: (args: {
    title: string
    executable: string
  }) => Promise<void>
  exportScanLog: (text: string) => Promise<boolean>
  scanInstalledGames: () => Promise<{ count: number; games: string[] }>
  clearBlacklist: () => Promise<void>
  getBlacklist: () => Promise<Array<{ title: string; executable: string }>>
  removeGameFromBlacklist: (executable: string) => Promise<void>
  exportGhostBackup: (frontendData?: {
    localStorageData?: Record<string, string>
  }) => Promise<{ success: boolean; filePath?: string; error?: string }>
  /** Texto JSON, { cloud: true } para restaurar da nuvem, ou nada (escolher arquivo). */
  importGhostBackup: (source?: string | { cloud: true }) => Promise<{
    success: boolean
    error?: string
    /** Restaurou, mas algum save não pôde ser extraído. */
    warning?: string
    /** Quantos saves foram aplicados nas pastas dos jogos e quantos aguardam. */
    savesSummary?: string
    /** O backup trouxe contas que só abrem com a senha do backup. */
    credentialsLocked?: boolean
    localStorageData?: Record<string, string>
  }>
  backupCredentialsState: () => Promise<BackupCredentialsState>
  backupCredentialsAction: (
    action: BackupCredentialsAction
  ) => Promise<ExternalActionResult>
  connectCloudProvider: (
    provider: 'google' | 'onedrive' | 'dropbox'
  ) => Promise<{ success: boolean; error?: string; accountName?: string }>
  disconnectCloudProvider: () => Promise<void>
  getCloudProviderStatus: () => Promise<{
    connected: boolean
    provider?: string
    accountName?: string
  }>
  getGoogleCredentials: () => Promise<{
    clientId: string
    clientSecret: string
  }>
  setGoogleCredentials: (
    clientId: string,
    clientSecret: string
  ) => Promise<void>
  uploadBackupToCloud: (frontendData?: {
    localStorageData?: Record<string, string>
    /** Rotina automática: pula o envio se nada mudou desde o último. */
    automatic?: boolean
  }) => Promise<{ success: boolean; error?: string; skipped?: boolean }>
  preCacheImages: (urls: string[]) => Promise<void>
  clearImageCacheNegative: () => Promise<boolean>
  detectGameVersion: (game: GameInfo) => Promise<DetectedVersionResult | null>
  resolveDateVersionOnline: (
    title: string,
    dateStr: string
  ) => Promise<DetectedVersionResult>
  setGameVersion: (
    appName: string,
    version: string
  ) => Promise<{ success: boolean; version: string }>
  pluginsGetList: () => Promise<PluginInfo[]>
  pluginsSourceSettings: (
    id: string,
    value?: import('./plugins').SourceSettings
  ) => Promise<import('./plugins').SourceSettings>
  pluginsTestSourceAddress: (
    id: string,
    address: string
  ) => Promise<import('./plugins').SourceAddressTest>
  pluginsSourceEnginesState: () => Promise<
    import('./sourceEngines').SourceEnginesState
  >
  pluginsSourceEngineAction: (
    action: import('./sourceEngines').SourceEngineAction
  ) => Promise<{
    success: boolean
    error?: string
    state: import('./sourceEngines').SourceEnginesState
  }>
  pluginsNuvioAddonState: () => Promise<
    import('./nuvioUpdate').NuvioAddonUpdateState
  >
  pluginsNuvioAddonAction: (
    action: import('./nuvioUpdate').NuvioAddonAction
  ) => Promise<{
    success: boolean
    error?: string
    state: import('./nuvioUpdate').NuvioAddonUpdateState
  }>
  pluginsGhostIptvState: () => Promise<
    import('./ghostIptvUpdate').GhostIptvUpdateState
  >
  pluginsGhostIptvAction: (
    action: import('./ghostIptvUpdate').GhostIptvAction
  ) => Promise<{
    success: boolean
    error?: string
    state: import('./ghostIptvUpdate').GhostIptvUpdateState
  }>
  pluginsWiiuDownloaderAddonState: () => Promise<
    import('./wiiuDownloaderAddon').WiiuDownloaderAddonState
  >
  pluginsWiiuDownloaderAddonAction: (
    action: import('./wiiuDownloaderAddon').WiiuDownloaderAddonAction
  ) => Promise<{
    success: boolean
    error?: string
    state: import('./wiiuDownloaderAddon').WiiuDownloaderAddonState
  }>
  pluginsStoreRunnersState: () => Promise<
    import('./storeRunners').StoreRunnersState
  >
  pluginsStoreRunnerAction: (
    action: import('./storeRunners').StoreRunnerAction
  ) => Promise<{
    success: boolean
    error?: string
    state: import('./storeRunners').StoreRunnersState
  }>
  externalGamesState: () => Promise<ExternalGamesState>
  downloadIntegrationsState: () => Promise<DownloadIntegrationsState>
  downloadIntegrationsAction: (
    action: DownloadIntegrationAction
  ) => Promise<ExternalActionResult>
  externalGamesLocalCandidates: () => Promise<LocalCandidateGame[]>
  externalGamesLink: (
    appName: string,
    game: GhostSearchResult
  ) => Promise<ExternalActionResult>
  pluginsInstallBuiltinSource: (id: string) => Promise<PluginInstallResult>
  externalGamesSearch: (
    query: string,
    requestId?: string,
    /** Pílula marcada: busca só nesta fonte. */
    providerId?: string
  ) => Promise<SourceSearchResponse>
  externalGamesGetCatalog: (
    providerId: string,
    options?: { letter?: string; page?: number; theme?: string }
  ) => Promise<{
    games: GhostSearchResult[]
    hasMore: boolean
    totalEstimated?: number
    verificationRequired?: boolean
    error?: string
  }>
  externalGamesVerifySourceAccess: (providerId: string) => Promise<boolean>
  externalGamesGetHomeContent: (options?: {
    forceRefresh?: boolean
  }) => Promise<GhostHomeContent>
  externalGamesAddPage: (
    providerId: string,
    pageUrl: string,
    title: string,
    version?: string
  ) => Promise<GhostSearchResult>
  externalGamesInstall: (
    request: ExternalInstallRequest
  ) => Promise<ExternalActionResult>
  externalGamesQueueManual: (
    request: ExternalInstallRequest
  ) => Promise<ExternalActionResult>
  externalGamesInstallLocal: () => Promise<ExternalActionResult>
  externalGamesAction: (
    action: ExternalGameAction
  ) => Promise<ExternalActionResult>
  externalGamesSetReleaseDate: (
    installationId: string,
    sourceDate: string
  ) => Promise<ExternalActionResult>
  externalGamesGetOrCreateInstallation: (
    appName: string,
    gameInfo?: any
  ) => Promise<ExternalInstallation | null>
  externalGamesSyncPiratasSaves: (options?: {
    autoBackup?: boolean
  }) => Promise<import('common/types/plugins').PiratasSaveSyncResult>
  externalGamesDeleteGame: (
    appName: string,
    deleteFiles: boolean
  ) => Promise<ExternalActionResult>
  externalGamesRemoveInstallation: (installationId: string) => Promise<boolean>
  externalGamesCheckPiratasUpdates: (
    force?: boolean,
    options?: { scope?: string; appNames?: string[] }
  ) => Promise<{ success: boolean; message: string; updatesFound?: number }>
  pluginsToggle: (
    pluginId: string,
    enabled: boolean
  ) => Promise<{ success: boolean; error?: string }>
  pluginsInstall: (filePath?: string) => Promise<PluginInstallResult>
  pluginsInstallFromBuffer: (
    fileName: string,
    bufferBase64: string
  ) => Promise<PluginInstallResult>
  pluginsUninstall: (
    pluginId: string
  ) => Promise<{ success: boolean; error?: string }>
  pluginsLoadUnpacked: (dirPath?: string) => Promise<PluginInstallResult>
  pluginsShare: (pluginId: string) => Promise<PluginPackResult>
  pluginsShareSourceEngine: (
    id: import('./sourceEngines').SourceEngineId
  ) => Promise<PluginPackResult>
  pluginsPack: (
    sourceDir?: string,
    outputDir?: string
  ) => Promise<PluginPackResult>
  pluginsSearchSources: (query: string) => Promise<GhostSearchResult[]>
  pluginsResolveGameCover: (
    request: import('common/externalGameCover').ExternalCoverRequest
  ) => Promise<import('common/externalGameCover').ExternalCoverResult | null>
  pluginsGetDownloadSources: (
    providerId: string,
    gameId: string
  ) => Promise<GhostDownloadSource[]>
  pluginsGetGameDetails: (
    providerId: string,
    gameId: string
  ) => Promise<GhostSearchResult | undefined>
  pluginsStartDownload: (
    source: GhostDownloadSource,
    gameTitle: string,
    coverUrl?: string
  ) => Promise<{ success: boolean; error?: string }>
  pluginsGetActiveCSS: () => Promise<Record<string, string>>
  pluginsGetPortugueseDescription: (
    canonicalTitle: string,
    rawEnglishDesc?: string
  ) => Promise<string>
  pluginsGetGameTrailer: (canonicalTitle: string) => Promise<string | null>
  pluginsGetGameSuggestions: (query: string) => Promise<string[]>
  cinemaIsActive: () => Promise<boolean>
  cinemaGetState: () => Promise<CinemaLibraryState>
  cinemaPickFolder: () => Promise<string | null>
  cinemaAddFolder: (folderPath: string) => Promise<CinemaLibraryState>
  cinemaRemoveFolder: (folderPath: string) => Promise<CinemaLibraryState>
  cinemaScanFolders: (
    folders?: string[],
    options?: { skipMetadata?: boolean; fullScan?: boolean }
  ) => Promise<GhostMovie[]>
  cinemaRevalidatePaths: (folders?: string[]) => Promise<GhostMovie[]>
  cinemaRevalidateWithStremio: (
    movieId?: string
  ) => Promise<{ movies: GhostMovie[]; updatedCount: number }>
  cinemaSaveProgress: (
    movieId: string,
    progressSeconds: number,
    durationSeconds: number
  ) => Promise<void>
  cinemaClearContinueWatching: () => Promise<CinemaLibraryState>
  cinemaGetStreamUrl: (filePath: string) => Promise<string>
  cinemaGetTranscodeStreamUrl: (
    filePath: string,
    audioIndex?: number,
    startTime?: number
  ) => Promise<string>
  cinemaProbeMedia: (filePath: string) => Promise<{
    duration: number
    formatName?: string
    audioTracks: Array<{
      index: number
      streamIndex: number
      title: string
      language: string
      codec: string
      channels: number
      isSupported: boolean
    }>
    subtitleTracks: Array<{
      index: number
      streamIndex: number
      title: string
      language: string
      codec: string
      isDefault: boolean
      isForced: boolean
      streamUrl: string
    }>
  }>
  cinemaGetSubtitles: (
    filePath: string,
    imdbId?: string,
    season?: number,
    episode?: number
  ) => Promise<{
    local: Array<{
      name: string
      filePath: string
      lang: string
      streamUrl: string
      isDefault?: boolean
      isEmbedded?: boolean
    }>
    remote: Array<{
      id: string
      name: string
      lang: string
      streamUrl: string
      format?: string
    }>
  }>
  cinemaStremioGetAddons: () => Promise<StremioAddonManifest[]>
  cinemaStremioAddAddon: (manifestUrl: string) => Promise<{
    success: boolean
    addon?: StremioAddonManifest
    error?: string
  }>
  cinemaStremioRemoveAddon: (addonId: string) => Promise<{ success: boolean }>
  cinemaOpenAddonsFolder: () => Promise<{ success: boolean; path: string }>
  cinemaStremioToggleAddon: (
    addonId: string,
    enabled: boolean
  ) => Promise<{ success: boolean; addons?: StremioAddonManifest[] }>
  cinemaStremioGetCatalog: (
    addonId: string,
    type: string,
    catalogId: string,
    skip?: number,
    search?: string,
    extra?: Record<string, string>
  ) => Promise<{
    metas: StremioMetaPreview[]
    hasMore?: boolean
    addonId?: string
    addonName?: string
  }>
  cinemaStremioGetMeta: (
    addonId: string,
    type: string,
    id: string
  ) => Promise<any>
  cinemaStremioGetStreams: (
    type: string,
    id: string
  ) => Promise<StremioStreamItem[]>
  cinemaStremioGetLibrary: () => Promise<StremioLibraryItem[]>
  cinemaStremioUpsertLibraryItem: (
    item: Partial<StremioLibraryItem> & {
      id: string
      type: string
      name: string
    }
  ) => Promise<StremioLibraryItem[]>
  cinemaStremioRemoveLibraryItem: (id: string) => Promise<StremioLibraryItem[]>
  cinemaStremioToggleWatched: (
    id: string,
    isWatched: boolean,
    videoId?: string
  ) => Promise<StremioLibraryItem[]>
  cinemaStremioSaveProgress: (payload: {
    id: string
    type?: string
    name?: string
    poster?: string
    background?: string
    progressSeconds: number
    durationSeconds: number
    videoId?: string
  }) => Promise<StremioLibraryItem[]>
  cinemaStremioGetCalendar: (
    forceRefresh?: boolean
  ) => Promise<StremioCalendarResult>
  cinemaStremioGetAccountStatus: () => Promise<StremioAccountStatus>
  cinemaStremioLoginAndSync: (
    email: string,
    password: string,
    importAddons?: boolean
  ) => Promise<{
    success: boolean
    error?: string
    importedCount?: number
    importedAddons?: number
    library?: StremioLibraryItem[]
    status?: StremioAccountStatus
  }>
  cinemaStremioSyncAccount: () => Promise<{
    success: boolean
    error?: string
    importedCount?: number
    library?: StremioLibraryItem[]
    status?: StremioAccountStatus
  }>
  cinemaStremioLogoutAccount: () => Promise<{ success: boolean }>
  cinemaEnsureStremioServer: () => Promise<{
    online: boolean
    url: string
    message?: string
  }>
  cinemaStartTorrentStream: (
    request: TorrentStreamRequest
  ) => Promise<TorrentStreamResult>
  cinemaStopTorrentStream: (url?: string) => Promise<void>

  cinemaGetDownloadDirectories: () => Promise<{
    moviesDir?: string
    seriesDir?: string
    animesDir?: string
    autoOrganize?: boolean
  }>
  cinemaSetDownloadDirectories: (dirs: {
    moviesDir?: string
    seriesDir?: string
    animesDir?: string
    autoOrganize?: boolean
  }) => Promise<{
    moviesDir?: string
    seriesDir?: string
    animesDir?: string
    autoOrganize?: boolean
  }>
  cinemaGetActiveDownloads: () => Promise<any[]>
  cinemaCancelDownload: (id: string) => Promise<boolean>
  cinemaFindLocalMedia: (payload: {
    title: string
    season?: number
    episode?: number
    year?: string
    type?: 'movie' | 'series' | 'anime'
  }) => Promise<{
    exists: boolean
    filePath?: string
    fileName?: string
    fileSize?: string
    fileSizeBytes?: number
    resolution?: string
  }>
  cinemaSaveStremioMedia: (payload: {
    streamUrl: string
    magnetUrl?: string
    type: 'movie' | 'series' | 'anime'
    title: string
    year?: string
    season?: number
    episode?: number
    episodeTitle?: string
    posterUrl?: string
    backdropUrl?: string
    overview?: string
    rating?: number
    genres?: string[]
    targetDir?: string
  }) => Promise<{ success: boolean; targetPath: string; message: string }>
  cinemaUpdateMovie: (
    movie: GhostMovie,
    options?: CinemaUpdateOptions
  ) => Promise<GhostMovie>
  cinemaUpdateMediaPreferences: (
    movieIds: string[],
    preferences: CinemaMediaPreferences
  ) => Promise<CinemaLibraryState>
  cinemaPickCoverImage: () => Promise<string | null>
  cinemaResolveImdbImage: (url: string) => Promise<string | null>
  cinemaEnrichMovie: (movieId: string) => Promise<GhostMovie | null>
  cinemaAutoCatalog: () => Promise<GhostMovie[]>
  cinemaSearchMetadata: (
    query: string,
    type: 'movie' | 'series'
  ) => Promise<CinemaMetadataCandidate[]>
  cinemaMetadataDetails: (
    candidate: CinemaMetadataCandidate
  ) => Promise<CinemaMetadataCandidate>
  cinemaRefreshMetadata: (
    mode: 'missing' | 'all' | 'portuguese'
  ) => Promise<CinemaMetadataJob>
  cinemaGetMetadataStatus: () => Promise<CinemaMetadataJob>
  cinemaCancelMetadataRefresh: () => Promise<CinemaMetadataJob>
  cinemaUpdateMetadataSettings: (
    settings: Omit<CinemaMetadataSettings, 'tmdbConfigured'> & {
      tmdbToken?: string
    }
  ) => Promise<CinemaMetadataSettings>
  cinemaTvPickM3uFile: () => Promise<string | null>
  cinemaTvReadM3uFile: (filePath: string) => Promise<any>
  cinemaTvFetchM3u: (url: string) => Promise<any>
  cinemaTvGetPlaylists: () => Promise<GhostTvPlaylist[]>
  cinemaTvSavePlaylists: (playlists: GhostTvPlaylist[]) => Promise<boolean>
  cinemaTvGetChannels: () => Promise<GhostTvChannel[]>
  cinemaTvSaveChannels: (channels: GhostTvChannel[]) => Promise<boolean>
  cinemaTvPickEpgFile: () => Promise<string | null>
  cinemaTvReadEpgFile: (filePath: string) => Promise<any>
  cinemaTvFetchEpg: (url: string) => Promise<any>
  cinemaTvGetEpgSources: () => Promise<GhostEpgSource[]>
  cinemaTvSaveEpgSources: (sources: GhostEpgSource[]) => Promise<boolean>
  cinemaTvGetEpgData: () => Promise<{
    channels: GhostEpgChannel[]
    programs: GhostEpgProgram[]
    updatedAt: string | null
  }>
  cinemaTvSaveEpgData: (data: any) => Promise<boolean>
  cinemaTvGetEpgAssignments: () => Promise<Record<string, string>>
  cinemaTvSaveEpgAssignments: (
    assignments: Record<string, string>
  ) => Promise<boolean>
  cinemaSetStreamHeaders: (
    url: string,
    headers: Record<string, string>
  ) => Promise<boolean>
}

export interface DetectedVersionResult {
  version: string
  source:
    | 'override'
    | 'ankergames'
    | 'folder'
    | 'title'
    | 'manifest'
    | 'pe_header'
    | 'online_date'
    | 'date'
    | 'manual'
  rawDate?: string
  isDate?: boolean
  details?: string
}

interface FrontendMessages {
  'external-games-search-progress': (
    requestId: string,
    progress: SourceSearchProgress
  ) => void
  'plugins-updated': (plugins: PluginInfo[]) => void
  'external-games-updated': (state: ExternalGamesState) => void
  'recomp-updated': (state: RecompState) => void
  'external-games-assign-piratas': (data: { appName: string }) => void
  'external-games-piratas-sync-progress': (progress: {
    current: number
    total: number
    gameTitle: string
    status: string
  }) => void
  'plugins-css-changed': (cssMap: Record<string, string>) => void
  gameStatusUpdate: (status: GameStatus) => void
  'gamepad-exit-capture': (state: GamepadExitCaptureState) => void
  'gamepad-exit-watch-active': (
    config: {
      appName: string
      title: string
      buttons: string[]
      holdMs: number
    } | null
  ) => void
  wineVersionsUpdated: () => void
  showDialog: (
    title: string,
    message: string,
    type: DialogType,
    buttons?: Array<ButtonOptions>
  ) => void
  changedDMQueueInformation: (
    elements: DMQueueElement[],
    state: DownloadManagerState,
    finished?: DMQueueElement[]
  ) => void
  maximized: () => void
  unmaximized: () => void
  fullscreen: (status: boolean) => void
  refreshLibrary: (runner?: Runner) => void
  openScreen: (screen: string) => void
  'connectivity-changed': (status: {
    status: ConnectivityStatus
    retryIn: number
  }) => void
  launchGame: (appName: string, runner: Runner, args: string[]) => void
  installGame: (appName: string, runner: Runner) => void
  recentGamesChanged: (newRecentGames: RecentGame[]) => void
  pushGameToLibrary: (info: GameInfo) => void
  progressOfWinetricks: (payload: {
    messages: string[]
    installingComponent: string
  }) => void
  progressOfWineManager: (version: string, progress: WineManagerStatus) => void
  'installing-winetricks-component': (component: string) => void
  logFileUploaded: (url: string, data: UploadedLogData) => void
  logFileUploadDeleted: (url: string) => void
  progressUpdate: (progress: GameStatus) => void
  metadataChanged: (
    overrides: Record<
      string,
      { title?: string; art_cover?: string; art_square?: string }
    >
  ) => void

  'download-launcher-update-progress': (progress: {
    bytes: number
    speed: number
    percentage: number
    writingSpeed: number
  }) => void

  'covers-sync-finished': (data: {
    recoveredCount: number
    success: boolean
    error?: string
  }) => void

  'steamgriddb.batchProgress': (data: {
    current: number
    total: number
    title: string
    success: boolean
    coverUrl?: string
    updated: number
  }) => void

  // Used inside tests, so we can be a bit lenient with the type checking here
  message: (...params: unknown[]) => void
}

export type {
  SyncIPCFunctions,
  TestSyncIPCFunctions,
  AsyncIPCFunctions,
  FrontendMessages
}
