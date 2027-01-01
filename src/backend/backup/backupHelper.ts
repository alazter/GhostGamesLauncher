import { configStore, tsStore } from '../constants/key_value_stores'
import { libraryStore } from '../storeManagers/sideload/electronStores'
import { libraryStore as steamLibraryStore } from '../storeManagers/steam/electronStores'
import { gameOverridesStore } from '../game_overrides/electronStores'
import { getBlacklist } from '../storeManagers/sideload/scanner'
import { userDataPath } from '../constants/paths'
import { logWarning, LogPrefix } from '../logger'
import { withoutTmdbToken } from '../security/tmdbToken'
import { join } from 'path'
import { existsSync, readFileSync, readdirSync, lstatSync } from 'graceful-fs'
import { collectLatestSnapshots, savesDirectory } from './saveArchive'
import { collectFilePacks } from './filePacks'
import { getReleaseArchive } from '../releases/archive'
import { preferencesBackupStore } from './preferencesBackup'
import {
  collectGhostIptvBackupData,
  GhostIptvBackupData
} from './ghostIptvBackup'
import { getGhostIptvAddonsFallbackPaths } from '../plugins/ghostIptvServer'

export async function getBackupPayload(): Promise<any> {
  // A cópia das preferências vai em localStorageData. Dentro das configurações
  // ela só aparece se ainda não pôde ser movida (ver preferencesBackup.ts).
  const { localStorageBackup: legacyPreferences, ...settings } =
    (configStore.get_nodefault('settings') || {}) as any

  let coversBackup = null
  try {
    const backupPath = join(userDataPath, 'store', 'covers-backup.json')
    if (existsSync(backupPath)) {
      coversBackup = JSON.parse(
        readFileSync(backupPath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
  } catch {}

  let externalGamesBackup: any = null
  try {
    const { ExternalGames } = await import('../plugins/externalGames')
    const externalGamesInstance = ExternalGames.getInstance()
    await externalGamesInstance.ensureMissingSavesBackedUp()
    const externalState = externalGamesInstance.snapshot()

    // Os arquivos dos saves não entram no JSON: vão inteiros no .zip, sem
    // limite de tamanho (ver saveArchive.ts). Aqui fica só a lista.
    externalGamesBackup = {
      state: externalState,
      savesFormat: 'zip',
      saves: collectLatestSnapshots(savesDirectory(userDataPath), externalState)
    }
  } catch {
    // Ignora se módulo de plugins não estiver disponível
  }

  // Dados de Plugins (Alazterflix playback_history, filmes assistidos, catálogo, addons Stremio e IPTV)
  const pluginsData: Record<string, any> = {}
  try {
    const pluginsDataDir = join(userDataPath, 'plugins_data')
    if (existsSync(pluginsDataDir)) {
      const files = readdirSync(pluginsDataDir)
      for (const file of files) {
        if (!file.endsWith('.json')) continue
        const fullPath = join(pluginsDataDir, file)
        try {
          const stat = lstatSync(fullPath)
          if (stat.isFile() && stat.size <= 25 * 1024 * 1024) {
            const raw = readFileSync(fullPath, 'utf8')
              .replace(/^\uFEFF/, '')
              .trim()
            if (raw) {
              const id = file.slice(0, -5)
              pluginsData[id] = withoutTmdbToken(id, JSON.parse(raw))
            }
          }
        } catch {}
      }
    }
  } catch {}

  // Fontes & Listas Cadastradas do Ghost IPTV (dentro do Alazterflix):
  // Regra condicional automática: só inclui no backup se TANTO o plugin Alazterflix QUANTO o addon Ghost IPTV
  // estiverem instalados E houver pelo menos 1 fonte/lista cadastrada pelo usuário; caso contrário, ignora.
  let ghostIptvSources: GhostIptvBackupData | undefined
  try {
    ghostIptvSources = collectGhostIptvBackupData({
      userDataPath,
      extraAddonsCandidatePaths: getGhostIptvAddonsFallbackPaths(),
      pluginsData
    })
  } catch {}

  let pluginsState: any = null
  try {
    const statePath = join(userDataPath, 'plugins_state.json')
    if (existsSync(statePath)) {
      pluginsState = JSON.parse(
        readFileSync(statePath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
  } catch {}

  let sourceEnginesState: any = null
  try {
    const enginesStatePath = join(userDataPath, 'source-engines', 'state.json')
    if (existsSync(enginesStatePath)) {
      sourceEnginesState = JSON.parse(
        readFileSync(enginesStatePath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
  } catch {}

  let sourceSettings: any = null
  try {
    const sourceSettingsPath = join(userDataPath, 'source-settings.json')
    if (existsSync(sourceSettingsPath)) {
      sourceSettings = JSON.parse(
        readFileSync(sourceSettingsPath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
  } catch {}

  // Dados da Biblioteca Stremio (Filmes/Séries Salvos, Assistidos, Progresso, Contagem de Visualizações e Calendário)
  const stremioData: {
    library?: any
    calendarCache?: any
    account?: any
    cinemaDownloadDirectories?: any
  } = {}
  try {
    const stremioDir = join(userDataPath, 'stremio_data')
    const libPath = join(stremioDir, 'stremio_library.json')
    if (existsSync(libPath)) {
      stremioData.library = JSON.parse(
        readFileSync(libPath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
    const calPath = join(stremioDir, 'stremio_calendar_cache.json')
    if (existsSync(calPath)) {
      stremioData.calendarCache = JSON.parse(
        readFileSync(calPath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
    const accPath = join(stremioDir, 'stremio_account.json')
    if (existsSync(accPath)) {
      stremioData.account = JSON.parse(
        readFileSync(accPath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
    const dlDirsPath = join(userDataPath, 'cinema_download_directories.json')
    if (existsSync(dlDirsPath)) {
      stremioData.cinemaDownloadDirectories = JSON.parse(
        readFileSync(dlDirsPath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
      )
    }
  } catch {}

  // Se Alazterflix + Ghost IPTV não estiverem instalados ou não houver fontes/listas,
  // remove chaves de listas IPTV do snapshot de localStorage para ignorar completamente.
  const rawLocalStorageData: Record<string, string> = {
    ...(preferencesBackupStore.read() ?? legacyPreferences ?? {})
  }
  if (!ghostIptvSources) {
    delete rawLocalStorageData.ghost_alazterflix_tv_playlists
    delete rawLocalStorageData.ghost_alazterflix_tv_epg_sources
    delete rawLocalStorageData.ghost_alazterflix_tv_favorites
    delete rawLocalStorageData.ghost_alazterflix_tv_epg_assignments
  }

  // Contas (TorBox, AnkerGames): só entram criptografadas com a senha do backup.
  let protectedCredentials: unknown
  try {
    const { collectProtectedCredentials } = await import('./credentialBackup')
    protectedCredentials = await collectProtectedCredentials()
  } catch (error) {
    logWarning(['Contas não entraram neste backup:', error], LogPrefix.Backend)
  }

  // Exclude sensitive or temporary keys if any, though settings is generally fine
  const payload: Record<string, any> = {
    version: '0.0.9-alpha',
    exportedAt: new Date().toISOString(),
    settings,
    windowProps: configStore.get_nodefault('window-props') || {},
    zoomPercent: configStore.get('zoomPercent', 100),
    theme: configStore.get('theme', 'midnightMirage'),
    hiddenGames: configStore.get('games.hidden', []),
    favouriteGames: configStore.get('games.favourites', []),
    customCategories: configStore.get('games.customCategories', {}),
    recentGames: configStore.get('games.recent', []),
    sideloadedGames: libraryStore.get('games', []),
    steamGames: steamLibraryStore.get('games', []),
    gameOverrides: gameOverridesStore.get('overrides', {}),
    coversBackup,
    blacklist: await getBlacklist(),
    playtimes: tsStore.raw_store || {},
    // Cópia das preferências da interface (localStorage)
    localStorageData: rawLocalStorageData,
    releaseArchive: await (await getReleaseArchive()).export(),
    externalGames: externalGamesBackup,
    pluginsData,
    pluginsState,
    sourceEnginesState,
    sourceSettings,
    stremioData,
    // Capas, configurações por jogo, recomps, endereços das fontes e plugins:
    // a lista vai aqui, os arquivos vão no .zip (ver filePacks.ts).
    filePacks: collectFilePacks()
  }

  if (protectedCredentials) payload.protectedCredentials = protectedCredentials

  if (ghostIptvSources) {
    payload.ghostIptvSources = ghostIptvSources
    payload.ghostIptvAddons = ghostIptvSources.addons
  }

  return payload
}
