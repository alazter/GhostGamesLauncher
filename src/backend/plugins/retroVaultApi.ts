import type { GhostSearchResult, PluginManifest } from 'common/types/plugins'
import { detectPlatformFromTitleOrUrl } from 'common/externalPlatform'
import { NetworkGuard } from './networkGuard'
import { canonicalSourceUrl } from './sourceSettings'
import {
  readSourcePageInSession,
  SourceVerificationRequiredError
} from './sourceBrowserSession'

export const RETROVAULT_SOURCE_ID = 'com.ghost.retrovault-source'

function decodeHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function slugToTitle(slug: string): string {
  return slug
    .replace(/-c\d+$/i, '')
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Faz parse dos cards de ROMs do RetroVault (`/roms`, `/search?q=...`, `/console/...`).
 */
export function parseRetroVaultHtml(
  html: string,
  base: string,
  manifest: PluginManifest
): GhostSearchResult[] {
  const results = new Map<string, GhostSearchResult>()
  const cleaned = html
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, '')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, '')

  // Procura anchors para /rom/<slug> com contexto local de card (capa + console + título)
  const linkRe =
    /<a\b[^>]*href=["']((?:https?:\/\/retrovault\.ch)?\/rom\/([a-z0-9-]+)\/?)["'][^>]*>([\s\S]*?)<\/a>/gi

  for (const match of cleaned.matchAll(linkRe)) {
    const rawHref = match[1]
    const slug = match[2]
    const inner = match[3]
    const pageUrl = canonicalSourceUrl(manifest.id, new URL(rawHref, base).href)

    const idx = match.index ?? 0
    // Isola o bloco do card atual sem invadir cards vizinhos
    const prevRom = cleaned.lastIndexOf('/rom/', Math.max(0, idx - 1))
    const nextRom = cleaned.indexOf('/rom/', idx + match[0].length)
    const startBound = Math.max(
      Math.max(0, idx - 400),
      prevRom >= 0 ? prevRom + 5 : 0
    )
    const endBound = Math.min(
      cleaned.length,
      idx + match[0].length + 400,
      nextRom >= 0 ? nextRom : cleaned.length
    )
    const context = cleaned.slice(startBound, endBound)
    // Prioriza o trecho imediatamente anterior/interno ao link do card
    const localCardStart = Math.max(
      startBound,
      cleaned.lastIndexOf('<div', idx),
      cleaned.lastIndexOf('<article', idx),
      cleaned.lastIndexOf('<li', idx)
    )
    const localCardEnd = Math.min(
      endBound,
      cleaned.indexOf('</div>', idx + match[0].length) >= 0
        ? cleaned.indexOf('</div>', idx + match[0].length) + 6
        : endBound
    )
    const cardContext = cleaned.slice(localCardStart, localCardEnd) || context

    const titleFromHeading =
      /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(inner)?.[1] ||
      /<(?:span|div|p)\b[^>]*class=["'][^"']*(?:title|name)[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div|p)>/i.exec(
        inner
      )?.[1]
    const rawInnerText = decodeHtml(inner)
    const title =
      (titleFromHeading ? decodeHtml(titleFromHeading) : '') ||
      (rawInnerText.length >= 2 && rawInnerText.length <= 140
        ? rawInnerText
        : '') ||
      slugToTitle(slug)

    if (!title || title.length < 2) continue

    const imgMatch =
      /<img\b[^>]*(?:data-src|src)=["']([^"']+)["']/i.exec(inner) ||
      /<img\b[^>]*(?:data-src|src)=["']([^"']+)["']/i.exec(cardContext)
    let coverUrl: string | undefined
    if (imgMatch?.[1] && !/^data:/i.test(imgMatch[1])) {
      try {
        const resolved = new URL(imgMatch[1].replace(/&amp;/g, '&'), base).href
        if (/^https?:\/\//i.test(resolved)) coverUrl = resolved
      } catch {
        // ignore invalid cover
      }
    }

    const consoleHint =
      /\/console\/([a-z0-9-]+)/i.exec(cardContext)?.[1] ||
      /<span\b[^>]*class=["'][^"']*(?:console|platform|badge)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(
        cardContext
      )?.[1] ||
      ''
    const platform = detectPlatformFromTitleOrUrl(
      `${title} ${decodeHtml(consoleHint)}`,
      `${pageUrl} ${consoleHint}`,
      'retro'
    )

    const sizeMatch =
      /\b(\d+(?:[.,]\d+)?\s*(?:GB|MB|KB|Go|Mo|Ko))\b/i.exec(cardContext)?.[1]

    const existing = results.get(pageUrl)
    if (!existing || (!existing.coverUrl && coverUrl)) {
      results.set(pageUrl, {
        id: pageUrl,
        pageUrl,
        title,
        coverUrl: coverUrl || existing?.coverUrl,
        size: sizeMatch || existing?.size,
        platform,
        providerId: manifest.id,
        providerName: manifest.name
      })
    }
  }

  return [...results.values()]
}

async function fetchRetroVaultPage(
  manifest: PluginManifest,
  url: string,
  signal: AbortSignal
): Promise<string> {
  // 1. Tenta HTTP direto (se a rota estiver aberta)
  try {
    const res = await NetworkGuard.fetchResponse(
      url,
      manifest,
      AbortSignal.any([signal, AbortSignal.timeout(7000)])
    )
    if (res.ok) {
      const html = await res.text()
      if (html && !/\/jsc-token/i.test(html)) return html
    }
  } catch {
    // Segue para sessão Electron
  }

  // 2. Sessão Electron persistente (executa o JS de sessão natural do RetroVault automaticamente)
  const sessionRes = await readSourcePageInSession(manifest.id, url, signal)
  if (sessionRes.html) return sessionRes.html
  if (sessionRes.verificationRequired) {
    throw new SourceVerificationRequiredError(manifest.id, manifest.name)
  }
  throw new Error('Não foi possível ler o catálogo do RetroVault.')
}

export async function retroVaultSearch(
  manifest: PluginManifest,
  base: string,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const clean = query.trim()
  if (!clean) return []
  const searchUrl = new URL(
    `/search?q=${encodeURIComponent(clean)}`,
    base
  ).href
  const html = await fetchRetroVaultPage(manifest, searchUrl, signal)
  return parseRetroVaultHtml(html, base, manifest).slice(0, 80)
}

export async function retroVaultCatalog(
  manifest: PluginManifest,
  base: string,
  options: { letter?: string; page?: number; theme?: string } | undefined,
  signal: AbortSignal
): Promise<{
  games: GhostSearchResult[]
  hasMore: boolean
  totalEstimated?: number
  verificationRequired?: boolean
  error?: string
}> {
  const pageNum = Math.max(1, options?.page || 1)
  const letter = options?.letter
  const theme = options?.theme

  let targetUrl: string
  if (letter && letter !== 'All') {
    const q = letter === '0-9' ? '0' : letter
    targetUrl = new URL(
      `/search?q=${encodeURIComponent(q)}&page=${pageNum}`,
      base
    ).href
  } else if (theme === 'action') {
    targetUrl = new URL(`/console/ps4?page=${pageNum}`, base).href
  } else if (theme === 'rpg') {
    targetUrl = new URL(`/console/ps2?page=${pageNum}`, base).href
  } else if (theme === 'coop') {
    targetUrl = new URL(`/console/switch?page=${pageNum}`, base).href
  } else {
    targetUrl = new URL(
      pageNum > 1 ? `/roms?page=${pageNum}` : '/roms',
      base
    ).href
  }

  try {
    const html = await fetchRetroVaultPage(manifest, targetUrl, signal)
    let games = parseRetroVaultHtml(html, base, manifest)
    if (letter && letter !== 'All') {
      if (letter === '0-9') {
        games = games.filter((g) => /^[0-9]/.test(g.title.trim()))
      } else {
        const up = letter.toUpperCase()
        games = games.filter((g) => g.title.trim().toUpperCase().startsWith(up))
      }
    }
    return {
      games,
      hasMore:
        games.length >= 10 || /page=\d+|rel=["']next["']/i.test(html),
      totalEstimated: games.length > 0 ? 127996 : 0
    }
  } catch (err) {
    if (err instanceof SourceVerificationRequiredError) {
      return {
        games: [],
        hasMore: false,
        totalEstimated: 0,
        verificationRequired: true,
        error: err.message
      }
    }
    throw err
  }
}

export async function retroVaultDetails(
  manifest: PluginManifest,
  base: string,
  pageUrl: string,
  signal: AbortSignal
): Promise<GhostSearchResult> {
  const canonical = canonicalSourceUrl(manifest.id, pageUrl)
  const slug = /\/rom\/([a-z0-9-]+)/i.exec(canonical)?.[1] || ''
  let title = slug ? slugToTitle(slug) : 'RetroVault ROM'
  let coverUrl: string | undefined
  let size: string | undefined
  let description: string | undefined
  let platform = detectPlatformFromTitleOrUrl(title, canonical, 'retro')

  try {
    const html = await fetchRetroVaultPage(manifest, canonical, signal)
    const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]
    if (h1) {
      const clean = decodeHtml(h1)
      if (clean.length > 1) title = clean
    }
    const ogImg =
      /<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(
        html
      )?.[1]
    if (ogImg && /^https?:\/\//i.test(ogImg)) coverUrl = ogImg
    const ogDesc =
      /<meta\b[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i.exec(
        html
      )?.[1]
    if (ogDesc) description = decodeHtml(ogDesc)
    const consoleLink = /\/console\/([a-z0-9-]+)/i.exec(html)?.[1]
    if (consoleLink) {
      platform = detectPlatformFromTitleOrUrl(
        `${title} ${consoleLink}`,
        `${canonical} ${consoleLink}`,
        platform
      )
    }
    const sizeMatch =
      /\b(\d+(?:[.,]\d+)?\s*(?:GB|MB|KB|Go|Mo))\b/i.exec(html)?.[1]
    if (sizeMatch) size = sizeMatch
  } catch {
    // Mantém dados básicos derivados da URL
  }

  return {
    id: canonical,
    pageUrl: canonical,
    title,
    coverUrl,
    size,
    platform,
    providerId: manifest.id,
    providerName: manifest.name,
    description:
      description ||
      `ROM disponível no RetroVault (${title}). Clique em Baixar para capturar o arquivo pela janela isolada do Ghost.`
  }
}
