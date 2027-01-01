export type PluginType =
  | 'ui'
  | 'theme'
  | 'layout'
  | 'game-source'
  | 'utility'
  | 'metadata'
  | 'media'

type PluginPermission =
  | 'ui:inject-css'
  | 'ui:widgets'
  | 'network'
  | 'storage'
  | 'game-lifecycle'
  | 'library:read'
  | 'game-sources'
  | 'media'

export interface PluginManifest {
  id: string
  name: string
  version: string
  description: string
  author: string
  type: PluginType
  entrypoint?: string
  style?: string
  icon?: string
  permissions: PluginPermission[]
  allowedDomains?: string[]
  tier?: 1 | 2 // 1 = Verificado pela Comunidade & Admin, 2 = Sideload/Externo
  homepage?: string
  repository?: string
  minGhostVersion?: string
}

/** O que um plugin com `library:read` enxerga de cada jogo instalado. */
export interface PluginLibraryGame {
  /** `loja:appName`, único na biblioteca */
  id: string
  title: string
  runner: string
  installPath: string
  /** Vazio quando a loja não informa (ex.: Steam) */
  executable: string
}

export interface PluginInfo extends PluginManifest {
  isEnabled: boolean
  installedPath: string
  isDev?: boolean
  hasCss?: boolean
  error?: string
  rawChecksum?: string
}

export type ExternalGamePlatform =
  | 'windows'
  | 'switch'
  | 'switch2'
  | 'wiiu'
  | 'wii'
  | '3ds'
  | 'nds'
  | 'gc'
  | 'n64'
  | 'snes'
  | 'nes'
  | 'gba'
  | 'gb'
  | 'ps5'
  | 'ps4'
  | 'ps3'
  | 'ps2'
  | 'ps1'
  | 'psp'
  | 'psvita'
  | 'dc'
  | 'saturn'
  | 'genesis'
  | 'xbox'
  | 'x360'
  | 'retro'

export interface GhostSearchResult {
  id: string
  title: string
  coverUrl?: string
  providerId: string
  providerName: string
  size?: string
  installedSize?: string
  description?: string
  version?: string
  sourcesCount?: number
  releaseDate?: string
  uploadDate?: string
  sourceDate?: string
  uploader?: string
  publicationDate?: string
  ratingCount?: number
  cracker?: string
  genre?: string
  mode?: string
  pageUrl?: string
  platform?: ExternalGamePlatform
  edition?: string
  providerIcon?: string
  developer?: string
  publisher?: string
  deckCompatibility?: string
  controllerSupport?: string
  rating?: string
  recommendPercent?: string
  /** Destaques da fonte escolhida, mostrados na faixa de informações do jogo (ex.: recomp: aprovação, downloads, Deck). */
  detailHighlights?: string[]
  /** Selo de destaque no card da fonte (ex.: "Recomendada" na versão de recomp mais bem avaliada). */
  sourceBadge?: string
  /** Situação do projeto (recomps): encerrado, pausado ou concluído, como o RecompLauncher marca. */
  projectFlag?: { text: string; tone: 'danger' | 'warn' | 'ok'; title: string }
  /** Checagem antivírus da fonte (recomps): green = "Seguro", yellow = alerta, pending = em verificação. */
  scanStatus?: 'green' | 'yellow' | 'pending' | 'red'
  /** Ordem na fila de instalação (recomps): número no canto superior direito do card. */
  queuePosition?: number
  /** Console original de um projeto Recomp (ex.: `switch`, `n64`, `ps2`). */
  recompOrigin?: string
  /** Nome de exibição do console original de um Recomp (ex.: `Nintendo Switch`). */
  recompOriginName?: string
}

type DownloadSourceType =
  | 'direct'
  | 'torbox'
  | 'torrent'
  | 'magnet'
  | 'external'

export interface GhostDownloadSource {
  id: string
  name: string
  type: DownloadSourceType
  url: string
  size?: string
  seeders?: number
  speed?: string
  headers?: Record<string, string>
  fileName?: string
  sha256?: string
  archive?: 'zip' | 'rar' | '7z' | 'tar'
}

export interface ExternalInstallRequest {
  chooseDirectory?: boolean
  game: GhostSearchResult
  sourceId: string
  replaceInstallationId?: string
  targetDirectory?: string
  confirmed?: boolean
}

