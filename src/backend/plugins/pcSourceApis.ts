/**
 * Busca estruturada das fontes Windows cujos catálogos são renderizados no
 * cliente (Next.js) ou em fórum (Invision Community). A página HTML dessas
 * fontes não contém os resultados, então consultamos a mesma API que o
 * próprio site usa. Observado no navegador em 30/11/2026:
 *
 * - GameBounty:  GET  /api/v1/search?q=&page=1&size=100&sort=relevance (JSON)
 * - Kryoto:      GET  /api/games/cards?q=&limit=100                    (JSON)
 * - AstralGames: POST / com cabeçalho Next-Action da server action
 *                `searchGames` (o identificador muda a cada deploy e é
 *                descoberto nos chunks JS).
 * - ZeiGames:    HTML de /search/ com links de tópicos; cada comentário gera
 *                um link `?do=findComment`, por isso agrupamos por tópico.
 */
import type { GhostSearchResult, PluginManifest } from 'common/types/plugins'
import { NetworkGuard } from './networkGuard'
import { canonicalSourceUrl } from './sourceSettings'

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const MAX_RESULTS = 60

type ApiResult = GhostSearchResult[] | undefined

function decode(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** "(30.11.2022 | Build 10005697)" → "Build 10005697"; "v1.1.1.0" → "v1.1.1.0". */
export function normalizeApiVersion(raw: unknown): string | undefined {
  if (raw === null || raw === undefined) return undefined
  const text = String(raw).trim()
  if (!text) return undefined
  if (/^\d{4,}$/.test(text)) return `Build ${text}`
  const build = /\bBuild\s*(\d{3,})/i.exec(text)?.[1]
  if (build) return `Build ${build}`
  const version = /\bv?(\d+(?:\.\d+)+[a-z]?)\b/i.exec(
    text.replace(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/, '')
  )?.[1]
  return version ? `v${version}` : undefined
}

async function getJson(
  url: string,
  manifest: PluginManifest,
  signal: AbortSignal
): Promise<any> {
  const response = await NetworkGuard.fetchResponse(
    url,
    manifest,
    AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    {
      Accept: 'application/json, text/plain, */*',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin'
    }
  )
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(
      `A API de busca da fonte respondeu HTTP ${response.status}.`
    )
  }
  const text = await response.text()
  if (text.length > 8 * 1024 * 1024)
    throw new Error('Resposta de busca grande demais.')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(
      'A API de busca da fonte não retornou JSON (possível verificação do navegador).'
    )
  }
}

function result(
  manifest: PluginManifest,
  base: string,
  path: string,
  fields: Partial<GhostSearchResult> & { title: string }
): GhostSearchResult {
  const id = canonicalSourceUrl(manifest.id, new URL(path, base).href)
  return {
    providerId: manifest.id,
    providerName: manifest.name,
    platform: 'windows',
    ...fields,
    id,
    pageUrl: id,
    title: decode(fields.title)
  }
}

/** Data (AAAA-MM-DD) da postagem da versão atual: ISO, timestamp em ms ou s. */
export function postedDate(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue
    const date =
      typeof value === 'number'
        ? new Date(value < 1e12 ? value * 1000 : value)
        : new Date(String(value))
    if (!Number.isNaN(date.getTime()) && date.getFullYear() > 2000)
      return date.toISOString().slice(0, 10)
  }
  return undefined
}

const safeSlug = (value: unknown) =>
  typeof value === 'string' &&
  /^[\p{L}\p{N}][\p{L}\p{N}._~-]{0,200}$/u.test(value)
    ? value
    : undefined

