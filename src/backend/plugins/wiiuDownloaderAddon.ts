import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { userDataPath } from 'backend/constants/paths'
import type {
  WiiuDownloaderAddonAction,
  WiiuDownloaderAddonState
} from 'common/types/wiiuDownloaderAddon'
import type { PluginManifest } from 'common/types/plugins'
import { NetworkGuard } from './networkGuard'
import {
  WIIU_DOWNLOADER_REPO_URL,
  WIIU_DOWNLOADER_SOURCE_ID,
  loadWiiuTitleDatabase
} from './wiiuDownloaderApi'
import { PluginManager } from './pluginManager'

export const WIIU_GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/Xpl0itU/WiiUDownloader/releases/latest'

const wiiuProbeManifest: PluginManifest = {
  id: WIIU_DOWNLOADER_SOURCE_ID,
  name: 'WiiUDownloader',
  version: '1.2.0',
  description: 'WiiUDownloader GitHub release monitor',
  author: 'Ghost Community',
  type: 'game-source',
  permissions: ['network', 'game-sources'],
  allowedDomains: ['api.github.com', 'github.com'],
  homepage: WIIU_DOWNLOADER_REPO_URL
}

function stateFilePath(): string {
  return join(userDataPath, 'wiiudownloader-addon-state.json')
}

function defaultState(): WiiuDownloaderAddonState {
  return {
    enabled: true,
    automatic: true,
    totalTitles: 0,
    gamesCount: 0,
    updatesCount: 0,
    dlcCount: 0,
    demosCount: 0,
    updateAvailable: false,
    message:
      'Pronto para verificar atualizações no GitHub oficial Xpl0itU/WiiUDownloader.'
  }
}

function loadSavedState(): WiiuDownloaderAddonState {
  const base = defaultState()
  try {
    const file = stateFilePath()
    if (existsSync(file)) {
      const parsed = JSON.parse(
        readFileSync(file, 'utf8')
      ) as Partial<WiiuDownloaderAddonState>
      return { ...base, ...parsed, busy: false }
    }
  } catch {
    // fallback default
  }
  return base
}

function saveState(next: WiiuDownloaderAddonState): void {
  try {
    const file = stateFilePath()
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ ...next, busy: false }, null, 2), 'utf8')
    renameSync(tmp, file)
  } catch {
    // best-effort persistence
  }
}

function syncEnabledFromPluginManager(
  state: WiiuDownloaderAddonState
): WiiuDownloaderAddonState {
  try {
    const plugin = PluginManager.getInstance()
      .getPlugins()
      .find((item) => item.id === WIIU_DOWNLOADER_SOURCE_ID)
    if (plugin) {
      return { ...state, enabled: Boolean(plugin.isEnabled) }
    }
  } catch {
    // Em testes unitários sem PluginManager inicializado
  }
  return state
}

