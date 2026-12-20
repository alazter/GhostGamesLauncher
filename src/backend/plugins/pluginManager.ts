import {
  initializeSourceSettings,
  canonicalSourceUrl,
  sourceDomains
} from './sourceSettings'
import {
  initializeSourceEngines,
  importSourceEngine,
  exportSourceEngine,
  sourceEnginesState
} from './sourceEngines'
import { isSourceEnginePackage } from './sourceEnginePackage'
import { initializeNuvioAddonUpdate } from './nuvioAddonUpdate'
import { initializeGhostIptvUpdate } from './ghostIptvUpdate'
import type { SourceEngineId } from 'common/types/sourceEngines'
import { refreshExternalRelease } from './externalVersion'
import { installedReleaseCandidate } from 'common/externalReleaseInfo'
import { externalTitleKey } from 'common/externalTitle'
import { externalCoverTitle } from 'common/externalGameCover'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  statSync,
  renameSync
} from 'graceful-fs'
import { join, resolve } from 'path'
import { app, dialog, shell } from 'electron'
import { userDataPath } from 'backend/constants/paths'
import { logError, logInfo, logWarning, LogPrefix } from 'backend/logger'
import { sendFrontendMessage } from 'backend/ipc'
import { getMainWindow } from 'backend/main_window'
import type {
  PluginInfo,
  PluginManifest,
  PluginInstallResult,
  PluginPackResult,
  GhostSearchResult,
  GhostDownloadSource,
  ExternalInstallRequest,
  ExternalActionResult,
  SourceSearchResponse,
  SourceSearchProgress,
  GhostHomeContent,
  SpotlightGameItem,
  StoreShelfItem
} from 'common/types/plugins'
import {
  DEFAULT_HOME_SPOTLIGHT_GAMES,
  DEFAULT_STORE_HIGHLIGHT_SHELVES,
  isNonGameCard
} from 'common/defaultHomeContent'
import { PluginPacker } from './pluginPacker'
import {
  archivePluginInstallation,
  comparePluginVersions,
  pluginInstallPath,
  preferredPluginInstallations,
  readPluginInstallations,
  reconcilePluginInstallations
} from './pluginInstallations'
import { PluginHost, type MediaProvider } from './pluginHost'
import { ExternalGames } from './externalGames'
import { libraryStore } from 'backend/storeManagers/sideload/electronStores'
import {
  romSource,
  romSourceByAlias,
  romPageUrl,
  ROM_DIRECT_ID
} from './romSources'
import {
  WIIU_DOWNLOADER_SOURCE_ID,
  WIIU_NUS_DIRECT_ID,
  WIIU_DOWNLOADER_REPO_URL,
  extractWiiuTitleId,
  wiiuTitlePageUrl
} from './wiiuDownloaderApi'
import {
  detectPlatformFromTitleOrUrl,
  platformFullName
} from 'common/externalPlatform'
import {
  pcSource,
  pcSourceByAlias,
  pcGameUrl,
  PC_DIRECT_ID,
  PC_TORBOX_ID
} from './pcSources'
import {
  ANKER_SOURCE_ID,
  ANKER_TORRENT_ID,
  ANKER_DIRECT_ID,
  STEAMRIP_SOURCE_ID,
  STEAMRIP_DIRECT_ID,
  steamripGameUrl,
  ankerGameUrl
} from './ankerAccount'
import { NetworkGuard } from './networkGuard'
import { ONLINE_FIX_DIRECT_ID } from './onlineFixHosters'
import {
  ONLINE_FIX_SOURCE_ID,
  ONLINE_FIX_TORRENT_ID,
  onlineFixGameUrl
} from './onlineFixAccount'
import {
  isNewerGameRelease,
  isSyntheticExternalGameId,
  normalizeExternalGameUrl
} from './externalPolicy'
import { builtinGameSources } from 'common/builtinGameSources'
import { GlobalConfig } from 'backend/config'
import { EXCLUDED_PIRATAS_APP_NAMES } from './piratasSaveKnowledge'
import { TorboxClient } from './torboxClient'
import { markStartup } from 'backend/startupTimer'

const COMMON_GAME_FILE_HOSTS = [
  'pixeldrain.com',
  '*.pixeldrain.com',
  'buzzheavier.com',
  '*.buzzheavier.com',
  'gofile.io',
  '*.gofile.io',
  'qiwi.gg',
  '*.qiwi.gg',
  '1fichier.com',
  '*.1fichier.com',
  'mediafire.com',
  '*.mediafire.com',
  'megaup.net',
  '*.megaup.net',
  'datanodes.to',
  '*.datanodes.to',
  'steamrip.com',
  '*.steamrip.com',
  'ankergames.net',
  '*.ankergames.net',
  'online-fix.me',
  '*.online-fix.me',
  'filesyard.com',
  '*.filesyard.com',
  'vikingfile.com',
  '*.vikingfile.com',
  'zeilink.net',
  '*.zeilink.net'
]

export function resolveBestDownloadSource(
  options: GhostDownloadSource[],
  requestedSourceId?: string,
  hasTorbox = false,
  preferredTransport?: string
): GhostDownloadSource | undefined {
  let source = options.find((item) => item.id === requestedSourceId)
  if (!source && options.length > 0) {
    if (preferredTransport) {
      if (preferredTransport === 'torbox' && hasTorbox) {
        source = options.find((o) => o.type === 'torbox')
      } else if (
        preferredTransport.includes('direct') ||
        preferredTransport === 'external'
      ) {
        source = options.find((o) => o.type !== 'torbox')
      }
    }
    // Fallback inteligente: se request.sourceId for o providerId ou não corresponder a nenhuma opção,
    // escolhe a melhor fonte de download disponível baseada na integração TorBox do usuário:
    if (!source && hasTorbox) {
      source = options.find((o) => o.type === 'torbox')
    }
    if (!source) {
      source = options.find((o) => o.type !== 'torbox') || options[0]
    }
  }
  return source
}

/** Mensagem de falha da busca em português; tempo esgotado e rede caída viram texto claro. */
function searchErrorMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  if (
    /exige verifica[cç][aã]o|Just a moment|cf-chl-|Checking your browser/i.test(
      text
    )
  )
    return 'exige verificação (Cloudflare). Abra a aba da loja e clique em Confirmar verificação.'
  if (/aborted due to timeout|timed? ?out|TimeoutError|ETIMEDOUT/i.test(text))
    return 'o site não respondeu a tempo (pode estar lento ou fora do ar). As outras lojas continuam funcionando.'
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed/i.test(text))
    return 'não foi possível conectar ao site agora. As outras lojas continuam funcionando.'
  return text
}

export class PluginManager {
  private static instance: PluginManager
  private pluginsDir: string
  private dataRootDir: string
  private stateFilePath: string
  private installationBackupsDir: string
  private hosts: Map<string, PluginHost> = new Map()
  private sourceResults = new Map<string, GhostSearchResult>()
  private updateMonitor?: ReturnType<typeof setInterval>
  private checkingUpdates = false
  private homeContentCache: GhostHomeContent | null = null
  private homeCacheFile = join(userDataPath, 'ghost_home_content_cache.json')

  private async pollExternalUpdates(
    force = false,
    options?: { scope?: string; appNames?: string[] }
  ): Promise<{
    success: boolean
    message: string
    updatesFound: number
    checked?: number
    failed?: number
  }> {
    if (this.checkingUpdates) {
      return {
        success: false,
        message: 'Verificação já em andamento.',
        updatesFound: 0
      }
    }
    const settings = GlobalConfig.get().getSettings()
    if (!force && settings.checkPirataUpdatesDaily === false) {
      return {
        success: false,
        message: 'Verificação diária desativada.',
        updatesFound: 0
      }
    }

    const service = ExternalGames.getInstance()
    const lastCheck = service.getLastUpdateCheckTime() || 0
    const now = Date.now()
    const ONE_DAY_MS = 24 * 60 * 60 * 1000

    if (!force && now - lastCheck < ONE_DAY_MS) {
      return {
        success: true,
        message: 'Verificação recente já realizada.',
        updatesFound: 0
      }
    }

    this.checkingUpdates = true
    try {
      const scope = options?.scope || 'all'
      const isAll = scope === 'all'
      logInfo(
        `[PluginManager] Iniciando verificação de updates (escopo: ${scope})...`,
        LogPrefix.Backend
      )
      // Só jogos da loja pirata/sideload: jogos das contas oficiais (Xbox, EA, Ubisoft, Battle.net)
      // atualizam pelo launcher original e os recomps pelo catálogo do RecompLauncher.
      const ownUpdaterAppNames = new Set(
        (libraryStore.get('games', []) || [])
          .filter(
            (game) =>
              Boolean(game.accountProvider) || Boolean(game.install?.recompId)
          )
          .map((game) => game.app_name)
      )
      let installations = service
        .snapshot(true)
        .installations.filter((item) => {
          if (!item.appName || EXCLUDED_PIRATAS_APP_NAMES.has(item.appName))
            return false
          if (ownUpdaterAppNames.has(item.appName)) return false
          // Não verificar updates para jogos deletados do computador ("Arquivos indisponíveis")
          if (!item.executable || !existsSync(item.executable)) return false
          return (
            Boolean(item.game?.providerId) ||
            Boolean(item.game?.pageUrl) ||
            Boolean(item.game?.title)
          )
        })

      if (!isAll && options?.appNames && Array.isArray(options.appNames)) {
        const allowed = new Set(options.appNames)
        installations = installations.filter((item) =>
          allowed.has(item.appName)
        )
      }

      let updatesFound = 0
      let checked = 0
      let failed = 0
      for (const installation of installations) {
        try {
          const result = await this.checkExternalUpdate(installation.id)
          checked++
          if (!result.success) failed++
          if (result?.update) {
            updatesFound++
            logInfo(
              `[PluginManager] Update identificado para "${installation.game?.title}": ${result.update.version || 'Nova versão'}`,
              LogPrefix.Backend
            )
          }
        } catch {
          checked++
          failed++
        }
        await new Promise((resolve) => setTimeout(resolve, 800))
      }

      service.setLastUpdateCheckTime(now)
      logInfo(
        `[PluginManager] Verificação concluída (${updatesFound} atualização(ões) encontrada(s)).`,
        LogPrefix.Backend
      )
      sendFrontendMessage('external-games-updated', service.snapshot())
      return {
        success: true,
        message:
          failed > 0
            ? `${checked} jogo(s) consultado(s): ${updatesFound} atualização(ões); ${failed} verificação(ões) não confirmada(s).`
            : updatesFound > 0
              ? `${updatesFound} atualização(ões) encontrada(s)!`
              : 'Todos os jogos verificados estão atualizados.',
        updatesFound,
        checked,
        failed
      }
    } catch (err) {
      logError(
        ['[PluginManager] Erro na verificação de updates:', err],
        LogPrefix.Backend
      )
      return {
        success: false,
        message: 'Erro na verificação de updates.',
        updatesFound: 0
      }
    } finally {
      this.checkingUpdates = false
    }
  }