// ---------------------------------------------------------------- GameBounty
async function gameBountySearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const url = new URL('/api/v1/search', base)
  url.search = new URLSearchParams({
    q: query,
    page: '1',
    size: '100',
    sort: 'relevance'
  }).toString()
  const json = await getJson(url.href, manifest, signal)
  const items: any[] = json?.data?.results
  if (!Array.isArray(items))
    throw new Error('Resposta inesperada da busca GameBounty.')
  return items.slice(0, MAX_RESULTS).flatMap((item) => {
    const slug = safeSlug(item?.slug)
    if (!slug || typeof item.title !== 'string') return []
    return [
      result(manifest, base, `/${encodeURIComponent(slug)}-free-pc-download`, {
        title: item.title,
        coverUrl: item.library_capsule || item.banner || undefined,
        version: normalizeApiVersion(item.version),
        size: item.size_human || undefined,
        description: item.mini_description || undefined,
        developer:
          typeof item.developer === 'string'
            ? item.developer.replace(/[‪-‮]/g, '').trim()
            : undefined,
        genre: Array.isArray(item.genres)
          ? item.genres.slice(0, 3).join(', ')
          : undefined,
        uploader: 'GameBounty',
        // updated_at = postagem da versão atual; created_at = primeira postagem.
        sourceDate: postedDate(item.updated_at, item.created_at),
        uploadDate: postedDate(item.updated_at, item.created_at)
      })
    ]
  })
}

// -------------------------------------------------------------------- Kryoto
function mapKryoCards(
  manifest: PluginManifest,
  base: string,
  cards: any[]
): GhostSearchResult[] {
  return cards.flatMap((card) => {
    const slug = safeSlug(card?.slug)
    if (!slug || typeof card.title !== 'string') return []
    return [
      result(manifest, base, `/game/${encodeURIComponent(slug)}`, {
        title: card.title,
        coverUrl: card.cover_vertical || card.cover || undefined,
        size: card.download_size || undefined,
        description: card.short || undefined,
        developer: card.developer || undefined,
        genre: Array.isArray(card.genres)
          ? card.genres.slice(0, 3).join(', ')
          : undefined,
        uploader: typeof card.uploader === 'string' ? card.uploader : 'Kryoto',
        cracker: typeof card.source === 'string' ? card.source : undefined,
        // built_at = envio do build atual; created_at = primeira postagem.
        sourceDate: postedDate(
          card.built_at_ms,
          card.created_at_ms,
          card.created_at
        ),
        uploadDate: postedDate(
          card.built_at_ms,
          card.created_at_ms,
          card.created_at
        )
      })
    ]
  })
}

async function kryoSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const url = new URL('/api/games/cards', base)
  url.search = new URLSearchParams({ q: query, limit: '100' }).toString()
  const json = await getJson(url.href, manifest, signal)
  const cards: any[] = json?.cards
  if (!Array.isArray(cards))
    throw new Error('Resposta inesperada da busca Kryoto.')
  return mapKryoCards(manifest, base, cards.slice(0, MAX_RESULTS))
}

const KRYO_CATALOG_PAGE_SIZE = 36

/** Catálogo paginado do Kryoto via API JSON pública `/api/games/cards` (o site é SPA Next.js). */
export async function kryoCatalog(
  manifest: PluginManifest,
  base: string,
  options: { letter?: string; page?: number; theme?: string } | undefined,
  signal: AbortSignal
): Promise<{
  games: GhostSearchResult[]
  hasMore: boolean
  totalEstimated: number
}> {
  const pageNum = Math.max(1, options?.page || 1)
  const letter = options?.letter && options.letter !== 'All' ? options.letter : ''
  const theme =
    options?.theme && options.theme !== 'all' ? options.theme.toLowerCase() : ''

  const params = new URLSearchParams()
  const needsClientFilter =
    Boolean(letter) || theme === 'popular' || theme === 'coop'
  const limit = needsClientFilter ? 100 : KRYO_CATALOG_PAGE_SIZE
  const offset = (pageNum - 1) * limit
  params.set('limit', String(limit))
  if (offset > 0) params.set('offset', String(offset))

  if (letter && letter !== '0-9') {
    params.set('q', letter)
  } else if (theme === 'action') {
    params.set('genre', 'Action')
  } else if (theme === 'rpg') {
    params.set('genre', 'RPG')
  } else if (theme && theme !== 'popular' && theme !== 'coop') {
    params.set('genre', theme)
  }

  const url = new URL('/api/games/cards', base)
  url.search = params.toString()
  const json = await getJson(url.href, manifest, signal)
  const rawCards: any[] = Array.isArray(json?.cards) ? json.cards : []
  const total =
    typeof json?.total === 'number' && Number.isFinite(json.total)
      ? json.total
      : offset + rawCards.length

  let filteredCards = rawCards
  if (theme === 'popular') {
    const popular = filteredCards.filter((card) => Boolean(card?.popular))
    if (popular.length > 0) filteredCards = popular
  } else if (theme === 'coop') {
    const coop = filteredCards.filter(
      (card) => Boolean(card?.coop) || Boolean(card?.multiplayer)
    )
    if (coop.length > 0) filteredCards = coop
  }

  let games = mapKryoCards(manifest, base, filteredCards)
  if (letter === '0-9') {
    games = games.filter((g) => /^[0-9]/.test(g.title.trim()))
  } else if (letter) {
    const upper = letter.toUpperCase()
    games = games.filter((g) => g.title.trim().toUpperCase().startsWith(upper))
  }

  const hasMore = offset + rawCards.length < total && rawCards.length > 0
  return {
    games,
    hasMore,
    totalEstimated: total
  }
}

