import { createWriteStream, existsSync } from 'fs'
import { mkdir, readFile, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import { pipeline } from 'stream/promises'
import { Readable } from 'stream'
import type { GhostSearchResult, PluginManifest } from 'common/types/plugins'
import { userDataPath } from 'backend/constants/paths'

export const WIIU_DOWNLOADER_SOURCE_ID = 'com.ghost.wiiudownloader-source'
export const WIIU_NUS_DIRECT_ID = 'wiiu-nus-direct'
export const WIIU_DOWNLOADER_REPO_URL =
  'https://github.com/Xpl0itU/WiiUDownloader'

const NUS_BASE_URL = 'http://ccs.cdn.c.shop.nintendowifi.net/ccs/download'
const WIIUBREW_TITLE_DB_URL = 'https://wiiubrew.org/wiki/Title_database'
const NAPI_TITLE_DB_URL = 'https://napi.v10lator.de/db?t=go'
const OS_V10_CETK_URL = `${NUS_BASE_URL}/000500101000400a/cetk`
const DB_CACHE_TTL_MS = 24 * 60 * 60 * 1000

export type WiiuTitleCategory = 'game' | 'update' | 'dlc' | 'demo'

export interface WiiuTitleEntry {
  titleId: string
  name: string
  productCode?: string
  region: string
  version?: string
  category: WiiuTitleCategory
  cdnAvailable: boolean
}

export interface WiiuTmdContent {
  id: number
  index: number
  type: number
  size: bigint
  hash: Buffer
}

export interface WiiuParsedTmd {
  version: number
  titleId: string
  titleVersion: number
  contentCount: number
  contents: WiiuTmdContent[]
  certificate1: Buffer
  certificate2: Buffer
  totalDownloadBytes: number
}

let memoryCatalog: { loadedAt: number; entries: WiiuTitleEntry[] } | undefined
let catalogLoadInFlight: Promise<WiiuTitleEntry[]> | undefined
let cachedDefaultCert: Buffer | undefined

function cacheFilePath(): string {
  return join(userDataPath, 'wiiudownloader_titles_cache.json')
}

function decodeHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function categoryFromTitleId(titleId: string): WiiuTitleCategory | undefined {
  const high = titleId.slice(0, 8).toUpperCase()
  if (high === '00050000') return 'game'
  if (high === '0005000E') return 'update'
  if (high === '0005000C') return 'dlc'
  if (high === '00050002') return 'demo'
  return undefined
}

export function categoryLabelPt(cat: WiiuTitleCategory): string {
  switch (cat) {
    case 'update':
      return 'Update'
    case 'dlc':
      return 'DLC'
    case 'demo':
      return 'Demo'
    default:
      return 'Jogo'
  }
}

export function wiiuTitlePageUrl(titleId: string): string {
  return `${WIIU_DOWNLOADER_REPO_URL}?titleId=${titleId.toLowerCase()}`
}

export function extractWiiuTitleId(value: string): string | undefined {
  const fromQuery = /[?&]titleId=([0-9a-f]{16})\b/i.exec(value)?.[1]
  if (fromQuery) return fromQuery.toLowerCase()
  const raw = /\b(000500(?:00|02|0c|0e)[0-9a-f]{8})\b/i.exec(
    value.replace(/-/g, '')
  )?.[1]
  return raw ? raw.toLowerCase() : undefined
}

/**
 * Faz parse do arquivo `db.go` (formato do `Xpl0itU/WiiUDownloader` / `napi.v10lator.de/db?t=go`).
 */
export function parseWiiuGoTitleDb(source: string): WiiuTitleEntry[] {
  const entries = new Map<string, WiiuTitleEntry>()
  const entryRe =
    /\{\s*Name:\s*"((?:[^"\\]|\\.)*)"\s*,\s*TitleID:\s*0x([0-9a-fA-F]+)\s*,\s*Region:\s*(?:MCP_REGION_([A-Z]+)|(\d+|0x[0-9a-fA-F]+))/g
  const regionMap: Record<string, string> = {
    JAPAN: 'JPN',
    USA: 'USA',
    EUROPE: 'EUR',
    CHINA: 'CHN',
    KOREA: 'KOR',
    TAIWAN: 'TWN',
    '1': 'JPN',
    '2': 'USA',
    '4': 'EUR',
    '16': 'CHN',
    '32': 'KOR',
    '64': 'TWN'
  }
  for (const match of source.matchAll(entryRe)) {
    const titleId = match[2].padStart(16, '0').toLowerCase()
    const category = categoryFromTitleId(titleId)
    if (!category) continue
    const name = match[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim()
    if (!name) continue
    const region = regionMap[match[3] || match[4] || ''] || 'ALL'
    if (!entries.has(titleId)) {
      entries.set(titleId, {
        titleId,
        name,
        region,
        category,
        cdnAvailable: true
      })
    }
  }
  return [...entries.values()]
}