export interface ExternalInstallation {
  /** New installations use the package root directly, without a UUID wrapper. */
  packageRootLayout?: boolean
  id: string
  appName: string
  game: GhostSearchResult
  directory: string
  executable: string
  installedAt: string
  savePath?: string
  saveDetectionType?: string
  saveDetectionDetails?: string
  saveFilesCount?: number
  saveTotalBytes?: number
  autoBackup: boolean
  autoUpdate?: boolean
  availableUpdate?: GhostSearchResult
  updateMessage?: string
  backupError?: string
  linkedExisting?: boolean
  history: Array<{
    game: GhostSearchResult
    changedAt: string
    backupId?: string
  }>
}

export interface SaveDiscoveryResult {
  path: string
  detectionType:
    | 'knowledge_base'
    | 'unity'
    | 'crack'
    | 'unreal'
    | 'godot'
    | 'internal'
    | 'user_profile'
    | 'vodka'
    | 'pcgamingwiki'
  details: string
  /** Caminho inventado a partir do título: nenhuma regra conhece o jogo e nada foi encontrado no disco. */
  guessed?: boolean
  existsOnDisk: boolean
  hasFiles: boolean
  fileCount: number
  totalBytes: number
}

interface PiratasSaveSyncItem {
  appName: string
  title: string
  savePath: string
  detectionType: string
  hasFiles: boolean
  backupCreated: boolean
  backupId?: string
  bytes?: number
  files?: number
}

export interface PiratasSaveSyncResult {
  total: number
  mapped: number
  existingOnDisk: number
  backedUp: number
  errors: Array<{ title: string; error: string }>
  results: PiratasSaveSyncItem[]
}

type ExternalJobStatus =
  | 'manual-wait'
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'awaiting-file'
  | 'extracting'
  | 'ready'
  | 'installing'
  | 'completed'
  | 'cancelled'
  | 'error'

export interface ExternalSpacePlan {
  packageReady?: boolean
  destination: string
  temporaryDirectory?: string
  packageBytes: number
  installedBytes: number
  requiredOriginal: number
  missingOriginal: number
  missingDestination: number
  estimated: boolean
}

export interface DirectDownloadWait {
  returningToGame?: boolean
  confirmOnGamePage?: boolean
  unavailableHoster?: string
  unavailableStatus?: number
  /** Falha sem resposta HTTP, já em texto: "enviou uma resposta inválida (erro -320)". */
  unavailableReason?: string
  phase: 'automatic' | 'manual'
  deadline: number
  hoster: string
  next?: string
  attempt: number
  attempts: number
}

export interface ExternalDownloadJob {
  directWait?: DirectDownloadWait
  oldRemoved?: boolean
  spacePlan?: ExternalSpacePlan
  canResume?: boolean
  directDiagnostic?: {
    event: string
    host: string
    bytes: number
    total: number
    canResume: boolean
    attempts: number
    at: string
  }
  id: string
  game: GhostSearchResult
  installationId: string
  operation: 'install' | 'update' | 'switch-source'
  status: ExternalJobStatus
  bytes: number
  total?: number
  speed: number
  createdAt: string
  /** Quando terminou (ISO). Jobs antigos não têm: a tela usa createdAt. */
  completedAt?: string
  error?: string
  candidates: string[]
  transport?:
    | 'torbox'
    | 'torbox-web'
    | 'anker-direct'
    | 'steamrip-direct'
    | 'pc-direct'
    | 'rom-direct'
    | 'wiiu-nus'
    | 'online-fix-direct'
  transferPhase?: 'torrent' | 'remote' | 'local'
  remoteProgress?: number
  remoteStatus?: string
  /** Pasta de destino salva quando o jogo foi adicionado à fila manual ("Baixar mais tarde"). */
  targetDirectory?: string
  /** Instalação a substituir quando o jogo foi adicionado à fila manual como atualização/reinstalação. */
  replaceInstallationId?: string
  old?: any
}

export interface DownloadIntegrationsState {
  ankerConnected: boolean
  torboxConfigured: boolean
}

/** Proteção das contas (TorBox, AnkerGames) dentro do backup. */
export interface BackupCredentialsState {
  /** O sistema oferece armazenamento criptografado. */
  available: boolean
  passwordSet: boolean
  /** Um backup restaurado trouxe contas que ainda esperam a senha. */
  locked: boolean
}

export type BackupCredentialsAction =
  | { type: 'set-password' | 'unlock'; password: string }
  | { type: 'remove-password' | 'discard' }