// --------------------------------------------------------------- AstralGames
let astralAction: { base: string; id: string; at: number } | undefined
let astralActionInFlight:
  | { base: string; promise: Promise<string> }
  | undefined
const ACTION_TTL = 6 * 60 * 60 * 1000
const CHUNK_DISCOVERY_CONCURRENCY = 6

export function findServerActionId(
  js: string,
  name: string
): string | undefined {
  const escaped = name.replace(/[^A-Za-z0-9_]/g, '')
  const patterns = [
    new RegExp(`["']([0-9a-f]{40,42})["'][^"'\\n]{0,160}?["']${escaped}["']`),
    new RegExp(
      `createServerReference\\)?\\(\\s*["']([0-9a-f]{40,42})["'][\\s\\S]{0,200}?["']${escaped}["']`
    )
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(js)?.[1]
    if (match) return match
  }
  return undefined
}

async function readText(
  url: string,
  manifest: PluginManifest,
  signal: AbortSignal,
  limit = 4 * 1024 * 1024
) {
  const response = await NetworkGuard.fetchResponse(
    url,
    manifest,
    AbortSignal.any([signal, AbortSignal.timeout(8000)])
  )
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`HTTP ${response.status}`)
  }
  const text = await response.text()
  if (text.length > limit) throw new Error('Resposta grande demais.')
  return text
}

async function discoverAstralActionUncached(
  manifest: PluginManifest,
  base: string,
  signal: AbortSignal
): Promise<string> {
  const html = await readText(
    new URL('/search?q=game', base).href,
    manifest,
    signal
  )
  const chunks = [
    ...new Set(
      [
        ...html.matchAll(
          /<script\b[^>]*\bsrc=["']([^"']*\/_next\/static\/chunks\/[^"']+\.js)["']/gi
        )
      ].map((match) => new URL(match[1].replace(/&amp;/g, '&'), base).href)
    )
  ].filter((chunk) => new URL(chunk).origin === new URL(base).origin)
  // Os chunks da página aparecem por último; procura deles para os compartilhados
  // em paralelo controlado, cancelando os restantes assim que o ID for achado.
  const queue = chunks.reverse().slice(0, 40)
  const foundController = new AbortController()
  const workerSignal = AbortSignal.any([signal, foundController.signal])
  let discovered: string | undefined
  const workerCount = Math.min(CHUNK_DISCOVERY_CONCURRENCY, queue.length)
  const worker = async () => {
    while (queue.length && !discovered && !workerSignal.aborted) {
      const chunk = queue.shift()!
      try {
        const id = findServerActionId(
          await readText(chunk, manifest, workerSignal),
          'searchGames'
        )
        if (id && !discovered) {
          discovered = id
          foundController.abort()
          return
        }
      } catch {
        /* Próximo chunk. */
      }
    }
  }
  await Promise.all(Array.from({ length: workerCount }, worker))
  if (discovered) {
    astralAction = { base, id: discovered, at: Date.now() }
    return discovered
  }
  signal.throwIfAborted()
  throw new Error(
    'Não foi possível localizar a busca do AstralGames (o site pode ter mudado).'
  )
}

async function discoverAstralAction(
  manifest: PluginManifest,
  base: string,
  signal: AbortSignal
): Promise<string> {
  if (
    astralAction &&
    astralAction.base === base &&
    Date.now() - astralAction.at < ACTION_TTL
  )
    return astralAction.id
  if (astralActionInFlight && astralActionInFlight.base === base) {
    return astralActionInFlight.promise
  }
  const promise = discoverAstralActionUncached(manifest, base, signal).finally(
    () => {
      if (astralActionInFlight?.promise === promise)
        astralActionInFlight = undefined
    }
  )
  astralActionInFlight = { base, promise }
  return promise
}

