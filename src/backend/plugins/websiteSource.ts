import { sourceRuleConfig } from './sourceRules'
import { pcSource } from './pcSources'
import {
  enrichPostedDates,
  kryoCatalog,
  pcApiSearch,
  pcRenderedSearchUrl,
  parseZeiTopics
} from './pcSourceApis'
import { hasRequestedTitleNumbers } from 'common/externalTitle'
import { adaptiveGames, experimentalPage } from './adaptiveSource'
import {
  sourceCandidates,
  canonicalSourceUrl,
  markSourceAvailable
} from './sourceSettings'
import { isNonGameCard } from 'common/defaultHomeContent'
import type sanitizeHtmlType from 'sanitize-html'
import type {
  GhostDownloadSource,
  GhostSearchResult,
  PluginManifest,
  WebsiteSourceConfig
} from 'common/types/plugins'
import type { SourceProvider } from './pluginHost'
import { NetworkGuard } from './networkGuard'
import { parseDateToIso } from 'common/utils'
import { detectPlatformFromTitleOrUrl } from 'common/externalPlatform'
import {
  isSourceVerificationError,
  readSourcePageInSession,
  SourceVerificationRequiredError
} from './sourceBrowserSession'
import {
  ORBISPATCHES_SOURCE_ID,
  orbisPatchesCatalog,
  orbisPatchesDetails,
  orbisPatchesSearch
} from './orbisPatchesApi'
import {
  WIIU_DOWNLOADER_SOURCE_ID,
  wiiuDownloaderCatalog,
  wiiuDownloaderDetails,
  wiiuDownloaderSearch
} from './wiiuDownloaderApi'
import {
  RETROVAULT_SOURCE_ID,
  retroVaultCatalog,
  retroVaultDetails,
  retroVaultSearch
} from './retroVaultApi'
import {
  VIMM_SOURCE_ID,
  vimmCatalog,
  vimmDetails,
  vimmSearch
} from './vimmApi'

export { isNonGameCard }

