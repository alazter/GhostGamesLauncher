import type { GameInfo, Runner } from 'common/types'
import type {
  ExternalDownloadJob,
  ExternalInstallation
} from 'common/types/plugins'

export interface OpenGameInlineSettingsTarget {
  appName?: string
  runner?: Runner
  recompId?: string
  title?: string
  fallbackGame?: GameInfo
  /** Permite manter o painel aberto mesmo se o jogo ainda não estiver salvo na Biblioteca (ex.: fila manual / download inicial). */
  allowTransient?: boolean
  /** Indica que a abertura veio da página de Downloads para exibir o botão de voltar. */
  fromDownloads?: boolean
}

export const OPEN_GAME_INLINE_SETTINGS_EVENT = 'heroicOpenGameInlineSettings'

let pendingTarget: OpenGameInlineSettingsTarget | null = null

export function requestOpenGameInlineSettings(
  target: OpenGameInlineSettingsTarget,
  navigate?: (to: string, options?: { state?: unknown }) => void
): void {
  pendingTarget = target
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<OpenGameInlineSettingsTarget>(
        OPEN_GAME_INLINE_SETTINGS_EVENT,
        { detail: target }
      )
    )
  }
  if (navigate) {
    navigate('/', { state: { openGameSettingsTarget: target } })
  }
}

export function consumePendingInlineSettingsTarget(): OpenGameInlineSettingsTarget | null {
  const next = pendingTarget
  pendingTarget = null
  return next
}

function normalizeLookupTitle(value?: string): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Localiza o GameInfo correspondente na Biblioteca mestre a partir dos dados de um card de Downloads.
 * Caso o jogo ainda não esteja registrado na Biblioteca (ex.: Recomp em fila manual ou download inicial),
 * retorna `target.fallbackGame` quando `allowTransient` estiver habilitado.
 */
export function resolveLibraryGameForSettings(
  allGames: GameInfo[],
  target: OpenGameInlineSettingsTarget
): { game: GameInfo; fromLibrary: boolean } | null {
  const wantedApp = (target.appName || '').trim()
  const wantedRunner = target.runner
  const wantedRecomp = (target.recompId || '').trim()
  const wantedTitle = normalizeLookupTitle(target.title)

  if (wantedApp && wantedRunner) {
    const exact = allGames.find(
      (g) => g.app_name === wantedApp && g.runner === wantedRunner
    )
    if (exact) return { game: exact, fromLibrary: true }
  }

  if (wantedApp) {
    const byApp = allGames.find((g) => g.app_name === wantedApp)
    if (byApp) return { game: byApp, fromLibrary: true }
  }

  if (wantedRecomp) {
    const byRecomp = allGames.find(
      (g) =>
        g.install?.recompId === wantedRecomp ||
        g.app_name === `recomp-${wantedRecomp}`
    )
    if (byRecomp) return { game: byRecomp, fromLibrary: true }
  }

  if (wantedTitle) {
    const byTitle = allGames.find((g) => {
      if (wantedRunner && g.runner !== wantedRunner) return false
      return (
        normalizeLookupTitle(g.title) === wantedTitle ||
        normalizeLookupTitle(g.overrides?.title) === wantedTitle
      )
    })
    if (byTitle) return { game: byTitle, fromLibrary: true }

    if (wantedRunner) {
      const byAnyTitle = allGames.find(
        (g) =>
          normalizeLookupTitle(g.title) === wantedTitle ||
          normalizeLookupTitle(g.overrides?.title) === wantedTitle
      )
      if (byAnyTitle) return { game: byAnyTitle, fromLibrary: true }
    }
  }

  if (target.allowTransient && target.fallbackGame) {
    return { game: target.fallbackGame, fromLibrary: false }
  }

  return null
}

const INTERACTIVE_CLICK_SELECTOR = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  '[role="button"]',
  '[role="link"]',
  '[role="dialog"]',
  '.recompNotesPanel',
  '.dmTransportModalOverlay',
  '.dmTransportModalCard'
].join(', ')

/**
 * Evita disparar a navegação do card quando o usuário clicou em um botão, link,
 * modal/popover interno ou selecionou texto para copiar.
 */
export function shouldIgnoreCardNavigationClick(
  eventTarget: EventTarget | null
): boolean {
  if (typeof window !== 'undefined') {
    const selected = window.getSelection?.()?.toString().trim()
    if (selected) return true
  }
  if (!eventTarget || typeof (eventTarget as Element).closest !== 'function') {
    return false
  }
  return Boolean((eventTarget as Element).closest(INTERACTIVE_CLICK_SELECTOR))
}

/** Constrói um GameInfo fallback para jogos externos ainda em download/fila manual. */
export function buildExternalFallbackGame(
  job: ExternalDownloadJob,
  coverUrl?: string,
  installation?: ExternalInstallation
): GameInfo {
  const old = job.old as ExternalInstallation | undefined
  const appName =
    installation?.appName ||
    old?.appName ||
    (job.installationId ? `external-${job.installationId}` : `external-${job.id}`)
  const art = coverUrl || job.game.coverUrl || ''
  const directory =
    installation?.directory || old?.directory || job.targetDirectory || ''
  return {
    app_name: appName,
    title: job.game.title,
    runner: 'sideload',
    art_cover: art,
    art_square: art,
    folder_name: directory || undefined,
    is_installed: Boolean(installation),
    canRunOffline: true,
    version: job.game.version,
    install: {
      executable: installation?.executable || old?.executable || '',
      install_path: directory,
      platform: 'Windows',
      is_dlc: false
    }
  }
}

/**
 * Decide se o botão "Voltar para Downloads" deve substituir o botão Play (true)
 * ou aparecer ao lado dele (false) quando o jogo foi aberto a partir de Downloads.
 */
export function isGameReadyToPlayFromDownloads(params: {
  isInstalled: boolean
  status?: string
  recompNeedsPrepare?: boolean
  recompPreparing?: boolean
  hasIncompleteExternalJob?: boolean
}): boolean {
  if (!params.isInstalled) return false
  if (
    params.status &&
    ['installing', 'updating', 'queued', 'notAvailable', 'extracting'].includes(
      params.status
    )
  ) {
    return false
  }
  if (params.recompNeedsPrepare || params.recompPreparing) return false
  if (params.hasIncompleteExternalJob) return false
  return true
}

/** Constrói um GameInfo fallback para Recomps ainda em fila manual, preparo ou download. */
export function buildRecompFallbackGame(params: {
  id: string
  title: string
  cover?: string
  version?: string
  appName?: string
  directory?: string
  executable?: string
  installed?: boolean
  origin?: string
  originName?: string
  repoUrl?: string
}): GameInfo {
  const appName = params.appName || `recomp-${params.id}`
  const art = params.cover || ''
  return {
    app_name: appName,
    title: params.title,
    runner: 'sideload',
    art_cover: art,
    art_square: art,
    folder_name: params.directory,
    is_installed: Boolean(params.installed),
    canRunOffline: true,
    version: params.version,
    install: {
      executable: params.executable || '',
      install_path: params.directory || '',
      platform: 'Windows',
      is_dlc: false,
      recompId: params.id,
      recompName: params.title,
      recompOrigin: params.origin,
      recompOriginName: params.originName,
      recompRepoUrl: params.repoUrl
    }
  }
}