/** Lê a linha `1:{...}` do fluxo RSC devolvido pela server action. */
export function parseServerActionPayload(text: string): any {
  for (const line of text.split('\n')) {
    const match = /^[0-9a-f]+:(\{[\s\S]*\})\s*$/i.exec(line.trim())
    if (!match) continue
    try {
      const value = JSON.parse(match[1])
      if (value && Array.isArray(value.games)) return value
    } catch {
      /* Linha de outro tipo. */
    }
  }
  return undefined
}

export function resetAstralActionCache() {
  astralAction = undefined
  astralActionInFlight = undefined
}

async function astralSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  let lastStatus: number | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted()
    const action = await discoverAstralAction(manifest, base, signal)
    const response = await NetworkGuard.safeFetch(
      new URL('/', base).href,
      {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/x-component',
          'Content-Type': 'text/plain;charset=UTF-8',
          'Next-Action': action,
          Origin: new URL(base).origin,
          Referer: new URL(`/search?q=${encodeURIComponent(query)}`, base).href
        },
        body: JSON.stringify([
          query,
          { page: 1, limit: MAX_RESULTS, sortBy: 'relevance' }
        ]),
        timeoutMs: 10000,
        signal
      },
      manifest
    )
    lastStatus = response.status
    const payload = response.ok
      ? parseServerActionPayload(response.data)
      : undefined
    if (!payload) {
      // Deploy novo invalida o identificador: redescobre uma única vez.
      resetAstralActionCache()
      continue
    }
    return (payload.games as any[]).slice(0, MAX_RESULTS).flatMap((game) => {
      const slug = safeSlug(game?.slug)
      if (!slug || typeof game.name !== 'string' || game.nsfw === true)
        return []
      return [
        result(manifest, base, `/game/${encodeURIComponent(slug)}`, {
          title: game.name,
          coverUrl: game.image || undefined,
          version: normalizeApiVersion(game.build_id),
          size: game.file_size || undefined,
          genre: Array.isArray(game.tags)
            ? game.tags.slice(0, 3).join(', ')
            : undefined,
          uploader: 'AstralGames'
        })
      ]
    })
  }
  throw new Error(
    lastStatus && lastStatus >= 400
      ? `A busca do AstralGames respondeu HTTP ${lastStatus}.`
      : 'A busca do AstralGames não respondeu como esperado.'
  )
}

// ------------------------------------------------------------------ ZeiGames
const ZEI_NON_GAME_TOPICS =
  /how-to|guide|rules|request|faq|announcement|read-me|readme|dmca/i

/** Normaliza qualquer link de tópico para `/topic/<id>-<slug>/`. */
export function zeiTopicUrl(value: string, base: string): string | undefined {
  try {
    const url = new URL(value.replace(/&amp;/g, '&'), base)
    if (url.origin !== new URL(base).origin) return undefined
    const match = /^\/topic\/(\d+)-([^/]+)/.exec(url.pathname)
    if (!match) return undefined
    return new URL(`/topic/${match[1]}-${match[2]}/`, base).href
  } catch {
    return undefined
  }
}