/**
 * Faz parse da tabela pública do WiiUBrew Title Database (`https://wiiubrew.org/wiki/Title_database`).
 */
export function parseWiiuBrewTitleDb(html: string): WiiuTitleEntry[] {
  const entries = new Map<string, WiiuTitleEntry>()
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  const cellRe = /<td\b[^>]*>([\s\S]*?)<\/td>/gi

  for (const rowMatch of html.matchAll(rowRe)) {
    const cells: string[] = []
    for (const c of rowMatch[1].matchAll(cellRe)) {
      cells.push(decodeHtml(c[1]))
    }
    if (cells.length < 2) continue
    const normalizedId = cells[0].replace(/[^0-9a-fA-F]/g, '').toLowerCase()
    if (normalizedId.length !== 16) continue
    const category = categoryFromTitleId(normalizedId)
    if (!category) continue
    const name = (cells[1] || '').trim()
    if (!name || /^-+$|^unknown$/i.test(name)) continue

    let productCode: string | undefined
    let region = 'ALL'
    let version: string | undefined
    let cdnAvailable = true

    for (let i = 2; i < cells.length; i++) {
      const val = cells[i]
      if (!val) continue
      if (!productCode && /^WUP-[A-Z]-[A-Z0-9]{4}$/i.test(val)) {
        productCode = val.toUpperCase()
      } else if (/^(?:USA|EUR|JPN|KOR|CHN|TWN|ALL|EUR\/USA)$/i.test(val)) {
        region = val.toUpperCase()
      } else if (!version && /^v\d+(?:,\s*v\d+)*$/i.test(val)) {
        const parts = val.split(',').map((s) => s.trim())
        version = parts[parts.length - 1]
      } else if (/^no$/i.test(val) && i === cells.length - 1) {
        cdnAvailable = false
      }
    }

    if (!entries.has(normalizedId)) {
      entries.set(normalizedId, {
        titleId: normalizedId,
        name,
        productCode,
        region,
        version,
        category,
        cdnAvailable
      })
    }
  }
  return [...entries.values()]
}

