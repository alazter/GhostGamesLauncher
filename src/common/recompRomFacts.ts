/**
 * Fatos objetivos sobre a ROM que um recomp aceita, tirados do texto do projeto (em inglês): o `needs` do
 * catálogo do RecompLauncher e o README do repositório. Servem para o Ghost dizer com precisão qual ROM
 * procurar (serial, versão, região, Build ID, hash e formato), mesmo quando a frase não tem tradução.
 */
export interface RomFacts {
  serials: string[]
  versions: string[]
  buildIds: string[]
  titleIds: string[]
  regions: string[]
  hashes: string[]
  formats: string[]
}

const uniq = (list: string[]) => [...new Set(list.filter(Boolean))]

const SERIAL =
  /\b(?:CUSA|PPSA|BLUS|BLES|BLJM|BCUS|BCES|BCJS|NPUB|NPEB|NPUA|NPEA|SLUS|SLES|SCUS|SCES|SLPS|SLPM|SCPS|ULUS|ULES|UCUS|UCES|ULJM|NPUH|NPEH|PCSA|PCSE|PCSB|PCSG)[-_ ]?\d{5}\b/gi

const FORMAT =
  /(?:^|[\s(,/])\.(z64|n64|v64|iso|cso|chd|bin|cue|gdi|cdi|xci|nsp|nsz|xcz|nup|pkg|wbfs|rvz|gcm|ciso|wad|wud|wux|rpx|xex|xbe|nds|gba|gbc|gb|sfc|smc|nes|md|gen|sms|3ds|cia|vpk|elf)\b/gi

/** Lê o texto e devolve os fatos sobre a ROM. `ignoreVersions`: versões do próprio recomp, para não confundir. */
export function romFactsFromText(
  text?: string,
  ignoreVersions: string[] = []
): RomFacts {
  const source = text || ''
  const ignore = new Set(
    ignoreVersions.map((version) => version.replace(/^v/i, '').trim())
  )
  const serials = uniq(
    (source.match(SERIAL) || []).map((id) =>
      id.toUpperCase().replace(/[-_ ]/, '')
    )
  )
  const buildIds = uniq(
    [
      ...source.matchAll(
        /\bbuild[\s_-]?id\b[^0-9A-F]{0,12}([0-9A-F]{16}|[0-9A-F]{8,40})\b/gi
      )
    ].map((m) => m[1].toUpperCase())
  )
  for (const id of source.match(/\b[0-9A-F]{16}\b/gi) || [])
    if (/[A-F]/i.test(id) && /\d/.test(id) && !/^0[14]00/i.test(id))
      buildIds.push(id.toUpperCase())
  const titleIds = uniq(
    [
      ...source.matchAll(
        /\b(?:title[\s_-]?id|program[\s_-]?id)\b[^0-9A-F]{0,6}([0-9A-F]{8}|0[14]00[0-9A-F]{12})\b/gi
      )
    ].map((m) => m[1].toUpperCase())
  )
  const versions = uniq(
    [
      ...source.matchAll(
        /\b(?:v(?:ersion)?\.?\s*|update\s+|base game\s+|(?:north american|us|usa|european|japanese)\s+)(\d+\.\d+(?:\.\d+){0,2})\b|\b(\d+\.\d+(?:\.\d+){0,2})\s+(?:update|version)\b/gi
      )
    ]
      .map((m) => m[1] || m[2])
      .filter((version) => !ignore.has(version))
  )
  const hashes = uniq(
    [
      ...source.matchAll(
        /\b(SHA-?1|SHA-?256|MD5|CRC-?32)\b[^0-9a-f]{0,24}([0-9a-f]{8,64})\b/gi
      )
    ].map(
      (m) =>
        `${m[1].toUpperCase().replace('SHA1', 'SHA-1').replace('CRC32', 'CRC-32')}: ${m[2].toUpperCase()}`
    )
  )
  const regions: string[] = []
  if (
    /\b(USA|U\.S\.|NTSC-U|US release|US ROM|US version|North America|North American|NA version)\b/i.test(
      source
    )
  )
    regions.push('USA')
  if (/\b(Europe|European|PAL|EUR)\b/i.test(source))
    regions.push('Europa (PAL)')
  if (/\b(Japan|Japanese|NTSC-J|JPN)\b/i.test(source)) regions.push('Japão')
  const formats = uniq(
    [...source.matchAll(FORMAT)].map((m) => `.${m[1].toLowerCase()}`)
  )
  return {
    serials,
    versions,
    buildIds: uniq(buildIds).filter(
      (id) => !titleIds.includes(id) && !/^0[14]00[0-9A-F]{12}$/.test(id)
    ),
    titleIds,
    regions,
    hashes,
    formats
  }
}

/** Os fatos em forma de dado para o detector de ROMs (IDs, região e hash). */
export function romMatchData(facts: RomFacts): {
  ids: string[]
  regions: Array<'usa' | 'eur' | 'jpn'>
  hashes: Array<{ algo: 'sha1' | 'sha256' | 'md5' | 'crc32'; value: string }>
} {
  const regionOf: Record<string, 'usa' | 'eur' | 'jpn'> = {
    USA: 'usa',
    'Europa (PAL)': 'eur',
    Japão: 'jpn'
  }
  const algoOf = (label: string): 'sha1' | 'sha256' | 'md5' | 'crc32' => {
    const key = label.toLowerCase().replace(/[^a-z0-9]/g, '')
    return key === 'sha1'
      ? 'sha1'
      : key === 'sha256'
        ? 'sha256'
        : key === 'md5'
          ? 'md5'
          : 'crc32'
  }
  const lengthOf = { sha1: 40, sha256: 64, md5: 32, crc32: 8 } as const
  return {
    ids: [...facts.serials, ...facts.titleIds],
    regions: facts.regions.map((region) => regionOf[region]).filter(Boolean),
    hashes: facts.hashes
      .map((line) => {
        const [label, value] = line.split(': ')
        const algo = algoOf(label)
        return { algo, value: (value || '').toLowerCase() }
      })
      .filter((hash) => hash.value.length === lengthOf[hash.algo])
  }
}

/** Frases do README que falam da cópia do jogo (e não de drivers, compilação ou download do recomp). */
export function readmeRomSentences(markdown: string): string {
  const text = markdown
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]+/g, ' ')
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  const about =
    /\b(your (?:own )?(?:copy|dump|rom|game|disc|iso|files?)|legally|dump(?:ed)?|\brom\b|iso\b|disc image|game files|cartridge|version of the game|north american|\busa\b|\bpal\b|ntsc|base game|update|sha-?1|md5|crc|cusa|title id|build id|\(usa\)|\(europe\))/i
  const noise =
    /\b(radeon|nvidia|geforce|intel|driver|vulkan|directx|cmake|visual studio|compile|compiling|build from source|clone|submodule|thunderstore|mod manager|steam deck|discord|patreon|ko-fi|license|contribut)/i
  return sentences
    .filter((sentence) => about.test(sentence) && !noise.test(sentence))
    .join(' ')
}

/** Fatos prontos para mostrar (português), sem repetir o que o card já diz. */
export function romFactLines(facts: RomFacts): string[] {
  const lines: string[] = []
  if (facts.regions.length) lines.push(`Região: ${facts.regions.join(' ou ')}`)
  if (facts.versions.length)
    lines.push(`Versão do jogo: ${facts.versions.slice(0, 3).join(' ou ')}`)
  if (facts.serials.length)
    lines.push(`ID esperado: ${facts.serials.slice(0, 4).join(', ')}`)
  if (facts.titleIds.length)
    lines.push(`Title ID: ${facts.titleIds.slice(0, 3).join(', ')}`)
  if (facts.buildIds.length)
    lines.push(`Build ID: ${facts.buildIds.slice(0, 3).join(', ')}`)
  if (facts.hashes.length) lines.push(facts.hashes.slice(0, 2).join(' · '))
  if (facts.formats.length)
    lines.push(
      `Formato citado pelo projeto: ${facts.formats.slice(0, 5).join(', ')}`
    )
  return lines
}
