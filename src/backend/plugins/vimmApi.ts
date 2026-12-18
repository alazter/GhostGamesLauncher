import type {
  ExternalGamePlatform,
  GhostSearchResult,
  PluginManifest
} from 'common/types/plugins'
import { NetworkGuard } from './networkGuard'
import { canonicalSourceUrl } from './sourceSettings'
import { readSourcePageInSession } from './sourceBrowserSession'

export const VIMM_SOURCE_ID = 'com.ghost.vimm-source'

const VIMM_SYSTEM_TO_PLATFORM: Record<string, ExternalGamePlatform> = {
  ps1: 'ps1',
  playstation: 'ps1',
  ps2: 'ps2',
  ps3: 'ps3',
  psp: 'psp',
  gamecube: 'gc',
  wii: 'wii',
  wiiware: 'wii',
  wiiu: 'wiiu',
  n64: 'n64',
  snes: 'snes',
  nes: 'nes',
  gba: 'gba',
  gb: 'gb',
  gbc: 'gb',
  ds: 'nds',
  '3ds': '3ds',
  dreamcast: 'dc',
  saturn: 'saturn',
  genesis: 'genesis',
  sms: 'retro',
  gg: 'retro',
  xbox: 'xbox',
  xbox360: 'x360'
}

const VIMM_CATALOG_SYSTEMS: Record<string, string[]> = {
  all: [
    'PS2',
    'GameCube',
    'Wii',
    'PS3',
    'PS1',
    'PSP',
    'N64',
    'GBA',
    'DS',
    'SNES',
    'Dreamcast',
    'Xbox',
    'WiiU',
    'Genesis',
    'NES',
    'Saturn',
    'Xbox360'
  ],
  popular: ['PS2', 'GameCube', 'Wii', 'PS3', 'PSP', 'N64', 'GBA', 'PS1'],
  action: ['PS2', 'PS3', 'Xbox', 'Xbox360', 'PS1', 'PSP', 'Dreamcast'],
  rpg: ['SNES', 'PS1', 'PS2', 'GBA', 'DS', 'GameCube', 'PSP'],
  coop: ['GameCube', 'Wii', 'N64', 'WiiU', 'PS2', 'Xbox']
}

function decodeHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim()
}