  public async checkPiratasUpdates(
    force = false,
    options?: { scope?: string; appNames?: string[] }
  ): Promise<{ success: boolean; message: string; updatesFound?: number }> {
    return await this.pollExternalUpdates(force, options)
  }

  public async installBuiltinSource(id: string): Promise<PluginInstallResult> {
    const source = builtinGameSources.find((item) => item.id === id)
    if (!source) return { success: false, error: 'Fonte desconhecida.' }
    const rom = romSource(id)
    const extraDomains: string[] = [
      ...(rom?.hosts || []),
      ...(id === WIIU_DOWNLOADER_SOURCE_ID
        ? [
            'raw.githubusercontent.com',
            'api.github.com',
            'wiiubrew.org',
            'napi.v10lator.de',
            'ccs.cdn.c.shop.nintendowifi.net'
          ]
        : [])
    ]
    const allowedDomains = Array.from(
      new Set([
        source.domain,
        `*.${source.domain}`,
        ...extraDomains,
        ...COMMON_GAME_FILE_HOSTS
      ])
    )
    const description =
      id === 'com.ghost.dlpsgame-source'
        ? 'Catálogo multi-plataforma (PS5, PS4, PS3, PS2, PSP, PS Vita, Switch e mais) com busca e download pelo Ghost.'
        : id === 'com.ghost.ziperto-source'
          ? 'Catálogo multi-plataforma (3DS, Switch, Wii U, Wii, GameCube, NDS, PSP, PS Vita e mais) com busca e download pelo Ghost.'
          : id === 'com.ghost.orbispatches-source'
            ? 'Biblioteca completa ORBISPatches de updates e patches oficiais para PlayStation 4 com busca e download.'
            : id === WIIU_DOWNLOADER_SOURCE_ID
              ? 'Biblioteca completa de jogos, updates, DLCs e demos de Nintendo Wii U via WiiUDownloader / Nintendo NUS com busca e download direto.'
              : id === 'com.ghost.retrovault-source'
                ? 'Catálogo multi-plataforma RetroVault (PS5, PS4, PS3, PS2, PS1, PSP, PS Vita, Switch, Xbox, Nintendo e retro) com busca e download pelo Ghost.'
                : id === 'com.ghost.vimm-source'
                  ? "Catálogo preservado Vimm's Lair (PS3, PS2, PS1, PSP, GameCube, Wii, Wii U, N64, SNES, NES, GBA, DS, Dreamcast, Xbox e mais) com busca e download pelo Ghost."
                  : 'Catálogo público experimental e download nativo pelo Ghost. Suporte a ZIP, RAR e 7Z para Windows.'
    const homepage =
      id === WIIU_DOWNLOADER_SOURCE_ID
        ? WIIU_DOWNLOADER_REPO_URL
        : `https://${source.domain}`
    const manifest: PluginManifest = {
      id,
      name: source.name,
      version: '1.2.0',
      author: 'Ghost Community',
      description,
      type: 'game-source',
      entrypoint: 'index.js',
      permissions: ['network', 'game-sources'],
      tier: 2,
      allowedDomains,
      homepage,
      repository:
        id === WIIU_DOWNLOADER_SOURCE_ID ? WIIU_DOWNLOADER_REPO_URL : undefined,
      minGhostVersion: '0.2.7-beta'
    }
    const archive = PluginPacker.createZipBuffer([
      { name: 'plugin.json', content: Buffer.from(JSON.stringify(manifest)) },
      {
        name: 'index.js',
        content: Buffer.from(
          `ghost.registerWebsiteSource(${JSON.stringify(source.config)})`
        )
      }
    ])
    return this.installFromBuffer(`${id}.ghost`, archive.toString('base64'))
  }

  private remember(
    game: GhostSearchResult,
    plugin: PluginInfo
  ): GhostSearchResult {
    const normalized = {
      ...game,
      id: canonicalSourceUrl(plugin.id, game.id),
      pageUrl: game.pageUrl
        ? canonicalSourceUrl(plugin.id, game.pageUrl)
        : undefined,
      providerId: plugin.id,
      providerName: plugin.name,
      providerIcon: plugin.homepage
        ? new URL('/favicon.ico', plugin.homepage).href
        : undefined
    }
    this.sourceResults.set(
      JSON.stringify([plugin.id, normalized.id]),
      normalized
    )
    if (this.sourceResults.size > 2000)
      this.sourceResults.delete(this.sourceResults.keys().next().value!)
    return normalized
  }

