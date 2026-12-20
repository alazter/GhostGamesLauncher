import { isAbsolute, relative, resolve, sep } from 'path'
import { externalTitleKey } from 'common/externalTitle'
import type {
  ExternalInstallation,
  GhostSearchResult
} from 'common/types/plugins'

export function isSyntheticExternalGameId(
  gameId?: string,
  appName?: string,
  installationId?: string
): boolean {
  const id = (gameId || '').trim()
  if (!id) return true
  if (id.startsWith('external-') || id.startsWith('account-')) return true
  if (appName && id === appName) return true
  if (installationId && id === installationId) return true
  return false
}

export function normalizeExternalGameUrl(raw?: string): string | undefined {
  const value = (raw || '').trim()
  if (!value || !/^https?:\/\//i.test(value)) return undefined
  try {
    const parsed = new URL(value)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const path = parsed.pathname.replace(/\/+$/, '').toLowerCase() || '/'
    const params = [...parsed.searchParams.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k.toLowerCase()}=${v}`)
      .join('&')
    return params ? `${host}${path}?${params}` : `${host}${path}`
  } catch {
    return undefined
  }
}

function normalizeEdition(edition?: string): string {
  return (edition || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function externalUrlCandidates(
  game?: Pick<GhostSearchResult, 'id' | 'pageUrl'>
): Set<string> {
  const urls = new Set<string>()
  if (!game) return urls
  for (const raw of [game.pageUrl, game.id]) {
    const normalized = normalizeExternalGameUrl(raw)
    if (normalized) urls.add(normalized)
  }
  return urls
}

function shareNormalizedUrl(
  a?: Pick<GhostSearchResult, 'id' | 'pageUrl'>,
  b?: Pick<GhostSearchResult, 'id' | 'pageUrl'>
): boolean {
  const urlsA = externalUrlCandidates(a)
  if (urlsA.size === 0) return false
  for (const url of externalUrlCandidates(b)) {
    if (urlsA.has(url)) return true
  }
  return false
}

const EDITION_QUALIFIER_RE =
  /\b(?:remastered|remake|deluxe|definitive|goty|game of the year|director'?s?\s*cut|complete|ultimate|anniversary|collector'?s?|enhanced|extended|special|gold|platinum|vr)\b/gi

function extractTitleEditionQualifiers(title?: string): string {
  const matches = (title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(EDITION_QUALIFIER_RE)
  if (!matches) return ''
  return [...new Set(matches.map((m) => m.replace(/[^a-z0-9]+/g, ' ').trim()))]
    .sort()
    .join('|')
}

function sameGameTitleAndEditionQualifiers(
  previousTitle?: string,
  nextTitle?: string
): boolean {
  const prevKey = externalTitleKey(previousTitle || '')
  const nextKey = externalTitleKey(nextTitle || '')
  if (!prevKey || prevKey !== nextKey) return false
  return (
    extractTitleEditionQualifiers(previousTitle) ===
    extractTitleEditionQualifiers(nextTitle)
  )
}

export function inside(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate))
  return (
    rel !== '' &&
    !isAbsolute(rel) &&
    rel !== '..' &&
    !rel.startsWith(`..${sep}`)
  )
}

export function archivePathIsSafe(name: string): boolean {
  return (
    !!name &&
    !name.startsWith('/') &&
    !name.includes('\\') &&
    !name.includes(':') &&
    !name
      .split('/')
      .some(
        (part) =>
          part === '..' ||
          /[. ]$/.test(part) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
      )
  )
}

export function replacementOperation(
  previous: ExternalInstallation,
  next: GhostSearchResult
) {
  if (
    previous.game.platform !== next.platform ||
    previous.game.platform !== 'windows'
  ) {
    throw new Error(
      'A plataforma da nova instalação deve ser Windows e igual à anterior.'
    )
  }
  if (previous.game.providerId === next.providerId) {
    const sameEdition =
      normalizeEdition(previous.game.edition) === normalizeEdition(next.edition)
    const sameId =
      Boolean(previous.game.id) &&
      Boolean(next.id) &&
      previous.game.id === next.id
    const sameUrl = shareNormalizedUrl(previous.game, next)
    const matchesRecordedUpdate =
      Boolean(previous.availableUpdate) &&
      previous.availableUpdate!.providerId === next.providerId &&
      (previous.availableUpdate!.id === next.id ||
        shareNormalizedUrl(previous.availableUpdate, next))
    const sameTitleUpdate = sameGameTitleAndEditionQualifiers(
      previous.game.title,
      next.title
    )

    if (
      !sameEdition ||
      (!sameId && !sameUrl && !matchesRecordedUpdate && !sameTitleUpdate)
    ) {
      throw new Error(
        'A atualização precisa corresponder ao mesmo jogo e edição.'
      )
    }
    return 'update' as const
  }
  return 'switch-source' as const
}

export { isNewerRelease, isNewerGameRelease } from 'common/utils'
