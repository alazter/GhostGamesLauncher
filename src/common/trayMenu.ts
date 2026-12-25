import type { Runner } from './types'

/** Máximo de favoritos no menu da bandeja. */
export const MAX_TRAY_FAVOURITES = 5

/** Canais usados só entre a janelinha da bandeja e o processo principal. */
export const TRAY_MENU_CHANNELS = {
  home: 'tray-menu:home',
  games: 'tray-menu:games',
  favourite: 'tray-menu:favourite',
  ready: 'tray-menu:ready',
  launch: 'tray-menu:launch',
  command: 'tray-menu:command',
  close: 'tray-menu:close'
} as const

export type TrayCommand = 'show' | 'about' | 'reload' | 'debug' | 'quit'

export interface TrayGame {
  appName: string
  title: string
  runner?: Runner
  /** Tempo jogado, em minutos. */
  minutes: number
  /** Loja ou origem, mostrada no resultado da busca. */
  source?: string
}

export type TrayFavourite = Pick<TrayGame, 'appName' | 'title' | 'runner'>

export type TrayLabels = Record<
  | 'search'
  | 'clear'
  | 'recent'
  | 'favourites'
  | 'results'
  | 'hours'
  | 'empty'
  | 'more'
  | 'full'
  | 'addFavourite'
  | 'removeFavourite'
  | TrayCommand,
  string
>

export interface TrayMenuHome {
  /** Inclui alguns a mais, para completar a lista sem repetir favoritos. */
  recents: TrayGame[]
  maxRecents: number
  favourites: TrayGame[]
  labels: TrayLabels
  language: string
}

export const normalizeSearch = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

/** Quanto menor, melhor; undefined quando o jogo não corresponde à busca. */
export function searchRank(title: string, query: string): number | undefined {
  const name = normalizeSearch(title)
  if (name.startsWith(query)) return 0
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const initials = words.map((word) => word[0]).join('')
  if (initials.startsWith(query.replace(/\s/g, ''))) return 1
  const terms = query.split(/\s+/)
  if (terms.every((term) => words.some((word) => word.startsWith(term)))) {
    return 2
  }
  return terms.every((term) => name.includes(term)) ? 3 : undefined
}

/** Jogos que correspondem à busca; empates mantêm a ordem recebida. */
export function searchGames(games: TrayGame[], text: string): TrayGame[] {
  const query = normalizeSearch(text)
  if (!query) return []
  return games
    .map((game) => ({ game, rank: searchRank(game.title, query) }))
    .filter((hit): hit is { game: TrayGame; rank: number } => {
      return hit.rank !== undefined
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ game }) => game)
}

export function formatPlaytime(minutes: number, language?: string): string {
  const total = Math.max(0, Math.floor(minutes || 0))
  if (total > 0 && total < 60) return `${total} min`
  const hours = Math.floor(total / 60)
  try {
    return `${hours.toLocaleString(language?.replace('_', '-'))} h`
  } catch {
    return `${hours} h`
  }
}
