import {
  externalTitleKey as cleanTitle,
  externalTitleGroupKey
} from './externalTitle'
import { isNewerGameRelease } from './utils'
import type { ExternalGamePlatform, GhostSearchResult } from './types/plugins'
import { displayGameTitle } from './gameTitleDisplay'
import { sortReleasesNewestFirst } from './releaseOrder'

export function getCanonicalGameTitle(title: string): string {
  return title
    .replace(/[[(].*?[\])]/g, ' ')
    .replace(
      /\b(?:ofme|rune|tenoke|codex|skidrow|flt|reloaded|hoodlum|empress|cpy|elamigos|fitgirl|dodi|goldberg|clean steam files|own csf)\b/gi,
      ' '
    )
    .replace(/\b(?:build\s*)?\d{5,}\b/gi, ' ')
    .replace(/\b(?:v|ver|version)?\s*\d+(?:\.\d+)+\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

interface GroupedGameResult {
  key: string
  canonicalTitle: string
  mainGame: GhostSearchResult
  allSources: GhostSearchResult[]
  platform: ExternalGamePlatform
  coverUrl?: string
  size?: string
  installedSize?: string
  releaseDate?: string
  description?: string
  youtubeVideoId?: string
}

export function groupGamesByTitle(
  games: GhostSearchResult[]
): GroupedGameResult[] {
  const groups = new Map<string, GroupedGameResult>()

  for (const game of games) {
    const key = cleanTitle(game.title)
    if (!key) continue

    // Chave sobre o nome limpo: "X PC Game Download (v1)" e "X (v2 + Co-op)" são o mesmo jogo.
    const groupKey = externalTitleGroupKey(
      displayGameTitle(game.title) || game.title,
      game.platform || 'windows'
    )
    const existing = groups.get(groupKey)

    if (!existing) {
      groups.set(groupKey, {
        key: groupKey,
        canonicalTitle:
          displayGameTitle(game.title) || getCanonicalGameTitle(game.title),
        mainGame: game,
        allSources: [game],
        platform: game.platform || 'windows',
        coverUrl: game.coverUrl,
        size: game.size,
        installedSize: game.installedSize,
        releaseDate: game.releaseDate,
        description: game.description
      })
    } else {
      if (
        !existing.allSources.some(
          (s) => s.id === game.id && s.providerId === game.providerId
        )
      ) {
        existing.allSources.push(game)
      }
      if (!existing.coverUrl && game.coverUrl) {
        existing.coverUrl = game.coverUrl
      }
      if (!existing.size && game.size) {
        existing.size = game.size
      }
      if (!existing.installedSize && game.installedSize) {
        existing.installedSize = game.installedSize
      }
      if (!existing.releaseDate && game.releaseDate) {
        existing.releaseDate = game.releaseDate
      }
      if (!existing.description && game.description) {
        existing.description = game.description
      }
      const comp = isNewerGameRelease(existing.mainGame, game)
      if (game.version && (!existing.mainGame.version || comp.isNewer)) {
        existing.mainGame = {
          ...game,
          coverUrl: existing.coverUrl || game.coverUrl,
          description: existing.description || game.description
        }
      }
      // Nome do grupo: o mais limpo (curto) entre as fontes, sem versão/plataforma.
      const candidate = displayGameTitle(game.title)
      if (
        candidate &&
        (!existing.canonicalTitle ||
          candidate.length < existing.canonicalTitle.length)
      )
        existing.canonicalTitle = candidate
    }
  }

  // Fontes da build mais recente para a mais antiga.
  for (const group of groups.values()) {
    group.allSources = sortReleasesNewestFirst(group.allSources)
    // A fonte principal é a mais recente da lista ordenada.
    const newest = group.allSources[0]
    if (newest && newest !== group.mainGame)
      group.mainGame = {
        ...newest,
        coverUrl: group.coverUrl || newest.coverUrl,
        description: group.description || newest.description
      }
  }
  // Promise completion order must not decide which platform opens first.
  return Array.from(groups.values()).sort(
    (a, b) => Number(a.platform === 'switch') - Number(b.platform === 'switch')
  )
}