export type DownloadIntegrationAction =
  | {
      type:
        | 'connect-anker'
        | 'disconnect-anker'
        | 'disconnect-torbox'
        | 'test-torbox'
    }
  | { type: 'save-torbox'; apiKey: string }

export interface ExternalSaveBackup {
  id: string
  installationId: string
  createdAt: string
  version?: string
  files: number
  bytes: number
}

export interface LocalCandidateGame {
  appName: string
  title: string
  directory?: string
  executable?: string
  version?: string
}

export interface ExternalGamesState {
  jobs: ExternalDownloadJob[]
  installations: ExternalInstallation[]
  backups: ExternalSaveBackup[]
  lastUpdateCheckTime?: number
}

export type ExternalGameAction =
  | { type: 'space-proceed' | 'space-recheck'; jobId: string }
  | { type: 'dismiss'; jobId: string }
  | {
      type: 'pause' | 'resume' | 'cancel' | 'import-archive' | 'start-manual'
      jobId: string
    }
  | { type: 'finish'; jobId: string; executable: string }
  | { type: 'browse-executable'; jobId: string }
  | { type: 'switch-source'; jobId: string; source: GhostDownloadSource }
  | {
      type:
        | 'configure-saves'
        | 'backup'
        | 'check-update'
        | 'auto-discover-saves'
      installationId: string
    }
  | { type: 'set-save-path'; installationId: string; path: string }
  | { type: 'delete-backup'; installationId: string; backupId: string }
  | { type: 'auto-backup'; installationId: string; enabled: boolean }
  | { type: 'auto-update'; installationId: string; enabled: boolean }
  | { type: 'restore'; installationId: string; backupId: string }
  | { type: 'sync-piratas-saves'; autoBackup?: boolean }

export interface ExternalActionResult {
  success: boolean
  error?: string
  jobId?: string
  selectedExecutable?: string
  candidates?: string[]
  update?: GhostSearchResult
  saveDiscovery?: SaveDiscoveryResult
  piratasSyncResult?: PiratasSaveSyncResult
}

export interface SourceSearchResponse {
  games: GhostSearchResult[]
  errors: Array<{ providerId: string; providerName: string; message: string }>
}

export interface SourceSearchProgress extends SourceSearchResponse {
  completed: number
  total: number
  pendingProviders: Array<{ id: string; name: string }>
}

export interface WebsiteSourceConfig {
  catalogPath: string
  gamePathPrefix?: string
  platform: ExternalGamePlatform
}

export interface PluginPackResult {
  success: boolean
  outputPath?: string
  error?: string
}

export interface PluginInstallResult {
  success: boolean
  engine?: { id: import('./sourceEngines').SourceEngineId; version: string }
  plugin?: PluginInfo
  error?: string
}

export interface GhostHeaderWidget {
  id: string
  pluginId: string
  title: string
  icon: string
  badgeText?: string
}

export interface GhostCardBadge {
  pluginId: string
  text: string
  color?: string
  backgroundColor?: string
  glowColor?: string
}
export interface SourceSettings {
  original: string
  additional: string[]
  preferred: string
}

export interface SourceAddressTest {
  status: 'available' | 'login' | 'unrecognized' | 'unavailable'
  message: string
}

export type GhostMediaCategory =
  | 'movie'
  | 'series'
  | 'anime'
  | 'cartoon'
  | 'documentary'
  | 'tv'
  | 'ova'

export interface GhostEpgProgram {
  id?: string
  channelId: string
  title: string
  description?: string
  category?: string
  start: number
  stop: number
  startFormatted: string
  stopFormatted: string
  progressPercent?: number
  icon?: string
}

export interface GhostEpgChannel {
  id: string
  displayName: string
  icon?: string
}

export interface GhostEpgSource {
  id: string
  name: string
  url?: string
  filePath?: string
  channelCount: number
  programCount: number
  addedAt: string
  lastSyncAt?: string
  autoSync?: boolean
}

export interface GhostTvChannel {
  id: string
  name: string
  logo?: string
  url: string
  group: string
  tvgId?: string
  tvgName?: string
  isFavorite?: boolean
  sourceType: 'm3u' | 'm3u8' | 'stremio'
  playlistId?: string
  addonId?: string
  assignedEpgId?: string
  currentProgram?: GhostEpgProgram
  nextProgram?: GhostEpgProgram
  stremioMetaId?: string
  stremioType?: string
  customHeaders?: Record<string, string>
}