export function parseZeiTopics(
  html: string,
  base: string,
  manifest: PluginManifest
): GhostSearchResult[] {
  const topics = new Map<string, { url: string; titles: string[] }>()
  const cleaned = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
  for (const match of cleaned.matchAll(
    /<a\b([^>]*)\bhref\s*=\s*["']([^"']*\/topic\/\d+-[^"']*)["']([^>]*)>([\s\S]*?)<\/a>/gi
  )) {
    const url = zeiTopicUrl(match[2], base)
    if (!url) continue
    const id = /\/topic\/(\d+)-/.exec(url)![1]
    const slug = /\/topic\/\d+-([^/]+)/.exec(url)![1]
    if (ZEI_NON_GAME_TOPICS.test(slug)) continue
    const entry = topics.get(id) || { url, titles: [] }
    const attributes = `${match[1]} ${match[3]}`
    const titleAttr = /\btitle\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1]
    // Links de comentários (?do=findComment) e datas não servem de título.
    const text = decode(match[4])
    for (const candidate of [titleAttr ? decode(titleAttr) : '', text]) {
      if (
        candidate &&
        candidate.length > 2 &&
        candidate.length < 200 &&
        !/^(?:\w+ \d{1,2}\w{3} \d{1,2}|\d+ (?:replies|comments?)|go to|reply|quote|report|share)/i.test(
          candidate
        ) &&
        !/^(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(
          candidate
        )
      )
        entry.titles.push(candidate)
    }
    topics.set(id, entry)
  }
  return [...topics.values()].flatMap(({ url, titles }) => {
    // Prefere o título que contém "Free Download", que é o nome do post do jogo.
    const raw =
      titles.find((title) => /free download/i.test(title)) ||
      titles.sort((a, b) => b.length - a.length)[0] ||
      decodeURIComponent(/\/topic\/\d+-([^/]+)/.exec(url)![1]).replace(
        /-/g,
        ' '
      )
    const version = /\(([^)]*(?:\bv?\d+(?:\.\d+)+|build\s*\d+)[^)]*)\)/i.exec(
      raw
    )?.[1]
    const title = raw
      .replace(/\bfree download\b/gi, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/\s+-\s+ZeiGames$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (title.length < 2) return []
    return [
      result(manifest, base, url, {
        title,
        version: version ? normalizeApiVersion(version) : undefined,
        uploader: 'ZeiGames'
      })
    ]
  })
}

/** Maior número de página citado nos links de paginação da busca. */
function zeiSearchPages(html: string): number {
  let pages = 1
  for (const match of html.matchAll(
    /href=["'][^"']*\/search\/\?[^"']*?[?&](?:amp;)?page=(\d+)/gi
  ))
    pages = Math.max(pages, Number(match[1]))
  const declared = /data-pages=["'](\d+)["']/i.exec(html)?.[1]
  if (declared) pages = Math.max(pages, Number(declared))
  return pages
}

/**
 * A busca do Invision usa OU entre as palavras e ordena pelos tópicos mais
 * recentes: em "minecraft dungeons" a 1ª página traz só tópicos novos com
 * "dungeon" e o jogo original (tópico antigo) fica nas páginas seguintes.
 * Por isso: (1) busca E nos títulos, (2) frase exata, ambas com todas as
 * páginas e somadas; (3) só sem nenhum resultado, a busca OU paginada.
 */
async function zeiSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const q = query.trim()
  const strict = [
    `/search/?q=${encodeURIComponent(q)}&quick=1&type=forums_topic&search_in=titles&search_and_or=and`,
    ...(/\s/.test(q)
      ? [
          `/search/?q=${encodeURIComponent(`"${q}"`)}&quick=1&type=forums_topic&search_in=titles`
        ]
      : [])
  ]
  const loose = [
    `/search/?q=${encodeURIComponent(q)}&quick=1&type=forums_topic&search_in=titles&search_and_or=or`
  ]
  const games = new Map<string, GhostSearchResult>()
  let lastError: unknown
  let answered = false
  const collect = async (targets: string[], maxPages: number) => {
    for (const target of targets) {
      for (
        let pageNumber = 1, pages = 1;
        pageNumber <= Math.min(pages, maxPages);
        pageNumber++
      ) {
        signal.throwIfAborted()
        try {
          const url = new URL(
            pageNumber === 1 ? target : `${target}&page=${pageNumber}`,
            base
          ).href
          const html = await readText(url, manifest, signal, 8 * 1024 * 1024)
          answered = true
          pages = zeiSearchPages(html)
          for (const game of parseZeiTopics(html, base, manifest))
            if (!games.has(game.id)) games.set(game.id, game)
        } catch (error) {
          signal.throwIfAborted()
          lastError = error
          break
        }
      }
    }
  }
  await collect(strict, 6)
  if (!games.size) await collect(loose, 4)
  if (!games.size && !answered && lastError) throw lastError as Error
  return [...games.values()].slice(0, MAX_RESULTS * 2)
}

// ------------------------------------------------- Data de postagem (páginas)
/**
 * Data da postagem da versão atual lida da página do jogo (observado em 30/11/2026):
 * - AstralGames: dados do Next.js `"updated":"$D…"` (nulo até a 1ª atualização) e `"created":"$D…"`;
 * - ZeiGames (Invision): `og:updated_time` = última edição do post (troca de versão);
 * - SteamUnderground (WordPress): `article:modified_time` / `article:published_time`.
 */