export function compareReleaseTags(a?: string, b?: string): number {
  const normalize = (v?: string) =>
    (v || '')
      .trim()
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0)
  const pa = normalize(a)
  const pb = normalize(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

let inFlightCheck: Promise<WiiuDownloaderAddonState> | undefined

export function getWiiuDownloaderAddonState(): WiiuDownloaderAddonState {
  return syncEnabledFromPluginManager(loadSavedState())
}

async function fetchCatalogCounts(signal: AbortSignal): Promise<{
  totalTitles: number
  gamesCount: number
  updatesCount: number
  dlcCount: number
  demosCount: number
} | null> {
  try {
    const entries = await loadWiiuTitleDatabase(signal)
    if (!entries.length) return null
    let gamesCount = 0
    let updatesCount = 0
    let dlcCount = 0
    let demosCount = 0
    for (const e of entries) {
      if (!e.cdnAvailable) continue
      if (e.category === 'game') gamesCount++
      else if (e.category === 'update') updatesCount++
      else if (e.category === 'dlc') dlcCount++
      else if (e.category === 'demo') demosCount++
    }
    return {
      totalTitles: gamesCount + updatesCount + dlcCount + demosCount,
      gamesCount,
      updatesCount,
      dlcCount,
      demosCount
    }
  } catch {
    return null
  }
}

export async function checkWiiuDownloaderUpdates(options?: {
  forceSync?: boolean
}): Promise<WiiuDownloaderAddonState> {
  if (inFlightCheck && !options?.forceSync) return inFlightCheck

  const run = async (): Promise<WiiuDownloaderAddonState> => {
    const current = getWiiuDownloaderAddonState()
    const signal = AbortSignal.timeout(15000)

    try {
      const releaseRes = await NetworkGuard.fetchResponse(
        WIIU_GITHUB_LATEST_RELEASE_API,
        wiiuProbeManifest,
        signal,
        {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'GhostLauncher'
        }
      )
      if (!releaseRes.ok) {
        throw new Error(`GitHub retornou HTTP ${releaseRes.status}.`)
      }
      const release = (await releaseRes.json()) as {
        tag_name?: string
        published_at?: string
        html_url?: string
      }
      const latestTag = (release?.tag_name || '').trim()
      if (!latestTag) {
        throw new Error(
          'Não foi possível identificar a versão mais recente do WiiUDownloader no GitHub.'
        )
      }

      const counts = await fetchCatalogCounts(signal)
      const now = new Date().toISOString()
      const hadInstalled = Boolean(current.installed)
      const isNewer =
        hadInstalled && compareReleaseTags(latestTag, current.installed) > 0

      const baseCounts = counts
        ? { ...counts, catalogSyncedAt: now }
        : {
            totalTitles: current.totalTitles,
            gamesCount: current.gamesCount,
            updatesCount: current.updatesCount,
            dlcCount: current.dlcCount,
            demosCount: current.demosCount,
            catalogSyncedAt: current.catalogSyncedAt
          }

      let next: WiiuDownloaderAddonState
      if (!hadInstalled || options?.forceSync) {
        next = {
          ...current,
          ...baseCounts,
          previous:
            hadInstalled && current.installed !== latestTag
              ? current.installed
              : current.previous,
          installed: latestTag,
          latest: latestTag,
          publishedAt: release.published_at || current.publishedAt,
          releaseUrl: release.html_url || WIIU_DOWNLOADER_REPO_URL,
          checkedAt: now,
          updateAvailable: false,
          error: undefined,
          message:
            options?.forceSync && isNewer
              ? `WiiUDownloader atualizado para ${latestTag}.`
              : `O addon WiiUDownloader está sincronizado com a versão mais recente (${latestTag}).`
        }
      } else if (isNewer) {
        if (current.automatic) {
          next = {
            ...current,
            ...baseCounts,
            previous: current.installed,
            installed: latestTag,
            latest: latestTag,
            publishedAt: release.published_at || current.publishedAt,
            releaseUrl: release.html_url || WIIU_DOWNLOADER_REPO_URL,
            checkedAt: now,
            updateAvailable: false,
            error: undefined,
            message: `WiiUDownloader sincronizado automaticamente para ${latestTag}.`
          }
        } else {
          next = {
            ...current,
            ...baseCounts,
            latest: latestTag,
            publishedAt: release.published_at || current.publishedAt,
            releaseUrl: release.html_url || WIIU_DOWNLOADER_REPO_URL,
            checkedAt: now,
            updateAvailable: true,
            error: undefined,
            message: `Nova versão ${latestTag} disponível no GitHub oficial do WiiUDownloader.`
          }
        }
      } else {
        next = {
          ...current,
          ...baseCounts,
          latest: latestTag,
          publishedAt: release.published_at || current.publishedAt,
          releaseUrl: release.html_url || WIIU_DOWNLOADER_REPO_URL,
          checkedAt: now,
          updateAvailable: false,
          error: undefined,
          message: `O addon WiiUDownloader está sincronizado com a versão mais recente (${current.installed || latestTag}).`
        }
      }

      saveState(next)
      return next
    } catch (error) {
      const errMsg =
        error instanceof Error
          ? error.message
          : 'Não foi possível consultar o GitHub oficial do WiiUDownloader.'
      const failed: WiiuDownloaderAddonState = {
        ...current,
        checkedAt: new Date().toISOString(),
        error: errMsg,
        message: `Falha ao verificar atualizações do WiiUDownloader: ${errMsg}`
      }
      saveState(failed)
      return failed
    }
  }

  const promise = run()
  if (!options?.forceSync) {
    inFlightCheck = promise
    void promise.finally(() => {
      if (inFlightCheck === promise) inFlightCheck = undefined
    })
  }
  return promise
}

export async function handleWiiuDownloaderAddonAction(
  action: WiiuDownloaderAddonAction
): Promise<{
  success: boolean
  state: WiiuDownloaderAddonState
  error?: string
}> {
  const current = getWiiuDownloaderAddonState()

  if (action.type === 'check') {
    const state = await checkWiiuDownloaderUpdates()
    return { success: !state.error, state, error: state.error }
  }

  if (action.type === 'sync') {
    const state = await checkWiiuDownloaderUpdates({ forceSync: true })
    return { success: !state.error, state, error: state.error }
  }

  if (action.type === 'automatic') {
    const next: WiiuDownloaderAddonState = {
      ...current,
      automatic: Boolean(action.enabled),
      message: action.enabled
        ? 'Atualização automática do WiiUDownloader ativada.'
        : 'Atualização automática do WiiUDownloader desativada.'
    }
    saveState(next)
    if (action.enabled) {
      const checked = await checkWiiuDownloaderUpdates()
      return { success: !checked.error, state: checked, error: checked.error }
    }
    return { success: true, state: next }
  }

  if (action.type === 'toggle') {
    const manager = PluginManager.getInstance()
    const installed = manager
      .getPlugins()
      .some((p) => p.id === WIIU_DOWNLOADER_SOURCE_ID)
    if (!installed && action.enabled) {
      await manager.installBuiltinSource(WIIU_DOWNLOADER_SOURCE_ID)
    }
    await manager.togglePlugin(
      WIIU_DOWNLOADER_SOURCE_ID,
      Boolean(action.enabled)
    )
    const next: WiiuDownloaderAddonState = {
      ...current,
      enabled: Boolean(action.enabled),
      error: undefined,
      message: action.enabled
        ? 'Addon WiiUDownloader ativado na página Buscar Jogos.'
        : 'Addon WiiUDownloader desativado.'
    }
    saveState(next)
    return { success: true, state: next }
  }

  if (action.type === 'restore-previous') {
    if (!current.previous) {
      return {
        success: false,
        state: current,
        error: 'Nenhuma versão anterior registrada para restaurar.'
      }
    }
    const restored = current.previous
    const isOutdated = Boolean(
      current.latest && compareReleaseTags(current.latest, restored) > 0
    )
    const next: WiiuDownloaderAddonState = {
      ...current,
      installed: restored,
      previous: undefined,
      updateAvailable: isOutdated,
      error: undefined,
      message: `Versão anterior restaurada (${restored}).`
    }
    saveState(next)
    return { success: true, state: next }
  }

  return { success: false, state: current, error: 'Ação inválida.' }
}