export function mapVimmSystemToPlatform(system?: string): ExternalGamePlatform {
  const key = (system || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return VIMM_SYSTEM_TO_PLATFORM[key] || 'retro'
}

export function vimmBoxArtUrl(vaultId: string): string {
  return `https://dl.vimm.net/image.php?type=box&id=${vaultId}`
}

/**
 * Faz parse das tabelas de busca (`/vault/?p=list&q=...` ou `section=...`) e páginas
 * de sistema (`/vault/PS2`, `/vault/GameCube/A`) do Vimm's Lair.
 */
export function parseVimmListHtml(
  html: string,
  base: string,
  manifest: PluginManifest,
  fallbackSystem?: string
): GhostSearchResult[] {
  const results = new Map<string, GhostSearchResult>()

  // 1. Linhas de tabela com link /vault/<id> (listagens de busca e letras)
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  for (const rowMatch of html.matchAll(rowRe)) {
    const row = rowMatch[1]
    const linkMatch =
      /<a\b[^>]*href=["']\/vault\/(\d+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(row)
    if (!linkMatch) continue
    const vaultId = linkMatch[1]
    const title = decodeHtml(linkMatch[2])
    if (!title || title.length < 2) continue

    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(
      (m) => m[1]
    )

    let system = fallbackSystem || ''
    let version: string | undefined
    const regions: string[] = []

    if (cells.length >= 2) {
      const firstCellText = decodeHtml(cells[0])
      if (firstCellText && !cells[0].includes(`/vault/${vaultId}`)) {
        system = firstCellText
      }
      for (const flag of row.matchAll(
        /<img\b[^>]*class=["'][^"']*flag[^"']*["'][^>]*title=["']([^"']+)["']/gi
      )) {
        const reg = decodeHtml(flag[1])
        if (reg && !regions.includes(reg)) regions.push(reg)
      }
      for (const cell of cells) {
        const plain = decodeHtml(cell)
        if (/^\d+\.\d+(?:\.\d+)?$/.test(plain)) {
          version = `v${plain}`
        }
      }
    }

    const platform = mapVimmSystemToPlatform(system)
    const pageUrl = canonicalSourceUrl(
      manifest.id,
      new URL(`/vault/${vaultId}`, base).href
    )
    const regionLabel = regions.length ? regions.slice(0, 2).join(', ') : undefined
    const highlights = [
      ...(system ? [system] : []),
      ...(regionLabel ? [regionLabel] : []),
      ...(version ? [version] : [])
    ]

    if (!results.has(pageUrl)) {
      results.set(pageUrl, {
        id: pageUrl,
        pageUrl,
        title,
        version,
        coverUrl: vimmBoxArtUrl(vaultId),
        platform,
        edition: regionLabel,
        providerId: manifest.id,
        providerName: manifest.name,
        detailHighlights: highlights.length ? highlights : undefined
      })
    }
  }

  // 2. Links avulsos em listas "Most Downloaded" / "Top Rated" da página de sistema (/vault/PS2)
  if (results.size === 0) {
    const linkRe =
      /<a\b[^>]*href=["']\/vault\/(\d+)["'][^>]*>([\s\S]*?)<\/a>/gi
    const platform = mapVimmSystemToPlatform(fallbackSystem)
    for (const match of html.matchAll(linkRe)) {
      const vaultId = match[1]
      const title = decodeHtml(match[2])
      if (!title || title.length < 2) continue
      const pageUrl = canonicalSourceUrl(
        manifest.id,
        new URL(`/vault/${vaultId}`, base).href
      )
      if (!results.has(pageUrl)) {
        results.set(pageUrl, {
          id: pageUrl,
          pageUrl,
          title,
          coverUrl: vimmBoxArtUrl(vaultId),
          platform,
          providerId: manifest.id,
          providerName: manifest.name,
          detailHighlights: fallbackSystem ? [fallbackSystem] : undefined
        })
      }
    }
  }

  return [...results.values()]
}

export async function vimmSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const clean = query.trim()
  if (!clean) return []
  const searchUrl = new URL(
    `/vault/?p=list&q=${encodeURIComponent(clean)}`,
    base
  ).href
  const res = await NetworkGuard.fetchResponse(
    searchUrl,
    manifest,
    AbortSignal.any([signal, AbortSignal.timeout(14000)])
  )
  if (!res.ok) {
    throw new Error(`Vimm's Lair retornou HTTP ${res.status}.`)
  }
  const html = await res.text()
  return parseVimmListHtml(html, base, manifest).slice(0, 80)
}

export async function vimmCatalog(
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
  const theme = options?.theme || 'all'

  // Filtro alfabético global via /vault/?p=list&section=<letter>
  if (letter && letter !== 'All') {
    const section = letter === '0-9' ? 'number' : letter.toUpperCase()
    const url = new URL(
      `/vault/?p=list&section=${encodeURIComponent(section)}`,
      base
    ).href
    const res = await NetworkGuard.fetchResponse(
      url,
      manifest,
      AbortSignal.any([signal, AbortSignal.timeout(14000)])
    )
    if (!res.ok) return { games: [], hasMore: false, totalEstimated: 0 }
    const html = await res.text()
    const all = parseVimmListHtml(html, base, manifest)
    const pageSize = 30
    const start = (pageNum - 1) * pageSize
    const slice = all.slice(start, start + pageSize)
    return {
      games: slice,
      hasMore: start + pageSize < all.length,
      totalEstimated: all.length
    }
  }

  // Sem letra: rotaciona os consoles principais do Vault por página
  const systems = VIMM_CATALOG_SYSTEMS[theme] || VIMM_CATALOG_SYSTEMS.all
  const system = systems[(pageNum - 1) % systems.length]
  const url = new URL(`/vault/${encodeURIComponent(system)}`, base).href
  const res = await NetworkGuard.fetchResponse(
    url,
    manifest,
    AbortSignal.any([signal, AbortSignal.timeout(14000)])
  )
  if (!res.ok) return { games: [], hasMore: false, totalEstimated: 0 }
  const html = await res.text()
  const games = parseVimmListHtml(html, base, manifest, system)
  return {
    games,
    hasMore: pageNum < systems.length,
    totalEstimated: systems.length * 400
  }
}

export async function vimmDetails(
  manifest: PluginManifest,
  base: string,
  pageUrl: string,
  signal: AbortSignal
): Promise<GhostSearchResult> {
  const canonical = canonicalSourceUrl(manifest.id, pageUrl)
  const vaultId = /\/vault\/(\d+)/i.exec(canonical)?.[1] || ''
  let title = vaultId ? `Vimm's Lair #${vaultId}` : "Vimm's Lair"
  let size: string | undefined
  let version: string | undefined
  let platform: ExternalGamePlatform = 'retro'
  let description: string | undefined

  // Tenta ler detalhes da página via sessão isolada (caso já verificada) sem falhar se Turnstile estiver ativo
  try {
    const sessionRead = await readSourcePageInSession(
      manifest.id,
      canonical,
      AbortSignal.any([signal, AbortSignal.timeout(8000)])
    )
    if (sessionRead.html) {
      const html = sessionRead.html
      const h2 =
        /<span\b[^>]*class=["'][^"']*sectionTitle[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(
          html
        )?.[1] || /<h2\b[^>]*>([\s\S]*?)<\/h2>/i.exec(html)?.[1]
      if (h2) {
        const clean = decodeHtml(h2)
        if (clean.length > 1) title = clean
      }
      const sysMatch =
        /<div\b[^>]*class=["'][^"']*sectionTitle[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(
          html
        )?.[1]
      if (sysMatch) {
        platform = mapVimmSystemToPlatform(decodeHtml(sysMatch))
      }
      const sizeMatch = /id=["']dl_size["'][^>]*>([\s\S]*?)<\//i.exec(html)?.[1]
      if (sizeMatch) size = decodeHtml(sizeMatch)
      const verMatch =
        /<td[^>]*>\s*Version\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i.exec(
          html
        )?.[1]
      if (verMatch) {
        const v = decodeHtml(verMatch)
        if (v) version = /^v/i.test(v) ? v : `v${v}`
      }
      description = `ROM preservada no Vimm's Lair${size ? ` (${size})` : ''}. Clique em Baixar para capturar o arquivo pela janela isolada do Ghost.`
    }
  } catch {
    // Mantém dados básicos + capa oficial
  }

  return {
    id: canonical,
    pageUrl: canonical,
    title,
    version,
    size,
    coverUrl: vaultId ? vimmBoxArtUrl(vaultId) : undefined,
    platform,
    providerId: manifest.id,
    providerName: manifest.name,
    description:
      description ||
      "ROM preservada no Vimm's Lair. Ao iniciar o download, o Ghost abre a página do Vault na sessão isolada para capturar o arquivo diretamente."
  }
}
