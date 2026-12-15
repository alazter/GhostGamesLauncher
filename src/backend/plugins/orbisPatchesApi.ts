import type { GhostSearchResult, PluginManifest } from 'common/types/plugins'
import { NetworkGuard } from './networkGuard'
import { canonicalSourceUrl } from './sourceSettings'

export const ORBISPATCHES_SOURCE_ID = 'com.ghost.orbispatches-source'

interface OrbisTile {
  titleid?: string
  name?: string
  region?: string
  last_updated?: string
  icon?: string
}

interface OrbisPatchItem {
  is_latest?: boolean
  version?: string
  filesize?: string
  required_firmware?: string
  creation_date?: string
  changelog_preview?: string
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeOrbisTile(
  tile: OrbisTile,
  base: string,
  manifest: PluginManifest
): GhostSearchResult | undefined {
  const titleId = (tile.titleid || '').trim().toUpperCase()
  if (!/^[A-Z]{4}\d{5}$/.test(titleId)) return undefined
  const rawName = decodeHtmlEntities(tile.name || titleId)
  const region = (tile.region || '').trim().toUpperCase()
  const displayTitle = region ? `${rawName} [${titleId} · ${region}]` : `${rawName} [${titleId}]`
  const pageUrl = canonicalSourceUrl(manifest.id, new URL(`/${titleId}`, base).href)
  const coverUrl =
    tile.icon && /^https?:\/\//i.test(tile.icon) ? tile.icon : undefined

  return {
    id: pageUrl,
    pageUrl,
    title: displayTitle,
    coverUrl,
    platform: 'ps4',
    providerId: manifest.id,
    providerName: manifest.name,
    edition: region || undefined,
    uploadDate: tile.last_updated || undefined,
    detailHighlights: [
      titleId,
      ...(region ? [`Região ${region}`] : []),
      'PS4 Patch / Update'
    ]
  }
}

async function orbisPostJson<T>(
  url: string,
  payload: Record<string, unknown>,
  manifest: PluginManifest,
  signal: AbortSignal
): Promise<T | undefined> {
  const res = await NetworkGuard.safeFetch(
    url,
    {
      method: 'POST',
      headers: {
        // ORBISPatches' backend expects JSON sent with x-www-form-urlencoded header (see utils.js httpPost).
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      timeoutMs: 10000,
      signal
    },
    manifest
  )
  if (!res.ok) return undefined
  return res.json() as T
}

/**
 * Extrai cards da página de busca HTML `/search?q=<term>&p=<page>` do ORBISPatches.
 */
export function parseOrbisSearchHtml(
  html: string,
  base: string,
  manifest: PluginManifest
): GhostSearchResult[] {
  const results = new Map<string, GhostSearchResult>()
  const cardRe =
    /<a\b[^>]*href=["']\/([A-Z]{4}\d{5})["'][^>]*>([\s\S]*?)<\/a>/gi
  for (const match of html.matchAll(cardRe)) {
    const titleId = match[1].toUpperCase()
    const inner = match[2]
    const iconMatch =
      /background-image:\s*url\((['"]?)(https?:\/\/[^)'"]+)\1\)/i.exec(inner) ||
      /<img\b[^>]*src=["'](https?:\/\/[^"']+)["']/i.exec(inner)
    const nameMatch =
      /<div\b[^>]*class=["'][^"']*(?:fs-4|name|card-title)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(
        inner
      ) || /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(inner)
    const regionMatch =
      /<div\b[^>]*class=["'][^"']*bd-badge[^"']*["'][^>]*>\s*(US|EU|JP|AS|CN|KR)\s*<\/div>/i.exec(
        inner
      ) ||
      /<span\b[^>]*>\s*(US|EU|JP|AS|CN|KR)\s*<\/span>/i.exec(inner)
    const rawName = nameMatch
      ? decodeHtmlEntities(nameMatch[1].replace(/<[^>]+>/g, ' '))
      : ''
    if (!rawName || rawName.length < 2) continue
    const item = normalizeOrbisTile(
      {
        titleid: titleId,
        name: rawName,
        region: regionMatch?.[1],
        icon: iconMatch?.[2] || iconMatch?.[1]
      },
      base,
      manifest
    )
    if (item && !results.has(item.id)) {
      results.set(item.id, item)
    }
  }
  return [...results.values()]
}

export async function orbisPatchesSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const cleanQuery = query.trim()
  if (!cleanQuery) return []
  const games = new Map<string, GhostSearchResult>()

  // 1. Endpoint JSON rápido de autocomplete/busca
  try {
    const apiUrl = new URL(
      `/api/internal/search?term=${encodeURIComponent(cleanQuery)}`,
      base
    ).href
    const res = await NetworkGuard.fetchResponse(
      apiUrl,
      manifest,
      AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      { Accept: 'application/json' }
    )
    if (res.ok) {
      const data = (await res.json()) as {
        success?: boolean
        results?: OrbisTile[]
      }
      if (data?.success && Array.isArray(data.results)) {
        for (const tile of data.results) {
          const item = normalizeOrbisTile(tile, base, manifest)
          if (item && !games.has(item.id)) games.set(item.id, item)
        }
      }
    }
  } catch {
    // Fallback para página de busca completa
  }

  // 2. Página de busca completa (/search?q=...&p=1) para abranger toda a biblioteca
  if (!signal.aborted && games.size < 25) {
    try {
      const searchUrl = new URL(
        `/search?q=${encodeURIComponent(cleanQuery)}&p=1`,
        base
      ).href
      const res = await NetworkGuard.fetchResponse(
        searchUrl,
        manifest,
        AbortSignal.any([signal, AbortSignal.timeout(10000)])
      )
      if (res.ok) {
        const html = await res.text()
        for (const item of parseOrbisSearchHtml(html, base, manifest)) {
          if (!games.has(item.id)) games.set(item.id, item)
        }
      }
    } catch {
      // Mantém resultados da API JSON
    }
  }

  return [...games.values()].slice(0, 60)
}

export async function orbisPatchesCatalog(
  manifest: PluginManifest,
  base: string,
  options: { letter?: string; page?: number; theme?: string } | undefined,
  signal: AbortSignal
): Promise<{
  games: GhostSearchResult[]
  hasMore: boolean
  totalEstimated?: number
}> {
  const pageNum = Math.max(1, options?.page || 1)
  const letter = options?.letter
  const theme = options?.theme

  // Busca por letra na biblioteca completa via /search
  if (letter && letter !== 'All') {
    const queryTerm = letter === '0-9' ? '0' : letter
    const games = new Map<string, GhostSearchResult>()
    try {
      const searchUrl = new URL(
        `/search?q=${encodeURIComponent(queryTerm)}&p=${pageNum}`,
        base
      ).href
      const res = await NetworkGuard.fetchResponse(
        searchUrl,
        manifest,
        AbortSignal.any([signal, AbortSignal.timeout(10000)])
      )
      if (res.ok) {
        const html = await res.text()
        for (const item of parseOrbisSearchHtml(html, base, manifest)) {
          const matchesInitial =
            letter === '0-9'
              ? /^[0-9]/.test(item.title.trim())
              : item.title.trim().toUpperCase().startsWith(letter.toUpperCase())
          if (matchesInitial && !games.has(item.id)) {
            games.set(item.id, item)
          }
        }
      }
    } catch {
      // fallback abaixo
    }

    if (games.size === 0 && pageNum === 1) {
      const apiResults = await orbisPatchesSearch(
        manifest,
        base,
        queryTerm,
        signal
      )
      for (const item of apiResults) {
        const matchesInitial =
          letter === '0-9'
            ? /^[0-9]/.test(item.title.trim())
            : item.title.trim().toUpperCase().startsWith(letter.toUpperCase())
        if (matchesInitial && !games.has(item.id)) games.set(item.id, item)
      }
    }

    const list = [...games.values()]
    return {
      games: list,
      hasMore: list.length >= 10,
      totalEstimated: list.length > 0 ? list.length * 10 : 0
    }
  }

  // Catálogo principal via API oficial /api/internal/loadtitletiles
  const action =
    theme === 'popular' || theme === 'action'
      ? 'recently-added'
      : 'recently-updated'
  const offset = pageNum - 1
  const data = await orbisPostJson<{
    success?: boolean
    titles?: OrbisTile[]
  }>(
    new URL('/api/internal/loadtitletiles', base).href,
    { offset, action },
    manifest,
    signal
  )

  const games: GhostSearchResult[] = []
  if (data?.success && Array.isArray(data.titles)) {
    for (const tile of data.titles) {
      const item = normalizeOrbisTile(tile, base, manifest)
      if (item) games.push(item)
    }
  }

  return {
    games,
    hasMore: games.length >= 12 && offset < 8,
    totalEstimated: games.length > 0 ? 19560 : 0
  }
}

export async function orbisPatchesDetails(
  manifest: PluginManifest,
  base: string,
  pageUrl: string,
  signal: AbortSignal
): Promise<GhostSearchResult> {
  const res = await NetworkGuard.fetchResponse(
    pageUrl,
    manifest,
    AbortSignal.any([signal, AbortSignal.timeout(12000)])
  )
  if (!res.ok) {
    throw new Error(`ORBISPatches retornou HTTP ${res.status}.`)
  }
  const html = await res.text()
  const titleIdMatch =
    /\/([A-Z]{4}\d{5})(?:\/|$)/i.exec(pageUrl) ||
    /'titleid'\s*:\s*'([A-Z]{4}\d{5})'/i.exec(html)
  const titleId = titleIdMatch ? titleIdMatch[1].toUpperCase() : ''

  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)
  const ogTitle =
    /<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(
      html
    )?.[1]
  const rawName = decodeHtmlEntities(
    (h1Match?.[1] || ogTitle || titleId || 'PS4 Title')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s*[-|]\s*ORBISPatches.*$/i, '')
  )

  const ogImage =
    /<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(
      html
    )?.[1] ||
    /(https:\/\/cdn\.orbispatches\.com\/titles\/[^"')\s]+)/i.exec(html)?.[1]

  const regionMatch =
    /Region[\s\S]{0,250}?<\/strong>\s*(US|EU|JP|AS|CN|KR)\b/i.exec(html)
  const region = regionMatch?.[1]?.toUpperCase()

  const publisherMatch =
    /Publisher[\s\S]{0,160}?<\/strong>\s*([^<\n]+)/i.exec(html)
  const publisher = publisherMatch
    ? decodeHtmlEntities(publisherMatch[1])
    : undefined

  let latestVersion: string | undefined
  let latestSize: string | undefined
  let latestDate: string | undefined
  let requiredFw: string | undefined
  let patchesCount = 0
  let changelog: string | undefined

  const keyMatch = /'key'\s*:\s*'([a-f0-9]+)'/i.exec(html)
  if (titleId && keyMatch?.[1]) {
    try {
      const patchData = await orbisPostJson<{
        success?: boolean
        patches?: OrbisPatchItem[]
      }>(
        new URL('/api/internal/loadpatches', base).href,
        { titleid: titleId, key: keyMatch[1] },
        manifest,
        signal
      )
      if (patchData?.success && Array.isArray(patchData.patches)) {
        patchesCount = patchData.patches.length
        const latest =
          patchData.patches.find((p) => p.is_latest) || patchData.patches[0]
        if (latest) {
          if (latest.version) latestVersion = `v${latest.version}`
          if (latest.filesize) latestSize = latest.filesize
          if (latest.creation_date) latestDate = latest.creation_date
          if (latest.required_firmware) requiredFw = latest.required_firmware
          if (latest.changelog_preview) changelog = latest.changelog_preview
        }
      }
    } catch {
      // Detalhes básicos continuam disponíveis
    }
  }

  const highlights: string[] = []
  if (titleId) highlights.push(titleId)
  if (region) highlights.push(`Região ${region}`)
  if (patchesCount > 0)
    highlights.push(`${patchesCount} ${patchesCount === 1 ? 'patch' : 'patches'}`)
  if (requiredFw) highlights.push(`FW ${requiredFw}+`)

  const descriptionParts = [
    `Patches oficiais de PlayStation 4 via ORBISPatches (${titleId || 'PS4'}).`
  ]
  if (changelog) {
    descriptionParts.push(`Notas da versão ${latestVersion || ''}: ${changelog}`)
  }

  const displayTitle =
    titleId && !rawName.includes(titleId)
      ? region
        ? `${rawName} [${titleId} · ${region}]`
        : `${rawName} [${titleId}]`
      : rawName

  return {
    id: canonicalSourceUrl(manifest.id, pageUrl),
    pageUrl: canonicalSourceUrl(manifest.id, pageUrl),
    title: displayTitle,
    version: latestVersion,
    size: latestSize,
    releaseDate: latestDate,
    uploadDate: latestDate,
    publisher,
    coverUrl: ogImage && /^https?:\/\//i.test(ogImage) ? ogImage : undefined,
    platform: 'ps4',
    edition: region,
    providerId: manifest.id,
    providerName: manifest.name,
    description: descriptionParts.join('\n\n'),
    detailHighlights: highlights
  }
}