// ts-prune-ignore-next
export function extractPostedDate(html: string): string | undefined {
  const flat = html.replace(/\\+"/g, '"')
  const next = (key: string) =>
    new RegExp(`"${key}"\\s*:\\s*"\\$D([0-9T:.+\\-Z]+)"`).exec(flat)?.[1]
  const meta = (key: string) =>
    new RegExp(
      `<meta\\b[^>]*(?:property|name|itemprop)=["']${key}["'][^>]*content=["']([^"']+)["']`,
      'i'
    ).exec(html)?.[1] ||
    new RegExp(
      `<meta\\b[^>]*content=["']([^"']+)["'][^>]*(?:property|name|itemprop)=["']${key}["']`,
      'i'
    ).exec(html)?.[1]
  const ld = (key: string) =>
    new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`).exec(html)?.[1]
  return postedDate(
    next('updated'),
    next('updatedAt'),
    next('created'),
    meta('og:updated_time'),
    meta('article:modified_time'),
    ld('dateModified'),
    meta('article:published_time'),
    ld('datePublished')
  )
}

const postedCache = new Map<string, { date?: string; at: number }>()
const POSTED_TTL = 6 * 60 * 60 * 1000
const PAGE_DATE_SOURCES =
  /zeigames\.com|astralgames\.net|steamunderground\.net/i

/**
 * Completa a data de postagem dos resultados cuja busca não a informa,
 * lendo a página de cada jogo (até 4 em paralelo, cache de 6 h, limite total
 * de 8 s). Um site lento nunca atrasa a busca além desse limite.
 */
export async function enrichPostedDates(
  manifest: PluginManifest,
  base: string,
  games: GhostSearchResult[],
  signal: AbortSignal,
  budgetMs = 8000
): Promise<GhostSearchResult[]> {
  if (!PAGE_DATE_SOURCES.test(base)) return games
  const now = Date.now()
  const missing = games
    .filter((game) => !game.sourceDate && !game.uploadDate)
    .slice(0, 12)
  const budget = AbortSignal.any([signal, AbortSignal.timeout(budgetMs)])
  const queue = [...missing]
  const worker = async () => {
    while (queue.length && !budget.aborted) {
      const game = queue.shift()!
      const url = game.pageUrl || game.id
      const cached = postedCache.get(url)
      if (cached && now - cached.at < POSTED_TTL) continue
      try {
        const date = extractPostedDate(
          await readText(url, manifest, budget, 8 * 1024 * 1024)
        )
        postedCache.set(url, { date, at: Date.now() })
      } catch {
        /* Sem data: o card mostra "Postagem não informada". */
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  if (postedCache.size > 2000)
    postedCache.delete(postedCache.keys().next().value!)
  return games.map((game) => {
    if (game.sourceDate || game.uploadDate) return game
    const date = postedCache.get(game.pageUrl || game.id)?.date
    return date ? { ...game, sourceDate: date, uploadDate: date } : game
  })
}

// Used by tests to reset module state
// ts-prune-ignore-next
export function resetPostedDateCache() {
  postedCache.clear()
}

// ------------------------------------------------------------------ Registry
export async function pcApiSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<ApiResult> {
  if (/gamebounty\.st/i.test(base))
    return gameBountySearch(manifest, base, query, signal)
  if (/kryo\.to/i.test(base)) return kryoSearch(manifest, base, query, signal)
  if (/astralgames\.net/i.test(base))
    return astralSearch(manifest, base, query, signal)
  if (/zeigames\.com/i.test(base))
    return zeiSearch(manifest, base, query, signal)
  return undefined
}

/** Página de busca que o Obscura pode renderizar quando a API falha. */
export function pcRenderedSearchUrl(
  base: string,
  query: string
): string | undefined {
  const q = encodeURIComponent(query)
  if (/kryo\.to/i.test(base)) return new URL(`/catalog?q=${q}`, base).href
  if (/astralgames\.net/i.test(base))
    return new URL(`/search?q=${q}`, base).href
  if (/gamebounty\.st/i.test(base)) return new URL(`/?q=${q}`, base).href
  return undefined
}