export interface GhostTvPlaylist {
  id: string
  name: string
  url?: string
  filePath?: string
  channelCount: number
  addedAt: string
  lastSyncAt?: string
  autoSync?: boolean
  epgUrl?: string
}

export interface GhostMovie {
  id: string
  title: string
  originalTitle?: string
  cleanTitle: string
  year?: number
  filePath: string
  fileName: string
  fileSize: string | number
  fileSizeBytes: number
  duration?: number
  durationFormatted?: string
  resolution?: string
  codec?: string
  container?: string
  coverUrl?: string
  backdropUrl?: string
  logoUrl?: string
  runtime?: string
  cast?: string[]
  synopsis?: string
  tagline?: string
  genres?: string[]
  rating?: string
  imdbId?: string
  addedAt: string
  lastWatchedAt?: string
  progressSeconds?: number
  isWatched?: boolean
  source: 'local' | 'stremio'
  streamUrl?: string
  season?: number
  episode?: number
  isSeries?: boolean
  customTitle?: string
  customCoverUrl?: string
  mediaCategory?: GhostMediaCategory
  showTitle?: string
  isSpecial?: boolean
  localCoverPath?: string
  localBackdropPath?: string
  hasLocalArtwork?: boolean
  showDirectory?: string
  customShowTitle?: string
  customCategory?: GhostMediaCategory
  categories?: GhostMediaCategory[]
  customCategories?: GhostMediaCategory[]
  customIsSeries?: boolean
  customSeason?: number | null
  customEpisode?: number | null
  metadataLocked?: boolean
  artworkLocked?: boolean
  artworkRevision?: number
  artworkMissing?: boolean
  artworkLanguage?: 'pt' | 'local' | 'stremio' | (string & {})
  artworkScope?: 'show' | 'item'
  portuguesePosterUnavailable?: boolean
  metadataProvider?: 'tmdb' | 'cinemeta' | 'stremio'
  tmdbRating?: number | null
  userRating?: number
  manualWatched?: boolean
  metadataId?: string
  metadataStatus?: 'matched' | 'needs-identification' | 'error'
  lastMetadataAttempt?: string
  isLiveStream?: boolean
  tvChannelId?: string
  tvGroup?: string
  tvCurrentProgram?: GhostEpgProgram
  tvNextProgram?: GhostEpgProgram
  tvMatchedEpgId?: string
  streamHeaders?: Record<string, string>
  customHeaders?: Record<string, string>
}

export interface CinemaMetadataCandidate {
  provider: 'tmdb' | 'cinemeta' | 'stremio'
  id: string
  type: 'movie' | 'series'
  title: string
  originalTitle?: string
  year?: number
  poster?: string
  background?: string
  description?: string
  rating?: string
  imdbId?: string
  genres?: string[]
  runtime?: string
  posters?: string[]
  posterLanguage?: 'pt' | 'stremio' | (string & {})
  useStremioArtwork?: boolean
  backdrops?: string[]
}

type MediaTitleSource = 'file' | 'folder'

export interface CinemaMetadataSettings {
  autoFetch: boolean
  language: 'pt-BR' | 'en-US' | 'ja-JP'
  tmdbConfigured: boolean
  titleSource?: MediaTitleSource
  useStremioArtwork?: boolean
}

export interface CinemaMetadataJob {
  running: boolean
  total: number
  completed: number
  matched: number
  failed: number
  unidentified: number
  currentTitle?: string
  lastError?: string
  libraryRevision: number
}

export interface CinemaUpdateOptions {
  applyToShow?: boolean
  deleteOldArtwork?: boolean
}

export interface CinemaMediaPreferences {
  userRating?: number | null
  isWatched?: boolean
}

interface GhostShowSeason {
  seasonNumber: number
  seasonLabel: string
  episodes: GhostMovie[]
}

export interface GhostShow {
  id: string
  showTitle: string
  mediaCategory: GhostMediaCategory
  categories?: GhostMediaCategory[]
  coverUrl?: string
  backdropUrl?: string
  synopsis?: string
  tagline?: string
  rating?: string
  year?: number
  resolution?: string
  isSeries: boolean
  seasonsCount: number
  episodesCount: number
  seasons: GhostShowSeason[]
  sampleMovie: GhostMovie
}

export interface NuvioScraperEntry {
  id: string
  name: string
  description?: string
  version?: string
  author?: string
  supportedTypes?: string[]
  filename: string
  enabled?: boolean
  formats?: string[]
  contentLanguage?: string[]
  logo?: string
}

