import { app, shell } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync } from 'fs'
import { addHandler } from 'backend/ipc'
import { verifySourceAccess } from './sourceBrowserSession'
import {
  getWiiuDownloaderAddonState,
  handleWiiuDownloaderAddonAction
} from './wiiuDownloaderAddon'
import {
  getStoreRunnersState,
  storeRunnerAction
} from 'backend/storeManagers/storeRunnersUpdater'
import { PluginManager } from './pluginManager'
import { sourceSettings, saveSourceSettings } from './sourceSettings'
import { testSourceAddress } from './sourceAddressTest'
import { sourceEnginesState, sourceEngineAction } from './sourceEngines'
import { nuvioAddonState, nuvioAddonAction } from './nuvioAddonUpdate'
import { ghostIptvState, ghostIptvAction } from './ghostIptvUpdate'
import { ExternalGames } from './externalGames'
import { AnkerAccount } from './ankerAccount'
import { TorboxClient } from './torboxClient'
import {
  backupCredentialsAction,
  backupCredentialsState
} from 'backend/backup/credentialBackup'
import { GlobalConfig } from 'backend/config'
import { logWarning, LogPrefix } from 'backend/logger'
import {
  resolvePortugueseDescription,
  resolveYouTubeTrailerId
} from './gameMediaResolver'
import { MediaStreamServer } from './mediaStreamServer'
import { resolveExternalGameCover } from './externalCoverSources'
import { resolveImdbCoverImage } from './imdbImageResolver'

