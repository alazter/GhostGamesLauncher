import type { RecompEntry } from 'common/types/recomp'

const ROMAN_TO_ARABIC: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
  xvii: '17',
  xviii: '18',
  xix: '19',
  xx: '20'
}

/**
 * Texto normalizado para busca de Recomps:
 * - sem acentos, sem apóstrofos e sem pontuação;
 * - trata "&" como "and" (assim "Ratchet and Clank", "Ratchet & Clank" e "Ratchet Clank" casam entre si).
 */
export function recompSearchText(value: string): string {
  return value
    .replace(/&/g, ' and ')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Normaliza numerais romanos (II..XX) para algarismos arábicos (2..20) na chave de agrupamento,
 * garantindo que "The Settlers IV" e "The Settlers 4" (ou "God of War III" e "God of War 3")
 * sejam reconhecidos como o mesmo jogo.
 */
export function recompCanonicalTitleKey(value: string): string {
  const normalized = recompSearchText(value)
  if (!normalized) return ''
  return normalized
    .split(' ')
    .map((token) => ROMAN_TO_ARABIC[token] || token)
    .join(' ')
}

/** Todos os nomes oficiais de jogo conhecidos para um Recomp (catálogo, IGDB, títulos canônicos e romTitles). */
export function recompOfficialGameTitles(
  entry: Pick<RecompEntry, 'game' | 'name' | 'about' | 'officialTitles' | 'romTitles'>
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  const add = (value?: string) => {
    const trimmed = value?.trim()
    if (!trimmed) return
    const key = trimmed.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    result.push(trimmed)
  }
  add(entry.game)
  add(entry.about?.name)
  for (const title of entry.officialTitles || []) add(title)
  for (const title of entry.romTitles || []) add(title)
  if (!result.length) add(entry.name)
  return result
}

function buildSearchIndex(text: string) {
  const normalized = recompSearchText(text)
  const compact = normalized.replace(/ /g, '')
  const tokens = normalized ? normalized.split(' ') : []
  const tokenSet = new Set(tokens)
  const numbers = new Set(normalized.match(/\d+/g) || [])
  for (const token of tokens) {
    const arabic = ROMAN_TO_ARABIC[token]
    if (arabic) numbers.add(arabic)
  }
  return { normalized, compact, tokens, tokenSet, numbers }
}

function matchWordsAgainstIndex(
  words: string[],
  index: ReturnType<typeof buildSearchIndex>
): boolean {
  if (!words.length || !index.normalized) return false
  return words.every((word) => {
    // Número buscado ("7" em "gran turismo 7", "4" em "the settlers 4") só vale como número inteiro
    // ou equivalente romano ("IV"), nunca dentro de outro número ("stormy1701" não casa com "7").
    if (/^\d+$/.test(word)) return index.numbers.has(word)
    const arabic = ROMAN_TO_ARABIC[word]
    if (arabic) {
      if (index.tokenSet.has(word) || index.numbers.has(arabic)) return true
      // Prefixo de palavra ("vi" em "vice city" / "vita"), evitando falso positivo no meio ("iv" em "survival").
      if (index.tokens.some((token) => token.startsWith(word))) return true
      return (
        words.length === 1 &&
        (index.normalized.includes(word) || index.compact.includes(word))
      )
    }
    return index.normalized.includes(word) || index.compact.includes(word)
  })
}

function matchQueryWithLeadingArticleTolerance(
  words: string[],
  index: ReturnType<typeof buildSearchIndex>
): boolean {
  if (matchWordsAgainstIndex(words, index)) return true
  // Permite que "The Legend of Dragoon" encontre "Legend of Dragoon" quando o cadastro omitiu "The".
  if (words.length >= 2 && words[0] === 'the') {
    return matchWordsAgainstIndex(words.slice(1), index)
  }
  return false
}

/**
 * Avalia se um Recomp casa com a consulta e devolve o nível de relevância:
 * - `0`: não corresponde
 * - `1`: corresponde nos metadados gerais (repositório, autor, tags, série, console)
 * - `2`: corresponde no nome do projeto / pacote (`name`, `id`, `packageName`)
 * - `3`: corresponde no nome oficial do jogo (`game`, `about.name`, `officialTitles`, `romTitles`)
 * - `4`: corresponde exatamente ao nome oficial do jogo, nome do projeto ou ID
 */
export function recompSearchScore(
  entry: Pick<
    RecompEntry,
    | 'id'
    | 'name'
    | 'game'
    | 'about'
    | 'officialTitles'
    | 'romTitles'
    | 'packageId'
    | 'packageName'
    | 'repo'
    | 'originName'
    | 'author'
    | 'tags'
  >,
  rawQuery: string
): number {
  const normalizedQuery = recompSearchText(rawQuery)
  if (!normalizedQuery) return 0
  const words = normalizedQuery.split(' ').filter(Boolean)
  if (!words.length) return 0
  const canonicalQuery = recompCanonicalTitleKey(rawQuery)
  const queryWithoutThe =
    words.length >= 2 && words[0] === 'the' ? words.slice(1).join(' ') : ''
  const canonicalWithoutThe = queryWithoutThe
    ? recompCanonicalTitleKey(queryWithoutThe)
    : ''

  const officialTitles = recompOfficialGameTitles(entry)
  let matchedOfficial = false
  for (const title of officialTitles) {
    const titleCanonical = recompCanonicalTitleKey(title)
    if (
      titleCanonical &&
      (titleCanonical === canonicalQuery ||
        (canonicalWithoutThe && titleCanonical === canonicalWithoutThe))
    ) {
      return 4
    }
    const titleIndex = buildSearchIndex(title)
    if (matchQueryWithLeadingArticleTolerance(words, titleIndex)) {
      matchedOfficial = true
    }
  }
  if (matchedOfficial) return 3

  const projectNames = [entry.name, entry.id, entry.packageName, entry.packageId]
    .filter((value): value is string => Boolean(value && value.trim()))
  for (const projectName of projectNames) {
    const projectCanonical = recompCanonicalTitleKey(projectName)
    if (projectCanonical && projectCanonical === canonicalQuery) return 4
  }
  const projectIndex = buildSearchIndex(projectNames.join(' '))
  if (matchWordsAgainstIndex(words, projectIndex)) return 2

  const fullIndex = buildSearchIndex(
    [
      ...officialTitles,
      entry.name,
      entry.id,
      entry.packageId || '',
      entry.packageName || '',
      entry.repo,
      entry.repo.split('/').pop() || '',
      entry.originName,
      entry.author || '',
      entry.about?.series || '',
      ...(entry.tags || [])
    ].join(' ')
  )
  return matchQueryWithLeadingArticleTolerance(words, fullIndex) ? 1 : 0
}

/** Extrai números de sequência (ignora anos 1970–2099 para não separar "Sonic (2006)" de "Sonic"). */
function sequelNumbers(tokens: string[]): string[] {
  return tokens
    .filter((token) => /^\d+$/.test(token))
    .filter((token) => {
      const n = Number(token)
      return n < 1970 || n > 2099
    })
    .sort()
}

/** O recomp corresponde ao mesmo jogo de um título externo/de loja? */
export function recompEntryMatchesGameTitle(
  entry: Pick<RecompEntry, 'game' | 'name' | 'about' | 'officialTitles' | 'romTitles'>,
  title: string
): boolean {
  const titleCanonical = recompCanonicalTitleKey(title)
  const titleTokens = titleCanonical.split(' ').filter(Boolean)
  if (!titleTokens.length) return false
  const titleSet = new Set(titleTokens)
  const titleNums = sequelNumbers(titleTokens).join(',')

  for (const official of recompOfficialGameTitles(entry)) {
    const gameTokens = recompCanonicalTitleKey(official)
      .split(' ')
      .filter(Boolean)
    if (!gameTokens.length) continue
    if (sequelNumbers(gameTokens).join(',') !== titleNums) continue
    const gameSet = new Set(gameTokens)
    if (
      gameTokens.every((word) => titleSet.has(word)) ||
      titleTokens.every((word) => gameSet.has(word))
    ) {
      return true
    }
  }
  return false
}