  public async searchExternalGames(
    query: string,
    onProgress?: (progress: SourceSearchProgress) => void,
    /** Pílula marcada na busca: procura só nesta fonte (se ela existir). */
    onlyProviderId?: string
  ): Promise<SourceSearchResponse> {
    const response: SourceSearchResponse = { games: [], errors: [] }
    if (!query.trim()) return response
    const enabled = this.getPlugins()
      .filter((plugin) => plugin.isEnabled && plugin.type === 'game-source')
      .flatMap((plugin) => {
        const provider = this.hosts.get(plugin.id)?.getSourceProvider()
        return provider ? [{ plugin, provider }] : []
      })
    const only = onlyProviderId
      ? enabled.filter(({ plugin }) => plugin.id === onlyProviderId)
      : []
    const providers = only.length ? only : enabled
    const pending = new Map(
      providers.map(({ plugin }) => [
        plugin.id,
        { id: plugin.id, name: plugin.name }
      ])
    )
    const publish = () => {
      try {
        onProgress?.({
          games: [...response.games],
          errors: [...response.errors],
          completed: providers.length - pending.size,
          total: providers.length,
          pendingProviders: [...pending.values()]
        })
      } catch {
        /* A closed renderer must not fail source searches. */
      }
    }
    publish()
    await Promise.all(
      providers.map(async ({ plugin, provider }) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const games = await Promise.race([
            provider.search(query.trim()),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () =>
                  reject(new Error('A fonte demorou demais para responder.')),
                25000
              )
              timer.unref()
            })
          ])
          for (const item of games)
            response.games.push(this.remember(item, plugin))
        } catch (error) {
          response.errors.push({
            providerId: plugin.id,
            providerName: plugin.name,
            message: searchErrorMessage(error)
          })
        } finally {
          if (timer) clearTimeout(timer)
          pending.delete(plugin.id)
          publish()
        }
      })
    )
    return response
  }

  public addExternalPage(
    providerId: string,
    pageUrl: string,
    title: string,
    version?: string
  ): GhostSearchResult {
    const plugin = this.getPlugins().find(
      (item) =>
        item.id === providerId && item.isEnabled && item.type === 'game-source'
    )
    if (!plugin || !this.hosts.get(providerId)?.getSourceProvider())
      throw new Error('Ative a fonte antes de vincular uma página.')
    const check = NetworkGuard.validateUrl(pageUrl, plugin)
    if (!check.allowed || !title.trim())
      throw new Error(check.reason || 'Informe o nome do jogo.')
    const platform = /dlpsgame|ziperto|retrovault|vimm/i.test(providerId)
      ? detectPlatformFromTitleOrUrl(
          title,
          pageUrl,
          /dlpsgame/i.test(providerId)
            ? 'ps4'
            : /ziperto/i.test(providerId)
              ? '3ds'
              : 'retro'
        )
      : /orbispatches/i.test(providerId)
        ? 'ps4'
        : /wiiudownloader/i.test(providerId)
          ? 'wiiu'
          : /nxbrew|nswgf|romslab/i.test(providerId)
            ? 'switch'
            : 'windows'
    return this.remember(
      {
        id: pageUrl,
        pageUrl,
        title: title.trim(),
        version: version?.trim() || undefined,
        providerId,
        providerName: plugin.name,
        platform
      },
      plugin
    )
  }

  public async getGameDetails(
    providerId: string,
    gameId: string
  ): Promise<GhostSearchResult | undefined> {
    const plugin = this.getPlugins().find(
      (item) =>
        (item.id === providerId ||
          item.id.includes(providerId) ||
          providerId.includes(item.id)) &&
        item.isEnabled
    )
    const provider = plugin && this.hosts.get(plugin.id)?.getSourceProvider()
    if (!plugin || !provider || !provider.getDetails) return undefined
    try {
      const details = await provider.getDetails(gameId)
      return this.remember(details, plugin)
    } catch {
      return undefined
    }
  }

  public async getCatalog(
    providerId: string,
    options?: { letter?: string; page?: number; theme?: string }
  ): Promise<{
    games: GhostSearchResult[]
    hasMore: boolean
    totalEstimated?: number
    verificationRequired?: boolean
    error?: string
  }> {
    const plugin = this.getPlugins().find(
      (item) =>
        (item.id === providerId ||
          item.id.includes(providerId) ||
          providerId.includes(item.id)) &&
        item.isEnabled
    )
    const provider = plugin && this.hosts.get(plugin.id)?.getSourceProvider()
    if (!plugin || !provider) {
      return { games: [], hasMore: false }
    }

    if (provider.getCatalog) {
      try {
        const result = await provider.getCatalog(options)
        if (result.verificationRequired && result.games.length === 0) {
          return {
            games: [],
            hasMore: false,
            totalEstimated: 0,
            verificationRequired: true,
            error: result.error
          }
        }
        const rememberedGames = result.games.map((g) =>
          this.remember(g, plugin)
        )
        return {
          games: rememberedGames,
          hasMore: result.hasMore,
          totalEstimated: result.totalEstimated
        }
      } catch (err) {
        logWarning(
          `[PluginManager] getCatalog failed for ${providerId}: ${err}`,
          LogPrefix.Backend
        )
      }
    }

    // Fallback gracioso: busca jogos gerais
    try {
      const q =
        options?.letter && options.letter !== 'All'
          ? options.letter
          : options?.theme || 'a'
      const games = await provider.search(q)
      const rememberedGames = games.map((g) => this.remember(g, plugin))
      return {
        games: rememberedGames,
        hasMore: rememberedGames.length >= 10,
        totalEstimated: rememberedGames.length * 10
      }
    } catch {
      return { games: [], hasMore: false }
    }
  }

  public async getHomeContent(options?: {
    forceRefresh?: boolean
  }): Promise<GhostHomeContent> {
    const TTL_MS = 30 * 60 * 1000
    const now = Date.now()

    if (
      !options?.forceRefresh &&
      this.homeContentCache &&
      this.homeContentCache.updatedAt
    ) {
      if (now - this.homeContentCache.updatedAt < TTL_MS) {
        return this.homeContentCache
      }
    }

    if (!options?.forceRefresh && existsSync(this.homeCacheFile)) {
      try {
        const raw = readFileSync(this.homeCacheFile, 'utf-8')
          .replace(/^\uFEFF/, '')
          .trim()
        const parsed = JSON.parse(raw) as GhostHomeContent
        if (
          parsed &&
          Array.isArray(parsed.shelves) &&
          parsed.shelves.length > 0 &&
          parsed.updatedAt &&
          now - parsed.updatedAt < TTL_MS
        ) {
          const sanitizedShelves = parsed.shelves.map((s) => ({
            ...s,
            games: (s.games || []).filter(
              (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
            )
          }))
          const sanitizedSpotlight = (parsed.spotlightGames || []).filter(
            (sp) => !isNonGameCard(sp.title, sp.game?.pageUrl || sp.game?.id)
          )
          const sanitizedContent: GhostHomeContent = {
            ...parsed,
            shelves: sanitizedShelves,
            spotlightGames:
              sanitizedSpotlight.length > 0
                ? sanitizedSpotlight
                : DEFAULT_HOME_SPOTLIGHT_GAMES
          }
          this.homeContentCache = sanitizedContent
          return sanitizedContent
        }
      } catch (err) {
        logWarning(
          `[PluginManager] Erro ao ler cache de home do disco: ${err}`,
          LogPrefix.Backend
        )
      }
    }

    const plugins = this.getPlugins().filter((p) => p.isEnabled)
    const ankerPlugin = plugins.find((p) => p.id.includes('anker'))
    const steamripPlugin = plugins.find((p) => p.id.includes('steamrip'))
    const onlineFixPlugin = plugins.find(
      (p) => p.id.includes('online-fix') || p.id.includes('onlinefix')
    )
    const switchPlugin = plugins.find(
      (p) =>
        p.id.includes('nxbrew') ||
        p.id.includes('nswgf') ||
        p.id.includes('romslab')
    )

    const [ankerResult, steamripResult, onlineFixResult, switchResult] =
      await Promise.allSettled([
        ankerPlugin
          ? this.getCatalog(ankerPlugin.id, { page: 1 })
          : Promise.resolve({
              games: [] as GhostSearchResult[],
              hasMore: false
            }),
        steamripPlugin
          ? this.getCatalog(steamripPlugin.id, { page: 1 })
          : Promise.resolve({
              games: [] as GhostSearchResult[],
              hasMore: false
            }),
        onlineFixPlugin
          ? this.getCatalog(onlineFixPlugin.id, { page: 1 })
          : Promise.resolve({
              games: [] as GhostSearchResult[],
              hasMore: false
            }),
        switchPlugin
          ? this.getCatalog(switchPlugin.id, { page: 1 })
          : Promise.resolve({
              games: [] as GhostSearchResult[],
              hasMore: false
            })
      ])

    const ankerGames =
      ankerResult.status === 'fulfilled' && ankerResult.value.games.length > 0
        ? ankerResult.value.games.filter(
            (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
          )
        : null
    const steamripGames =
      steamripResult.status === 'fulfilled' &&
      steamripResult.value.games.length > 0
        ? steamripResult.value.games.filter(
            (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
          )
        : null
    const onlineFixGames =
      onlineFixResult.status === 'fulfilled' &&
      onlineFixResult.value.games.length > 0
        ? onlineFixResult.value.games.filter(
            (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
          )
        : null
    const switchGames =
      switchResult.status === 'fulfilled' && switchResult.value.games.length > 0
        ? switchResult.value.games.filter(
            (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
          )
        : null

    const baseShelves =
      this.homeContentCache?.shelves || DEFAULT_STORE_HIGHLIGHT_SHELVES

    const updatedShelves: StoreShelfItem[] = baseShelves.map((shelf) => {
      if (shelf.id === 'ankergames' && ankerGames && ankerGames.length > 0) {
        return { ...shelf, games: ankerGames.slice(0, 16) }
      }
      if (
        shelf.id === 'steamrip' &&
        steamripGames &&
        steamripGames.length > 0
      ) {
        return { ...shelf, games: steamripGames.slice(0, 20) }
      }
      if (
        shelf.id === 'onlinefix' &&
        onlineFixGames &&
        onlineFixGames.length > 0
      ) {
        return { ...shelf, games: onlineFixGames.slice(0, 16) }
      }
      if (shelf.id === 'switch' && switchGames && switchGames.length > 0) {
        return { ...shelf, games: switchGames.slice(0, 16) }
      }
      return shelf
    })

    const updatedSpotlight: SpotlightGameItem[] = []

    const prepareSpotlightGame = (
      game: GhostSearchResult,
      defaultTags: string[]
    ): SpotlightGameItem => {
      const tags = [
        game.genre || defaultTags[0],
        game.size || defaultTags[1],
        platformFullName(game.platform),
        game.mode || defaultTags[3],
        'GhostShield Saves'
      ]
      return {
        id: game.id,
        title: game.title,
        tags,
        // Never borrow the fallback's art or text: they belong to another game.
        backdropUrl: game.coverUrl || '',
        game: {
          ...game,
          description:
            game.description ||
            `${game.title} está disponível com instalador completo, suporte a atualizações e backup de saves GhostShield.`
        }
      }
    }

    if (ankerGames && ankerGames[0]) {
      updatedSpotlight.push(
        prepareSpotlightGame(ankerGames[0], [
          'Repack Testado',
          '35 GB',
          'PC Windows',
          'Multiplayer / Co-op'
        ])
      )
    } else {
      updatedSpotlight.push(
        this.homeContentCache?.spotlightGames?.[0] ||
          DEFAULT_HOME_SPOTLIGHT_GAMES[0]
      )
    }

    if (steamripGames && steamripGames[0]) {
      updatedSpotlight.push(
        prepareSpotlightGame(
          steamripGames[0],
          ['Pré-instalado', '20 GB', 'PC Windows', 'Singleplayer']
        )
      )
    } else {
      updatedSpotlight.push(
        this.homeContentCache?.spotlightGames?.[1] ||
          DEFAULT_HOME_SPOTLIGHT_GAMES[1]
      )
    }

    if (onlineFixGames && onlineFixGames[0]) {
      updatedSpotlight.push(
        prepareSpotlightGame(
          onlineFixGames[0],
          ['Multiplayer Online', '10 GB', 'PC Windows', 'Co-op Online']
        )
      )
    } else {
      updatedSpotlight.push(
        this.homeContentCache?.spotlightGames?.[2] ||
          DEFAULT_HOME_SPOTLIGHT_GAMES[2]
      )
    }

    if (switchGames && switchGames[0]) {
      updatedSpotlight.push(
        prepareSpotlightGame(switchGames[0], [
          'Nintendo Switch',
          '6 GB',
          'Switch Emulado',
          'Ryujinx / Yuzu'
        ])
      )
    } else {
      updatedSpotlight.push(
        this.homeContentCache?.spotlightGames?.[3] ||
          DEFAULT_HOME_SPOTLIGHT_GAMES[3]
      )
    }

    const newHomeContent: GhostHomeContent = {
      spotlightGames: updatedSpotlight,
      shelves: updatedShelves,
      updatedAt: now
    }

    this.homeContentCache = newHomeContent
    try {
      const homePayload = JSON.stringify(newHomeContent, null, 2)
      const homeTmp = `${this.homeCacheFile}.tmp`
      try {
        writeFileSync(homeTmp, homePayload, 'utf-8')
        renameSync(homeTmp, this.homeCacheFile)
      } catch {
        writeFileSync(this.homeCacheFile, homePayload, 'utf-8')
      }
    } catch (err) {
      logWarning(
        `[PluginManager] Falha ao salvar cache de home: ${err}`,
        LogPrefix.Backend
      )
    }

    return newHomeContent
  }

  public async installExternalGame(
    request: ExternalInstallRequest
  ): Promise<ExternalActionResult> {
    try {
      const plugin = this.getPlugins().find(
        (item) =>
          (item.id === request.game.providerId ||
            item.id.includes(request.game.providerId) ||
            request.game.providerId.includes(item.id)) &&
          item.isEnabled
      )
      const provider = plugin && this.hosts.get(plugin.id)?.getSourceProvider()
      let game =
        this.sourceResults.get(
          JSON.stringify([request.game.providerId, request.game.id])
        ) || (plugin ? this.remember(request.game, plugin) : request.game)
      if (!plugin || !provider || !game)
        throw new Error('Busque o jogo novamente com a fonte habilitada.')
      if (provider.getDetails) {
        game = this.remember(
          await refreshExternalRelease(game, (id) => provider.getDetails!(id)),
          plugin
        )
      }
      const officialAnker = plugin.id === ANKER_SOURCE_ID
      const options = await this.getDownloadSources(
        plugin.id,
        game.pageUrl || game.id
      )
      let preferredTransport: string | undefined
      let targetDirectory = request.targetDirectory
      if (request.replaceInstallationId) {
        const extSnap = ExternalGames.getInstance().snapshot()
        const prevJob = extSnap.jobs.find(
          (j) =>
            (j.installationId === request.replaceInstallationId ||
              j.id === request.replaceInstallationId) &&
            (j.status === 'completed' || j.bytes > 0)
        )
        if (prevJob?.transport) {
          preferredTransport = prevJob.transport
        }
        if (!targetDirectory) {
          const inst = extSnap.installations.find(
            (i) =>
              i.id === request.replaceInstallationId ||
              i.appName === request.replaceInstallationId
          )
          if (inst?.directory) {
            targetDirectory = inst.directory
          }
        }
      }
      const hasTorbox = await TorboxClient.configured().catch(() => false)
      let source = resolveBestDownloadSource(
        options,
        request.sourceId,
        hasTorbox,
        preferredTransport
      )
      if (
        !officialAnker &&
        !romSource(plugin.id) &&
        !pcSource(plugin.id) &&
        plugin.id !== WIIU_DOWNLOADER_SOURCE_ID &&
        plugin.id !== STEAMRIP_SOURCE_ID &&
        plugin.id !== ONLINE_FIX_SOURCE_ID &&
        !source &&
        request.sourceId
      ) {
        source = {
          id: request.sourceId,
          name: request.game.title,
          type:
            request.sourceId.includes('.torrent') ||
            request.sourceId.startsWith('magnet:')
              ? 'torrent'
              : 'direct',
          url: request.sourceId
        }
      }
      if (!source)
        throw new Error('Esta opção de download não está mais disponível.')
      const finalGame = {
        ...game,
        coverUrl: request.game.coverUrl || game.coverUrl
      }
      return await ExternalGames.getInstance().enqueue(
        finalGame,
        source,
        plugin,
        request.replaceInstallationId,
        false,
        true,
        targetDirectory,
        Boolean(request.confirmed),
        Boolean(request.chooseDirectory)
      )
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  public async queueManualExternalGame(
    request: ExternalInstallRequest
  ): Promise<ExternalActionResult> {
    try {
      const plugin = this.getPlugins().find(
        (item) =>
          (item.id === request.game.providerId ||
            item.id.includes(request.game.providerId) ||
            request.game.providerId.includes(item.id)) &&
          item.isEnabled
      )
      if (!plugin)
        throw new Error('Busque o jogo novamente com a fonte habilitada.')
      const remembered =
        this.sourceResults.get(
          JSON.stringify([request.game.providerId, request.game.id])
        ) || this.remember(request.game, plugin)
      const finalGame: GhostSearchResult = {
        ...remembered,
        ...request.game,
        coverUrl: request.game.coverUrl || remembered.coverUrl
      }
      return ExternalGames.getInstance().queueManual(
        finalGame,
        plugin,
        request.targetDirectory,
        request.replaceInstallationId
      )
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  public async startManualExternalGame(
    jobId: string
  ): Promise<ExternalActionResult> {
    const ext = ExternalGames.getInstance()
    const manualJob = ext.getManualJob(jobId)
    if (!manualJob) {
      return {
        success: false,
        error: 'Este jogo não está mais na fila manual.'
      }
    }
    ext.setManualJobError(jobId, undefined)
    const result = await this.installExternalGame({
      game: manualJob.game,
      sourceId: '',
      targetDirectory:
        manualJob.targetDirectory || manualJob.directory || undefined,
      replaceInstallationId: manualJob.replaceInstallationId,
      confirmed: true
    })
    if (!result.success) {
      ext.setManualJobError(
        jobId,
        result.error || 'Não foi possível iniciar o download agora.'
      )
    }
    return result
  }

  public async linkExternalGame(
    appName: string,
    selected: GhostSearchResult
  ): Promise<ExternalActionResult> {
    const game = this.sourceResults.get(
      JSON.stringify([selected.providerId, selected.id])
    )
    if (!game || !this.hosts.has(game.providerId))
      return {
        success: false,
        error: 'Busque o jogo novamente com a fonte habilitada.'
      }
    return ExternalGames.getInstance().linkExisting(appName, game)
  }

  public async checkExternalUpdate(
    installationId: string
  ): Promise<ExternalActionResult> {
    try {
      const installation = ExternalGames.getInstance()
        .snapshot()
        .installations.find((item) => item.id === installationId)
      if (!installation) throw new Error('Instalação externa não encontrada.')

      let plugin = this.getPlugins().find(
        (item) => item.id === installation.game.providerId && item.isEnabled
      )
      const provider = plugin && this.hosts.get(plugin.id)?.getSourceProvider()
      let details: GhostSearchResult | undefined

      const directLookupId = isSyntheticExternalGameId(
        installation.game.id,
        installation.appName,
        installation.id
      )
        ? installation.game.pageUrl
        : installation.game.id || installation.game.pageUrl

      if (provider?.getDetails && plugin && directLookupId) {
        try {
          const direct = await provider.getDetails(directLookupId)
          const directUrl = normalizeExternalGameUrl(
            direct?.pageUrl || direct?.id
          )
          const expectedUrl = normalizeExternalGameUrl(directLookupId)
          if (
            direct &&
            (direct.id === directLookupId ||
              (directUrl && expectedUrl && directUrl === expectedUrl))
          ) {
            details = direct
          }
        } catch {
          // Fallback para busca por título
        }
      }

      // Se não encontrou via provider direto ou se providerId for sideload/desconhecido, busca pelo título nas fontes comunitárias ativas
      if (
        !details ||
        (!details.version && !details.sourceDate && !details.uploadDate)
      ) {
        const titleToSearch = installation.game.title
        if (titleToSearch) {
          const searchRes = await this.searchExternalGames(titleToSearch)
          const cleanTarget = externalTitleKey(titleToSearch)
          const matches = searchRes.games.filter((g) => {
            return (
              externalTitleKey(g.title) === cleanTarget &&
              g.platform === installation.game.platform &&
              (!provider || g.providerId === installation.game.providerId)
            )
          })
          if (matches.length > 0) {
            let best = matches[0]
            for (const m of matches) {
              const comp = isNewerGameRelease(
                {
                  version: best.version,
                  sourceDate: best.sourceDate,
                  uploadDate: best.uploadDate
                },
                {
                  version: m.version,
                  sourceDate: m.sourceDate,
                  uploadDate: m.uploadDate
                }
              )
              if (comp.isNewer) {
                best = m
              }
            }
            details = best
            plugin = this.getPlugins().find(
              (p) => p.id === best.providerId && p.isEnabled
            )
          }
        }
      }

      if (!details) {
        throw new Error(
          'Nenhuma fonte ativa encontrou correspondência para este jogo. Tente buscar na página Buscar Jogos.'
        )
      }

      const currentCandidate = installedReleaseCandidate(installation.game)
      const currentVersion = currentCandidate.version
      const remoteCandidate = {
        version: details.version,
        sourceDate: details.sourceDate,
        uploadDate: details.uploadDate
      }

      if (
        !currentVersion &&
        !currentCandidate.sourceDate &&
        !details.version &&
        !remoteCandidate.sourceDate
      ) {
        const message =
          'A versão ou data de publicação não foram informadas para comparar updates.'
        ExternalGames.getInstance().recordUpdate(
          installation.id,
          undefined,
          message
        )
        return { success: false, error: message }
      }

      const comparison = isNewerGameRelease(currentCandidate, remoteCandidate)
      const isNewer = comparison.isNewer

      if (comparison.reason === 'unknown') {
        const message =
          'Não foi possível confirmar uma atualização: as versões ou datas da instalação e da fonte não são comparáveis.'
        ExternalGames.getInstance().recordUpdate(
          installation.id,
          undefined,
          message
        )
        return { success: false, error: message }
      }

      const update =
        isNewer && plugin ? this.remember(details, plugin) : undefined
      const dateInfo = details.uploadDate
        ? ` (Atualizado na fonte em ${details.uploadDate})`
        : ''
      const message = update
        ? `Atualização disponível: ${update.version || 'Nova versão'}${dateInfo}`
        : 'Jogo já está na versão mais recente da fonte.'

      ExternalGames.getInstance().recordUpdate(installation.id, update, message)
      return { success: true, update }
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }
  private pluginStates: Record<string, { enabled: boolean; isDev?: boolean }> =
    {}

  private constructor() {
    this.pluginsDir = join(userDataPath, 'plugins')
    this.dataRootDir = join(userDataPath, 'plugins_data')
    this.stateFilePath = join(userDataPath, 'plugins_state.json')
    this.installationBackupsDir = join(
      userDataPath,
      'plugin_installation_backups'
    )
  }

  public static getInstance(): PluginManager {
    if (!PluginManager.instance) {
      PluginManager.instance = new PluginManager()
    }
    return PluginManager.instance
  }

  public async init(): Promise<void> {
    initializeSourceSettings(userDataPath)
    initializeNuvioAddonUpdate(userDataPath)
    initializeGhostIptvUpdate(userDataPath)
    markStartup('plugins:settings')
    try {
      await initializeSourceEngines(
        userDataPath,
        app.isPackaged
          ? join(process.resourcesPath, 'engine-bundles')
          : join(app.getAppPath(), 'public', 'engine-bundles'),
        app.getVersion(),
        { deferVerification: true }
      )
    } catch (error) {
      logWarning(
        `[PluginManager] Falha ao inicializar motores de fonte na abertura: ${String(error)}`,
        LogPrefix.Backend
      )
    }
    markStartup('plugins:engines')
    ExternalGames.getInstance()
    markStartup('plugins:externalGames')
    mkdirSync(this.pluginsDir, { recursive: true })
    mkdirSync(this.dataRootDir, { recursive: true })

    this.loadStates()
    try {
      reconcilePluginInstallations(this.pluginsDir, this.installationBackupsDir)
    } catch (error) {
      logWarning(
        `[PluginManager] Falha ao unificar instalações: ${String(error)}`,
        LogPrefix.Backend
      )
    }

    // Sincroniza plugins bundled para a pasta de plugins do usuário
    try {
      const bundledDir = app.isPackaged
        ? join(process.resourcesPath, 'plugins')
        : join(app.getAppPath(), 'plugins')
      if (existsSync(bundledDir)) {
        const bundled = preferredPluginInstallations(
          readPluginInstallations(bundledDir)
        )
        for (const { manifest, installedPath: srcPath } of bundled) {
          if (this.pluginStates[manifest.id]?.isDev) continue
          const destPath = pluginInstallPath(this.pluginsDir, manifest.id)
          let shouldCopy = !existsSync(destPath)
          if (!shouldCopy) {
            try {
              const destManifestPath = join(destPath, 'plugin.json')
              if (!existsSync(destManifestPath)) {
                shouldCopy = true
              } else {
                const dstRaw = PluginPacker.validateManifest(
                  JSON.parse(readFileSync(destManifestPath, 'utf8'))
                )
                const comparison = comparePluginVersions(
                  manifest.version,
                  dstRaw.version
                )
                if (comparison > 0) {
                  shouldCopy = true
                } else if (manifest.version === dstRaw.version) {
                  const srcIndex = join(srcPath, 'index.js')
                  const dstIndex = join(destPath, 'index.js')
                  if (existsSync(srcIndex) && existsSync(dstIndex)) {
                    if (
                      statSync(srcIndex).mtimeMs > statSync(dstIndex).mtimeMs
                    ) {
                      shouldCopy = true
                    }
                  }
                }
              }
            } catch {
              shouldCopy = true
            }
          }
          if (shouldCopy) {
            PluginPacker.loadUnpacked(srcPath, destPath)
          }
        }
      }
    } catch (err) {
      logWarning(
        `[PluginManager] Falha ao sincronizar plugins bundled: ${err}`,
        LogPrefix.Backend
      )
    }

    markStartup('plugins:bundledSync')
    logInfo(
      '[PluginManager] Initializing plugins subsystem...',
      LogPrefix.Backend
    )
    const plugins = this.getPlugins()

    for (const p of plugins) {
      if (p.isEnabled) {
        try {
          await this.startPluginHost(p)
        } catch (err) {
          logError(
            [`[PluginManager] Failed to start plugin "${p.id}":`, err],
            LogPrefix.Backend
          )
        }
      }
    }

    this.broadcastUpdates()
    if (!this.updateMonitor) {
      const initialCheck = setTimeout(
        () => void this.pollExternalUpdates(),
        20000
      )
      initialCheck.unref()
      this.updateMonitor = setInterval(
        () => void this.pollExternalUpdates(),
        60 * 60 * 1000
      )
      this.updateMonitor.unref()
    }
  }

  private loadStates(): void {
    try {
      if (existsSync(this.stateFilePath)) {
        const raw = readFileSync(this.stateFilePath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
        this.pluginStates = raw ? JSON.parse(raw) : {}
      }
    } catch {
      this.pluginStates = {}
    }
  }

  private saveStates(): void {
    const stateContent = JSON.stringify(this.pluginStates, null, 2)
    const stateTmp = `${this.stateFilePath}.tmp`
    try {
      writeFileSync(stateTmp, stateContent, 'utf8')
      renameSync(stateTmp, this.stateFilePath)
      return
    } catch {
      // Fallback direto abaixo caso renameSync falhe
    }
    try {
      writeFileSync(
        this.stateFilePath,
        JSON.stringify(this.pluginStates, null, 2),
        'utf8'
      )
    } catch (err) {
      logError(
        ['[PluginManager] Failed to save states:', err],
        LogPrefix.Backend
      )
    }
  }

  /**
   * Liga os plugins que a restauração de backup acabou de colocar na pasta e
   * reinicia os que ela trocou por uma versão mais nova (`replaced`: pastas).
   */
  public async startRestoredPlugins(replaced: string[] = []): Promise<void> {
    this.loadStates()
    const restart = new Set(replaced)
    for (const plugin of this.getPlugins()) {
      const folder = plugin.installedPath.split(/[\\/]/).pop() || ''
      if (
        !plugin.isEnabled ||
        (this.hosts.has(plugin.id) && !restart.has(folder))
      )
        continue
      try {
        await this.startPluginHost(plugin)
      } catch (err) {
        logError(
          [`[PluginManager] Failed to start restored plugin "${plugin.id}":`, err],
          LogPrefix.Backend
        )
      }
    }
    this.broadcastUpdates()
  }

  public reloadAllHostStorages(): void {
    this.loadStates()
    for (const host of this.hosts.values()) {
      try {
        host.reloadStorageFromDisk()
      } catch {}
    }
  }

  public getPlugins(): PluginInfo[] {
    const installations = preferredPluginInstallations(
      readPluginInstallations(this.pluginsDir, (folder, error) => {
        logWarning(
          `[PluginManager] Skipping invalid plugin in ${folder}: ${String(error)}`,
          LogPrefix.Backend
        )
      })
    )
    return installations.map(({ manifest, installedPath: pDir }) => {
      const isDev = Boolean(this.pluginStates[manifest.id]?.isDev)
      const isEnabled = this.pluginStates[manifest.id]?.enabled ?? true

      const styleFile = manifest.style || 'theme.css'
      const hasCss = existsSync(join(pDir, styleFile))

      return {
        ...manifest,
        allowedDomains: [
          ...new Set([
            ...(manifest.allowedDomains || []),
            ...sourceDomains(manifest.id)
          ])
        ],
        isEnabled,
        installedPath: pDir,
        isDev,
        hasCss
      }
    })
  }

  private archiveOtherInstallations(id: string, keepPath: string): void {
    for (const installation of readPluginInstallations(this.pluginsDir)) {
      if (
        installation.manifest.id === id &&
        resolve(installation.installedPath) !== resolve(keepPath)
      ) {
        archivePluginInstallation(
          this.pluginsDir,
          this.installationBackupsDir,
          installation.installedPath
        )
      }
    }
  }

  private async startPluginHost(info: PluginInfo): Promise<void> {
    if (this.hosts.has(info.id)) {
      this.hosts.get(info.id)?.dispose()
      this.hosts.delete(info.id)
    }

    const host = new PluginHost(info, info.installedPath, this.dataRootDir)
    this.hosts.set(info.id, host)
    await host.start()
  }

  public async togglePlugin(
    id: string,
    enabled: boolean
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const plugins = this.getPlugins()
      const target = plugins.find((p) => p.id === id)
      if (!target) {
        return { success: false, error: `Plugin "${id}" not found.` }
      }

      this.pluginStates[id] = {
        ...(this.pluginStates[id] || {}),
        enabled
      }
      this.saveStates()

      if (enabled) {
        await this.startPluginHost(target)
      } else {
        const host = this.hosts.get(id)
        if (host) {
          host.dispose()
          this.hosts.delete(id)
        }
      }

      this.broadcastUpdates()
      return { success: true }
    } catch (err: any) {
      logError(
        [`[PluginManager] Toggle failed for ${id}:`, err],
        LogPrefix.Backend
      )
      return { success: false, error: err.message || String(err) }
    }
  }

  public async installPlugin(filePath?: string): Promise<PluginInstallResult> {
    try {
      let targetPath = filePath
      if (!targetPath) {
        const win = getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'Instalar plugin ou motor compartilhado (*.ghost)',
          filters: [
            {
              name: 'Ghost Plugin (*.ghost, *.zip)',
              extensions: ['ghost', 'zip']
            }
          ],
          properties: ['openFile']
        })
        if (res.canceled || res.filePaths.length === 0) {
          return { success: false, error: 'Instalação cancelada.' }
        }
        targetPath = res.filePaths[0]
      }

      const sharedFile = readFileSync(targetPath)
      if (isSourceEnginePackage(sharedFile)) {
        const engine = await importSourceEngine(sharedFile)
        return {
          success: true,
          engine: { id: engine.id, version: engine.version }
        }
      }
      const tempExtractDir = join(this.pluginsDir, '__temp_unpacking__')
      const { manifest, checksum } = PluginPacker.unpack(
        targetPath,
        tempExtractDir
      )

      const finalDir = pluginInstallPath(this.pluginsDir, manifest.id)
      if (existsSync(finalDir)) {
        const host = this.hosts.get(manifest.id)
        if (host) host.dispose()
        rmSync(finalDir, { recursive: true, force: true })
      }

      PluginPacker.unpack(targetPath, finalDir)
      this.archiveOtherInstallations(manifest.id, finalDir)
      rmSync(tempExtractDir, { recursive: true, force: true })

      this.pluginStates[manifest.id] = { enabled: true, isDev: false }
      this.saveStates()

      const info: PluginInfo = {
        ...manifest,
        isEnabled: true,
        installedPath: finalDir,
        hasCss: existsSync(join(finalDir, manifest.style || 'theme.css')),
        rawChecksum: checksum
      }

      await this.startPluginHost(info)
      this.broadcastUpdates()

      return { success: true, plugin: info }
    } catch (err: any) {
      logError(['[PluginManager] Installation failed:', err], LogPrefix.Backend)
      return { success: false, error: err.message || String(err) }
    }
  }

  public async installFromBuffer(
    fileName: string,
    bufferBase64: string
  ): Promise<PluginInstallResult> {
    try {
      const buffer = Buffer.from(bufferBase64, 'base64')
      if (isSourceEnginePackage(buffer)) {
        const engine = await importSourceEngine(buffer)
        return {
          success: true,
          engine: { id: engine.id, version: engine.version }
        }
      }
      const tempExtractDir = join(this.pluginsDir, '__temp_unpacking__')
      const { manifest, checksum } = PluginPacker.unpackFromBuffer(
        buffer,
        tempExtractDir
      )

      const finalDir = pluginInstallPath(this.pluginsDir, manifest.id)
      if (existsSync(finalDir)) {
        const host = this.hosts.get(manifest.id)
        if (host) host.dispose()
        rmSync(finalDir, { recursive: true, force: true })
      }

      PluginPacker.unpackFromBuffer(buffer, finalDir)
      this.archiveOtherInstallations(manifest.id, finalDir)
      rmSync(tempExtractDir, { recursive: true, force: true })

      this.pluginStates[manifest.id] = { enabled: true, isDev: false }
      this.saveStates()

      const info: PluginInfo = {
        ...manifest,
        isEnabled: true,
        installedPath: finalDir,
        hasCss: existsSync(join(finalDir, manifest.style || 'theme.css')),
        rawChecksum: checksum
      }

      await this.startPluginHost(info)
      this.broadcastUpdates()

      return { success: true, plugin: info }
    } catch (err: any) {
      logError(
        ['[PluginManager] Buffer installation failed:', err],
        LogPrefix.Backend
      )
      return { success: false, error: err.message || String(err) }
    }
  }

  public async loadUnpacked(dirPath?: string): Promise<PluginInstallResult> {
    try {
      let sourceDir = dirPath
      if (!sourceDir) {
        const win = getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'Carregar Plugin Descompactado (Modo Desenvolvedor)',
          properties: ['openDirectory']
        })
        if (res.canceled || res.filePaths.length === 0) {
          return { success: false, error: 'Ação cancelada.' }
        }
        sourceDir = res.filePaths[0]
      }

      const raw = JSON.parse(
        readFileSync(join(sourceDir, 'plugin.json'), 'utf8')
      )
      const manifest = PluginPacker.validateManifest(raw)

      const finalDir = pluginInstallPath(this.pluginsDir, manifest.id)
      if (resolve(sourceDir) !== finalDir) {
        PluginPacker.loadUnpacked(sourceDir, finalDir)
      }
      this.archiveOtherInstallations(manifest.id, finalDir)

      this.pluginStates[manifest.id] = { enabled: true, isDev: true }
      this.saveStates()

      const info: PluginInfo = {
        ...manifest,
        isEnabled: true,
        installedPath: finalDir,
        isDev: true,
        hasCss: existsSync(join(finalDir, manifest.style || 'theme.css'))
      }

      await this.startPluginHost(info)
      this.broadcastUpdates()

      return { success: true, plugin: info }
    } catch (err: any) {
      logError(
        ['[PluginManager] Load unpacked failed:', err],
        LogPrefix.Backend
      )
      return { success: false, error: err.message || String(err) }
    }
  }

  public async uninstallPlugin(
    id: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const host = this.hosts.get(id)
      if (host) {
        host.dispose()
        this.hosts.delete(id)
      }

      pluginInstallPath(this.pluginsDir, id)
      // Match by manifest ID, including legacy folder names. Preserve plugin data.
      for (const installation of readPluginInstallations(this.pluginsDir)) {
        if (installation.manifest.id === id) {
          archivePluginInstallation(
            this.pluginsDir,
            this.installationBackupsDir,
            installation.installedPath
          )
        }
      }

      delete this.pluginStates[id]
      this.saveStates()

      this.broadcastUpdates()
      return { success: true }
    } catch (err: any) {
      logError(
        [`[PluginManager] Uninstall failed for ${id}:`, err],
        LogPrefix.Backend
      )
      return { success: false, error: err.message || String(err) }
    }
  }

  public async shareSourceEngine(
    id: SourceEngineId
  ): Promise<PluginPackResult> {
    try {
      const engine = sourceEnginesState().engines.find((item) => item.id === id)
      if (!engine?.installed)
        return {
          success: false,
          error: 'Instale o motor antes de compartilhar.'
        }
      const result = await dialog.showSaveDialog(getMainWindow()!, {
        title: `Compartilhar motor ${id === 'scrapling' ? 'Scrapling' : 'Obscura'}`,
        defaultPath: join(
          app.getPath('downloads'),
          `${id}-v${engine.installed}.ghost`
        ),
        filters: [{ name: 'Motor Ghost', extensions: ['ghost'] }]
      })
      if (result.canceled || !result.filePath) return { success: false }
      const outputPath = /\.ghost$/i.test(result.filePath)
        ? result.filePath
        : `${result.filePath}.ghost`
      await exportSourceEngine(id, outputPath)
      return { success: true, outputPath }
    } catch (error) {
      logError(
        ['[PluginManager] Engine sharing failed:', error],
        LogPrefix.Backend
      )
      return {
        success: false,
        error:
          error instanceof Error && !('code' in error)
            ? error.message
            : 'Não foi possível salvar o motor. Verifique a pasta de destino e tente novamente.'
      }
    }
  }

  public async sharePlugin(id: string): Promise<PluginPackResult> {
    try {
      const plugin = this.getPlugins().find((item) => item.id === id)
      if (!plugin) return { success: false, error: 'Plugin não encontrado.' }

      const fileName = `${plugin.id}-v${plugin.version}`.replace(
        /[^a-zA-Z0-9._-]/g,
        '_'
      )
      const result = await dialog.showSaveDialog(getMainWindow()!, {
        title: `Compartilhar ${plugin.name}`,
        defaultPath: join(app.getPath('downloads'), `${fileName}.ghost`),
        filters: [{ name: 'Plugin Ghost', extensions: ['ghost'] }]
      })
      if (result.canceled || !result.filePath) return { success: false }
      const outputPath = /\.ghost$/i.test(result.filePath)
        ? result.filePath
        : `${result.filePath}.ghost`
      // Runtime settings and credentials live separately in plugins_data.
      const packed = await PluginPacker.pack(plugin.installedPath, outputPath)
      if (!packed.success) {
        logError(
          ['[PluginManager] Sharing failed:', packed.error],
          LogPrefix.Backend
        )
        return {
          success: false,
          error:
            'Não foi possível gerar o arquivo .ghost. Verifique os arquivos do plugin e a permissão para salvar na pasta escolhida.'
        }
      }
      return packed
    } catch (error) {
      logError(['[PluginManager] Sharing failed:', error], LogPrefix.Backend)
      return {
        success: false,
        error:
          'Não foi possível compartilhar o plugin. Verifique a pasta de destino e tente novamente.'
      }
    }
  }

  public async packPlugin(
    sourceDir?: string,
    outputDir?: string
  ): Promise<PluginPackResult> {
    try {
      let src = sourceDir
      if (!src) {
        const win = getMainWindow()
        const res = await dialog.showOpenDialog(win!, {
          title: 'Selecionar Pasta do Plugin para Empacotar em .ghost',
          properties: ['openDirectory']
        })
        if (res.canceled || res.filePaths.length === 0) {
          return { success: false, error: 'Operação cancelada.' }
        }
        src = res.filePaths[0]
      }

      return await PluginPacker.pack(src, outputDir)
    } catch (err: any) {
      return { success: false, error: err.message || String(err) }
    }
  }

  public getActiveCSS(): Record<string, string> {
    const cssMap: Record<string, string> = {}
    const plugins = this.getPlugins()

    for (const p of plugins) {
      if (!p.isEnabled) continue

      const parts: string[] = []

      // 1. Static CSS file (theme.css or custom style)
      const styleFileName = p.style || 'theme.css'
      const stylePath = join(p.installedPath, styleFileName)
      if (existsSync(stylePath)) {
        try {
          parts.push(readFileSync(stylePath, 'utf8'))
        } catch {}
      }

      // 2. Dynamic CSS from PluginHost
      const host = this.hosts.get(p.id)
      if (host) {
        const dynamicCss = host.getDynamicCSS()
        if (dynamicCss) parts.push(dynamicCss)
      }

      if (parts.length > 0) {
        cssMap[p.id] = parts.join('\n\n')
      }
    }

    return cssMap
  }

  public async findAnkerCoverGames(
    title: string,
    platform = 'windows'
  ): Promise<GhostSearchResult[]> {
    const known = [...this.sourceResults.values()].filter(
      (game) =>
        game.providerId === ANKER_SOURCE_ID &&
        (game.platform || 'windows') === platform &&
        externalCoverTitle(game.title) === externalCoverTitle(title) &&
        game.coverUrl
    )
    if (known.length) return known
    const plugin = this.getPlugins().find(
      (item) => item.isEnabled && /anker/i.test(item.id)
    )
    const provider = plugin && this.hosts.get(plugin.id)?.getSourceProvider()
    if (!provider || !plugin) return []
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        provider
          .search(externalCoverTitle(title))
          .then((games) => games.map((game) => this.remember(game, plugin))),
        new Promise<GhostSearchResult[]>((resolve) => {
          timer = setTimeout(() => resolve([]), 4000)
        })
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  public async searchSources(query: string): Promise<GhostSearchResult[]> {
    const cleanQuery = query.trim().toLowerCase()
    if (!cleanQuery) return []

    const tasks: Promise<GhostSearchResult[]>[] = []

    for (const [id, host] of this.hosts.entries()) {
      const provider = host.getSourceProvider()
      if (!provider) continue

      tasks.push(
        provider.search(cleanQuery).catch((err) => {
          logError(
            [`[PluginManager] Search error in provider "${id}":`, err],
            LogPrefix.Backend
          )
          return []
        })
      )
    }

    const results = await Promise.allSettled(tasks)
    const combined: GhostSearchResult[] = []

    for (const res of results) {
      if (res.status === 'fulfilled' && Array.isArray(res.value)) {
        combined.push(...res.value)
      }
    }

    return combined
  }

  public async getDownloadSources(
    providerId: string,
    gameId: string
  ): Promise<GhostDownloadSource[]> {
    const normProviderId =
      providerId === 'ankergames'
        ? ANKER_SOURCE_ID
        : providerId === 'steamrip'
          ? STEAMRIP_SOURCE_ID
          : providerId === 'onlinefix'
            ? ONLINE_FIX_SOURCE_ID
            : /wiiudownloader/i.test(providerId)
              ? WIIU_DOWNLOADER_SOURCE_ID
              : romSourceByAlias(providerId)?.id ||
                pcSourceByAlias(providerId)?.id ||
                providerId

    const rom = romSource(normProviderId)
    const isSourceEnabled = (id: string) =>
      this.getPlugins().some(
        (plugin) =>
          (plugin.id === id || plugin.id === providerId) && plugin.isEnabled
      ) || this.pluginStates[id]?.enabled !== false

    if (
      normProviderId === WIIU_DOWNLOADER_SOURCE_ID &&
      isSourceEnabled(normProviderId)
    ) {
      const titleId = extractWiiuTitleId(gameId)
      return [
        {
          id: WIIU_NUS_DIRECT_ID,
          name: 'WiiUDownloader · Download direto (Nintendo NUS)',
          type: 'external',
          url: titleId ? wiiuTitlePageUrl(titleId) : WIIU_DOWNLOADER_REPO_URL
        }
      ]
    }
    if (rom && isSourceEnabled(normProviderId)) {
      return [
        {
          id: ROM_DIRECT_ID,
          name:
            rom.id === 'com.ghost.orbispatches-source'
              ? 'ORBISPatches · Download de Patch PS4 (.pkg)'
              : `${rom.name} · Download da ROM · Automático`,
          type: 'external',
          url: romPageUrl(normProviderId, gameId)
        }
      ]
    }
    const pc = pcSource(normProviderId)
    if (pc && isSourceEnabled(normProviderId)) {
      return [
        {
          id: PC_DIRECT_ID,
          name: `${pc.name} · Download direto · Automático`,
          type: 'external',
          url: pcGameUrl(normProviderId, gameId)
        },
        {
          // TorBox Web Download: o TorBox baixa do espelho (Gofile, DataNodes…).
          id: PC_TORBOX_ID,
          name: `${pc.name} · TorBox (espelho)`,
          type: 'torbox',
          url: pcGameUrl(normProviderId, gameId)
        }
      ]
    }
    if (
      normProviderId === ONLINE_FIX_SOURCE_ID &&
      isSourceEnabled(normProviderId)
    ) {
      return [
        {
          id: ONLINE_FIX_TORRENT_ID,
          name: 'Online-Fix · Torrent via TorBox',
          type: 'torbox',
          url: onlineFixGameUrl(gameId)
        },
        {
          id: ONLINE_FIX_DIRECT_ID,
          name: 'Online-Fix · Download direto · Jogo e fix',
          type: 'external',
          url: onlineFixGameUrl(gameId)
        }
      ]
    }
    if (
      normProviderId === STEAMRIP_SOURCE_ID &&
      isSourceEnabled(normProviderId)
    ) {
      return [
        {
          id: STEAMRIP_DIRECT_ID,
          name: 'SteamRIP · Download direto · Automático',
          type: 'external',
          url: steamripGameUrl(gameId)
        }
      ]
    }
    if (normProviderId === ANKER_SOURCE_ID && isSourceEnabled(normProviderId)) {
      return [
        {
          id: ANKER_TORRENT_ID,
          name: 'TorBox · Torrent',
          type: 'torbox',
          url: ankerGameUrl(gameId)
        },
        {
          id: ANKER_DIRECT_ID,
          name: 'Download direto · Automático',
          type: 'external',
          url: ankerGameUrl(gameId)
        }
      ]
    }
    let host = this.hosts.get(providerId)
    if (!host) {
      const match = [...this.hosts.entries()].find(
        ([id]) =>
          id.toLowerCase().includes(providerId.toLowerCase()) ||
          providerId.toLowerCase().includes(id.toLowerCase())
      )
      if (match) host = match[1]
    }
    if (!host) {
      logWarning(
        `[PluginManager] Provider host "${providerId}" not found.`,
        LogPrefix.Backend
      )
      return []
    }

    const provider = host.getSourceProvider()
    if (!provider) return []

    try {
      return await provider.getSources(gameId)
    } catch (err) {
      logError(
        [`[PluginManager] getSources error in provider "${providerId}":`, err],
        LogPrefix.Backend
      )
      return []
    }
  }

  public async startDownload(
    source: GhostDownloadSource,
    gameTitle: string,
    _coverUrl?: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      logInfo(
        `[PluginManager] Starting download for "${gameTitle}" via ${source.name} (${source.type})`,
        LogPrefix.Backend
      )

      if (
        source.type === 'magnet' ||
        source.type === 'torrent' ||
        source.type === 'external'
      ) {
        // Handover to external torrent client or default browser
        await shell.openExternal(source.url)
        return { success: true }
      }

      // For direct or torbox HTTP/HTTPS download link
      if (
        source.url.startsWith('http://') ||
        source.url.startsWith('https://')
      ) {
        // Can open external or queue with shell.openExternal
        await shell.openExternal(source.url)
        return { success: true }
      }

      return {
        success: false,
        error: `Tipo de fonte desconhecido: ${source.type}`
      }
    } catch (err: any) {
      logError(
        ['[PluginManager] startDownload failed:', err],
        LogPrefix.Backend
      )
      return { success: false, error: err.message || String(err) }
    }
  }

  private suggestionsCache = new Map<
    string,
    { timestamp: number; items: string[] }
  >()

  public async getGameSuggestions(query: string): Promise<string[]> {
    const trimmed = query.trim()
    if (!trimmed || trimmed.length < 2) return []

    const cacheKey = trimmed.toLowerCase()
    const cached = this.suggestionsCache.get(cacheKey)
    if (cached && Date.now() - cached.timestamp < 1000 * 60 * 60) {
      return cached.items
    }

    const suggestions = new Set<string>()

    // 1. Catálogo local rápido se contiver acrônimos ou correspondência direta
    try {
      const { normalizeAcronyms } = await import('./websiteSource')
      const normQ = normalizeAcronyms(trimmed).toLowerCase()
      for (const item of this.sourceResults.values()) {
        const normT = normalizeAcronyms(item.title).toLowerCase()
        if (
          normT.includes(normQ) ||
          item.title.toLowerCase().includes(cacheKey)
        ) {
          suggestions.add(item.title)
          if (suggestions.size >= 24) break
        }
      }
    } catch {}

    // 2. Consulta de autocomplete da loja Steam (pública, sem necessidade de API key, rápida e com títulos canônicos)
    try {
      const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(trimmed)}&l=portuguese&cc=BR`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 2500)
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      })
      clearTimeout(timer)
      if (res.ok) {
        const data: any = await res.json()
        if (Array.isArray(data?.items)) {
          for (const item of data.items) {
            if (
              item.name &&
              typeof item.name === 'string' &&
              item.name.length < 70
            ) {
              suggestions.add(item.name)
            }
          }
        }
      }
    } catch {
      // Ignora falha de rede
    }

    // Somente o nome original do jogo; versão/plataforma ficam nos detalhes da fonte.
    const { cleanGameSuggestions } = await import('common/gameTitleDisplay')
    const result = cleanGameSuggestions(suggestions, 8)
    this.suggestionsCache.set(cacheKey, {
      timestamp: Date.now(),
      items: result
    })
    if (this.suggestionsCache.size > 500) {
      this.suggestionsCache.delete(this.suggestionsCache.keys().next().value!)
    }
    return result
  }

  public getMediaProvider(): MediaProvider | undefined {
    for (const id of ['com.ghost.alazterflix', 'com.ghost.cinema']) {
      if (this.pluginStates[id]?.enabled !== false) {
        const activeProvider = this.hosts.get(id)?.getMediaProvider()
        if (activeProvider) return activeProvider
      }
    }
    const plugin = this.getPlugins().find(
      (p) =>
        p.isEnabled &&
        (p.id === 'com.ghost.alazterflix' || p.id === 'com.ghost.cinema')
    )
    if (!plugin) return undefined
    return this.hosts.get(plugin.id)?.getMediaProvider()
  }

  public isCinemaPluginActive(): boolean {
    for (const id of ['com.ghost.alazterflix', 'com.ghost.cinema']) {
      if (this.hosts.has(id) && this.pluginStates[id]?.enabled !== false) {
        return true
      }
    }
    const plugin = this.getPlugins().find(
      (p) => p.id === 'com.ghost.alazterflix' || p.id === 'com.ghost.cinema'
    )
    return Boolean(plugin && plugin.isEnabled)
  }

  public async cinemaPickFolder(): Promise<string | null> {
    const mainWindow = getMainWindow()
    const result = await dialog.showOpenDialog(
      mainWindow || (undefined as any),
      {
        title: 'Selecionar pasta de filmes locais (Jellyfin Style)',
        properties: ['openDirectory']
      }
    )
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  }

  public async cinemaPickCoverImage(): Promise<string | null> {
    const mainWindow = getMainWindow()
    const result = await dialog.showOpenDialog(
      mainWindow || (undefined as any),
      {
        title: 'Selecionar imagem de capa (Pôster)',
        properties: ['openFile'],
        filters: [
          {
            name: 'Imagens (JPG, PNG, WebP, AVIF)',
            extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'jfif']
          }
        ]
      }
    )
    if (result.canceled || result.filePaths.length === 0) return null
    const filePath = result.filePaths[0]
    return `imagecache://localhost/${encodeURIComponent(filePath)}`
  }

  public async cinemaPickM3uFile(): Promise<string | null> {
    const mainWindow = getMainWindow()
    const result = await dialog.showOpenDialog(
      mainWindow || (undefined as any),
      {
        title: 'Selecionar lista M3U / M3U8',
        properties: ['openFile'],
        filters: [
          {
            name: 'Listas IPTV (M3U, M3U8)',
            extensions: ['m3u', 'm3u8', 'txt']
          }
        ]
      }
    )
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  }

  public async cinemaTvReadM3uFile(filePath: string): Promise<any> {
    const fs = await import('fs/promises')
    const { parseM3u } = await import('../../common/m3uParser')
    const path = await import('path')

    if (!filePath || typeof filePath !== 'string') {
      throw new Error('Caminho de arquivo inválido.')
    }

    const ext = path.extname(filePath).toLowerCase()
    if (!['.m3u', '.m3u8', '.txt'].includes(ext)) {
      throw new Error('Apenas arquivos .m3u, .m3u8 ou .txt são aceitos.')
    }

    const stat = await fs.stat(filePath)
    if (stat.size > 25 * 1024 * 1024) {
      throw new Error('Lista excede o tamanho máximo de segurança (25 MB).')
    }
    const content = await fs.readFile(filePath, 'utf-8')
    const playlistName = path.basename(filePath, ext)
    const result = parseM3u(content, {
      playlistId: `local-${Date.now()}`,
      defaultGroup: 'Geral'
    })

    return {
      success: true,
      playlistName,
      filePath,
      channels: result.channels,
      groups: result.groups,
      totalCount: result.totalCount,
      epgUrl: result.epgUrl
    }
  }

  public async cinemaTvFetchM3u(rawUrl: string): Promise<any> {
    const { parseM3u, isSafeStreamUrl } = await import('../../common/m3uParser')

    if (!isSafeStreamUrl(rawUrl)) {
      throw new Error(
        'URL de lista inválida ou não permitida pelo GhostShield.'
      )
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)

    try {
      const response = await fetch(rawUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      })

      if (!response.ok) {
        throw new Error(`Falha ao obter lista (HTTP ${response.status})`)
      }

      const contentLength = Number(response.headers.get('content-length') || 0)
      if (contentLength > 25 * 1024 * 1024) {
        throw new Error('Lista excede o tamanho máximo de segurança (25 MB).')
      }

      const content = await response.text()
      if (content.length > 25 * 1024 * 1024) {
        throw new Error('Lista excede o tamanho máximo de segurança (25 MB).')
      }
      const urlObj = new URL(rawUrl)
      const pathname = urlObj.pathname
      const playlistName =
        pathname.split('/').filter(Boolean).pop() || urlObj.hostname

      const result = parseM3u(content, {
        playlistId: `remote-${Date.now()}`,
        defaultGroup: 'Geral'
      })

      return {
        success: true,
        playlistName,
        url: rawUrl,
        channels: result.channels,
        groups: result.groups,
        totalCount: result.totalCount
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  public async cinemaPickEpgFile(): Promise<string | null> {
    const mainWindow = getMainWindow()
    const result = await dialog.showOpenDialog(
      mainWindow || (undefined as any),
      {
        title: 'Selecionar arquivo de EPG (XMLTV)',
        properties: ['openFile'],
        filters: [
          {
            name: 'Guia de Programação XMLTV (*.xml, *.xml.gz, *.gz)',
            extensions: ['xml', 'gz']
          }
        ]
      }
    )
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  }

  public async cinemaTvReadEpgFile(filePath: string): Promise<any> {
    const fs = await import('fs/promises')
    const zlib = await import('zlib')
    const { parseXmltv } = await import('../../common/epgParser')
    const path = await import('path')

    if (!filePath || typeof filePath !== 'string') {
      throw new Error('Caminho de arquivo inválido.')
    }

    const ext = path.extname(filePath).toLowerCase()
    if (
      !['.xml', '.gz'].includes(ext) &&
      !filePath.toLowerCase().endsWith('.xml.gz')
    ) {
      throw new Error('Apenas arquivos .xml, .xml.gz ou .gz são aceitos.')
    }

    const stat = await fs.stat(filePath)
    if (stat.size > 50 * 1024 * 1024) {
      throw new Error(
        'Arquivo EPG excede o tamanho máximo de segurança (50 MB).'
      )
    }
    const rawBuffer = await fs.readFile(filePath)
    let xmlContent = ''

    // Decompress asynchronously with 100 MB cap to prevent main-thread freeze & Gzip Bomb
    if (
      rawBuffer.length >= 2 &&
      rawBuffer[0] === 0x1f &&
      rawBuffer[1] === 0x8b
    ) {
      const { promisify } = await import('util')
      const gunzipAsync = promisify(zlib.gunzip)
      const decompressed = await gunzipAsync(rawBuffer, {
        maxOutputLength: 100 * 1024 * 1024
      })
      xmlContent = decompressed.toString('utf-8')
    } else {
      xmlContent = rawBuffer.toString('utf-8')
    }

    const sourceName = path.basename(filePath, ext)
    const result = parseXmltv(xmlContent)

    return {
      success: true,
      sourceName,
      filePath,
      channels: result.channels,
      programs: result.programs,
      totalChannels: result.totalChannels,
      totalPrograms: result.totalPrograms
    }
  }

  public async cinemaTvFetchEpg(rawUrl: string): Promise<any> {
    const zlib = await import('zlib')
    const { parseXmltv } = await import('../../common/epgParser')
    const { isSafeStreamUrl } = await import('../../common/m3uParser')

    if (!isSafeStreamUrl(rawUrl)) {
      throw new Error('URL de EPG inválida ou não permitida pelo GhostShield.')
    }

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 30000)

    try {
      const response = await fetch(rawUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      })

      if (!response.ok) {
        throw new Error(`Falha ao obter EPG (HTTP ${response.status})`)
      }

      const arrayBuf = await response.arrayBuffer()
      const rawBuffer = Buffer.from(arrayBuf)

      if (rawBuffer.length > 50 * 1024 * 1024) {
        throw new Error(
          'Arquivo EPG excede o tamanho máximo de segurança (50 MB).'
        )
      }

      let xmlContent = ''
      if (
        rawBuffer.length >= 2 &&
        rawBuffer[0] === 0x1f &&
        rawBuffer[1] === 0x8b
      ) {
        const { promisify } = await import('util')
        const gunzipAsync = promisify(zlib.gunzip)
        const decompressed = await gunzipAsync(rawBuffer, {
          maxOutputLength: 100 * 1024 * 1024
        })
        xmlContent = decompressed.toString('utf-8')
      } else {
        xmlContent = rawBuffer.toString('utf-8')
      }

      const urlObj = new URL(rawUrl)
      const pathname = urlObj.pathname
      const sourceName =
        pathname.split('/').filter(Boolean).pop() || urlObj.hostname

      const result = parseXmltv(xmlContent)

      return {
        success: true,
        sourceName,
        url: rawUrl,
        channels: result.channels,
        programs: result.programs,
        totalChannels: result.totalChannels,
        totalPrograms: result.totalPrograms
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  public async cinemaTvGetEpgData(): Promise<any> {
    const fs = await import('fs/promises')
    const path = await import('path')
    const cacheFile = path.join(app.getPath('userData'), 'ghost_epg_cache.json')
    try {
      const content = await fs.readFile(cacheFile, 'utf-8')
      return JSON.parse(content)
    } catch {
      return { channels: [], programs: [], updatedAt: null }
    }
  }

  public async cinemaTvSaveEpgData(data: any): Promise<boolean> {
    const fs = await import('fs/promises')
    const path = await import('path')
    const cacheFile = path.join(app.getPath('userData'), 'ghost_epg_cache.json')
    try {
      const epgTmp = `${cacheFile}.tmp`
      const epgPayload = JSON.stringify(data)
      try {
        await fs.writeFile(epgTmp, epgPayload, 'utf-8')
        await fs.rename(epgTmp, cacheFile)
      } catch {
        await fs.writeFile(cacheFile, epgPayload, 'utf-8')
      }
      return true
    } catch (e) {
      console.error('[Ghost EPG] Erro ao gravar cache em disco:', e)
      return false
    }
  }

  public broadcastUpdates(): void {
    const plugins = this.getPlugins()
    const cssMap = this.getActiveCSS()
    sendFrontendMessage('plugins-updated', plugins)
    sendFrontendMessage('plugins-css-changed', cssMap)
  }
}