export interface StremioAddonManifest {
  id: string
  name: string
  version: string
  description?: string
  icon?: string
  background?: string
  manifestUrl: string
  types: string[]
  resources: Array<
    string | { name: string; types?: string[]; idPrefixes?: string[] }
  >
  catalogs?: Array<{
    type: string
    id: string
    name: string
    extra?: Array<{ name: string; isRequired?: boolean; options?: string[] }>
  }>
  isEnabled?: boolean
  idPrefixes?: string[]
  officialId?: string
  pluginFormat?: 'stremio-v3' | 'nuvio-scrapers'
  scrapers?: NuvioScraperEntry[]
}

export interface StremioMetaPreview {
  id: string
  type: string
  name: string
  poster?: string
  background?: string
  logo?: string
  genres?: string[]
  trailers?: Array<{ source?: string; type?: string }> | string[]
  trailerYtId?: string
  releaseInfo?: string
  description?: string
  imdbRating?: string
  year?: string | number
  cast?: string[]
  director?: string[]
  videos?: Array<{
    id: string
    title?: string
    name?: string
    season?: number
    episode?: number
    number?: number
    released?: string
    overview?: string
    thumbnail?: string
  }>
  runtime?: string
}

export interface TorrentStreamRequest {
  infoHash: string
  fileIdx?: number
  filename?: string
  /** Trackers do addon, no formato do Stremio (`tracker:udp://…`). */
  sources?: string[]
}

export interface TorrentStreamResult {
  url?: string
  cancelled?: boolean
  error?: string
}

export interface StremioStreamItem {
  name?: string
  title?: string
  url?: string
  infoHash?: string
  fileIdx?: number
  sources?: string[]
  behaviorHints?: {
    filename?: string
    bingeGroup?: string
    notWebReady?: boolean
    proxyHeaders?: {
      request?: Record<string, string>
      response?: Record<string, string>
    }
    headers?: Record<string, string>
  }
  quality?: string
  details?: string
  addonName?: string
  addonId?: string
  magnetUrl?: string
  ytId?: string
  externalUrl?: string
  description?: string
}

export interface StremioLibraryItem {
  id: string
  type: string
  name: string
  poster?: string
  background?: string
  logo?: string
  year?: string
  imdbRating?: string
  releaseInfo?: string
  description?: string
  genres?: string[]
  addedAt: string
  lastWatchedAt?: string
  timesWatched: number
  progressSeconds: number
  durationSeconds: number
  isWatched: boolean
  lastVideoId?: string
  watchedVideos: string[]
  newEpisodesCount?: number
  source?: 'local' | 'stremio-account'
}

export interface StremioCalendarEpisode {
  id: string
  seriesId: string
  seriesType: string
  seriesName: string
  seriesPoster?: string
  seriesBackground?: string
  videoId: string
  season: number
  episode: number
  episodeTitle: string
  overview?: string
  thumbnail?: string
  released: string
  dateKey: string
  isWatched: boolean
  isUpcoming: boolean
}

export interface StremioCalendarResult {
  episodes: StremioCalendarEpisode[]
  updatedAt: string
  seriesCount: number
  syncedSeries: number
  errors: string[]
}

export interface StremioAccountStatus {
  connected: boolean
  email?: string
  lastSyncAt?: string
  syncedItemsCount?: number
}

export interface CinemaLibraryState {
  isPluginActive: boolean
  folders: string[]
  movies: GhostMovie[]
  addons: StremioAddonManifest[]
  activeMovie?: GhostMovie
  metadataSettings?: CinemaMetadataSettings
  metadataJob?: CinemaMetadataJob
  playbackHistory: Record<
    string,
    {
      progressSeconds: number
      durationSeconds: number
      lastWatched: string
      lastWatchedAt?: string
      isWatched?: boolean
      continueHidden?: boolean
    }
  >
}

export interface SpotlightGameItem {
  id: string
  title: string
  tags: string[]
  backdropUrl: string
  game: GhostSearchResult
}

export interface StoreShelfItem {
  id: string
  name: string
  tag: string
  subtitle: string
  theme: 'theme-anker' | 'theme-steamrip' | 'theme-onlinefix' | 'theme-switch'
  games: GhostSearchResult[]
}

export interface GhostHomeContent {
  spotlightGames: SpotlightGameItem[]
  shelves: StoreShelfItem[]
  updatedAt?: number
}