// sanitize-html (~0,1 s para carregar) só é usado quando uma fonte é lida.
let sanitizeHtml: typeof sanitizeHtmlType | undefined
function plain(html: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  sanitizeHtml ??= require('sanitize-html') as typeof sanitizeHtmlType
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export function cleanGameTitle(raw: string): string {
  return raw
    .replace(/\b(?:free download|download game free|baixar grátis)\b/gi, '')
    .replace(/\s+по\s+сети(?:\b|[^\p{L}\p{N}]|$)/giu, '')
    .replace(/\s+скачать\s+торрент(?:\b|[^\p{L}\p{N}]|$)/giu, '')
    .replace(/\uFFFD/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extractVersionFromText(text: string): string | undefined {
  if (!text) return undefined
  let clean = text
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  // Remove requisitos de hardware/APIs gráficas que geram falsos positivos de versão (ex: DirectX: Version 9.0 -> v9.0)
  clean = clean
    .replace(
      /\b(?:DirectX|Direct3D|DX)\s*[:：]?\s*(?:Version\s*)?[\d.]+[a-z]?/gi,
      ' '
    )
    .replace(/\bShader\s*Model\s*[\d.]+/gi, ' ')
    .replace(/\bOpenGL\s*[\d.]+/gi, ' ')
    .replace(/\bVulkan\s*[\d.]+/gi, ' ')
    .replace(/\bWindows\s*(?:10|11|8(?:\.1)?|7|XP|Vista|98|95)\b/gi, ' ')
    .replace(
      /\b(?:vcredist|visual\s*c\+\+|dotnet|\.net\s*[\d.]+|framework\s*[\d.]+)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()

  if (!clean) return undefined

  // 1. Versão explícita com build: "v1.2.3 | Build 24832302", "v 1.3.0 | Build 123", "v1.7 (Build 18870567)"
  const vBuild = clean.match(
    /\bv?\s*(\d+(?:\.\d+)+[a-z]?)\s*(?:\||\()\s*Build\s*(\d+)\)?/i
  )
  if (vBuild) {
    return `v${vBuild[1]} (Build ${vBuild[2]})`
  }

  // 2. Palavra-chave multilíngue seguida de versão (EN, PT, RU): "до версии 1.3.0", "Версия игры: 1.3.0", "Version: v1.2.3"
  const keywordMatch = clean.match(
    /(?:^|[^\p{L}\p{N}])(?:version|versão|версия|версии|версию|ver\.?)\s*(?:игры)?\s*[:：\s_-]*\s*(?:v\s*)?(\d+(?:\.\d+)+[a-z]?)/iu
  )
  if (keywordMatch) {
    return `v${keywordMatch[1]}`
  }

  // 3. Switch update ID padrão: v131072, [v65536]
  const switchMatch = clean.match(/\[\s*v?(\d{5,})\s*\]|\bv(\d{5,})\b/)
  if (switchMatch) {
    return `v${switchMatch[1] || switchMatch[2]}`
  }

  // 4. Build explícito: Build 14321, Build.13682455, [Build 12345]
  const buildMatch = clean.match(/\bBuild[.:\s_-]+(\d+)\b/i)
  if (buildMatch) {
    return `Build ${buildMatch[1]}`
  }

  // 5. Padrão Update: Update v1.0.3, Update 4
  const updateMatch = clean.match(
    /\bUpdate\s*[:\s_-]?\s*(?:v\s*)?(\d+(?:\.\d+)*[a-z]?)\b/i
  )
  if (updateMatch) {
    return `Update ${updateMatch[1]}`
  }

  // 6. SemVer / Dot version em parênteses ou colchetes: (v1.12.3), [v 1.0.4], (1.0.5), (v0.61d)
  const bracketVerMatch = clean.match(
    /[([]\s*v?\s*(\d+(?:\.\d+)+[a-z]?)\s*[)\]]/i
  )
  if (bracketVerMatch) {
    return `v${bracketVerMatch[1]}`
  }

  // 7. Prefixo 'v' ou 'V' solto com número: v1.0.4, V 1.3.0, v4.1.1.3764840, V 0.61d
  const vMatch = clean.match(/\b[vV]\s*(\d+(?:\.\d+)+[a-z]?)\b/)
  if (vMatch) {
    return `v${vMatch[1]}`
  }

  // 8. AnkerGames B + Build: B 25513890
  const bMatch = clean.match(/\bB\s*(\d{5,})\b/)
  if (bMatch) {
    return `Build ${bMatch[1]}`
  }

  return undefined
}

export function normalizeAcronyms(str: string): string {
  return str
    .replace(/([a-zA-Z0-9])\.(?=[a-zA-Z0-9])/g, '$1')
    .replace(/\.([a-zA-Z0-9])/g, '$1')
    .replace(/([a-zA-Z0-9])\.(?=\s|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export const KNOWN_GAME_ACRONYMS: Record<string, string> = {
  stalker: 's.t.a.l.k.e.r.',
  fear: 'f.e.a.r.',
  hawx: 'h.a.w.x.',
  tmnt: 't.m.n.t.',
  cod: 'call of duty',
  gta: 'grand theft auto',
  rdr: 'red dead redemption',
  nfs: 'need for speed',
  kof: 'the king of fighters',
  re: 'resident evil'
}

export const REVERSE_GAME_ACRONYMS: Record<string, string> = Object.fromEntries(
  Object.entries(KNOWN_GAME_ACRONYMS).map(([k, v]) => [v, k])
)

// A conservative spelling fallback: one repeated final consonant in a
// multi-word query ("Ball x Pitt" -> "Ball x Pit"). Keep the original first.
function finalLetterVariant(query: string): string {
  return query.replace(/(\s+[a-z]{2,})([bcdfghjklmnpqrstvwxyz])\2$/i, '$1$2')
}

export function generateSearchQueryVariants(query: string): string[] {
  const variants = new Set<string>()
  const trimmed = query.trim()
  if (!trimmed) return []

  variants.add(trimmed)
  variants.add(finalLetterVariant(trimmed))

  // 1. Dotted to undotted (ex: s.t.a.l.k.e.r. 2 -> stalker 2)
  const undotted = normalizeAcronyms(trimmed)
  if (undotted && undotted.toLowerCase() !== trimmed.toLowerCase()) {
    variants.add(undotted)
  }

  // 2. Known acronyms expansion (ex: stalker 2 -> s.t.a.l.k.e.r. 2)
  for (const [shortForm, longForm] of Object.entries(KNOWN_GAME_ACRONYMS)) {
    const wordRegex = new RegExp(`\\b${shortForm}\\b`, 'gi')
    if (wordRegex.test(trimmed)) {
      variants.add(trimmed.replace(wordRegex, longForm))
      variants.add(trimmed.replace(wordRegex, longForm.replace(/\.$/, '')))
    }
  }

  // 3. Reverse known acronyms
  for (const [longForm, shortForm] of Object.entries(REVERSE_GAME_ACRONYMS)) {
    const escaped = longForm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(escaped, 'gi')
    if (regex.test(trimmed)) {
      variants.add(trimmed.replace(regex, shortForm))
    }
  }

  // 4. Roman numerals <-> numbers for sequels (ex: stalker ii <-> stalker 2)
  const romanToArab: Record<string, string> = {
    ' i': ' 1',
    ' ii': ' 2',
    ' iii': ' 3',
    ' iv': ' 4',
    ' v': ' 5',
    ' vi': ' 6',
    ' vii': ' 7',
    ' viii': ' 8'
  }
  const arabToRoman: Record<string, string> = {
    ' 1': ' i',
    ' 2': ' ii',
    ' 3': ' iii',
    ' 4': ' iv',
    ' 5': ' v',
    ' 6': ' vi',
    ' 7': ' vii',
    ' 8': ' viii'
  }

  for (const v of Array.from(variants)) {
    for (const [r, a] of Object.entries(romanToArab)) {
      const rx = new RegExp(`${r}\\b`, 'gi')
      if (rx.test(v)) variants.add(v.replace(rx, a))
    }
    for (const [a, r] of Object.entries(arabToRoman)) {
      const rx = new RegExp(`${a}\\b`, 'gi')
      if (rx.test(v)) variants.add(v.replace(rx, r))
    }
  }

  return Array.from(variants)
}

export function matchesQuery(title: string, query: string): boolean {
  if (!query || !query.trim()) return true
  if (!title || !title.trim()) return false
  if (!hasRequestedTitleNumbers(title, query)) return false

  const normT = normalizeAcronyms(title)
  const normQ = normalizeAcronyms(query)

  const cleanT = normT
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cleanQ = normQ
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!cleanT || cleanT.length < 2) return false
  if (!cleanQ) return true

  // Match direto
  if (cleanT.includes(cleanQ)) return true
  if (
    cleanQ.includes(cleanT) &&
    cleanT.length >= 3 &&
    cleanT.length >= cleanQ.length * 0.75
  )
    return true

  // Match sem espaços
  const noSpaceT = cleanT.replace(/\s+/g, '')
  const noSpaceQ = cleanQ.replace(/\s+/g, '')
  if (noSpaceT.includes(noSpaceQ)) return true
  if (
    noSpaceQ.includes(noSpaceT) &&
    noSpaceT.length >= 3 &&
    noSpaceT.length >= noSpaceQ.length * 0.75
  )
    return true

  // Match palavra por palavra
  const qWords = cleanQ.split(/\s+/).filter((w) => w.length > 1)
  if (qWords.length === 0) return true
  const matchedWords = qWords.filter(
    (w) => cleanT.includes(w) || noSpaceT.includes(w)
  )
  if (
    matchedWords.length === qWords.length ||
    (qWords.length >= 2 && matchedWords.length / qWords.length >= 0.6)
  )
    return true

  // Acrônimos (ex: GTA -> Grand Theft Auto, RDR -> Red Dead Redemption)
  if (cleanQ.length >= 2 && cleanQ.length <= 5) {
    const titleAcronym = title
      .split(/[\s:-]+/)
      .map((w) => w[0]?.toLowerCase())
      .filter(Boolean)
      .join('')
    if (titleAcronym === noSpaceQ || titleAcronym.includes(noSpaceQ))
      return true
  }

  const spellingVariant = finalLetterVariant(query.trim())
  return (
    spellingVariant !== query.trim() && matchesQuery(title, spellingVariant)
  )
}

export interface ExtractedGameMetadata {
  publicationDate?: string
  ratingCount?: number
  releaseDate?: string
  uploadDate?: string
  sourceDate?: string
  cracker?: string
  uploader?: string
  size?: string
  installedSize?: string
  mode?: string
  genre?: string
  developer?: string
  publisher?: string
  deckCompatibility?: string
  controllerSupport?: string
  rating?: string
  recommendPercent?: string
  description?: string
}

export function extractGameMetadataFromHtml(
  html: string,
  providerId = '',
  surrounding = ''
): ExtractedGameMetadata {
  const content = `${html || ''} ${surrounding || ''}`
  // Remove seções de jogos relacionados, comentários e rodapé para não vazar dados de outros jogos
  const cleanContent = content
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, '')
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, '')
    .replace(/<div\b[^>]*id=["'](?:comments|respond)["'][\s\S]*$/i, '')
    .replace(
      /<div\b[^>]*class=["'][^"']*(?:yarpp-related|related-posts|similar-games)[^"']*[\s\S]*$/i,
      ''
    )

  let releaseDate: string | undefined = undefined
  let uploadDate: string | undefined = undefined
  let sourceDate: string | undefined = undefined
  let cracker: string | undefined = undefined
  let uploader: string | undefined = undefined
  let size: string | undefined = undefined
  let installedSize: string | undefined = undefined
  let mode: string | undefined = undefined
  let genre: string | undefined = undefined
  let developer: string | undefined = undefined
  let publisher: string | undefined = undefined
  let deckCompatibility: string | undefined = undefined
  let controllerSupport: string | undefined = undefined
  let rating: string | undefined = undefined
  let recommendPercent: string | undefined = undefined
  let description: string | undefined = undefined

  // 1. Cracker / Release Group (suporta "Release Group / OFME", "Released by: RUNE", etc.)
  const strongCrackMatch =
    cleanContent.match(
      /<li>\s*<strong>(?:Released By|Release Group|Crack(?:ed)? By)[:\s]*<\/strong>\s*([^<\n]+)<\/li>/i
    )?.[1] ||
    cleanContent.match(
      /(?:Released By|Release Group|Crack(?:ed)? By)[:\s]*<\/strong>\s*([^<\n]+)/i
    )?.[1]

  const crackMatch =
    strongCrackMatch ||
    cleanContent.match(
      /(?:release group|released by|crack(?:ed)? by|cracker|scene group|group)[:\s/]*<[^>]*>([^<]+)<\/[^>]*>/i
    )?.[1] ||
    cleanContent.match(/title=["']Release Group:\s*([^"']+)["']/i)?.[1] ||
    cleanContent.match(
      /(?:release group|released by|crack(?:ed)? by|cracker|scene group)[:\s/]+([a-zA-Z0-9_\- .]+?)(?:<|\n|$)/i
    )?.[1] ||
    cleanContent.match(
      /\b(OFME|RUNE|TENOKE|GOLDBERG|SKIDROW|FLT|CODEX|Razor1911|Clean Steam Files|Own CSF|ElAmigos|FitGirl|DODI)\b/i
    )?.[1]

  if (crackMatch) {
    cracker = crackMatch.replace(/<[^>]+>/g, '').trim()
  } else if (/online-?fix/i.test(providerId)) {
    cracker = 'Online-Fix'
  }

  // 2. Uploader
  const uploaderMatch =
    cleanContent.match(/Updated by\s+([a-zA-Z0-9_-]+)/i) ||
    cleanContent.match(/Uploaded by\s+([a-zA-Z0-9_-]+)/i) ||
    cleanContent.match(/Updated Version\s+([a-zA-Z0-9_-]+)/i) ||
    cleanContent.match(/class=["']author-name[^"']*["'][^>]*>([^<]+)<\/a>/i) ||
    cleanContent.match(/rel=["']author["'][^>]*>([^<]+)<\/a>/i)

  if (uploaderMatch) {
    uploader = uploaderMatch[1].trim()
  } else if (/steamrip/i.test(providerId)) {
    uploader = 'SteamRIP'
  } else if (/online-?fix/i.test(providerId)) {
    uploader = 'Online-Fix'
  } else if (pcSource(providerId)) {
    uploader = pcSource(providerId)!.name
  }

  // 3. Official Release Date (Lançamento Oficial do Jogo)
  const relDateMatch =
    cleanContent.match(
      /(?:Released|Release Date|Data de Lançamento)[:\s/]*<[^>]*>([^<]+)<\/[^>]*>/i
    ) ||
    cleanContent.match(
      /(?:Released|Release Date|Data de Lançamento)[:\s/]+(\d{1,2}\s+[a-zA-Z]+,?\s+\d{4}|[a-zA-Z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}[-./]\d{1,2}[-./]\d{4})/i
    )

  if (relDateMatch) {
    releaseDate = relDateMatch[1].replace(/<[^>]+>/g, '').trim()
  }

  // 4. Date (Data de publicação ou update na loja/site)
  const jsonLdDateModified = content.match(
    /"dateModified"\s*:\s*"([^"]+)"/i
  )?.[1]
  const jsonLdDatePublished = content.match(
    /"datePublished"\s*:\s*"([^"]+)"/i
  )?.[1]
  const metaDateModified =
    content.match(
      /<meta\b[^>]*property=["']article:modified_time["'][^>]*content=["']([^"']+)["']/i
    )?.[1] ||
    content.match(
      /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']article:modified_time["']/i
    )?.[1]
  const metaDatePublished =
    content.match(
      /<meta\b[^>]*property=["']article:published_time["'][^>]*content=["']([^"']+)["']/i
    )?.[1] ||
    content.match(
      /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']article:published_time["']/i
    )?.[1]
  const strongLastUpdated =
    cleanContent.match(
      /<strong>\s*(?:Last Updated|Data de Atualização|Дата обновления)[:\s]*<\/strong>\s*([^<\n]+)/i
    )?.[1] ||
    cleanContent.match(
      /(?:Last Updated|Data de Atualização|Дата обновления)[:\s]*<\/strong>\s*([^<\n]+)/i
    )?.[1]

  const releaseText = plain(cleanContent.replace(/<\/[^>]+>/g, '$& ')).split(
    /Recommended For You/i
  )[0]
  const explicitReleaseDate = releaseText.match(
    /\bLAST\s+UPDATE(?:D)?\s*[:-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|[A-Za-z]+\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:de\s+)?[A-Za-z]+\s+(?:de\s+)?\d{4})/i
  )?.[1]
  const contentUpdatedDate = cleanContent.match(
    /(?:Updated by|Last Updated)[^(]*\(([^)]+)\)/i
  )?.[1]

  // Publication and release update are separate dates in the details card.
  const publicationDate = parseDateToIso(
    jsonLdDatePublished || metaDatePublished
  )

  const rawDate =
    explicitReleaseDate ||
    strongLastUpdated ||
    contentUpdatedDate ||
    jsonLdDateModified ||
    metaDateModified ||
    cleanContent.match(/Last Updated\s*-\s*[^(]*\(([^)]+)\)/i)?.[1] ||
    cleanContent.match(
      /<[^>]*class=["'][^"']*date[^"']*["'][^>]*>[\s\S]*?([a-zA-Z]+ \d{1,2},? \d{4})<\/[^>]*>/i
    )?.[1] ||
    cleanContent.match(
      /<[^>]*class=["'][^"']*svchk__date[^"']*["'][^>]*>([^<,]+)/i
    )?.[1] ||
    cleanContent.match(/<time\b[^>]*datetime=["']([^"']+)["'][^>]*>/i)?.[1] ||
    cleanContent.match(/<time\b[^>]*>([^<]+)<\/time>/i)?.[1] ||
    jsonLdDatePublished ||
    metaDatePublished ||
    cleanContent.match(
      /(?:posted on|published on|updated on|data|date)[:\s]*([a-zA-Z]+ \d{1,2},? \d{4}|\d{1,2} [a-zA-Z]+ \d{4}|\d{1,2}[-./]\d{1,2}[-./]\d{4})/i
    )?.[1]

  if (rawDate) {
    uploadDate = rawDate.replace(/at\s+\d+:\d+.*$/i, '').trim()
    sourceDate = parseDateToIso(rawDate)
  }

  // 5. Size (Tamanho do Download)
  const jsonLdFileSize = content.match(/"fileSize"\s*:\s*"([^"]+)"/i)?.[1]
  const headerBadgeSize = cleanContent.match(
    /<span>(?:PC|Windows)<\/span>\s*<span>([\d.]+\s*(?:GB|MB|TB))<\/span>/i
  )?.[1]
  const strongSizeMatch =
    cleanContent.match(
      /<li>\s*<strong>(?:Game Size|File Size)[:\s]*<\/strong>\s*([\d.]+\s*(?:GB|MB|TB))\s*<\/li>/i
    )?.[1] ||
    cleanContent.match(
      /<strong>\s*(?:Game Size|File Size|Size)[:\s]*<\/strong>\s*([\d.]+\s*(?:GB|MB|TB))/i
    )?.[1] ||
    cleanContent.match(
      /(?:Game Size|File Size)[:\s]*<\/strong>\s*([\d.]+\s*(?:GB|MB|TB))/i
    )?.[1]
  const explicitSizeMatch =
    cleanContent.match(
      /(?:game size|download size|tamanho do download)[:\s]*<[^>]*>([^<]+)<\/[^>]*>/i
    )?.[1] ||
    cleanContent.match(
      /(?:game size|download size|tamanho do download)[:\s]*([\d.]+\s*(?:GB|MB|TB|ГБ|МБ))/i
    )?.[1] ||
    cleanContent.match(
      /<span class=["']game-meta-line["']>[^<]*?([\d.]+\s*(?:GB|MB|TB))<\/span>/i
    )?.[1] ||
    cleanContent.match(
      /<span class=["']truncate["']>([\d.]+\s*(?:GB|MB|TB))<\/span>/i
    )?.[1]

  if (jsonLdFileSize) {
    size = jsonLdFileSize.trim()
  } else if (headerBadgeSize) {
    size = headerBadgeSize.trim()
  } else if (strongSizeMatch) {
    size = strongSizeMatch.trim()
  } else if (explicitSizeMatch) {
    size = explicitSizeMatch.replace(/<[^>]+>/g, '').trim()
  }

  // 5.1 Installed Size / Storage (Tamanho Instalado / Espaço em Disco Necessário)
  const jsonLdStorage = content
    .match(/"storageRequirements"\s*:\s*"([^"]+)"/i)?.[1]
    ?.match(/([\d.]+\s*(?:GB|MB|TB|ГБ|МБ))/i)?.[1]
  const strongStorageMatch =
    cleanContent
      .match(
        /<li>\s*<strong>(?:Storage|Armazenamento|Espaço em disco)[:\s]*<\/strong>\s*([^<\n]+)<\/li>/i
      )?.[1]
      ?.match(/([\d.]+\s*(?:GB|MB|TB|ГБ|МБ))/i)?.[1] ||
    cleanContent
      .match(
        /<strong>\s*(?:Storage|Armazenamento|Espaço em disco)[:\s]*<\/strong>\s*([^<\n]+)/i
      )?.[1]
      ?.match(/([\d.]+\s*(?:GB|MB|TB|ГБ|МБ))/i)?.[1]
  const storageMatch =
    cleanContent
      .match(
        /(?:storage|armazenamento|espaço em disco|available space|disk space|hard drive|hd space)[:\s]*<[^>]*>([^<]+)<\/[^>]*>/i
      )?.[1]
      ?.match(/([\d.]+\s*(?:GB|MB|TB|ГБ|МБ))/i)?.[1] ||
    cleanContent.match(
      /(?:storage|armazenamento|espaço em disco|available space|disk space|hard drive|hd space)[:\s]*([\d.]+\s*(?:GB|MB|TB|ГБ|МБ))/i
    )?.[1]

  if (jsonLdStorage) {
    installedSize = jsonLdStorage.trim()
  } else if (strongStorageMatch) {
    installedSize = strongStorageMatch.trim()
  } else if (storageMatch) {
    installedSize = storageMatch.trim()
  }

  // 6. Mode (Multiplayer / Co-op vs Singleplayer)
  if (
    /online-?fix/i.test(providerId) ||
    /\b(multiplayer|online co-op|co-op|coop|pvp|по сети)\b/i.test(content)
  ) {
    mode = 'Multiplayer / Co-op'
  } else {
    mode = 'Singleplayer'
  }

  // 7. Genre
  const genreMatch =
    content.match(
      /(?:genre|genres|gênero|gêneros|жанр)[:\s]*<[^>]*>([^<]+)<\/[^>]*>/i
    ) ||
    content.match(
      /title=["'](Action|Adventure|Fighting|RPG|Simulation|Strategy|Horror|Casual|Early Access|Sports|Racing)["']/i
    ) ||
    content.match(
      /(?:genre|genres|gênero|gêneros|жанр)[:\s]*([a-zA-Z0-9,\- ]+?)(?:<|\n|$)/i
    )

  if (genreMatch) {
    genre = genreMatch[1].replace(/<[^>]+>/g, '').trim()
  }

  // 8. Developer
  const devMatch =
    content.match(
      /(?:Developer|Desenvolvedor|Desenvolvimento)[:\s/]*<[^>]*>([^<]+)<\/[^>]*>/i
    ) ||
    content.match(
      /(?:Developer|Desenvolvedor)[:\s/]+([a-zA-Z0-9_\- .&]+?)(?:<|\n|$)/i
    )
  if (devMatch) {
    developer = devMatch[1].replace(/<[^>]+>/g, '').trim()
  }

  // 9. Publisher
  const pubMatch =
    content.match(
      /(?:Publisher|Publicadora|Distribuidora)[:\s/]*<[^>]*>([^<]+)<\/[^>]*>/i
    ) ||
    content.match(
      /(?:Publisher|Publicadora|Distribuidora)[:\s/]+([a-zA-Z0-9_\- .&]+?)(?:<|\n|$)/i
    )
  if (pubMatch) {
    publisher = pubMatch[1].replace(/<[^>]+>/g, '').trim()
  }

  // 10. Steam Deck Compatibility
  const deckMatch =
    content.match(/(?:Deck|Steam Deck)[:\s/]*<[^>]*>([^<]+)<\/[^>]*>/i) ||
    content.match(
      /(?:Deck|Steam Deck)[:\s/]+(Unsupported|Playable|Verified|Unknown)/i
    )
  if (deckMatch) {
    deckCompatibility = deckMatch[1].replace(/<[^>]+>/g, '').trim()
  }

  // 11. Controller Support
  const ctrlMatch =
    content.match(/(?:Controller|Controle)[:\s/]*<[^>]*>([^<]+)<\/[^>]*>/i) ||
    content.match(/(?:Controller|Controle)[:\s/]+(Full|Partial|Total|Parcial)/i)
  if (ctrlMatch) {
    const raw = ctrlMatch[1].replace(/<[^>]+>/g, '').trim()
    controllerSupport = /full|total/i.test(raw) ? 'Total' : 'Parcial'
  }

  // 12. Rating & Recommendation (AnkerGames / WordPress)
  const ratingMatch = content.match(/(\d+(?:\.\d+)?)\s*\/\s*5/)
  if (ratingMatch && Number(ratingMatch[1]) <= 5) {
    rating = `${ratingMatch[1]}/5`
  }
  const recMatch = content.match(/(\d{1,3}%)\s*(?:recommend|recomendam)/i)
  if (recMatch) {
    recommendPercent = recMatch[1]
  }
  const ratingCountMatch = cleanContent.match(
    /"(?:ratingCount|reviewCount)"\s*:\s*"?(\d+)\b/i
  )
  const ratingCountValue = ratingCountMatch
    ? Number(ratingCountMatch[1])
    : undefined
  const ratingCount =
    ratingCountValue !== undefined && Number.isSafeInteger(ratingCountValue)
      ? ratingCountValue
      : undefined

  // 13. Description / Synopsis
  const descMatch =
    content.match(
      /<div\b[^>]*class=["'][^"']*(?:game-description|synopsis|entry-content|post-content)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    ) ||
    content.match(
      /<p\b[^>]*class=["'][^"']*(?:description|lead)[^"']*["'][^>]*>([\s\S]*?)<\/p>/i
    )
  if (descMatch) {
    const cleanDesc = plain(descMatch[1])
    if (
      cleanDesc.length > 20 &&
      !/^(download|view details|click here)/i.test(cleanDesc)
    ) {
      description = cleanDesc.slice(0, 600)
    }
  }

  return {
    publicationDate,
    ratingCount,
    releaseDate,
    uploadDate,
    sourceDate,
    cracker,
    uploader,
    size,
    installedSize,
    mode,
    genre,
    developer,
    publisher,
    deckCompatibility,
    controllerSupport,
    rating,
    recommendPercent,
    description
  }
}

export function parseWebsiteGames(
  rawHtml: string,
  base: string,
  config: WebsiteSourceConfig,
  manifest: PluginManifest
): GhostSearchResult[] {
  const results = new Map<string, GhostSearchResult>()

  // Isola o conteúdo principal removendo widgets secundários de sidebar, comentários e rodapé
  const html = rawHtml
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, '')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, '')

  // 1. ESTRATÉGIA A: Tags <article> atômicas (AnkerGames, NXBrew, NSWGF, WordPress blogs)
  const articles = [...html.matchAll(/<article\b[\s\S]*?<\/article>/gi)]
  if (articles.length > 0) {
    for (const a of articles) {
      const artHtml = a[0]

      // URL do jogo
      let url: URL | undefined = undefined
      const xDataMatch = /x-data=["']uiPostCard\(['"]([^'"]+)['"]\)/i.exec(
        artHtml
      )
      const postTitleLink =
        /<h[1-6]\b[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>[\s\S]*?<a\b[^>]*href=["']([^"']+)["']/i.exec(
          artHtml
        )

      if (xDataMatch) {
        try {
          url = new URL(xDataMatch[1].replace(/\\/g, ''), base)
        } catch {}
      } else if (postTitleLink) {
        try {
          url = new URL(postTitleLink[1].replace(/&amp;/g, '&'), base)
        } catch {}
      } else {
        for (const m of artHtml.matchAll(
          /<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi
        )) {
          try {
            const candidate = new URL(m[1].replace(/&amp;/g, '&'), base)
            if (
              candidate.origin === new URL(base).origin &&
              candidate.pathname !== '/' &&
              !/^\/(?:category|tag|author|page|feed|wp-|contact|about|privacy|dmca|faq|search|comments)\b/i.test(
                candidate.pathname
              )
            ) {
              if (isNonGameCard('', candidate.href)) continue
              if (
                !config.gamePathPrefix ||
                candidate.pathname.startsWith(config.gamePathPrefix)
              ) {
                url = candidate
                break
              }
            }
          } catch {}
        }
      }

      if (!url || isNonGameCard('', url.href)) continue

      // Título
      let title = ''
      const hTitle =
        /<h[1-6]\b[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(
          artHtml
        ) || /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(artHtml)
      const aTitleAttr = /\btitle=["']([^"']+)["']/i.exec(artHtml)
      const altAttr = /\balt=["']([^"']+)["']/i.exec(artHtml)
      const srOnly = /<span class="sr-only">([\s\S]*?)<\/span>/i.exec(artHtml)

      if (hTitle) {
        title = plain(hTitle[1])
      } else if (
        aTitleAttr &&
        aTitleAttr[1].length > 2 &&
        !/^(view details|download|post|read)/i.test(aTitleAttr[1])
      ) {
        title = plain(aTitleAttr[1])
      } else if (srOnly && srOnly[1].length > 2) {
        title = plain(srOnly[1])
      } else if (altAttr && altAttr[1].trim().length > 2) {
        title = plain(altAttr[1])
      }

      title = cleanGameTitle(title)
      if (
        title.length < 2 ||
        /^(download|details|read more|скачать|baixar)/i.test(title)
      )
        continue
      if (isNonGameCard(title, url.href)) continue

      // Capa
      let coverUrl: string | undefined = undefined
      const picSource =
        /<picture\b[\s\S]*?<source\b[^>]*srcset=["']([^"'\s,]+)/i.exec(artHtml)
      const imgTag =
        /<img\b[^>]*(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i.exec(
          artHtml
        )
      const imgSrc = picSource ? picSource[1] : imgTag ? imgTag[1] : undefined
      if (imgSrc) {
        try {
          const resolved = new URL(imgSrc.replace(/&amp;/g, '&'), base).href
          if (/^https?:\/\//i.test(resolved)) coverUrl = resolved
        } catch {}
      }

      // Versão
      let version: string | undefined = undefined
      // 1. Badge AnkerGames: title="V 0.61d" ou title="B 25513890"
      const ankerTitleBadge = artHtml.match(
        /<span\b[^>]*title=["']([VB]\s*[\d.]+[a-z]?)["']/i
      )
      if (ankerTitleBadge) {
        const raw = ankerTitleBadge[1].trim()
        if (/^B\s*\d+/i.test(raw)) {
          version = `Build ${raw.replace(/^B\s*/i, '')}`
        } else {
          version = raw
        }
      }
      // 2. Badge AnkerGames texto interno: <span ...bg-green-500...>V 0.61d</span> ou B 25513890
      if (!version) {
        const ankerGreenBadge = artHtml.match(
          /bg-green-500[^>]*>([\s\S]*?)<\/span>/i
        )
        if (ankerGreenBadge) {
          const txt = ankerGreenBadge[1].replace(/<[^>]+>/g, '').trim()
          if (/^B\s*\d+/i.test(txt)) {
            version = `Build ${txt.replace(/^B\s*/i, '')}`
          } else if (/^V\s*[\d.]+[a-z]?/i.test(txt)) {
            version = `v${txt.replace(/^V\s*/i, '')}`
          }
        }
      }
      // 3. SteamRIP tagmetafield: <span class="tagmetafield">Build 24874058</span>
      if (!version) {
        const tagMeta = artHtml.match(
          /class=["'][^"']*tagmetafield[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
        )
        if (tagMeta) {
          version = extractVersionFromText(tagMeta[1])
        }
      }
      // 4. Parênteses ou colchetes no título: (v0.61d), (Build 12345), [v131072]
      if (!version) {
        version = extractVersionFromText(title)
      }
      // 5. Fallback dentro do card (artHtml) via extractVersionFromText
      if (!version) {
        version = extractVersionFromText(artHtml)
      }

      const meta = extractGameMetadataFromHtml(artHtml, manifest.id)
      const detectedPlatform = /dlpsgame\.com|ziperto\.com/i.test(base)
        ? detectPlatformFromTitleOrUrl(title, url.href, config.platform)
        : config.platform

      results.set(url.href, {
        id: url.href,
        pageUrl: url.href,
        title,
        version,
        coverUrl,
        providerId: manifest.id,
        providerName: manifest.name,
        platform: detectedPlatform,
        size: meta.size,
        installedSize: meta.installedSize,
        uploadDate: meta.uploadDate,
        sourceDate: meta.sourceDate,
        releaseDate: meta.releaseDate,
        cracker: meta.cracker,
        uploader: meta.uploader,
        publicationDate: meta.publicationDate,
        ratingCount: meta.ratingCount,
        mode: meta.mode,
        genre: meta.genre,
        developer: meta.developer,
        publisher: meta.publisher,
        deckCompatibility: meta.deckCompatibility,
        controllerSupport: meta.controllerSupport,
        rating: meta.rating,
        recommendPercent: meta.recommendPercent,
        description: meta.description
      })
    }
  }

  // 2. ESTRATÉGIA B: Links <a> avulsos com contexto circundante (SteamRIP, Online-Fix, etc.)
  // A page can mix article cards and ordinary links. Preserve atomic article
  // metadata, but do not let one recommendation hide all other game links.
  const articleUrls = new Set(results.keys())
  {
    for (const match of html.matchAll(
      /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
    )) {
      let url: URL
      try {
        url = new URL(match[1].replace(/&amp;/g, '&'), base)
      } catch {
        continue
      }
      if (
        url.origin !== new URL(base).origin ||
        url.pathname === '/' ||
        articleUrls.has(url.href)
      )
        continue

      // Rejeita hashes de comentários ou fragmentos internos
      if (url.hash && /comment|comm-|reply/i.test(url.hash)) continue
      // Rejeita páginas de paginação de comentários DLE (ex: /page,1,7,...)
      if (/\/page,\d+/i.test(url.pathname)) continue

      // Ignora páginas de navegação do sistema e páginas que não são jogos
      if (
        /^\/(?:category|tag|author|page|feed|wp-|contact|about|privacy|dmca|faq|search|comments|guides_upd|terms-of-use|partners)\b/i.test(
          url.pathname
        )
      ) {
        continue
      }
      if (isNonGameCard('', url.href)) continue

      if (
        config.gamePathPrefix &&
        !url.pathname.startsWith(config.gamePathPrefix)
      ) {
        continue
      }

      if (
        !config.gamePathPrefix &&
        !/\.html$|download|\/game\/|\/\?p=|\/[a-z0-9-]+-free-download\/|\/[a-z0-9-]+-switch|\/[a-z0-9-]+-nsp|\/[a-z0-9-]+-xci|\/[a-z0-9-]+-eshop|\/[a-z0-9-]{3,}\/$/i.test(
          url.pathname
        )
      )
        continue

      // 1. Extração e limpeza do título
      let rawTitle = ''
      const aTagFull = match[0]
      const aTitleAttr = /\btitle=["']([^"']+)["']/i.exec(aTagFull)?.[1]
      const heading = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i.exec(match[2])
      const alt = /\balt=["']([^"']+)["']/i.exec(match[2])?.[1]

      if (
        aTitleAttr &&
        aTitleAttr.length > 2 &&
        !/^(view details|download|post|read)/i.test(aTitleAttr)
      ) {
        rawTitle = plain(aTitleAttr)
      } else if (heading) {
        rawTitle = plain(heading[1])
      } else if (alt && alt.trim().length > 2) {
        rawTitle = plain(alt)
      } else {
        const stripped = match[2].replace(/<p\b[\s\S]*$/i, '')
        rawTitle = plain(stripped)
      }

      rawTitle = cleanGameTitle(rawTitle)

      if (
        rawTitle.length < 2 ||
        /^(download|details|read more|скачать|baixar)/i.test(rawTitle)
      )
        continue
      if (isNonGameCard(rawTitle, url.href)) continue

      // 2. Extração multi-camada de Capa / Imagem e Versão circundante
      let imageSrc: string | undefined = undefined

      // 2a. Busca direta dentro da tag <a>
      const innerImg =
        /<img\b[^>]*(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i.exec(
          match[2]
        )
      const innerPicture = /<source\b[^>]*srcset=["']([^"'\s,]+)/i.exec(
        match[2]
      )
      if (innerImg) {
        imageSrc = innerImg[1]
      } else if (innerPicture) {
        imageSrc = innerPicture[1]
      }

      // 2b. Contexto ao redor (±1500 caracteres) para capa e versão (SteamRIP tagmetafield, Online-Fix .edit)
      let surrounding = ''
      if (match.index !== undefined) {
        const startContext = Math.max(0, match.index - 1500)
        const endContext = Math.min(
          html.length,
          match.index + match[0].length + 1500
        )
        surrounding = html.substring(startContext, endContext)

        if (!imageSrc) {
          // Suporte a SteamRIP (.slide data-back / data-back-webp)
          const backMatch = /data-back(?:-webp)?=["']([^"']+)["']/i.exec(
            surrounding
          )
          // Suporte a AnkerGames (data-game-image)
          const gameImageMatch = /data-game-image=["']([^"']+)["']/i.exec(
            surrounding
          )
          // Suporte a tags img lazyload no container
          const lazyImg =
            /<img\b[^>]*(?:src|data-src|data-lazy-src)=["']([^"']+)["']/i.exec(
              surrounding
            )
          // Suporte a background-image inline CSS
          const bgMatch =
            /background(?:-image)?\s*:\s*url\(["']?([^"')]+)["']?\)/i.exec(
              surrounding
            )

          if (backMatch) imageSrc = backMatch[1]
          else if (gameImageMatch) imageSrc = gameImageMatch[1]
          else if (lazyImg) imageSrc = lazyImg[1]
          else if (bgMatch) imageSrc = bgMatch[1]
        }
      }

      let coverUrl: string | undefined = undefined
      if (imageSrc) {
        try {
          const resolved = new URL(imageSrc.replace(/&amp;/g, '&'), base).href
          if (/^https?:\/\//i.test(resolved)) {
            coverUrl = resolved
          }
        } catch {}
      }

      let version =
        extractVersionFromText(match[2]) || extractVersionFromText(rawTitle)
      if (!version && surrounding) {
        const tagMeta = surrounding.match(
          /class=["'][^"']*tagmetafield[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
        )?.[1]
        if (tagMeta) version = extractVersionFromText(tagMeta)
      }
      if (!version && surrounding) {
        version = extractVersionFromText(surrounding)
      }
      const meta = extractGameMetadataFromHtml(
        match[2],
        manifest.id,
        surrounding
      )

      const existing = results.get(url.href)
      if (
        !existing ||
        (!existing.coverUrl && coverUrl) ||
        (!existing.version && version)
      ) {
        results.set(url.href, {
          id: url.href,
          pageUrl: url.href,
          title: rawTitle,
          version: version || existing?.version,
          coverUrl: coverUrl || existing?.coverUrl,
          providerId: manifest.id,
          providerName: manifest.name,
          platform: /dlpsgame\.com|ziperto\.com/i.test(base)
            ? detectPlatformFromTitleOrUrl(rawTitle, url.href, config.platform)
            : config.platform,
          size: meta.size || existing?.size,
          installedSize: meta.installedSize || existing?.installedSize,
          uploadDate: meta.uploadDate || existing?.uploadDate,
          sourceDate: meta.sourceDate || existing?.sourceDate,
          releaseDate: meta.releaseDate || existing?.releaseDate,
          cracker: meta.cracker || existing?.cracker,
          uploader: meta.uploader || existing?.uploader,
          publicationDate: meta.publicationDate || existing?.publicationDate,
          ratingCount: meta.ratingCount ?? existing?.ratingCount,
          mode: meta.mode || existing?.mode,
          genre: meta.genre || existing?.genre,
          developer: meta.developer || existing?.developer,
          publisher: meta.publisher || existing?.publisher,
          deckCompatibility:
            meta.deckCompatibility || existing?.deckCompatibility,
          controllerSupport:
            meta.controllerSupport || existing?.controllerSupport,
          rating: meta.rating || existing?.rating,
          recommendPercent: meta.recommendPercent || existing?.recommendPercent,
          description: meta.description || existing?.description
        })
      }
    }
  }

  return [...results.values()]
}

export function websiteSource(
  manifest: PluginManifest,
  config: WebsiteSourceConfig
): SourceProvider {
  const base = manifest.homepage
  if (!base) throw new Error('A fonte precisa declarar sua página inicial.')
  function normalizePageLinks(
    html: string,
    candidate: string,
    canonical: boolean
  ) {
    return html.replace(
      /\b(href|src)\s*=\s*(["'])([^"']+)\2/gi,
      (attribute, kind: string, quote: string, value: string) => {
        try {
          const url = new URL(value.replace(/&amp;/g, '&'), candidate)
          if (url.protocol !== 'https:') return attribute
          const resolved =
            canonical && kind.toLowerCase() === 'href'
              ? canonicalSourceUrl(manifest.id, url.href)
              : url.href
          return `${kind}=${quote}${resolved.replace(/&/g, '&amp;')}${quote}`
        } catch {
          return attribute
        }
      }
    )
  }
  async function page(
    url: string,
    canonical = true,
    signal = AbortSignal.timeout(20000)
  ) {
    let failure: unknown
    for (const candidate of sourceCandidates(manifest.id, url)) {
      signal.throwIfAborted()
      try {
        const html = await readPage(candidate, signal)
        markSourceAvailable(manifest.id, candidate)
        return normalizePageLinks(html, candidate, canonical)
      } catch (error) {
        failure = error
      }
    }
    signal.throwIfAborted()
    const target = sourceCandidates(manifest.id, url)[0]
    try {
      const sessionResult = await readSourcePageInSession(
        manifest.id,
        target,
        signal
      )
      if (sessionResult.html) {
        markSourceAvailable(manifest.id, target)
        return normalizePageLinks(sessionResult.html, target, canonical)
      }
      if (sessionResult.verificationRequired) {
        throw new SourceVerificationRequiredError(manifest.id, manifest.name)
      }
    } catch (sessionError) {
      if (isSourceVerificationError(sessionError)) throw sessionError
    }
    signal.throwIfAborted()
    try {
      const rendered = await experimentalPage(target, manifest)
      if (
        rendered &&
        !/cf-chl-|Just a moment|Checking your browser/i.test(rendered)
      )
        return normalizePageLinks(rendered, target, canonical)
    } catch {
      /* Keep the original actionable browser error. */
    }
    throw failure
  }
  function isEmptySearchPage(html: string): boolean {
    return (
      /nothing\s+found|no\s+results\s+found|no\s+posts?\s+found|nothing\s+matched\s+your\s+search|nenhum\s+resultado|sem\s+resultados|didn['’]t\s+match|search-no-results/i.test(
        html
      ) ||
      (/<(?:header|nav|main)\b/i.test(html) && !/<article\b/i.test(html))
    )
  }
  async function parseCatalog(html: string, isSearchPage = false) {
    // ZeiGames é um fórum: cada comentário tem link próprio para o tópico.
    if (/zeigames\.com/i.test(base!)) {
      const topics = parseZeiTopics(html, base!, manifest)
      if (topics.length) return topics
    }
    const known = parseWebsiteGames(html, base!, config, manifest)
    if (known.length) return known
    if (isSearchPage && isEmptySearchPage(html)) return known
    try {
      return await adaptiveGames(html, base!, manifest, config)
    } catch {
      return known
    }
  }
  async function tryWordPressApiSearch(
    term: string,
    signal: AbortSignal
  ): Promise<GhostSearchResult[] | undefined> {
    // Fast-path JSON (~2 KB em 1-2s) para fontes WordPress cuja REST API é rápida e aberta.
    if (!/romslab\.com|steamunderground\.net/i.test(base!)) return undefined
    try {
      const apiUrl = new URL(
        `/wp-json/wp/v2/posts?search=${encodeURIComponent(term)}&per_page=20&_fields=link,title,date,yoast_head_json.og_image`,
        base
      ).href
      const res = await NetworkGuard.fetchResponse(
        apiUrl,
        manifest,
        AbortSignal.any([signal, AbortSignal.timeout(6000)]),
        { Accept: 'application/json' }
      )
      if (!res.ok) return undefined
      const ct = res.headers.get('content-type') || ''
      if (!/json/i.test(ct)) return undefined
      const items = (await res.json()) as Array<{
        link?: string
        date?: string
        title?: { rendered?: string }
        yoast_head_json?: { og_image?: Array<{ url?: string }> }
      }>
      if (!Array.isArray(items)) return undefined
      const out: GhostSearchResult[] = []
      for (const post of items) {
        if (!post?.link || !post?.title?.rendered) continue
        const title = cleanGameTitle(plain(post.title.rendered))
        if (title.length < 2 || isNonGameCard(title, post.link)) continue
        const id = canonicalSourceUrl(manifest.id, post.link)
        const ogUrl = post.yoast_head_json?.og_image?.[0]?.url
        const coverUrl =
          ogUrl && /^https?:\/\//i.test(ogUrl) ? ogUrl : undefined
        const uploadDate = post.date ? parseDateToIso(post.date) : undefined
        out.push({
          id,
          pageUrl: id,
          title,
          version: extractVersionFromText(title),
          coverUrl,
          uploadDate,
          sourceDate: uploadDate,
          platform: config.platform,
          providerId: manifest.id,
          providerName: manifest.name
        })
      }
      return out
    } catch {
      return undefined
    }
  }
  async function readPage(url: string, signal: AbortSignal) {
    const response = await NetworkGuard.fetchResponse(
      url,
      manifest,
      AbortSignal.any([signal, AbortSignal.timeout(15000)])
    )
    if (!response.ok)
      throw new Error(
        `A fonte exige interação no navegador ou está indisponível (HTTP ${response.status}).`
      )
    const reader = response.body?.getReader()
    if (!reader) throw new Error('A fonte não retornou conteúdo.')
    const chunks: Uint8Array[] = []
    let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > 8 * 1024 * 1024) {
        await reader.cancel()
        throw new Error('O catálogo excedeu o tamanho permitido.')
      }
      chunks.push(value)
    }
    const buffer = Buffer.concat(chunks)
    const contentType = response.headers.get('content-type') || ''
    let html: string
    if (
      /windows-1251|cp1251/i.test(contentType) ||
      /online-fix\.me/i.test(url)
    ) {
      try {
        html = new TextDecoder('windows-1251').decode(buffer)
      } catch {
        html = buffer.toString('utf8')
      }
    } else {
      const sample = buffer.subarray(0, 2048).toString('latin1')
      if (/charset=["']?(?:windows-1251|cp1251)/i.test(sample)) {
        try {
          html = new TextDecoder('windows-1251').decode(buffer)
        } catch {
          html = buffer.toString('utf8')
        }
      } else {
        html = buffer.toString('utf8')
      }
    }
    if (/Just a moment|cf-chl-|Checking your browser/i.test(html))
      throw new Error(
        'Esta fonte exige verificação no navegador. Abra o site e vincule a página do jogo.'
      )
    return html
  }
  return {
    id: manifest.id,
    name: manifest.name,
    async search(query) {
      const signal = AbortSignal.timeout(22000)
      if (manifest.id === ORBISPATCHES_SOURCE_ID) {
        return orbisPatchesSearch(manifest, base, query, signal)
      }
      if (manifest.id === WIIU_DOWNLOADER_SOURCE_ID) {
        return wiiuDownloaderSearch(manifest, query, signal)
      }
      if (manifest.id === RETROVAULT_SOURCE_ID) {
        return retroVaultSearch(manifest, base, query, signal)
      }
      if (manifest.id === VIMM_SOURCE_ID) {
        return vimmSearch(manifest, base, query, signal)
      }
      config = sourceRuleConfig(manifest.id, config)
      // 1. Gera variantes inteligentes da consulta (máx. 2 para não multiplicar latência)
      const variants = generateSearchQueryVariants(query).slice(0, 2)
      const gamesMap = new Map<string, GhostSearchResult>()
      let readAnyPage = false
      let lastError: unknown
      let verificationRequired = false
      let hadDedicatedSearch = false
      const matchesAny = (title: string) =>
        matchesQuery(title, query) ||
        variants.some((variant) => matchesQuery(title, variant))

      // 0. Fontes Windows com API própria (catálogo renderizado no cliente ou fórum).
      if (pcSource(manifest.id)) {
        let apiResponded = false
        for (const v of variants) {
          if (signal.aborted) break
          try {
            const found = await pcApiSearch(manifest, base, v, signal)
            if (found === undefined) break
            apiResponded = true
            readAnyPage = true
            for (const game of found)
              if (matchesAny(game.title) && !gamesMap.has(game.id))
                gamesMap.set(game.id, game)
            if (gamesMap.size) break
          } catch (error) {
            lastError = error
          }
        }
        // 0b. API indisponível: renderiza a busca do site com o Obscura (se ativo).
        // Quando a API já respondeu com sucesso (mesmo com 0 jogos), não aciona
        // o Obscura nem faz scraping HTML desnecessário de páginas SPA.
        const rendered =
          !apiResponded && gamesMap.size === 0 && !signal.aborted
            ? pcRenderedSearchUrl(base, query)
            : undefined
        if (rendered) {
          try {
            const html = await experimentalPage(rendered, manifest)
            if (
              html &&
              !/cf-chl-|Just a moment|Checking your browser/i.test(html)
            ) {
              readAnyPage = true
              for (const game of await parseCatalog(html))
                if (matchesAny(game.title) && !gamesMap.has(game.id))
                  gamesMap.set(game.id, game)
            }
          } catch (error) {
            lastError = lastError || error
          }
        }
        if (gamesMap.size)
          return enrichPostedDates(
            manifest,
            base,
            Array.from(gamesMap.values()).slice(0, 100),
            signal
          )
        if (apiResponded) return []
      }

      for (const v of variants) {
        if (signal.aborted || verificationRequired) break
        const wpFast = await tryWordPressApiSearch(v, signal)
        if (wpFast !== undefined) {
          hadDedicatedSearch = true
          readAnyPage = true
          for (const g of wpFast) {
            if (matchesAny(g.title) && !gamesMap.has(g.id)) {
              gamesMap.set(g.id, g)
            }
          }
          if (gamesMap.size) break
          continue
        }
        const searchTargets: string[] = []
        if (/ankergames\.net/i.test(base)) {
          searchTargets.push(
            new URL(`/search/${encodeURIComponent(v)}`, base).href
          )
          searchTargets.push(
            new URL(`/games-list?q=${encodeURIComponent(v)}`, base).href
          )
        } else if (/online-fix\.me/i.test(base)) {
          searchTargets.push(
            new URL(
              `/index.php?do=search&subaction=search&story=${encodeURIComponent(v)}`,
              base
            ).href
          )
        } else if (
          /steamrip\.com|nxbrew\.net|nswgf\.com|romslab\.com|dlpsgame\.com|ziperto\.com|steamunderground\.net/i.test(
            base
          )
        ) {
          searchTargets.push(new URL(`/?s=${encodeURIComponent(v)}`, base).href)
        } else if (/zeigames\.com/i.test(base)) {
          // Invision Community: busca restrita a tópicos (cada jogo é um tópico).
          searchTargets.push(
            new URL(
              `/search/?q=${encodeURIComponent(v)}&quick=1&type=forums_topic`,
              base
            ).href
          )
          searchTargets.push(
            new URL(`/search/?q=${encodeURIComponent(v)}`, base).href
          )
        } else if (/gamebounty\.st|astralgames\.net|kryo\.to/i.test(base)) {
          // Sites Next.js/SPA: a busca é renderizada no cliente. Tentamos as
          // rotas de busca conhecidas e, sem resultado, o catálogo renderizado.
          searchTargets.push(
            new URL(`/search?q=${encodeURIComponent(v)}`, base).href
          )
          searchTargets.push(
            new URL(`/?search=${encodeURIComponent(v)}`, base).href
          )
          if (/astralgames\.net/i.test(base))
            searchTargets.push(
              new URL(`/all-games?search=${encodeURIComponent(v)}`, base).href
            )
          if (/kryo\.to/i.test(base))
            searchTargets.push(
              new URL(`/?s=${encodeURIComponent(v)}`, base).href
            )
        }

        if (searchTargets.length > 0) hadDedicatedSearch = true
        for (const target of searchTargets) {
          if (signal.aborted || verificationRequired) break
          try {
            const html = await page(target, true, signal)
            readAnyPage = true
            const parsed = await parseCatalog(html, true)
            const matching = parsed.filter((game) =>
              matchesQuery(game.title, query)
            )
            if (matching.length) {
              for (const g of matching) {
                if (!gamesMap.has(g.id)) {
                  gamesMap.set(g.id, g)
                }
              }
              break
            }
          } catch (error) {
            lastError = error
            if (isSourceVerificationError(error)) {
              verificationRequired = true
              break
            }
          }
        }
        // Variants are fallbacks; do not repeat successful searches.
        if (gamesMap.size || verificationRequired) break
      }

      // Se nenhum alvo de busca conseguiu ler a fonte (ou fonte não tem busca dedicada),
      // tenta o catálogo geral como fallback — mas nunca repete se já exigiu verificação Cloudflare
      // ou se a busca dedicada do próprio site já respondeu HTTP 200 sem resultados.
      if (
        gamesMap.size === 0 &&
        !signal.aborted &&
        !verificationRequired &&
        !(hadDedicatedSearch && readAnyPage)
      ) {
        try {
          const html = await page(
            new URL(config.catalogPath, base).href,
            true,
            signal
          )
          readAnyPage = true
          const parsed = await parseCatalog(html)
          for (const g of parsed) {
            if (matchesQuery(g.title, query) && !gamesMap.has(g.id)) {
              gamesMap.set(g.id, g)
            }
          }
        } catch (error) {
          lastError = error
        }
      }

      if (gamesMap.size === 0) {
        if (!readAnyPage) {
          signal.throwIfAborted()
          throw (
            (lastError as Error | undefined) ||
            new Error(
              'Não foi possível ler o catálogo desta fonte. Abra o site e vincule a página do jogo.'
            )
          )
        }
      }

      const allFound = Array.from(gamesMap.values())
      const found = allFound
        .filter((game) => matchesQuery(game.title, query))
        .slice(0, 100)
      // Data de postagem para fontes cuja busca não a informa (ex.: SteamUnderground).
      return pcSource(manifest.id)
        ? enrichPostedDates(manifest, base, found, signal)
        : found
    },
    async getCatalog(options?: {
      letter?: string
      page?: number
      theme?: string
    }) {
      const signal = AbortSignal.timeout(22000)
      if (manifest.id === ORBISPATCHES_SOURCE_ID) {
        return orbisPatchesCatalog(manifest, base, options, signal)
      }
      if (manifest.id === WIIU_DOWNLOADER_SOURCE_ID) {
        return wiiuDownloaderCatalog(manifest, options, signal)
      }
      if (manifest.id === RETROVAULT_SOURCE_ID) {
        return retroVaultCatalog(manifest, base, options, signal)
      }
      if (manifest.id === VIMM_SOURCE_ID) {
        return vimmCatalog(manifest, base, options, signal)
      }
      if (/kryo\.to/i.test(base)) {
        return kryoCatalog(manifest, base, options, signal)
      }
      config = sourceRuleConfig(manifest.id, config)
      const pageNum = options?.page || 1
      const letter = options?.letter
      const theme = options?.theme
      const targetUrls: string[] = []

      if (/ankergames\.net/i.test(base)) {
        if (letter && letter !== 'All') {
          if (letter === '0-9') {
            targetUrls.push(
              new URL(`/games-list?q=0&page=${pageNum}`, base).href
            )
            targetUrls.push(
              new URL(`/games-list?letter=num&page=${pageNum}`, base).href
            )
          } else {
            targetUrls.push(
              new URL(
                `/games-list?q=${encodeURIComponent(letter)}&page=${pageNum}`,
                base
              ).href
            )
            targetUrls.push(
              new URL(
                `/games-list?letter=${encodeURIComponent(letter)}&page=${pageNum}`,
                base
              ).href
            )
          }
        } else if (theme && theme !== 'all') {
          if (theme === 'popular') {
            targetUrls.push(
              new URL(`/games-list?sort=popular&page=${pageNum}`, base).href
            )
          } else if (theme === 'coop') {
            targetUrls.push(
              new URL(`/search/multiplayer?page=${pageNum}`, base).href
            )
            targetUrls.push(
              new URL(`/games-list?genre=multiplayer&page=${pageNum}`, base)
                .href
            )
          } else if (theme === 'action') {
            targetUrls.push(
              new URL(`/search/action?page=${pageNum}`, base).href
            )
            targetUrls.push(
              new URL(`/games-list?genre=action&page=${pageNum}`, base).href
            )
          } else if (theme === 'rpg') {
            targetUrls.push(new URL(`/search/rpg?page=${pageNum}`, base).href)
            targetUrls.push(
              new URL(`/games-list?genre=rpg&page=${pageNum}`, base).href
            )
          } else {
            targetUrls.push(
              new URL(
                `/games-list?genre=${encodeURIComponent(theme)}&page=${pageNum}`,
                base
              ).href
            )
          }
        } else {
          if (pageNum === 1) {
            targetUrls.push(new URL('/', base).href)
          }
          targetUrls.push(new URL(`/games-list?page=${pageNum}`, base).href)
          targetUrls.push(new URL(`/games-list`, base).href)
        }
      } else if (/steamrip\.com/i.test(base)) {
        if (letter && letter !== 'All') {
          targetUrls.push(
            new URL(`/?s=${encodeURIComponent(letter)}&page=${pageNum}`, base)
              .href
          )
          targetUrls.push(
            new URL(`/games-list-page/?page=${pageNum}`, base).href
          )
        } else if (theme && theme !== 'all') {
          if (theme === 'popular') {
            targetUrls.push(new URL(`/?s=popular&page=${pageNum}`, base).href)
          } else if (theme === 'coop') {
            targetUrls.push(
              new URL(`/?s=multiplayer&page=${pageNum}`, base).href
            )
          } else if (theme === 'action') {
            targetUrls.push(
              new URL(`/category/action/page/${pageNum}/`, base).href
            )
          } else if (theme === 'rpg') {
            targetUrls.push(
              new URL(`/category/rpg/page/${pageNum}/`, base).href
            )
          } else {
            targetUrls.push(
              new URL(`/?s=${encodeURIComponent(theme)}&page=${pageNum}`, base)
                .href
            )
          }
        } else {
          if (pageNum === 1) {
            targetUrls.push(new URL('/', base).href)
            targetUrls.push(new URL('/page/1/', base).href)
            targetUrls.push(new URL('/games-list-page/', base).href)
          } else {
            targetUrls.push(
              new URL(`/games-list-page/page/${pageNum}/`, base).href
            )
            targetUrls.push(new URL(`/page/${pageNum}/`, base).href)
          }
        }
      } else if (pcSource(manifest.id)) {
        const catalogPath = config.catalogPath || '/'
        if (pageNum === 1) {
          targetUrls.push(new URL(catalogPath, base).href)
          if (catalogPath !== '/') targetUrls.push(new URL('/', base).href)
        } else if (/zeigames\.com/i.test(base)) {
          targetUrls.push(
            new URL(`${catalogPath.replace(/\/$/, '')}/page/${pageNum}/`, base)
              .href
          )
        } else if (/steamunderground\.net/i.test(base)) {
          targetUrls.push(new URL(`/page/${pageNum}/`, base).href)
        } else {
          targetUrls.push(
            new URL(
              `${catalogPath}${catalogPath.includes('?') ? '&' : '?'}page=${pageNum}`,
              base
            ).href
          )
        }
      } else if (
        /nxbrew\.net|nswgf\.com|romslab\.com|dlpsgame\.com|ziperto\.com/i.test(
          base
        )
      ) {
        if (letter && letter !== 'All') {
          if (pageNum > 1) {
            targetUrls.push(
              new URL(
                `/page/${pageNum}/?s=${encodeURIComponent(letter)}`,
                base
              ).href
            )
          } else {
            targetUrls.push(
              new URL(`/?s=${encodeURIComponent(letter)}`, base).href
            )
            targetUrls.push(new URL('/', base).href)
          }
        } else if (theme && theme !== 'all') {
          if (theme === 'coop') {
            targetUrls.push(
              new URL(
                pageNum > 1
                  ? `/page/${pageNum}/?s=multiplayer`
                  : '/?s=multiplayer',
                base
              ).href
            )
          } else if (theme === 'action') {
            targetUrls.push(
              new URL(
                pageNum > 1
                  ? `/category/action/page/${pageNum}/`
                  : '/category/action/',
                base
              ).href
            )
            targetUrls.push(
              new URL(
                pageNum > 1 ? `/page/${pageNum}/?s=action` : '/?s=action',
                base
              ).href
            )
          } else if (theme === 'rpg') {
            targetUrls.push(
              new URL(
                pageNum > 1
                  ? `/category/rpg/page/${pageNum}/`
                  : '/category/rpg/',
                base
              ).href
            )
            targetUrls.push(
              new URL(
                pageNum > 1 ? `/page/${pageNum}/?s=rpg` : '/?s=rpg',
                base
              ).href
            )
          } else {
            targetUrls.push(
              new URL(pageNum > 1 ? `/page/${pageNum}/` : '/', base).href
            )
          }
        } else {
          targetUrls.push(
            new URL(pageNum > 1 ? `/page/${pageNum}/` : '/', base).href
          )
        }
      } else {
        if (pageNum === 1) {
          targetUrls.push(new URL('/', base).href)
        }
        const catalogPath = config.catalogPath || '/'
        targetUrls.push(new URL(catalogPath, base).href)
      }

      let games: GhostSearchResult[] = []
      let fetchedHtml = ''
      let lastError: unknown
      let verificationRequired = false
      for (const target of targetUrls) {
        try {
          fetchedHtml = await page(target, true, signal)
          const parsed = await parseCatalog(fetchedHtml)
          const valid = parsed.filter(
            (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
          )
          if (valid.length > 0) {
            games = valid
            break
          }
        } catch (err) {
          lastError = err
          if (isSourceVerificationError(err)) {
            verificationRequired = true
            break
          }
          // Segue para a próxima URL de fallback
        }
      }

      // SteamRIP: se for a página inicial (Recently Added) e tiver menos de 20 jogos válidos,
      // busca a próxima página para completar até os 20 primeiros jogos reais solicitados pelo usuário
      if (
        /steamrip\.com/i.test(base) &&
        pageNum === 1 &&
        games.length > 0 &&
        games.length < 20 &&
        !letter &&
        (!theme || theme === 'all')
      ) {
        try {
          const page2Html = await page(
            new URL('/page/2/', base).href,
            true,
            signal
          )
          const page2Parsed = await parseCatalog(page2Html)
          const page2Valid = page2Parsed.filter(
            (g) => !isNonGameCard(g.title, g.pageUrl || g.id)
          )
          const existingIds = new Set(games.map((g) => g.id))
          for (const g of page2Valid) {
            if (!existingIds.has(g.id)) {
              existingIds.add(g.id)
              games.push(g)
              if (games.length >= 20) break
            }
          }
        } catch {
          // Mantém os jogos já extraídos da primeira página
        }
      }

      if (letter && letter !== 'All' && games.length > 0) {
        if (letter === '0-9') {
          games = games.filter((g) => /^[0-9]/.test(g.title.trim()))
        } else {
          games = games.filter((g) =>
            g.title.trim().toUpperCase().startsWith(letter.toUpperCase())
          )
        }
      }

      if (games.length === 0 && verificationRequired) {
        return {
          games: [],
          hasMore: false,
          totalEstimated: 0,
          verificationRequired: true,
          error:
            lastError instanceof Error
              ? lastError.message
              : `${manifest.name} exige verificação de acesso no navegador.`
        }
      }

      const hasMore = Boolean(
        games.length >= 10 ||
        /class=["'][^"']*(?:next|pagination)[^"']*["']/i.test(fetchedHtml) ||
        /<a\b[^>]*rel=["']next["']/i.test(fetchedHtml)
      )

      return {
        games,
        hasMore,
        totalEstimated: games.length > 0 ? games.length * 15 : 0
      }
    },
    async getDetails(id) {
      if (manifest.id === ORBISPATCHES_SOURCE_ID) {
        return orbisPatchesDetails(
          manifest,
          base,
          id,
          AbortSignal.timeout(20000)
        )
      }
      if (manifest.id === WIIU_DOWNLOADER_SOURCE_ID) {
        return wiiuDownloaderDetails(manifest, id, AbortSignal.timeout(20000))
      }
      if (manifest.id === RETROVAULT_SOURCE_ID) {
        return retroVaultDetails(manifest, base, id, AbortSignal.timeout(20000))
      }
      if (manifest.id === VIMM_SOURCE_ID) {
        return vimmDetails(manifest, base, id, AbortSignal.timeout(20000))
      }
      const html = await page(id, false)
      const pc = pcSource(manifest.id)
      // Alguns sites (GameBounty) não renderizam <h1> no servidor: usa og:title/<title>.
      const headingTitle = plain(
        /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || ''
      )
      const documentTitle =
        pc && !headingTitle
          ? plain(
              html.match(
                /<meta\b[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i
              )?.[1] ||
                html.match(/<title>([^<]*)<\/title>/i)?.[1] ||
                ''
            )
              .replace(
                /\s*[|~–-]\s*(?:GameBounty|ZeiGames|Kryoto|AstralGames|SteamUnderground)\s*$/i,
                ''
              )
              .replace(/^(?:AstralGames|Kryoto)\s*[~|–-]\s*/i, '')
          : ''
      const pcVersionHint = pc
        ? /\(([^)]*\d[^)]*)\)/.exec(headingTitle || documentTitle)?.[1]
        : undefined
      const rawTitle = cleanGameTitle(
        pc
          ? (headingTitle || documentTitle)
              .replace(/\([^)]*\)/g, '')
              .replace(/\s+-\s+VR$/i, '')
              .trim()
          : headingTitle
      )
      if (!rawTitle)
        throw new Error('Não foi possível identificar este jogo na fonte.')

      const isAnker =
        /ankergames\.net/i.test(id) ||
        /ankergames/i.test(manifest.id) ||
        /ankergames/i.test(html)
      const isSteamrip =
        /steamrip\.com/i.test(id) ||
        /steamrip/i.test(manifest.id) ||
        /steamrip/i.test(html)
      const isOnlineFix =
        /online-fix\.me/i.test(id) ||
        /onlinefix/i.test(manifest.id) ||
        /online-fix/i.test(html)

      let version: string | undefined = undefined

      // 1. ANKERGAMES: visible release, document title, then structured metadata.
      if (isAnker) {
        // The visible release status is authoritative. JSON-LD can change
        // independently, and recommendation cards describe other games.
        const visibleVersion = plain(html.replace(/<\/[^>]+>/g, '$& '))
          .split(/Recommended For You/i)[0]
          .match(
            /\bCurrent\s+Version\s*[:：]?\s*((?:V\s*|B\s*)?\d+(?:\.\d+)*[a-z]?)(?=\s|$)/i
          )?.[1]
        const documentVersion = html
          .match(
            /<title>[\s\S]*?\((?:v(?:er)?\.?\s*)?([v\d][^)]+)\)\s*(?:\||»|–|-)\s*AnkerGames/i
          )?.[1]
          ?.trim()
        const jsonLdVersion = html
          .match(/"softwareVersion"\s*:\s*"([^"]+)"/i)?.[1]
          ?.trim()
        if (visibleVersion) {
          version = /^B\s*\d+/i.test(visibleVersion)
            ? `Build ${visibleVersion.replace(/^B\s*/i, '')}`
            : /^v/i.test(visibleVersion)
              ? visibleVersion.replace(/^V\s*/i, 'v')
              : `v${visibleVersion}`
        } else if (documentVersion) {
          version = /^build\b/i.test(documentVersion)
            ? documentVersion
            : /^v/i.test(documentVersion)
              ? documentVersion
              : `v${documentVersion}`
        } else if (jsonLdVersion) {
          version = jsonLdVersion
        } else {
          const ankerHeroBadge = html
            .match(
              /class=["'][^"']*animate-glow[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
            )?.[1]
            ?.replace(/<[^>]+>/g, '')
            ?.trim()
          if (ankerHeroBadge) {
            if (/^B\s*\d+/i.test(ankerHeroBadge))
              version = `Build ${ankerHeroBadge.replace(/^B\s*/i, '')}`
            else if (/^V\s*[\d.]+[a-z]?/i.test(ankerHeroBadge))
              version = `v${ankerHeroBadge.replace(/^V\s*/i, '')}`
          } else {
            const metaDescVersion = html
              .match(
                /<meta\b[^>]*(?:name|property)=["'](?:description|og:description)["'][^>]*content=["'][^"']*\(\s*(?:v(?:er)?\.?\s*)?([v\d][a-zA-Z0-9._-]+|\bBuild\s*\d+)/i
              )?.[1]
              ?.trim()
            if (metaDescVersion) {
              version = /^build\b/i.test(metaDescVersion)
                ? metaDescVersion
                : metaDescVersion.startsWith('v') ||
                    metaDescVersion.startsWith('V')
                  ? metaDescVersion
                  : `v${metaDescVersion}`
            }
          }
        }
      }

      // 2. STEAMRIP (Campo oficial Version na lista de metadados, tagmetafield ou title)
      if (!version && isSteamrip) {
        const srStrongMatch =
          html
            .match(
              /<li>\s*<strong>\s*Version\s*[:：]?\s*<\/strong>\s*[:：]?\s*([^<\n]+)<\/li>/i
            )?.[1]
            ?.trim() ||
          html
            .match(
              /<strong>\s*Version\s*[:：]?\s*<\/strong>\s*[:：]?\s*([^<\n]+)/i
            )?.[1]
            ?.trim()
        if (srStrongMatch) {
          version = extractVersionFromText(srStrongMatch)
        }
        if (!version) {
          const tagMeta = html
            .match(
              /class=["'][^"']*tagmetafield[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
            )?.[1]
            ?.trim()
          if (tagMeta) version = extractVersionFromText(tagMeta)
        }
        if (!version) {
          const srTitleVer = html
            .match(
              /<title>[\s\S]*?\((?:v(?:er)?\.?\s*)?([v\d][^)]+)\)\s*(?:»|\||–|-)\s*SteamRIP/i
            )?.[1]
            ?.trim()
          if (srTitleVer) {
            version = /^build\b/i.test(srTitleVer)
              ? srTitleVer
              : srTitleVer.startsWith('v') || srTitleVer.startsWith('V')
                ? srTitleVer
                : `v${srTitleVer}`
          }
        }
      }

      // 3. ONLINE-FIX (.edit ou campo de versão)
      if (!version && isOnlineFix) {
        const ofEditMatch = html.match(
          /<div\b[^>]*class=["'][^"']*edit[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
        )?.[1]
        if (ofEditMatch) version = extractVersionFromText(ofEditMatch)
        if (!version) {
          const ofInfoMatch = html.match(
            /<b>\s*(?:Версия игры|Version)\s*[:：]\s*<\/b>\s*([v\d][a-zA-Z0-9._-]+)/i
          )?.[1]
          if (ofInfoMatch) version = extractVersionFromText(ofInfoMatch)
        }
      }

      // 3b. GAMEBOUNTY / ZEIGAMES / KRYOTO / ASTRALGAMES / STEAMUNDERGROUND
      // Rótulos visíveis: "Version: Build 71086", "Game Version Build 2108907",
      // "Current Build 17459173". Nunca lê requisitos de sistema.
      if (!version && pcSource(manifest.id)) {
        const visible = plain(html.replace(/<\/[^>]+>/g, '$& ')).split(
          /System Requirements|Requisitos|Minimum:/i
        )[0]
        const labeled =
          visible.match(
            /\b(?:Game\s+Version|Current\s+Version|Version)\s*[:：]?\s*((?:Build\s*)?v?\d[\w.-]*)/i
          )?.[1] ||
          visible
            .match(/\bCurrent\s+Build\s*[:：]?\s*(\d{3,})/i)?.[1]
            ?.replace(/^/, 'Build ')
        if (labeled) {
          version = /^build/i.test(labeled)
            ? labeled.replace(/^build\s*/i, 'Build ')
            : extractVersionFromText(labeled) || labeled
        }
        if (!version && pcVersionHint)
          version =
            extractVersionFromText(pcVersionHint) ||
            (/build\s*\d+/i.test(pcVersionHint)
              ? pcVersionHint
                  .match(/build\s*\d+/i)![0]
                  .replace(/build\s*/i, 'Build ')
              : undefined)
        if (!version) {
          const softwareVersion = html.match(
            /"softwareVersion"\s*:\s*"([^"]+)"/i
          )?.[1]
          if (softwareVersion)
            version = /^v/i.test(softwareVersion)
              ? softwareVersion
              : extractVersionFromText(softwareVersion)
        }
        if (!version) {
          const titleVersion = html
            .match(
              /<title>[^<]*?\((?:v(?:er)?\.?\s*)?((?:Build\s*)?[v\d][^)]*)\)/i
            )?.[1]
            ?.trim()
          if (titleVersion)
            version = /^build/i.test(titleVersion)
              ? titleVersion
              : extractVersionFromText(titleVersion) || undefined
        }
      }

      // 4. FALLBACK NO TÍTULO / H1 (Ex: Assassin's Creed Black Flag Resynced V 1.0.4)
      if (!version) {
        version = extractVersionFromText(rawTitle)
      }

      // 5. FALLBACK CONTROLADO EM TAGS STRONG EXPLÍCITAS (NUNCA no corpo geral nem requisitos de hardware)
      if (!version) {
        const strongMatch = html.match(
          /<strong>\s*(?:Vers(?:ion|ão|ия)|Build)\s*[:：]?\s*<\/strong>\s*[:：]?\s*([^<\n]+)/i
        )?.[1]
        if (strongMatch) {
          version = extractVersionFromText(strongMatch)
        }
      }
      if (!version) {
        const directVerMatch = html.match(
          /(?:^|[^\p{L}\p{N}])(?:Vers(?:ion|ão|ия)|Build)\s*[:：]\s*([v\d][a-zA-Z0-9._-]+)/iu
        )?.[1]
        if (directVerMatch) {
          version = extractVersionFromText(directVerMatch)
        }
      }

      const meta = extractGameMetadataFromHtml(html, manifest.id)

      let coverUrl: string | undefined = undefined
      const ogMatch =
        html.match(
          /<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i
        ) ||
        html.match(
          /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i
        ) ||
        html.match(/"image":\s*\[?"([^"\]]+)"/i)
      if (ogMatch?.[1]) {
        try {
          coverUrl = new URL(ogMatch[1].replace(/&amp;/g, '&'), id).href
        } catch {
          // ignore
        }
      }
      // ZeiGames: a capa é a primeira imagem do post original. Sem ela, o
      // og:image do fórum é um papel de parede genérico; deixa o resolvedor
      // de capas externas (Steam/SteamGridDB) escolher.
      if (/zeigames\.com/i.test(base)) {
        const post = html.slice(
          Math.max(0, html.indexOf('data-role="commentContent"'))
        )
        const postImage =
          /<img\b[^>]*(?:data-src|src)=["']([^"']+\/(?:uploads\/[^"']+|store_item_assets\/[^"']+|steam\/apps\/[^"']+))["']/i.exec(
            post
          )?.[1]
        coverUrl = postImage
          ? new URL(postImage.replace(/&amp;/g, '&'), id).href
          : coverUrl && /\/uploads\/monthly_/i.test(coverUrl)
            ? coverUrl
            : undefined
      }

      return {
        id,
        pageUrl: id,
        title: rawTitle,
        version,
        coverUrl,
        platform: /dlpsgame\.com|ziperto\.com/i.test(base)
          ? detectPlatformFromTitleOrUrl(rawTitle, id, config.platform)
          : config.platform,
        providerId: manifest.id,
        providerName: manifest.name,
        size: meta.size,
        installedSize: meta.installedSize,
        uploadDate: meta.uploadDate,
        sourceDate: meta.sourceDate,
        releaseDate: meta.releaseDate,
        cracker: meta.cracker,
        uploader: meta.uploader,
        publicationDate: meta.publicationDate,
        ratingCount: meta.ratingCount,
        mode: meta.mode,
        genre: meta.genre,
        developer: meta.developer,
        publisher: meta.publisher,
        deckCompatibility: meta.deckCompatibility,
        controllerSupport: meta.controllerSupport,
        rating: meta.rating,
        recommendPercent: meta.recommendPercent,
        description: meta.description
      }
    },
    async getSources(id) {
      const check = NetworkGuard.validateUrl(id, manifest)
      if (!check.allowed) throw new Error(check.reason)
      const sources: GhostDownloadSource[] = []
      try {
        const html = await page(id, false)
        for (const match of html.matchAll(
          /<a\b([^>]*)href\s*=\s*["']([^"']+)["']([^>]*)>(?:([\s\S]*?)<\/a>)?/gi
        )) {
          let url: URL
          const rawHref = match[2].replace(/&amp;/g, '&').trim()
          const rawText = match[4]
            ? match[4].replace(/<[^>]+>/g, '').trim()
            : ''
          try {
            url = new URL(rawHref, id)
          } catch {
            continue
          }

          // Resolução direta de mirrors PixelDrain
          const pdMatch = url.href.match(
            /pixeldrain\.com\/u\/([a-zA-Z0-9_-]+)/i
          )
          if (pdMatch) {
            const apiUrl = `https://pixeldrain.com/api/file/${pdMatch[1]}`
            if (NetworkGuard.validateUrl(apiUrl, manifest).allowed) {
              if (!sources.some((source) => source.url === apiUrl)) {
                sources.push({
                  id: apiUrl,
                  name: `📥 Baixar Direto · PixelDrain`,
                  type: 'direct',
                  archive: 'zip',
                  url: apiUrl
                })
              }
              continue
            }
          }

          // Resolução direta de mirrors Buzzheavier
          const bhMatch = url.href.match(
            /(?:buzzheavier\.com|bzzhr\.to)\/(?:f|download|d)?\/?([a-zA-Z0-9_-]+)/i
          )
          if (bhMatch) {
            if (NetworkGuard.validateUrl(url.href, manifest).allowed) {
              if (!sources.some((source) => source.url === url.href)) {
                sources.push({
                  id: url.href,
                  name: `📥 Baixar Direto · Buzzheavier`,
                  type: 'direct',
                  archive: 'zip',
                  url: url.href
                })
              }
              continue
            }
          }

          // Detecção de links diretos de pacotes (.zip, .rar, .7z, .tar, .iso)
          const extMatch = url.pathname.match(/\.(zip|rar|7z|tar|iso)$/i)
          if (extMatch) {
            if (!NetworkGuard.validateUrl(url.href, manifest).allowed) continue
            if (sources.some((source) => source.url === url.href)) continue
            const rawExt = extMatch[1].toLowerCase()
            const ext: 'zip' | 'rar' | '7z' | 'tar' =
              rawExt === 'iso'
                ? 'zip'
                : (rawExt as 'zip' | 'rar' | '7z' | 'tar')
            const label =
              rawText && rawText.length < 50 ? rawText : url.hostname
            sources.push({
              id: url.href,
              name: `Baixar ${rawExt.toUpperCase()} · ${label}`,
              type: 'direct',
              archive: ext,
              url: url.href
            })
            continue
          }

          // Links Magnet / Torrent
          if (url.protocol === 'magnet:' || /\.torrent$/i.test(url.pathname)) {
            if (!sources.some((source) => source.url === url.href)) {
              sources.push({
                id: url.href,
                name: `🧲 Torrent / Magnet · ${rawText || url.hostname}`,
                type: 'magnet',
                url: url.href
              })
            }
          }
        }
      } catch (error) {
        // A blocked catalog is an interactive download, never a fabricated file URL.
        sources.push({
          id: 'website',
          name: `Abrir site · ${error instanceof Error ? error.message : 'Download assistido'}`,
          type: 'external',
          url: id
        })
        return sources
      }
      return [
        ...sources,
        {
          id: 'website',
          name: 'Baixar pelo site e importar arquivo',
          type: 'external',
          url: id
        }
      ]
    }
  }
}