async function fetchText(
  url: string,
  signal: AbortSignal,
  userAgent = 'WiiUDownloader'
): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': userAgent },
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)])
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`)
  return res.text()
}

export async function loadWiiuTitleDatabase(
  signal: AbortSignal = AbortSignal.timeout(25000)
): Promise<WiiuTitleEntry[]> {
  if (memoryCatalog && Date.now() - memoryCatalog.loadedAt < DB_CACHE_TTL_MS) {
    return memoryCatalog.entries
  }

  // Tenta cache em disco (24h)
  try {
    const file = cacheFilePath()
    if (existsSync(file)) {
      const info = await stat(file)
      if (Date.now() - info.mtimeMs < DB_CACHE_TTL_MS) {
        const parsed = JSON.parse(await readFile(file, 'utf8')) as WiiuTitleEntry[]
        if (Array.isArray(parsed) && parsed.length > 100) {
          memoryCatalog = { loadedAt: info.mtimeMs, entries: parsed }
          return parsed
        }
      }
    }
  } catch {
    // Recarrega da rede
  }

  if (catalogLoadInFlight) return catalogLoadInFlight

  catalogLoadInFlight = (async () => {
    let entries: WiiuTitleEntry[] = []

    // 1. Fonte principal do WiiUDownloader (napi.v10lator.de)
    try {
      const goSource = await fetchText(
        NAPI_TITLE_DB_URL,
        signal,
        'NUSspliBuilder/2.2'
      )
      entries = parseWiiuGoTitleDb(goSource)
    } catch {
      // Fallback garantido para WiiUBrew Title Database
    }

    // 2. Fallback público WiiUBrew (HTTP 200 direto)
    if (entries.length < 100) {
      const html = await fetchText(
        WIIUBREW_TITLE_DB_URL,
        signal,
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GhostLauncher/1.0'
      )
      entries = parseWiiuBrewTitleDb(html)
    }

    if (entries.length > 0) {
      // Prioriza Jogos > Updates > DLC > Demos e região USA > EUR > JPN
      const catRank: Record<WiiuTitleCategory, number> = {
        game: 0,
        update: 1,
        dlc: 2,
        demo: 3
      }
      const regRank = (r: string) =>
        r === 'USA' ? 0 : r === 'EUR' ? 1 : r === 'JPN' ? 2 : 3
      entries.sort((a, b) => {
        const c = catRank[a.category] - catRank[b.category]
        if (c !== 0) return c
        const r = regRank(a.region) - regRank(b.region)
        if (r !== 0) return r
        return a.name.localeCompare(b.name)
      })
      memoryCatalog = { loadedAt: Date.now(), entries }
      try {
        await writeFile(cacheFilePath(), JSON.stringify(entries), 'utf8')
      } catch {
        // Cache em disco é opcional
      }
    }

    return entries
  })()

  try {
    return await catalogLoadInFlight
  } finally {
    catalogLoadInFlight = undefined
  }
}

export function entryToSearchResult(
  entry: WiiuTitleEntry,
  manifest: PluginManifest
): GhostSearchResult {
  const pageUrl = wiiuTitlePageUrl(entry.titleId)
  const catText = categoryLabelPt(entry.category)
  const suffix =
    entry.category === 'game'
      ? `[${entry.region}]`
      : `[${catText} · ${entry.region}]`
  const title = `${entry.name} ${suffix}`
  return {
    id: pageUrl,
    pageUrl,
    title,
    version: entry.version,
    platform: 'wiiu',
    edition: entry.region,
    genre: catText,
    providerId: manifest.id,
    providerName: manifest.name,
    description: `Título Wii U (${catText}) — Title ID: ${entry.titleId.toUpperCase()}${entry.productCode ? ` · Código: ${entry.productCode}` : ''} · Região: ${entry.region}. Download direto via Nintendo NUS (compatível com WiiUDownloader / Cemu / WUP Installer).`,
    detailHighlights: [
      entry.titleId.toUpperCase(),
      `Região ${entry.region}`,
      catText,
      ...(entry.productCode ? [entry.productCode] : [])
    ]
  }
}

export async function wiiuDownloaderSearch(
  manifest: PluginManifest,
  query: string,
  signal: AbortSignal
): Promise<GhostSearchResult[]> {
  const clean = query.trim().toLowerCase()
  if (!clean) return []
  const compact = clean.replace(/[^a-z0-9]/g, '')
  const tokens = clean.split(/\s+/).filter(Boolean)
  const entries = await loadWiiuTitleDatabase(signal)

  const scored: Array<{ entry: WiiuTitleEntry; score: number }> = []
  for (const entry of entries) {
    if (!entry.cdnAvailable) continue
    const lowerName = entry.name.toLowerCase()
    const idMatch = compact.length >= 6 && entry.titleId.includes(compact)
    const codeMatch =
      entry.productCode && entry.productCode.toLowerCase().includes(clean)
    const allTokens = tokens.every((t) => lowerName.includes(t))
    if (!idMatch && !codeMatch && !allTokens) continue

    let score = 0
    if (idMatch || codeMatch) score += 100
    if (lowerName === clean) score += 80
    else if (lowerName.startsWith(clean)) score += 40
    if (entry.category === 'game') score += 25
    if (entry.region === 'USA') score += 10
    else if (entry.region === 'EUR') score += 5
    scored.push({ entry, score })
  }

  scored.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
  return scored
    .slice(0, 80)
    .map(({ entry }) => entryToSearchResult(entry, manifest))
}

export async function wiiuDownloaderCatalog(
  manifest: PluginManifest,
  options: { letter?: string; page?: number; theme?: string } | undefined,
  signal: AbortSignal
): Promise<{
  games: GhostSearchResult[]
  hasMore: boolean
  totalEstimated?: number
}> {
  const pageNum = Math.max(1, options?.page || 1)
  const pageSize = 24
  const letter = options?.letter
  const theme = options?.theme

  const entries = await loadWiiuTitleDatabase(signal)
  let filtered = entries.filter((e) => e.cdnAvailable)

  if (theme === 'action') {
    filtered = filtered.filter((e) => e.category === 'update')
  } else if (theme === 'rpg') {
    filtered = filtered.filter((e) => e.category === 'dlc')
  } else if (theme === 'coop') {
    filtered = filtered.filter((e) => e.category === 'demo')
  } else {
    filtered = filtered.filter((e) => e.category === 'game')
  }

  if (letter && letter !== 'All') {
    if (letter === '0-9') {
      filtered = filtered.filter((e) => /^[0-9]/.test(e.name.trim()))
    } else {
      const upper = letter.toUpperCase()
      filtered = filtered.filter((e) =>
        e.name.trim().toUpperCase().startsWith(upper)
      )
    }
  }

  const start = (pageNum - 1) * pageSize
  const slice = filtered.slice(start, start + pageSize)
  return {
    games: slice.map((entry) => entryToSearchResult(entry, manifest)),
    hasMore: start + pageSize < filtered.length,
    totalEstimated: filtered.length
  }
}

function formatBytesHuman(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Não informado'
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * Faz parse binário do TMD do Nintendo NUS (Wii U v1 e Wii v0) conforme `Xpl0itU/WiiUDownloader`.
 */
export function parseWiiuTmd(data: Buffer): WiiuParsedTmd {
  if (data.length < 0x1e4) {
    throw new Error('Arquivo TMD inválido ou incompleto.')
  }
  const version = data.readUInt8(0x180)
  if (version !== 0 && version !== 1) {
    throw new Error(`Versão de TMD desconhecida: ${version}`)
  }
  const titleId = data.subarray(0x18c, 0x194).toString('hex').toLowerCase()
  const titleVersion = data.readUInt16BE(0x1dc)
  const contentCount = data.readUInt16BE(0x1de)

  const contentStart = version === 1 ? 0xb04 : 0x1e4
  const contentStride = version === 1 ? 0x30 : 0x24
  const hashSize = version === 1 ? 0x20 : 0x14

  const contentsEnd = contentStart + contentStride * contentCount
  if (data.length < contentsEnd) {
    throw new Error('TMD truncado ao ler a tabela de conteúdos.')
  }

  const contents: WiiuTmdContent[] = []
  let totalDownloadBytes = 0
  for (let i = 0; i < contentCount; i++) {
    const offset = contentStart + contentStride * i
    const id = data.readUInt32BE(offset)
    const index = data.readUInt16BE(offset + 4)
    const type = data.readUInt16BE(offset + 6)
    const size = data.readBigUInt64BE(offset + 8)
    const hash = Buffer.from(data.subarray(offset + 16, offset + 16 + hashSize))
    contents.push({ id, index, type, size, hash })

    const rawSize = Number(size)
    // Conteúdos com flag hashed (0x0002) têm tamanho múltiplo de 0x10000 e acompanham .h3
    if ((type & 0x0002) === 0x0002) {
      const blocks = Math.ceil(rawSize / 0x10000)
      totalDownloadBytes += rawSize + Math.ceil(blocks / 16) * 20
    } else {
      totalDownloadBytes += rawSize
    }
  }

  // Certificados embutidos logo após a tabela de conteúdos no TMD v1
  let certificate1 = Buffer.alloc(0)
  let certificate2 = Buffer.alloc(0)
  if (data.length >= contentsEnd + 0x400 + 0x300) {
    certificate1 = Buffer.from(data.subarray(contentsEnd, contentsEnd + 0x400))
    certificate2 = Buffer.from(
      data.subarray(contentsEnd + 0x400, contentsEnd + 0x700)
    )
  }

  return {
    version,
    titleId,
    titleVersion,
    contentCount,
    contents,
    certificate1,
    certificate2,
    totalDownloadBytes
  }
}

export async function wiiuDownloaderDetails(
  manifest: PluginManifest,
  pageUrl: string,
  signal: AbortSignal
): Promise<GhostSearchResult> {
  const titleId = extractWiiuTitleId(pageUrl)
  if (!titleId) {
    throw new Error('Title ID de Wii U inválido.')
  }
  const entries = await loadWiiuTitleDatabase(signal)
  const found = entries.find((e) => e.titleId === titleId)
  const baseEntry: WiiuTitleEntry = found || {
    titleId,
    name: `Wii U Title ${titleId.toUpperCase()}`,
    region: 'ALL',
    category: categoryFromTitleId(titleId) || 'game',
    cdnAvailable: true
  }
  const result = entryToSearchResult(baseEntry, manifest)

  // Consulta leve ao TMD do NUS para obter tamanho exato e versão atual
  try {
    const res = await fetch(`${NUS_BASE_URL}/${titleId}/tmd`, {
      headers: { 'User-Agent': 'WiiUDownloader' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
    })
    if (res.ok) {
      const tmd = parseWiiuTmd(Buffer.from(await res.arrayBuffer()))
      result.version = `v${tmd.titleVersion}`
      result.size = formatBytesHuman(tmd.totalDownloadBytes)
      result.installedSize = result.size
      result.detailHighlights = [
        ...(result.detailHighlights || []),
        `${tmd.contentCount} arquivos NUS`
      ]
    }
  } catch {
    // Mantém metadados do catálogo
  }

  return result
}

async function fetchDefaultCert(signal: AbortSignal): Promise<Buffer> {
  if (cachedDefaultCert) return cachedDefaultCert
  const res = await fetch(OS_V10_CETK_URL, {
    headers: { 'User-Agent': 'WiiUDownloader' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
  })
  if (!res.ok) {
    throw new Error(`Falha ao baixar certificado base do NUS (HTTP ${res.status}).`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length < 0x350 + 0x300) {
    throw new Error('Certificado base do NUS inválido.')
  }
  cachedDefaultCert = Buffer.from(buf.subarray(0x350, 0x350 + 0x300))
  return cachedDefaultCert
}

async function downloadNusFileToDisk(
  url: string,
  destPath: string,
  signal: AbortSignal,
  onChunk: (bytes: number) => void
): Promise<boolean> {
  const maxAttempts = 4
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    signal.throwIfAborted()
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'WiiUDownloader' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(60000)])
      })
      if (res.status === 404) return false
      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status} em ${url}`)
      }
      let written = 0
      const out = createWriteStream(destPath)
      const reader = Readable.fromWeb(res.body as unknown as Parameters<typeof Readable.fromWeb>[0])
      reader.on('data', (chunk: Buffer) => {
        written += chunk.length
        onChunk(chunk.length)
      })
      await pipeline(reader, out, { signal })
      return written >= 0
    } catch (err) {
      if (signal.aborted) throw err
      if (attempt === maxAttempts) throw err
      await new Promise((r) => setTimeout(r, 1500 * attempt))
    }
  }
  return false
}