export function registerPluginsIPC(): void {
  const manager = PluginManager.getInstance()
  addHandler('pluginsResolveGameCover', (_event, request) =>
    resolveExternalGameCover(request, () =>
      manager.findAnkerCoverGames(request.title, request.platform)
    )
  )
  addHandler('pluginsSourceEnginesState', async () => sourceEnginesState())
  addHandler('pluginsSourceEngineAction', async (_event, action) => {
    try {
      return { success: true, state: await sourceEngineAction(action) }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o motor.',
        state: sourceEnginesState()
      }
    }
  })
  addHandler('pluginsNuvioAddonState', async () => nuvioAddonState())
  addHandler('pluginsNuvioAddonAction', async (_event, action) => {
    try {
      return { success: true, state: await nuvioAddonAction(action) }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o Nuvio Addon.',
        state: nuvioAddonState()
      }
    }
  })
  addHandler('pluginsGhostIptvState', async () => ghostIptvState())
  addHandler('pluginsGhostIptvAction', async (_event, action) => {
    try {
      return { success: true, state: await ghostIptvAction(action) }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o Ghost IPTV.',
        state: ghostIptvState()
      }
    }
  })
  addHandler('pluginsWiiuDownloaderAddonState', () =>
    getWiiuDownloaderAddonState()
  )
  addHandler('pluginsWiiuDownloaderAddonAction', async (_event, action) => {
    try {
      return await handleWiiuDownloaderAddonAction(action)
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o WiiUDownloader.',
        state: getWiiuDownloaderAddonState()
      }
    }
  })
  addHandler('pluginsStoreRunnersState', async () => getStoreRunnersState())
  addHandler('pluginsStoreRunnerAction', async (_event, action) => {
    try {
      return { success: true, state: await storeRunnerAction(action) }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o motor da loja.',
        state: getStoreRunnersState()
      }
    }
  })
  addHandler('pluginsSourceSettings', async (_event, id, value) =>
    value ? saveSourceSettings(id, value) : sourceSettings(id)
  )
  addHandler('pluginsTestSourceAddress', async (_event, id, address) =>
    testSourceAddress(id, address)
  )
  // Reconecta o AnkerGames com o login do cofre.
  void AnkerAccount.restore().catch((error: unknown) =>
    logWarning(
      ['Não foi possível reconectar o AnkerGames:', error],
      LogPrefix.Backend
    )
  )
  addHandler('backupCredentialsState', async () => backupCredentialsState())
  addHandler('backupCredentialsAction', async (_event, action) => {
    try {
      await backupCredentialsAction(action)
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível proteger as contas do backup.'
      }
    }
  })
  addHandler('downloadIntegrationsState', async () => ({
    ankerConnected: AnkerAccount.status(),
    torboxConfigured: await TorboxClient.configured()
  }))
  addHandler('downloadIntegrationsAction', async (_event, action) => {
    try {
      switch (action.type) {
        case 'connect-anker':
          await AnkerAccount.connect()
          break
        case 'disconnect-anker':
          await AnkerAccount.disconnect()
          break
        case 'save-torbox':
          await TorboxClient.save(action.apiKey)
          break
        case 'disconnect-torbox':
          await TorboxClient.disconnect()
          break
        case 'test-torbox':
          await (await TorboxClient.saved()).test()
          break
        default:
          throw new Error('Ação de integração inválida.')
      }
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível conectar a integração.'
      }
    }
  })
  addHandler('pluginsInstallBuiltinSource', async (_event, id) =>
    manager.installBuiltinSource(id)
  )
  addHandler('externalGamesState', async () =>
    ExternalGames.getInstance().snapshot()
  )
  addHandler('externalGamesLocalCandidates', async () =>
    ExternalGames.getInstance().localCandidates()
  )
  addHandler('externalGamesLink', async (_event, appName, game) =>
    manager.linkExternalGame(appName, game)
  )
  addHandler('externalGamesSearch', async (event, query, requestId, providerId) =>
    manager.searchExternalGames(
      query,
      requestId
        ? (progress) => {
            if (!event.sender.isDestroyed())
              event.sender.send(
                'external-games-search-progress',
                requestId,
                progress
              )
          }
        : undefined,
      providerId
    )
  )
  addHandler(
    'externalGamesGetCatalog',
    async (_event, providerId: string, options?: any) =>
      manager.getCatalog(providerId, options)
  )
  addHandler(
    'externalGamesVerifySourceAccess',
    async (_event, providerId: string) => verifySourceAccess(providerId)
  )
  addHandler('externalGamesGetHomeContent', async (_event, options) =>
    manager.getHomeContent(options)
  )
  addHandler(
    'externalGamesAddPage',
    async (_event, providerId, pageUrl, title, version) =>
      manager.addExternalPage(providerId, pageUrl, title, version)
  )
  addHandler('externalGamesInstall', async (_event, request) =>
    manager.installExternalGame(request)
  )
  addHandler('externalGamesQueueManual', async (_event, request) =>
    manager.queueManualExternalGame(request)
  )
  addHandler('externalGamesInstallLocal', async () => {
    try {
      if (!GlobalConfig.get().getSettings().enableLocalPackageInstall)
        return {
          success: false,
          error: 'Ative Instalar por arquivo local nas configurações.'
        }
      return await ExternalGames.getInstance().installLocalPackage()
    } catch (error) {
      return {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível abrir o pacote local.'
      }
    }
  })
  addHandler('externalGamesAction', async (_event, action) =>
    action.type === 'check-update'
      ? manager.checkExternalUpdate(action.installationId)
      : action.type === 'start-manual'
        ? manager.startManualExternalGame(action.jobId)
        : ExternalGames.getInstance().action(action)
  )
  addHandler(
    'externalGamesSetReleaseDate',
    async (_event, installationId, sourceDate) => {
      try {
        ExternalGames.getInstance().setInstalledReleaseDate(
          installationId,
          sourceDate
        )
        return { success: true }
      } catch (error) {
        return {
          success: false,
          error:
            error instanceof Error
              ? error.message
              : 'Não foi possível salvar a data da release.'
        }
      }
    }
  )
  addHandler(
    'externalGamesGetOrCreateInstallation',
    async (_event, appName: string, gameInfo?: any) =>
      ExternalGames.getInstance().getOrCreateInstallation(appName, gameInfo)
  )
  addHandler(
    'externalGamesSyncPiratasSaves',
    async (_event, options?: { autoBackup?: boolean }) =>
      ExternalGames.getInstance().syncPiratasSaves(options)
  )
  addHandler(
    'externalGamesDeleteGame',
    async (_event, appName: string, deleteFiles: boolean) =>
      ExternalGames.getInstance().deleteInstallationAndFiles(
        appName,
        deleteFiles
      )
  )
  addHandler(
    'externalGamesRemoveInstallation',
    async (_event, installationId: string) =>
      ExternalGames.getInstance().removeInstallation(installationId)
  )
  addHandler(
    'externalGamesCheckPiratasUpdates',
    async (
      _event,
      force?: boolean,
      options?: { scope?: string; appNames?: string[] }
    ) => manager.checkPiratasUpdates(Boolean(force), options)
  )

  addHandler('pluginsGetList', async () => {
    return manager.getPlugins()
  })

  addHandler(
    'pluginsToggle',
    async (event, pluginId: string, enabled: boolean) => {
      return await manager.togglePlugin(pluginId, enabled)
    }
  )

  addHandler('pluginsShare', async (_event, pluginId) =>
    manager.sharePlugin(pluginId)
  )
  addHandler('pluginsShareSourceEngine', async (_event, id) =>
    manager.shareSourceEngine(id)
  )

  addHandler('pluginsInstall', async (event, filePath?: string) => {
    return await manager.installPlugin(filePath)
  })

  addHandler(
    'pluginsInstallFromBuffer',
    async (event, fileName: string, bufferBase64: string) => {
      return await manager.installFromBuffer(fileName, bufferBase64)
    }
  )

  addHandler('pluginsUninstall', async (event, pluginId: string) => {
    return await manager.uninstallPlugin(pluginId)
  })

  addHandler('pluginsLoadUnpacked', async (event, dirPath?: string) => {
    return await manager.loadUnpacked(dirPath)
  })

  addHandler(
    'pluginsPack',
    async (event, sourceDir?: string, outputDir?: string) => {
      return await manager.packPlugin(sourceDir, outputDir)
    }
  )

  addHandler('pluginsSearchSources', async (event, query: string) => {
    return await manager.searchSources(query)
  })

  addHandler(
    'pluginsGetDownloadSources',
    async (event, providerId: string, gameId: string) => {
      return await manager.getDownloadSources(providerId, gameId)
    }
  )

  addHandler(
    'pluginsGetGameDetails',
    async (event, providerId: string, gameId: string) => {
      return await manager.getGameDetails(providerId, gameId)
    }
  )

  addHandler(
    'pluginsStartDownload',
    async (event, source, gameTitle: string, coverUrl?: string) => {
      return await manager.startDownload(source, gameTitle, coverUrl)
    }
  )

  addHandler('pluginsGetActiveCSS', async () => {
    return manager.getActiveCSS()
  })

  addHandler(
    'pluginsGetPortugueseDescription',
    async (_event, canonicalTitle: string, rawEnglishDesc?: string) => {
      return await resolvePortugueseDescription(canonicalTitle, rawEnglishDesc)
    }
  )

  addHandler(
    'pluginsGetGameTrailer',
    async (_event, canonicalTitle: string) => {
      return await resolveYouTubeTrailerId(canonicalTitle)
    }
  )

  addHandler('pluginsGetGameSuggestions', async (_event, query: string) => {
    return await manager.getGameSuggestions(query)
  })

  // ==========================================
  // GHOST CINEMA & STREMIO ADDONS IPC HANDLERS
  // ==========================================
  addHandler('cinemaIsActive', async () => manager.isCinemaPluginActive())

  addHandler('cinemaGetState', async () => {
    const provider = manager.getMediaProvider()
    if (!provider) {
      return {
        isPluginActive: false,
        folders: [],
        movies: [],
        addons: [],
        playbackHistory: {}
      }
    }
    await MediaStreamServer.getInstance()
      .start()
      .catch(() => {})
    return await provider.getState()
  })

  addHandler('cinemaPickFolder', async () => {
    return await manager.cinemaPickFolder()
  })

  addHandler('cinemaAddFolder', async (_event, folderPath: string) => {
    const provider = manager.getMediaProvider()
    if (!provider)
      throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
    return await provider.addFolder(folderPath)
  })

  addHandler('cinemaRemoveFolder', async (_event, folderPath: string) => {
    const provider = manager.getMediaProvider()
    if (!provider)
      throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
    return await provider.removeFolder(folderPath)
  })

  addHandler(
    'cinemaScanFolders',
    async (
      _event,
      folders?: string[],
      options?: { skipMetadata?: boolean; fullScan?: boolean }
    ) => {
      const provider = manager.getMediaProvider()
      if (!provider)
        throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
      return await provider.scanFolders(folders, options)
    }
  )

  addHandler('cinemaRevalidatePaths', async (_event, folders?: string[]) => {
    const provider = manager.getMediaProvider()
    if (!provider)
      throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
    if (typeof (provider as any).revalidatePaths === 'function') {
      return await (provider as any).revalidatePaths(folders)
    }
    return await provider.scanFolders(folders, { skipMetadata: true })
  })

  addHandler(
    'cinemaRevalidateWithStremio',
    async (_event, movieId?: string) => {
      const provider = manager.getMediaProvider()
      if (!provider)
        throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
      if (typeof (provider as any).revalidateWithStremio !== 'function') {
        throw new Error(
          'Atualize o plugin Alazterflix para revalidar com o Stremio.'
        )
      }
      return await (provider as any).revalidateWithStremio(movieId)
    }
  )

  addHandler(
    'cinemaSaveProgress',
    async (
      _event,
      movieId: string,
      progressSeconds: number,
      durationSeconds: number
    ) => {
      const provider = manager.getMediaProvider()
      if (!provider) return
      await provider.saveProgress(movieId, progressSeconds, durationSeconds)
    }
  )

  addHandler('cinemaClearContinueWatching', async () => {
    const provider = manager.getMediaProvider()
    if (!provider?.clearContinueWatching)
      throw new Error(
        'Atualize o plugin Alazterflix para limpar a lista de continuação.'
      )
    return await provider.clearContinueWatching()
  })

  addHandler('cinemaGetStreamUrl', async (_event, filePath: string) => {
    const provider = manager.getMediaProvider()
    if (!provider)
      throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
    const { MediaStreamServer } = await import('./mediaStreamServer')
    return await MediaStreamServer.getInstance().getStreamUrl(filePath)
  })

  addHandler(
    'cinemaGetTranscodeStreamUrl',
    async (_event, filePath: string, audioIndex = 0, startTime = 0) => {
      const provider = manager.getMediaProvider()
      if (!provider)
        throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
      const { MediaStreamServer } = await import('./mediaStreamServer')
      return await MediaStreamServer.getInstance().getTranscodeStreamUrl(
        filePath,
        audioIndex,
        startTime
      )
    }
  )

  addHandler('cinemaProbeMedia', async (_event, filePath: string) => {
    const { MediaStreamServer } = await import('./mediaStreamServer')
    return await MediaStreamServer.getInstance().probeMedia(filePath)
  })

  addHandler(
    'cinemaGetSubtitles',
    async (
      _event,
      filePath: string,
      imdbId?: string,
      season?: number,
      episode?: number
    ) => {
      const { MediaStreamServer } = await import('./mediaStreamServer')
      const server = MediaStreamServer.getInstance()

      // 1. Legendas locais da pasta do vídeo
      const local = await server.getLocalSubtitles(filePath)

      // 2. Legendas remotas oficiais Stremio OpenSubtitles v3
      const remote: Array<{
        id: string
        name: string
        lang: string
        streamUrl: string
        format?: string
      }> = []

      if (imdbId) {
        try {
          const subQuery =
            season !== undefined && episode !== undefined
              ? `https://opensubtitles-v3.strem.io/subtitles/series/${encodeURIComponent(imdbId)}:${season}:${episode}.json`
              : `https://opensubtitles-v3.strem.io/subtitles/movie/${encodeURIComponent(imdbId)}.json`

          const res = await fetch(subQuery, {
            signal: AbortSignal.timeout(6000)
          })
          if (res.ok) {
            const data: any = await res.json()
            if (data && Array.isArray(data.subtitles)) {
              for (const s of data.subtitles) {
                let langLabel = s.lang || 'Desconhecido'
                if (s.lang === 'pob' || s.lang === 'pt-br')
                  langLabel = 'Português (Brasil)'
                else if (s.lang === 'por' || s.lang === 'pt')
                  langLabel = 'Português'
                else if (s.lang === 'eng') langLabel = 'Inglês'
                else if (s.lang === 'spa') langLabel = 'Espanhol'
                else if (s.lang === 'fre' || s.lang === 'fra')
                  langLabel = 'Francês'
                else if (s.lang === 'ger' || s.lang === 'deu')
                  langLabel = 'Alemão'
                else if (s.lang === 'ita') langLabel = 'Italiano'
                else if (s.lang === 'jpn') langLabel = 'Japonês'

                const streamUrl = await server.getSubtitleUrl(s.url, true)
                remote.push({
                  id: String(s.id),
                  name:
                    s.movieReleaseName ||
                    s.subtitleFileName ||
                    `Legenda ${langLabel}`,
                  lang: langLabel,
                  streamUrl,
                  format: s.releaseFormat
                })
              }
            }
          }
        } catch {}
      }

      return { local, remote }
    }
  )

  addHandler('cinemaStremioGetAddons', async () => {
    const provider = manager.getMediaProvider()
    if (!provider) return []
    return await provider.stremioGetAddons()
  })

  addHandler('cinemaStremioAddAddon', async (_event, manifestUrl: string) => {
    const provider = manager.getMediaProvider()
    if (!provider)
      throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
    return await provider.stremioAddAddon(manifestUrl)
  })

  addHandler('cinemaStremioRemoveAddon', async (_event, addonId: string) => {
    const provider = manager.getMediaProvider()
    if (!provider)
      throw new Error('Plugin Ghost Cinema & Filmes não está ativo.')
    return await provider.stremioRemoveAddon(addonId)
  })

  addHandler('cinemaOpenAddonsFolder', async () => {
    const dir = join(
      app.getPath('userData'),
      'plugins',
      'com.ghost.alazterflix',
      'addons'
    )
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true })
    }
    await shell.openPath(dir)
    return { success: true, path: dir }
  })

  addHandler(
    'cinemaStremioGetCatalog',
    async (
      _event,
      addonId: string,
      type: string,
      catalogId: string,
      skip?: number,
      search?: string,
      extra?: Record<string, string>
    ) => {
      const provider = manager.getMediaProvider()
      if (!provider) return { metas: [] }
      return await provider.stremioGetCatalog(
        addonId,
        type,
        catalogId,
        skip,
        search,
        extra
      )
    }
  )

  addHandler(
    'cinemaStremioGetMeta',
    async (_event, addonId: string, type: string, id: string) => {
      const provider = manager.getMediaProvider()
      if (!provider) return null
      return await provider.stremioGetMeta(addonId, type, id)
    }
  )

  addHandler(
    'cinemaStremioGetStreams',
    async (_event, type: string, id: string) => {
      const provider = manager.getMediaProvider()
      if (!provider) return []
      const [stremioStreams, nuvioStreams] = await Promise.all([
        provider.stremioGetStreams(type, id).catch(() => []),
        (async () => {
          try {
            const addons = await provider.stremioGetAddons()
            const hasNuvio = addons.some(
              (a) =>
                a.isEnabled !== false && a.pluginFormat === 'nuvio-scrapers'
            )
            if (!hasNuvio) return []
            const { getNuvioScraperService } =
              await import('./nuvioScraperService')
            return await getNuvioScraperService().getStreamsFromAddons(
              addons,
              type,
              id
            )
          } catch {
            return []
          }
        })()
      ])
      return [
        ...(Array.isArray(stremioStreams) ? stremioStreams : []),
        ...nuvioStreams
      ]
    }
  )

  const getStremioService = async () => {
    const { getStremioLibraryService } = await import('./stremioLibraryService')
    return getStremioLibraryService(
      async () => {
        const provider = manager.getMediaProvider()
        if (!provider) return []
        return await provider.stremioGetAddons()
      },
      async (manifestUrl: string) => {
        const provider = manager.getMediaProvider()
        if (!provider) return { success: false }
        return await provider.stremioAddAddon(manifestUrl)
      }
    )
  }

  addHandler('cinemaStremioGetLibrary', async () => {
    const svc = await getStremioService()
    return svc.getLibrary()
  })

  addHandler('cinemaStremioUpsertLibraryItem', async (_event, item) => {
    const svc = await getStremioService()
    return svc.upsertLibraryItem(item)
  })

  addHandler('cinemaStremioRemoveLibraryItem', async (_event, id: string) => {
    const svc = await getStremioService()
    return svc.removeLibraryItem(id)
  })

  addHandler(
    'cinemaStremioToggleWatched',
    async (_event, id: string, isWatched: boolean, videoId?: string) => {
      const svc = await getStremioService()
      return svc.toggleWatched(id, isWatched, videoId)
    }
  )

  addHandler('cinemaStremioSaveProgress', async (_event, payload) => {
    const svc = await getStremioService()
    return svc.saveProgress(payload)
  })

  addHandler(
    'cinemaStremioGetCalendar',
    async (_event, forceRefresh?: boolean) => {
      const svc = await getStremioService()
      return await svc.getCalendar(Boolean(forceRefresh))
    }
  )

  addHandler('cinemaStremioGetAccountStatus', async () => {
    const svc = await getStremioService()
    return svc.getAccountStatus()
  })

  addHandler(
    'cinemaStremioLoginAndSync',
    async (_event, email: string, password: string, importAddons?: boolean) => {
      const svc = await getStremioService()
      return await svc.loginAndSync(email, password, Boolean(importAddons))
    }
  )

  addHandler('cinemaStremioSyncAccount', async () => {
    const svc = await getStremioService()
    return await svc.syncAccount()
  })

  addHandler('cinemaStremioLogoutAccount', async () => {
    const svc = await getStremioService()
    return svc.logoutAccount()
  })

  addHandler('cinemaGetDownloadDirectories', async () => {
    const { getCinemaDownloadDirectories } = await import('./cinemaDownloader')
    return getCinemaDownloadDirectories()
  })

  addHandler('cinemaSetDownloadDirectories', async (_event, dirs) => {
    const { setCinemaDownloadDirectories } = await import('./cinemaDownloader')
    return setCinemaDownloadDirectories(dirs)
  })

  addHandler('cinemaGetActiveDownloads', async () => {
    const { getActiveCinemaDownloads } = await import('./cinemaDownloader')
    return getActiveCinemaDownloads()
  })

  addHandler('cinemaCancelDownload', async (_event, id: string) => {
    const { cancelCinemaDownload } = await import('./cinemaDownloader')
    return cancelCinemaDownload(id)
  })

  addHandler('cinemaFindLocalMedia', async (_event, payload) => {
    const { findLocalMediaFile } = await import('./cinemaDownloader')
    const { existsSync } = await import('fs')
    const {
      buildLocalMediaIndex,
      matchStremioItemToLocal,
      findLocalFilesForEpisode
    } = await import('common/stremioLocalMedia')
    let extraDirs: string[] = []
    try {
      const provider = manager.getMediaProvider()
      if (provider) {
        const state = await provider.getState().catch(() => null)
        if (state) {
          if (Array.isArray(state.folders)) {
            extraDirs = state.folders
          }
          const movies = Array.isArray(state.movies) ? state.movies : []
          const index = buildLocalMediaIndex(movies)
          const matched = matchStremioItemToLocal(index, {
            name: payload?.title,
            year: payload?.year,
            type: payload?.type
          })
          if (matched) {
            const candidates =
              payload.season !== undefined && payload.episode !== undefined
                ? findLocalFilesForEpisode(
                    matched.movies,
                    Number(payload.season),
                    Number(payload.episode)
                  )
                : matched.movies
            const existing = candidates.find(
              (m) => m.filePath && existsSync(m.filePath)
            )
            if (existing) {
              return {
                exists: true,
                filePath: existing.filePath,
                fileName: existing.fileName,
                fileSize: String(existing.fileSize || ''),
                fileSizeBytes: existing.fileSizeBytes,
                resolution: existing.resolution
              }
            }
          }
        }
      }
    } catch {}
    return findLocalMediaFile({ ...payload, extraDirs })
  })

  addHandler('cinemaSaveStremioMedia', async (_event, payload) => {
    const { saveStremioMediaToLibrary, getCinemaDownloadDirectories } =
      await import('./cinemaDownloader')
    const res = await saveStremioMediaToLibrary(payload)
    try {
      const dirs = getCinemaDownloadDirectories()
      const targetDir =
        payload.targetDir ||
        (payload.type === 'anime'
          ? dirs.animesDir || dirs.seriesDir || dirs.moviesDir
          : payload.type === 'series'
            ? dirs.seriesDir || dirs.moviesDir
            : dirs.moviesDir)
      const provider = manager.getMediaProvider()
      if (provider && targetDir) {
        await provider.addFolder(targetDir).catch(() => {})
        provider.scanFolders([targetDir]).catch(() => {})
      }
    } catch {}
    return res
  })

  addHandler('cinemaEnsureStremioServer', async () => {
    const { ensureStremioServer } = await import('./stremioServerManager')
    return await ensureStremioServer()
  })

  // Liga o servidor de torrent só quando alguém clica para assistir. Um
  // Stremio já aberto continua sendo usado; sem ele, entra o motor do plugin
  // Nuvio; se esse falhar, tenta abrir o Stremio instalado.
  const torrentSenders = new WeakSet<Electron.WebContents>()
  addHandler('cinemaStartTorrentStream', async (event, request) => {
    const { isStremioServerRunning, ensureStremioServer, STREMIO_STREAMING_URL } =
      await import('./stremioServerManager')
    const stremioUrl = `${STREMIO_STREAMING_URL}/${request.infoHash}/${request.fileIdx ?? 0}`
    if (await isStremioServerRunning()) return { url: stremioUrl }

    const {
      startTorrentStream,
      stopTorrentStream,
      TorrentStreamCancelled,
      NUVIO_PLUGIN_ID
    } = await import('./nuvioTorrentEngine')
    let error =
      'Ative o plugin Nuvio Media Player & Addon em Plugins para assistir a este vídeo.'
    if (
      manager
        .getPlugins()
        .some((plugin) => plugin.id === NUVIO_PLUGIN_ID && plugin.isEnabled)
    ) {
      if (!torrentSenders.has(event.sender)) {
        // Tela recarregada ou fechada: ninguém mais assiste.
        torrentSenders.add(event.sender)
        event.sender.on('did-navigate', () => void stopTorrentStream())
        event.sender.once('destroyed', () => void stopTorrentStream())
      }
      try {
        return { url: await startTorrentStream(request) }
      } catch (cause) {
        if (cause instanceof TorrentStreamCancelled) return { cancelled: true }
        error = cause instanceof Error ? cause.message : String(cause)
      }
    }
    const stremio = await ensureStremioServer()
    return stremio.online ? { url: stremioUrl } : { error }
  })

  addHandler('cinemaStopTorrentStream', async (_event, url) => {
    const { stopTorrentStream } = await import('./nuvioTorrentEngine')
    await stopTorrentStream(url)
  })

  addHandler('cinemaUpdateMovie', async (_event, movie, options) => {
    const provider = manager.getMediaProvider()
    if (!provider) throw new Error('Plugin Alazterflix não está ativo.')
    if (typeof provider.updateMovie === 'function') {
      return await provider.updateMovie(movie, options)
    }
    throw new Error('Atualize o plugin Alazterflix para editar a biblioteca.')
  })

  addHandler(
    'cinemaUpdateMediaPreferences',
    async (_event, movieIds, preferences) => {
      const provider = manager.getMediaProvider()
      if (!provider) throw new Error('Plugin Alazterflix não está ativo.')
      if (typeof provider.updateMediaPreferences !== 'function')
        throw new Error(
          'Atualize o plugin Alazterflix para salvar notas e assistidos.'
        )
      return await provider.updateMediaPreferences(movieIds, preferences)
    }
  )

  addHandler('cinemaPickCoverImage', async () => {
    return await manager.cinemaPickCoverImage()
  })

  addHandler('cinemaResolveImdbImage', async (_event, url: string) => {
    return await resolveImdbCoverImage(url)
  })

  addHandler('cinemaEnrichMovie', async (_event, movieId: string) => {
    const provider = manager.getMediaProvider()
    if (!provider) return null
    if (typeof provider.enrichMovie === 'function') {
      return await provider.enrichMovie(movieId)
    }
    return null
  })

  addHandler('cinemaAutoCatalog', async () => {
    const provider = manager.getMediaProvider()
    if (!provider) return []
    if (typeof (provider as any).fullScan === 'function') {
      return await (provider as any).fullScan()
    }
    if (typeof provider.scanFolders === 'function') {
      return await provider.scanFolders(undefined, { fullScan: true })
    }
    if (typeof provider.autoCatalog === 'function') {
      return await provider.autoCatalog()
    }
    return await provider.getMovies()
  })

  const requireMediaProvider = () => {
    const provider = manager.getMediaProvider()
    if (!provider) throw new Error('O plugin Alazterflix não está ativo.')
    return provider
  }
  addHandler('cinemaSearchMetadata', async (_event, query, type) => {
    const provider = requireMediaProvider()
    if (!provider.searchMetadata)
      throw new Error('Atualize o plugin para buscar capas.')
    return provider.searchMetadata(query, type)
  })
  addHandler('cinemaMetadataDetails', async (_event, candidate) => {
    const provider = requireMediaProvider()
    if (!provider.metadataDetails)
      throw new Error('Atualize o plugin para identificar obras.')
    return provider.metadataDetails(candidate)
  })
  addHandler('cinemaRefreshMetadata', async (_event, mode) => {
    if (!['missing', 'all', 'portuguese'].includes(mode))
      throw new Error('Modo de atualização inválido.')
    const provider = requireMediaProvider()
    if (!provider.refreshMetadata)
      throw new Error('Atualize o plugin para atualizar capas.')
    return provider.refreshMetadata(mode)
  })
  addHandler('cinemaGetMetadataStatus', async () => {
    const provider = requireMediaProvider()
    if (!provider.getMetadataStatus)
      throw new Error('Atualize o plugin para acompanhar a atualização.')
    return provider.getMetadataStatus()
  })
  addHandler('cinemaCancelMetadataRefresh', async () => {
    const provider = requireMediaProvider()
    if (!provider.cancelMetadataRefresh)
      throw new Error('Atualize o plugin para interromper a atualização.')
    return provider.cancelMetadataRefresh()
  })
  addHandler('cinemaUpdateMetadataSettings', async (_event, settings) => {
    const provider = requireMediaProvider()
    if (!provider.updateMetadataSettings)
      throw new Error('Atualize o plugin para configurar as capas.')
    return provider.updateMetadataSettings(settings)
  })

  // TV ao Vivo, Listas M3U & M3U8 (IPTV Seguro)
  addHandler('cinemaTvPickM3uFile', async () => {
    return await manager.cinemaPickM3uFile()
  })

  addHandler('cinemaTvReadM3uFile', async (_event, filePath: string) => {
    return await manager.cinemaTvReadM3uFile(filePath)
  })

  addHandler('cinemaTvFetchM3u', async (_event, url: string) => {
    return await manager.cinemaTvFetchM3u(url)
  })

  addHandler('cinemaTvGetPlaylists', async () => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvGetPlaylists !== 'function') return []
    return await provider.tvGetPlaylists()
  })

  addHandler('cinemaTvSavePlaylists', async (_event, playlists) => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvSavePlaylists !== 'function')
      return false
    return await provider.tvSavePlaylists(playlists)
  })

  addHandler('cinemaTvGetChannels', async () => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvGetChannels !== 'function') return []
    return await provider.tvGetChannels()
  })

  addHandler('cinemaTvSaveChannels', async (_event, channels) => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvSaveChannels !== 'function') return false
    return await provider.tvSaveChannels(channels)
  })

  // EPG (Guia de Programação XMLTV para IPTV)
  addHandler('cinemaTvPickEpgFile', async () => {
    return await manager.cinemaPickEpgFile()
  })

  addHandler('cinemaTvReadEpgFile', async (_event, filePath: string) => {
    return await manager.cinemaTvReadEpgFile(filePath)
  })

  addHandler('cinemaTvFetchEpg', async (_event, url: string) => {
    return await manager.cinemaTvFetchEpg(url)
  })

  addHandler('cinemaTvGetEpgSources', async () => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvGetEpgSources !== 'function') return []
    return await provider.tvGetEpgSources()
  })

  addHandler('cinemaTvSaveEpgSources', async (_event, sources) => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvSaveEpgSources !== 'function')
      return false
    return await provider.tvSaveEpgSources(sources)
  })

  addHandler('cinemaTvGetEpgData', async () => {
    return await manager.cinemaTvGetEpgData()
  })

  addHandler('cinemaTvSaveEpgData', async (_event, data) => {
    return await manager.cinemaTvSaveEpgData(data)
  })

  addHandler('cinemaTvGetEpgAssignments', async () => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvGetEpgAssignments !== 'function')
      return {}
    return await provider.tvGetEpgAssignments()
  })

  addHandler(
    'cinemaSetStreamHeaders',
    async (_event, url: string, headers: Record<string, string>) => {
      if (!url || !headers) return false
      const { StreamHeaderStore } = await import('../streamHeaders')
      StreamHeaderStore.getInstance().setStreamHeaders(url, headers)
      return true
    }
  )

  addHandler('cinemaTvSaveEpgAssignments', async (_event, assignments) => {
    const provider = manager.getMediaProvider()
    if (!provider || typeof provider.tvSaveEpgAssignments !== 'function')
      return false
    return await provider.tvSaveEpgAssignments(assignments)
  })
}