/**
 * Baixa um título completo de Wii U diretamente dos servidores oficiais NUS da Nintendo
 * (mesmo formato WUP do `Xpl0itU/WiiUDownloader`: `title.tmd`, `title.tik`, `title.cert`, `*.app`, `*.h3`).
 */
export async function downloadWiiuTitle(
  titleIdRaw: string,
  outputDir: string,
  signal: AbortSignal,
  onProgress?: (downloadedBytes: number, totalBytes: number) => void
): Promise<{
  directory: string
  tmdPath: string
  hasTicket: boolean
  filesCount: number
  totalBytes: number
}> {
  const titleId = extractWiiuTitleId(titleIdRaw) || titleIdRaw.trim().toLowerCase()
  if (!/^[0-9a-f]{16}$/.test(titleId)) {
    throw new Error('Title ID de Wii U inválido para download no NUS.')
  }

  await mkdir(outputDir, { recursive: true })
  const baseUrl = `${NUS_BASE_URL}/${titleId}`

  // 1. Baixa e analisa title.tmd
  const tmdRes = await fetch(`${baseUrl}/tmd`, {
    headers: { 'User-Agent': 'WiiUDownloader' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
  })
  if (!tmdRes.ok) {
    throw new Error(
      `Não foi possível baixar o manifesto (TMD) do título ${titleId.toUpperCase()} no servidor NUS (HTTP ${tmdRes.status}).`
    )
  }
  const tmdBuf = Buffer.from(await tmdRes.arrayBuffer())
  const tmd = parseWiiuTmd(tmdBuf)
  const tmdPath = join(outputDir, 'title.tmd')
  await writeFile(tmdPath, tmdBuf)

  // 2. Baixa title.tik (cetk) quando disponível no NUS
  let hasTicket = false
  try {
    const tikRes = await fetch(`${baseUrl}/cetk`, {
      headers: { 'User-Agent': 'WiiUDownloader' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)])
    })
    if (tikRes.ok) {
      await writeFile(
        join(outputDir, 'title.tik'),
        Buffer.from(await tikRes.arrayBuffer())
      )
      hasTicket = true
    }
  } catch {
    // Alguns títulos pagos não fornecem cetk diretamente no NUS
  }

  // 3. Gera title.cert com os certificados do TMD + certificado raiz CA3
  try {
    const defaultCert = await fetchDefaultCert(signal)
    await writeFile(
      join(outputDir, 'title.cert'),
      Buffer.concat([tmd.certificate1, tmd.certificate2, defaultCert])
    )
  } catch {
    // Não interrompe download caso o certificado padrão falhe
  }

  // 4. Monta fila de arquivos .app e .h3
  const tasks: Array<{ url: string; dest: string; optional?: boolean }> = []
  for (const content of tmd.contents) {
    const hexId = content.id.toString(16).padStart(8, '0')
    tasks.push({
      url: `${baseUrl}/${hexId}`,
      dest: join(outputDir, `${hexId}.app`)
    })
    if ((content.type & 0x0002) === 0x0002) {
      tasks.push({
        url: `${baseUrl}/${hexId}.h3`,
        dest: join(outputDir, `${hexId}.h3`),
        optional: true
      })
    }
  }

  const totalBytes = Math.max(tmd.totalDownloadBytes, 1)
  let downloadedBytes = 0
  onProgress?.(0, totalBytes)

  // 5. Pool paralelo de 4 downloads simultâneos (igual maxConcurrentDownloads do WiiUDownloader)
  let cursor = 0
  const concurrency = Math.min(4, Math.max(1, tasks.length))
  const workers = Array.from({ length: concurrency }, async () => {
    while (cursor < tasks.length) {
      signal.throwIfAborted()
      const idx = cursor++
      const task = tasks[idx]
      const ok = await downloadNusFileToDisk(
        task.url,
        task.dest,
        signal,
        (chunkBytes) => {
          downloadedBytes += chunkBytes
          onProgress?.(Math.min(downloadedBytes, totalBytes), totalBytes)
        }
      )
      if (!ok && !task.optional) {
        throw new Error(`Conteúdo NUS ausente: ${task.url}`)
      }
    }
  })

  await Promise.all(workers)
  onProgress?.(Math.max(downloadedBytes, totalBytes), totalBytes)

  return {
    directory: outputDir,
    tmdPath,
    hasTicket,
    filesCount: tasks.length + (hasTicket ? 3 : 2),
    totalBytes: Math.max(downloadedBytes, totalBytes)
  }
}
