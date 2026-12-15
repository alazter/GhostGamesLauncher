/**
 * Associação automática entre recomps e as ROMs/imagens da pasta do usuário.
 *
 * Ordem de confiança (adaptada do scanner do RecompLauncher, docs/GAME-SCANNER.md):
 *   1. dump conhecido: mesmo tamanho (e CRC32, quando o arquivo é pequeno o bastante);
 *   2. ID lido do cabeçalho (N64, GameCube/Wii, GBA, DS) ou o serial de PS1/PS2 no disco;
 *   3. nome do arquivo parecido com o nome do jogo (conferido pelo hash do README do projeto, quando houver).
 */
import { createHash } from 'crypto'
import { createReadStream } from 'fs'
import { open, readdir, stat } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import { crc32 } from 'zlib'
import type { RecompEntry, RecompRomMatch } from 'common/types/recomp'
import { readNupTitleIds, validateNupForRecomp } from './nup'

export interface RomFile {
  path: string
  name: string
  ext: string
  size: number
  mtimeMs: number
  key: string
  tokens: string[]
  /** Console da pasta onde o arquivo está (ex.: snes, n64), quando a pasta tem um nome conhecido. */
  system?: string
}

const MAX_FILES = 200000
const MAX_DEPTH = 6
const CRC_LIMIT = 128 * 1024 * 1024
const SERIAL_SCAN_BYTES = 8 * 1024 * 1024
const SKIP_DIRS = new Set([
  'node_modules',
  'windows',
  '$recycle.bin',
  'system volume information',
  // Pastas de mídia, manuais, saves e estados do RetroBat / Batocera / ES-DE (nunca contêm ROMs)
  'images',
  'videos',
  'manuals',
  'downloaded_images',
  'miximages',
  'screenshots',
  'marquees',
  'wheels',
  'bezels',
  'boxart',
  'box2dfront',
  'box3d',
  'fanart',
  'saves',
  'savestates',
  'states',
  'cheats',
  'overlays',
  'shaders',
  'cache',
  'temp',
  'tmp'
])

/**
 * Extensões que nunca são ROMs/imagens de jogo de console (mídia raspada, saves, docs,
 * arquivos temporários, assets internos). Evita dezenas de milhares de `stat()` e filtros
 * desnecessários em coleções grandes (ex.: RetroBat com >100k arquivos).
 * Atenção: NÃO incluir `.md` (Mega Drive), `.bin`, `.rom`, `.img`, `.iso`, `.dat`.
 */
const NON_ROM_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'bmp',
  'svg',
  'ico',
  'dds',
  'tga',
  'mp4',
  'mkv',
  'avi',
  'webm',
  'mov',
  'wmv',
  'mp3',
  'ogg',
  'wav',
  'flac',
  'm4a',
  'bfstm',
  'brstm',
  'pdf',
  'txt',
  'xml',
  'json',
  'yaml',
  'yml',
  'ini',
  'cfg',
  'conf',
  'log',
  'csv',
  'html',
  'htm',
  'css',
  'js',
  'ts',
  'map',
  'url',
  'lnk',
  'sav',
  'srm',
  'eep',
  'fla',
  'mpk',
  'hi',
  'nv',
  'state',
  's00',
  's01',
  's02',
  's03',
  's04',
  's05',
  's06',
  's07',
  's08',
  's09',
  'bcd',
  'btl',
  'sbactorpack',
  'tmp',
  'part',
  'crdownload',
  'download',
  '!qb',
  'aria2',
  'bak',
  'db',
  'ds_store'
])

const yieldToEventLoop = () =>
  new Promise<void>((resolve) => setImmediate(resolve))

/** Ignora eventos do watcher para pastas de mídia/saves ou arquivos que não são ROMs. */
export function isIgnoredWatchPath(relPath: string): boolean {
  const parts = relPath.toLowerCase().split(/[\\/]+/)
  for (let i = 0; i < parts.length - 1; i++) {
    if (SKIP_DIRS.has(parts[i])) return true
  }
  const file = parts[parts.length - 1] || ''
  const ext = extname(file).slice(1).toLowerCase()
  return Boolean(ext && NON_ROM_EXTENSIONS.has(ext))
}
const STOP_WORDS = new Set([
  'the',
  'of',
  'and',
  'a',
  'an',
  'de',
  'da',
  'do',
  'recomp',
  'recompiled',
  'usa',
  'europe',
  'japan',
  'world',
  'rev',
  'en',
  'ja',
  'fr',
  'de',
  'es',
  'it',
  'disneys'
])

export function titleTokens(value: string): string[] {
  return (
    value
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      // Versão do arquivo ("v1.0.0", "1.0.2") não faz parte do nome do jogo.
      .replace(/\bv?\d+(?:\.\d+)+\b|\bv\d+\b/g, ' ')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((token) => token && !STOP_WORDS.has(token))
  )
}

/**
 * Pastas de ROM por console (RetroBat, Batocera, ES-DE, EmuDeck, RetroArch). Serve para não usar a ROM de um
 * console em recomp de outro (ex.: "Mega Man X" de GBA num recomp de SNES) e para aceitar ROMs compactadas
 * (.zip/.7z) quando estão na pasta certa.
 */
export const ORIGIN_FOLDERS: Record<string, string[]> = {
  n64: ['n64', 'nintendo64', 'n64dd'],
  snes: [
    'snes',
    'sfc',
    'snes-msu1',
    'snesna',
    'superfamicom',
    'satellaview',
    'sufami'
  ],
  nes: ['nes', 'famicom', 'fds'],
  gb: ['gb', 'gameboy', 'sgb', 'sgb-msu1'],
  gbc: ['gbc', 'gameboycolor'],
  gba: ['gba', 'gameboyadvance'],
  ds: ['nds', 'ds', 'nintendods'],
  '3ds': ['3ds', 'n3ds'],
  gc: ['gamecube', 'gc', 'ngc'],
  wii: ['wii'],
  wiiu: ['wiiu'],
  switch: ['switch', 'switch2'],
  switch2: ['switch2', 'switch'],
  genesis: ['megadrive', 'genesis', 'md', 'megadrive-msu', 'segacd', 'megacd'],
  sms: ['mastersystem', 'sms'],
  s32x: ['sega32x', '32x'],
  gg: ['gamegear', 'gg'],
  dc: ['dreamcast', 'dc'],
  saturn: ['saturn'],
  ps1: ['psx', 'ps1', 'playstation'],
  ps2: ['ps2', 'playstation2'],
  ps3: ['ps3', 'playstation3'],
  ps4: ['ps4'],
  ps5: ['ps5'],
  psp: ['psp'],
  vita: ['psvita', 'vita'],
  xbox: ['xbox'],
  x360: ['xbox360', 'x360'],
  pce: ['pcengine', 'pcenginecd', 'tg16', 'tg-cd', 'supergrafx'],
  vb: ['virtualboy', 'vb'],
  cdi: ['cdi'],
  amiga: [
    'amiga',
    'amiga500',
    'amiga1200',
    'amiga4000',
    'amigacd32',
    'amigacdtv'
  ],
  arcade: [
    'arcade',
    'mame',
    'fbneo',
    'hbmame',
    'cps1',
    'cps2',
    'cps3',
    'neogeo',
    'naomi',
    'naomi2',
    'atomiswave',
    'model2',
    'model3',
    'segastv',
    'triforce',
    'chihiro',
    'lindbergh',
    'teknoparrot',
    'namco2x6',
    'namco3xx',
    'gaelco',
    'cave',
    'hikaru'
  ]
}

const FOLDER_SYSTEM = new Map<string, string>()
for (const [origin, folders] of Object.entries(ORIGIN_FOLDERS))
  for (const folder of folders)
    if (!FOLDER_SYSTEM.has(folder)) FOLDER_SYSTEM.set(folder, origin)
// Pastas de console sem recomp: ainda assim indicam que a ROM é de outro console.
for (const folder of [
  'mastersystem',
  'atari2600',
  'atari5200',
  'atari7800',
  'lynx',
  'jaguar',
  'ngp',
  'ngpc',
  'wswan',
  'wswanc',
  'msx1',
  'msx2',
  'c64',
  'dos',
  'pc98',
  'x68000',
  'zxspectrum',
  'amstradcpc',
  'colecovision',
  'intellivision',
  'openbor',
  'scummvm',
  'neogeocd',
  '3do',
  'pokemini',
  'gameandwatch'
])
  if (!FOLDER_SYSTEM.has(folder)) FOLDER_SYSTEM.set(folder, folder)

/** Console da pasta mais próxima do arquivo que tem nome de console. */
export function systemOfPath(path: string): string | undefined {
  const parts = path.toLowerCase().split(/[\\/]+/)
  for (let index = parts.length - 2; index >= 0; index--) {
    const system = FOLDER_SYSTEM.get(parts[index])
    if (system) return system
  }
  return undefined
}

const ARCHIVE_EXTENSIONS = new Set(['zip', '7z'])
export const isArchiveRom = (file: { ext: string }) =>
  ARCHIVE_EXTENSIONS.has(file.ext)

/** Update ou DLC de Switch (o ID do título não termina em 000): nunca é a ROM do jogo. */
export function isSwitchAddon(file: { name: string; ext: string }) {
  if (!['nsp', 'xci', 'nsz', 'xcz'].includes(file.ext)) return false
  if (/\b(update|upd|dlc|patch)\b/i.test(file.name)) return true
  const id = file.name.match(/\[(0[0-9a-f]{15})\]/i)?.[1]
  return Boolean(id && !/000$/i.test(id))
}

const ROMAN: Record<string, string> = {
  ii: '2',
  iii: '3',
  iv: '4',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9'
}
/** Números do título (2, III, '94...): continuações diferentes não podem casar ("Virtua Fighter 3" ≠ "Virtua Fighter"). */
function titleNumbers(tokens: string[], skipLeading = true) {
  const numbers = new Set<string>()
  tokens.forEach((token, index) => {
    // "007 - The World Is Not Enough": número de série no começo não é continuação; "Switch 2 Edition" também não.
    if (skipLeading && index === 0 && tokens.length > 1) return
    if (tokens[index - 1] === 'switch' || tokens[index - 1] === 'ns') return
    const value = /^\d+$/.test(token) ? String(Number(token)) : ROMAN[token]
    if (value) numbers.add(value)
  })
  return numbers
}

/** Os números do título do jogo e os do arquivo combinam? */
const sameNumbers = (a: Set<string>, b: Set<string>) =>
  a.size === b.size && [...a].every((value) => b.has(value))

function sameSequel(game: string[], file: string[]) {
  // "GoldenEye 007" × "007 - GoldenEye": os mesmos números, só em outra ordem.
  if (sameNumbers(titleNumbers(game, false), titleNumbers(file, false)))
    return true
  const wanted = titleNumbers(game)
  const found = titleNumbers(file)
  if (sameNumbers(wanted, found)) return true
  // Coletânea ("Mario Party, Mario Party 2 and Mario Party 3"): vale a ROM de qualquer um dos jogos.
  if (wanted.size > 1) return [...found].every((value) => wanted.has(value))
  // "Crash Bandicoot 3: Warped" × "Crash Bandicoot - Warped": sem número no arquivo, mas o subtítulo confirma.
  if (!found.size) {
    const isNumber = (token: string) =>
      /^\d+$/.test(token) || Boolean(ROMAN[token])
    const words = game.filter((token) => !isNumber(token))
    // Precisa de subtítulo depois do número ("… 3: Warped"); sem ele, "Card Game 2" viraria "Card Game".
    const lastNumber = game.reduce(
      (last, token, index) => (isNumber(token) ? index : last),
      -1
    )
    return (
      words.length >= 3 &&
      lastNumber < game.length - 1 &&
      words.every((token) => file.includes(token))
    )
  }
  return false
}

/** Versões ruins (beta, protótipo, pirata, dump ruim) perdem para a versão normal do mesmo jogo. */
function variantPenalty(name: string) {
  let penalty = 0
  if (
    /\((?:[^)]*\b)?(beta|proto|prototype|demo|sample|kiosk|pirate|hack|unl|sega channel)\b/i.test(
      name
    )
  )
    penalty += 0.08
  if (/\[b\d*\]|\[h\d*\]|\[t\d*\]/i.test(name)) penalty += 0.1
  if (/\((competition edition|capcom town|arcade|kiosk demo)\)/i.test(name))
    penalty += 0.03
  // Relançamentos e coletâneas ("(Virtual Console)", "(Genesis Mini)"...) perdem por pouco para o cartucho original.
  for (const [, group] of name.matchAll(/\(([^)]*)\)/g))
    if (
      !/^(usa|us|europe|japan|world|korea|australia|brazil|canada|asia|[a-z]{2}(,[a-z]{2})*|rev [a-z0-9]+|v\d.*|disc \d+)$/i.test(
        group
          .replace(/, /g, ',')
          .replace(
            /\b(usa|europe|japan|world|korea|australia|brazil|canada|asia)\b,?/gi,
            ''
          )
          .trim() || 'usa'
      )
    )
      penalty += 0.004
  return penalty
}

export function titleKey(value: string): string {
  return titleTokens(value).join(' ')
}

/** Similaridade entre nomes: fração dos termos do jogo presentes no arquivo (e vice-versa). */
export function nameScore(fileTokens: string[], gameTokens: string[]): number {
  if (!fileTokens.length || !gameTokens.length) return 0
  // Plural não muda o jogo ("Wonders" × "Wonder").
  const stem = (token: string) =>
    token.length > 4 && token.endsWith('s') && !token.endsWith('ss')
      ? token.slice(0, -1)
      : token
  const file = new Set(fileTokens.map(stem))
  const game = new Set(gameTokens.map(stem))
  let common = 0
  for (const token of game) if (file.has(token)) common++
  const recall = common / game.size
  const precision = common / file.size
  return recall * 0.7 + precision * 0.3
}

export async function scanRomFolder(root: string): Promise<RomFile[]> {
  const files: RomFile[] = []
  let visited = 0
  async function walk(directory: string, depth: number) {
    if (depth > MAX_DEPTH || files.length >= MAX_FILES) return
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return
      visited++
      if (visited % 128 === 0) await yieldToEventLoop()
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (
          entry.name.startsWith('.') ||
          SKIP_DIRS.has(entry.name.toLowerCase())
        )
          continue
        await walk(path, depth + 1)
      } else if (entry.isFile()) {
        const ext = extname(entry.name).slice(1).toLowerCase()
        if (ext && NON_ROM_EXTENSIONS.has(ext)) continue
        // Sem extensão só vale pacote de Xbox 360 (jogo de Arcade, Title Update, DLC), que é grande.
        if (!ext && !/^[0-9a-f]{8,}$|^tu_/i.test(entry.name)) continue
        try {
          const info = await stat(path)
          if (!ext && info.size < 64 * 1024) continue
          const name = basename(entry.name, extname(entry.name))
          files.push({
            path,
            name,
            ext,
            size: info.size,
            mtimeMs: info.mtimeMs,
            key: titleKey(name),
            tokens: titleTokens(name),
            system: systemOfPath(path)
          })
        } catch {
          /* arquivo sumiu durante a varredura */
        }
      }
    }
  }
  await walk(root, 0)
  return files
}

const headerCache = new Map<string, string[]>()
const crcCache = new Map<string, string>()

async function readBytes(
  path: string,
  position: number,
  length: number
): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, position)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

const printable = (buffer: Buffer) =>
  /^[A-Z0-9]+$/.test(buffer.toString('latin1'))

function n64Code(header: Buffer): string | undefined {
  if (header.length < 0x40) return undefined
  const magic = header.readUInt32BE(0)
  let data = header
  if (magic === 0x37804012) {
    data = Buffer.alloc(header.length)
    for (let i = 0; i + 1 < header.length; i += 2) {
      data[i] = header[i + 1]
      data[i + 1] = header[i]
    }
  } else if (magic === 0x40123780) {
    data = Buffer.alloc(header.length)
    for (let i = 0; i + 3 < header.length; i += 4) {
      data[i] = header[i + 3]
      data[i + 1] = header[i + 2]
      data[i + 2] = header[i + 1]
      data[i + 3] = header[i]
    }
  } else if (magic !== 0x80371240) return undefined
  const code = data.subarray(0x3b, 0x3f)
  return printable(code) ? code.toString('latin1') : undefined
}

/** IDs que identificam o jogo pelo conteúdo do arquivo. */
export async function readRomIds(file: RomFile): Promise<string[]> {
  const cacheKey = `${file.path}|${file.mtimeMs}`
  const cached = headerCache.get(cacheKey)
  if (cached) return cached
  const ids: string[] = []
  try {
    if (['z64', 'n64', 'v64'].includes(file.ext)) {
      const code = n64Code(await readBytes(file.path, 0, 0x40))
      if (code) ids.push(code)
    } else if (
      ['iso', 'gcm', 'ciso', 'rvz', 'wia', 'wbfs'].includes(file.ext)
    ) {
      const offset =
        file.ext === 'rvz' || file.ext === 'wia'
          ? 0x58
          : file.ext === 'wbfs'
            ? 0x200
            : file.ext === 'ciso'
              ? 0x8000
              : 0
      const id = await readBytes(file.path, offset, 6)
      if (id.length === 6 && printable(id)) ids.push(id.toString('latin1'))
    } else if (file.ext === 'gba') {
      const code = await readBytes(file.path, 0xac, 4)
      if (code.length === 4 && printable(code))
        ids.push(code.toString('latin1'))
    } else if (file.ext === 'nds') {
      const code = await readBytes(file.path, 0x0c, 4)
      if (code.length === 4 && printable(code))
        ids.push(code.toString('latin1'))
    } else if (['3ds', 'cci', 'cxi'].includes(file.ext)) {
      const info = await read3dsHeader(file.path)
      if (info?.titleId) ids.push(info.titleId)
      if (info?.productCode) ids.push(info.productCode)
    } else if (file.ext === 'nup') {
      const nupIds = await readNupTitleIds(file.path, file.mtimeMs)
      ids.push(...nupIds)
    } else if (['nsp', 'nsz', 'xci', 'xcz'].includes(file.ext)) {
      const switchIds = await readSwitchTitleIds(file.path, file.ext)
      ids.push(...switchIds)
    }
    if (maybeStfs(file)) {
      const stfs = await stfsInfo(file.path)
      if (stfs) ids.push(stfs.titleId)
    } else if (file.ext === 'pkg') {
      // Pacote de PS3: "\x7FPKG" e o content id ("UP0082-BLUS31197_00-…") em 0x30.
      const head = await readBytes(file.path, 0, 0x60)
      if (head.length >= 0x54 && head.readUInt32BE(0) === 0x7f504b47) {
        const contentId = head
          .subarray(0x30, 0x54)
          .toString('latin1')
          .replace(/\0.*$/, '')
        if (/^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}/.test(contentId))
          ids.push(contentId.slice(7, 16), contentId)
      }
    }
    if (
      ['iso', 'bin', 'img'].includes(file.ext) &&
      file.size > 50 * 1024 * 1024
    ) {
      // PS1/PS2: o serial aparece no SYSTEM.CNF e no diretório raiz, perto do começo do disco.
      const head = (await readBytes(file.path, 0, SERIAL_SCAN_BYTES)).toString(
        'latin1'
      )
      for (const match of head.matchAll(/\b([A-Z]{4})[_-](\d{3})\.?(\d{2})\b/g))
        ids.push(`${match[1]}${match[2]}${match[3]}`)
    }
  } catch {
    /* arquivo ilegível: sem ID */
  }
  const unique = [...new Set(ids)]
  headerCache.set(cacheKey, unique)
  return unique
}

const SWITCH_TICKET_TITLE_ID = /^([0-9a-f]{16})[0-9a-f]{16}\.(?:tik|cert)$/i
const SWITCH_CNMT_XML_ID = /<Id>\s*(?:0x)?([0-9a-f]{16})\s*<\/Id>/gi

function extractSwitchIdsFromNames(names: string[]): string[] {
  const out: string[] = []
  for (const name of names) {
    const match = SWITCH_TICKET_TITLE_ID.exec(name.trim())
    if (match) out.push(match[1].toUpperCase())
  }
  return out
}

async function parseSwitchPartitionIds(
  filePath: string,
  baseOffset: number,
  magic: 'PFS0' | 'HFS0'
): Promise<{
  ids: string[]
  entries: Array<{ name: string; offset: number; size: number }>
  dataStart: number
}> {
  const head = await readBytes(filePath, baseOffset, 0x10)
  if (head.length < 0x10 || head.toString('latin1', 0, 4) !== magic) {
    return { ids: [], entries: [], dataStart: baseOffset }
  }
  const fileCount = head.readUInt32LE(4)
  const stringTableSize = head.readUInt32LE(8)
  if (
    fileCount === 0 ||
    fileCount > 512 ||
    stringTableSize === 0 ||
    stringTableSize > 65536
  ) {
    return { ids: [], entries: [], dataStart: baseOffset }
  }
  const entryStride = magic === 'PFS0' ? 24 : 64
  const tableBytes = fileCount * entryStride
  const meta = await readBytes(
    filePath,
    baseOffset + 0x10,
    tableBytes + stringTableSize
  )
  if (meta.length < tableBytes + stringTableSize) {
    return { ids: [], entries: [], dataStart: baseOffset }
  }
  const strTable = meta.subarray(tableBytes, tableBytes + stringTableSize)
  const dataStart = baseOffset + 0x10 + tableBytes + stringTableSize
  const entries: Array<{ name: string; offset: number; size: number }> = []
  for (let i = 0; i < fileCount; i++) {
    const pos = i * entryStride
    const offset = Number(meta.readBigUInt64LE(pos))
    const size = Number(meta.readBigUInt64LE(pos + 8))
    const strOffset = meta.readUInt32LE(pos + 16)
    if (strOffset >= stringTableSize) continue
    let end = strTable.indexOf(0, strOffset)
    if (end === -1) end = stringTableSize
    const name = strTable.subarray(strOffset, end).toString('latin1')
    entries.push({ name, offset, size })
  }
  const ids = extractSwitchIdsFromNames(entries.map((entry) => entry.name))
  if (ids.length === 0) {
    for (const entry of entries) {
      if (
        !entry.name.toLowerCase().endsWith('.cnmt.xml') ||
        entry.size <= 0 ||
        entry.size > 65536
      )
        continue
      const xml = (
        await readBytes(filePath, dataStart + entry.offset, entry.size)
      ).toString('utf8')
      for (const match of xml.matchAll(SWITCH_CNMT_XML_ID)) {
        ids.push(match[1].toUpperCase())
      }
    }
  }
  return { ids: [...new Set(ids)], entries, dataStart }
}

/**
 * Lê o Title ID real (16 hex, ex.: 01006FE013472000) diretamente do cabeçalho
 * PFS0 (.nsp/.nsz) ou HFS0 (.xci/.xcz) de Nintendo Switch, sem precisar de prod.keys.
 */
export async function readSwitchTitleIds(
  filePath: string,
  ext = extname(filePath).slice(1).toLowerCase()
): Promise<string[]> {
  try {
    if (ext === 'nsp' || ext === 'nsz') {
      const parsed = await parseSwitchPartitionIds(filePath, 0, 'PFS0')
      return parsed.ids
    }
    if (ext === 'xci' || ext === 'xcz') {
      for (const baseOffset of [0, 0x1000]) {
        const cardHead = await readBytes(filePath, baseOffset + 0x100, 0x40)
        if (
          cardHead.length < 0x40 ||
          cardHead.toString('latin1', 0, 4) !== 'HEAD'
        )
          continue
        const rootHfs0Offset =
          baseOffset + Number(cardHead.readBigUInt64LE(0x30))
        if (!Number.isSafeInteger(rootHfs0Offset) || rootHfs0Offset <= 0)
          continue
        const root = await parseSwitchPartitionIds(
          filePath,
          rootHfs0Offset,
          'HFS0'
        )
        const ids = [...root.ids]
        const secure = root.entries.find(
          (entry) => entry.name.toLowerCase() === 'secure'
        )
        if (secure) {
          const secParsed = await parseSwitchPartitionIds(
            filePath,
            root.dataStart + secure.offset,
            'HFS0'
          )
          ids.push(...secParsed.ids)
        }
        return [...new Set(ids)]
      }
    }
  } catch {
    /* arquivo ilegível ou truncado */
  }
  return []
}

/** Pacote do Xbox 360 não tem extensão, ou tem uma "extensão" que é parte do nome ("TU_…00000000000G1"). */
const maybeStfs = (file: RomFile) =>
  !file.ext || file.ext.length > 4 || /^\d+$/.test(file.ext)

/** Tipos de conteúdo dos pacotes STFS do Xbox 360 que interessam aqui. */
export const STFS_TITLE_UPDATE = 0x000b0000

/** Cabeçalho de pacote STFS do Xbox 360 (CON/LIVE/PIRS): title id e tipo de conteúdo. */
export async function stfsInfo(
  path: string
): Promise<{ titleId: string; contentType: number } | undefined> {
  const head = await readBytes(path, 0, 0x364).catch(() => Buffer.alloc(0))
  if (head.length < 0x364) return undefined
  if (!['CON ', 'LIVE', 'PIRS'].includes(head.toString('latin1', 0, 4)))
    return undefined
  return {
    contentType: head.readUInt32BE(0x344),
    titleId: head
      .readUInt32BE(0x360)
      .toString(16)
      .toUpperCase()
      .padStart(8, '0')
  }
}

export interface ExtraFileWanted {
  extensions?: string[]
  ids?: string[]
  dumps?: Array<{ name?: string; size?: number; crc32?: string }>
  disc?: number
  name?: string
  fileName?: string
  /** Atualização: o arquivo precisa ter cara de atualização (nome ou tipo do pacote). */
  update?: boolean
}

const discOf = (name: string) =>
  Number(/\b(?:dis[ck]|cd|dvd)\s*[-_]?\s*(\d)\b/i.exec(name)?.[1]) || undefined

/**
 * Outro arquivo que o recomp pede além do jogo (disco 2, o outro jogo da coletânea, a atualização de PS3/360...),
 * achado na pasta de ROMs com os mesmos critérios do jogo principal. `used` são os arquivos já escolhidos, que
 * não podem ser repetidos.
 */
export async function findExtraFile(
  entry: RecompEntry,
  wanted: ExtraFileWanted,
  files: RomFile[],
  used: Set<string>
): Promise<string | undefined> {
  let pool = files.filter((file) => !used.has(file.path))
  if (wanted.fileName) {
    const exact = wanted.fileName.toLowerCase()
    const hit = pool.find((file) => basename(file.path).toLowerCase() === exact)
    if (hit) return hit.path
  }
  if (wanted.update) {
    const updates: RomFile[] = []
    for (const file of pool)
      if (
        /\b(update|patch|tu\d*|title update)\b|^tu_|\[upd|\bv\d+(\.\d+)+\b/i.test(
          file.name
        ) ||
        (maybeStfs(file) &&
          (await stfsInfo(file.path))?.contentType === STFS_TITLE_UPDATE)
      )
        updates.push(file)
    pool = updates
  }
  if (wanted.disc) {
    const disc = wanted.disc
    // O "Disc 2" do nome não conta na comparação com o nome do jogo (o "2" pareceria uma continuação).
    pool = pool
      .filter((file) => discOf(file.name) === disc)
      .map((file) => ({
        ...file,
        tokens: file.tokens.filter(
          (token, index, all) =>
            !/^(dis[ck]|cd|dvd)\d?$/.test(token) &&
            !(
              /^\d$/.test(token) &&
              /^(dis[ck]|cd|dvd)$/.test(all[index - 1] || '')
            )
        )
      }))
  } else if (!wanted.name)
    if (!wanted.ids?.length && !wanted.dumps?.length)
      // Sem nome próprio, o arquivo extra só pode ser achado pelo ID, pelo dump ou pelo nome exato.
      return undefined
  if (!pool.length) return undefined
  // Sem formato na entrada vale qualquer arquivo (pacote do 360 sem extensão, por exemplo).
  const extensions = wanted.extensions || []
  const probe: RecompEntry = {
    ...entry,
    game: wanted.name || entry.game,
    name: wanted.name || entry.name,
    romExtensions: extensions,
    romLabel: undefined,
    needs: undefined,
    romIds: wanted.ids?.length ? wanted.ids : undefined,
    romDumps: wanted.dumps?.length ? wanted.dumps : undefined
  }
  // Disco N do mesmo jogo: o nome dele sem o "Disc N" é igual ao do jogo; vale também sem ID.
  if (!wanted.name && !wanted.disc) {
    const match = await matchRom({ ...probe, game: '', name: '' }, pool, true)
    return match && match.method !== 'name' ? match.path : undefined
  }
  const match = await matchRom(probe, pool, true)
  return match?.path
}

const digestCache = new Map<string, string>()

/** SHA-1, SHA-256 ou MD5 do arquivo (com cache por caminho e data). */
export async function fileDigest(
  path: string,
  algo: 'sha1' | 'sha256' | 'md5',
  mtimeMs = 0
): Promise<string> {
  const cacheKey = `${algo}|${path}|${mtimeMs}`
  const cached = digestCache.get(cacheKey)
  if (cached) return cached
  const hash = createHash(algo)
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  const hex = hash.digest('hex')
  digestCache.set(cacheKey, hex)
  return hex
}

/** Até onde o Ghost calcula o hash de um arquivo para conferir a ROM que o README indica. */
const HASH_LIMIT = 128 * 1024 * 1024 // leve: cobre ROMs de cartucho; discos grandes ficam pelo ID/região

/**
 * O arquivo é a ROM exata que o README do projeto indica (SHA-1/SHA-256/MD5/CRC-32)? `undefined` quando não dá
 * para conferir (sem hash no README, arquivo grande demais ou .zip sem o CRC certo listado).
 */
export async function readmeHashMatches(
  entry: Pick<RecompEntry, 'romReadme'>,
  file: { path: string; ext: string; size: number; mtimeMs: number }
): Promise<boolean | undefined> {
  const hashes = entry.romReadme?.hashes || []
  if (!hashes.length) return undefined
  if (file.ext === 'zip') {
    const crcs = hashes.filter((hash) => hash.algo === 'crc32')
    if (!crcs.length) return undefined
    const inside = await zipEntries(file.path, file.mtimeMs).catch(() => [])
    return inside.some((rom) => crcs.some((hash) => hash.value === rom.crc32))
  }
  if (isArchiveRom(file) || file.size > HASH_LIMIT) return undefined
  for (const hash of hashes) {
    const value =
      hash.algo === 'crc32'
        ? await fileCrc32(file.path, file.mtimeMs).catch(() => '')
        : await fileDigest(file.path, hash.algo, file.mtimeMs).catch(() => '')
    if (value && value.toLowerCase() === hash.value) return true
  }
  return false
}

/** IDs aceitos: os do catálogo e, quando o catálogo não traz nenhum, os que o README do projeto cita. */
export function wantedRomIds(
  entry: Pick<RecompEntry, 'romIds' | 'romReadme'>
): string[] {
  if (entry.romIds?.length) return entry.romIds
  return entry.romReadme?.ids || []
}

export async function fileCrc32(path: string, mtimeMs = 0): Promise<string> {
  const cacheKey = `${path}|${mtimeMs}`
  const cached = crcCache.get(cacheKey)
  if (cached) return cached
  let value = 0
  for await (const chunk of createReadStream(path))
    value = crc32(chunk as Buffer, value)
  const hex = (value >>> 0).toString(16).padStart(8, '0')
  crcCache.set(cacheKey, hex)
  return hex
}

const zipCache = new Map<string, Array<{ size: number; crc32: string }>>()

/**
 * Tamanho e CRC32 de cada arquivo dentro de um .zip, lidos do diretório central (sem descompactar).
 * Assim dá para conferir uma ROM compactada com os dumps do RecompLauncher.
 */
export async function zipEntries(
  path: string,
  mtimeMs = 0
): Promise<Array<{ size: number; crc32: string }>> {
  const cacheKey = `${path}|${mtimeMs}`
  const cached = zipCache.get(cacheKey)
  if (cached) return cached
  const handle = await open(path, 'r')
  try {
    const { size } = await handle.stat()
    const tailSize = Math.min(size, 66 * 1024)
    const tail = Buffer.alloc(tailSize)
    await handle.read(tail, 0, tailSize, size - tailSize)
    let eocd = -1
    for (let i = tailSize - 22; i >= 0; i--)
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    if (eocd < 0) return []
    const count = tail.readUInt16LE(eocd + 10)
    const dirSize = tail.readUInt32LE(eocd + 12)
    const dirOffset = tail.readUInt32LE(eocd + 16)
    if (dirOffset === 0xffffffff || dirSize > 64 * 1024 * 1024) return [] // zip64: não confere
    const dir = Buffer.alloc(dirSize)
    await handle.read(dir, 0, dirSize, dirOffset)
    const entries: Array<{ size: number; crc32: string }> = []
    let pos = 0
    for (let n = 0; n < count && pos + 46 <= dir.length; n++) {
      if (dir.readUInt32LE(pos) !== 0x02014b50) break
      const crc = dir.readUInt32LE(pos + 16)
      const uncompressed = dir.readUInt32LE(pos + 24)
      const nameLength = dir.readUInt16LE(pos + 28)
      const extraLength = dir.readUInt16LE(pos + 30)
      const commentLength = dir.readUInt16LE(pos + 32)
      entries.push({
        size: uncompressed,
        crc32: (crc >>> 0).toString(16).padStart(8, '0')
      })
      pos += 46 + nameLength + extraLength + commentLength
    }
    zipCache.set(cacheKey, entries)
    return entries
  } catch {
    return []
  } finally {
    await handle.close()
  }
}

const normalizeId = (id: string) => id.toUpperCase().replace(/[^A-Z0-9]/g, '')

type RomRegion = 'usa' | 'eur' | 'jpn'

const REGION_LABEL: Record<RomRegion, string> = {
  usa: 'Americana (USA)',
  eur: 'Europeia (EUR)',
  jpn: 'Japonesa (JPN)'
}

/** Região exigida pelo texto do recomp (somente quando exige uma região específica). */
export function requiredRomRegion(
  entry: Pick<RecompEntry, 'romLabel' | 'needs' | 'romReadme'>
): RomRegion | undefined {
  const text = `${entry.romLabel || ''} ${entry.needs || ''}`
  // O catálogo não fala de região: vale a do README do projeto, quando ele cita uma só.
  const readme = entry.romReadme?.regions || []
  const textHasRegion =
    /\b(usa|north american|ntsc|european|europe|pal|eur|japanese|japan|jpn)\b/i.test(
      text
    )
  if (!textHasRegion) return readme.length === 1 ? readme[0] : undefined
  const wantsUsa =
    /\b(?:usa|north american|ntsc-u|\bus\s+(?:release|version|rom|cartridge|copy|dump|iso))\b/i.test(
      text
    )
  const wantsEur = /\b(?:european|europe|pal|\beur\b)\b/i.test(text)
  const wantsJpn = /\b(?:japanese|japan|ntsc-j|\bjpn\b)\b/i.test(text)
  if (Number(wantsUsa) + Number(wantsEur) + Number(wantsJpn) !== 1)
    return undefined
  return wantsUsa ? 'usa' : wantsEur ? 'eur' : 'jpn'
}

/** Região explícita no nome do arquivo da ROM (ex.: "(USA)", "(Europe)", "(Japan)"). */
export function fileRomRegion(fileName: string): RomRegion | undefined {
  if (/\b(?:usa|ntsc-u)\b|\(us\)/i.test(fileName)) return 'usa'
  if (/\b(?:europe|eur|pal)\b|\(eu\)/i.test(fileName)) return 'eur'
  if (/\b(?:japan|jpn|ntsc-j)\b|\(jp\)/i.test(fileName)) return 'jpn'
  return undefined
}

const ncsdCache = new Map<
  string,
  { titleId?: string; productCode?: string; region?: RomRegion } | null
>()

/** Lê Title ID, Product Code (`CTR-P-AREP`) e região de imagens 3DS (`.3ds`, `.cci` NCSD ou `.cxi` NCCH). */
export async function read3dsHeader(
  filePath: string
): Promise<
  { titleId?: string; productCode?: string; region?: RomRegion } | undefined
> {
  if (ncsdCache.has(filePath)) return ncsdCache.get(filePath) || undefined
  try {
    const head = await readBytes(filePath, 0, 0x4200)
    let titleId: string | undefined
    let productCode: string | undefined
    if (
      head.length >= 0x110 &&
      head.toString('latin1', 0x100, 0x104) === 'NCSD'
    ) {
      titleId = head
        .readBigUInt64LE(0x108)
        .toString(16)
        .toUpperCase()
        .padStart(16, '0')
      if (
        head.length >= 0x4160 &&
        head.toString('latin1', 0x4100, 0x4104) === 'NCCH'
      ) {
        productCode = head
          .toString('latin1', 0x4150, 0x4160)
          .replace(/\0.*$/, '')
          .trim()
      }
    } else if (
      head.length >= 0x160 &&
      head.toString('latin1', 0x100, 0x104) === 'NCCH'
    ) {
      titleId = head
        .readBigUInt64LE(0x108)
        .toString(16)
        .toUpperCase()
        .padStart(16, '0')
      productCode = head
        .toString('latin1', 0x150, 0x160)
        .replace(/\0.*$/, '')
        .trim()
    }
    if (!titleId && !productCode) {
      ncsdCache.set(filePath, null)
      return undefined
    }
    let region: RomRegion | undefined
    const codeMatch = /^CTR-[A-Z]-([A-Z0-9]{4})$/i.exec(productCode || '')
    if (codeMatch) {
      const suffix = codeMatch[1][3].toUpperCase()
      if (suffix === 'E') region = 'usa'
      else if ('PVXYZ'.includes(suffix)) region = 'eur'
      else if (suffix === 'J') region = 'jpn'
    }
    const result = { titleId, productCode: productCode || undefined, region }
    ncsdCache.set(filePath, result)
    return result
  } catch {
    return undefined
  }
}

export function romRegionWarning(
  entry: Pick<RecompEntry, 'romLabel' | 'needs' | 'romReadme'>,
  filePath: string,
  headerRegion?: RomRegion
): string | undefined {
  const wanted = requiredRomRegion(entry)
  if (!wanted) return undefined
  const actual = headerRegion || fileRomRegion(basename(filePath))
  if (!actual || actual === wanted) return undefined
  return `Este recomp pede a ROM ${REGION_LABEL[wanted]}, mas o arquivo encontrado é ${REGION_LABEL[actual]}.`
}

/** O arquivo está na pasta de outro console? (Sem pasta conhecida, vale para qualquer recomp.) */
function otherSystem(entry: RecompEntry, file: RomFile) {
  const system = file.system ?? systemOfPath(file.path)
  if (!system) return false
  const own = ORIGIN_FOLDERS[entry.origin]
  if (!own) return false
  return !own.some(
    (folder) => FOLDER_SYSTEM.get(folder) === system || folder === system
  )
}

// Só formatos sem ambiguidade no texto ("iso" e "gb" aparecem em frases como "an ISO won't work" e "4 GB").
const KNOWN_ROM_EXTENSIONS = [
  '3ds',
  'cci',
  'cxi',
  'cia',
  'zcci',
  'zcxi',
  'nsp',
  'xci',
  'nsz',
  'xcz',
  'chd',
  'cso',
  'rvz',
  'wbfs',
  'wua',
  'pbp'
]

/** Formatos que o recomp aceita: os do manifesto e os citados no texto dele ("…, or base XCI/NSP"). */
export function acceptedExtensions(entry: RecompEntry): Set<string> {
  const extensions = new Set(
    entry.romExtensions.map((ext) => ext.toLowerCase())
  )
  const text = `${entry.romLabel || ''} ${entry.needs || ''}`.toLowerCase()
  if (extensions.size)
    for (const ext of KNOWN_ROM_EXTENSIONS)
      if (new RegExp(`(^|[^a-z0-9])${ext}([^a-z0-9]|$)`).test(text))
        extensions.add(ext)
  // .3ds e .cci são o mesmo formato binário NCSD: sempre aceitar os dois juntos.
  if (extensions.has('3ds')) extensions.add('cci')
  if (extensions.has('cci')) extensions.add('3ds')
  if (entry.origin === '3ds' && extensions.size) {
    extensions.add('3ds')
    extensions.add('cci')
  }
  // ".nup ou a pasta exefs + romfs" (bros35): o Ghost monta a pasta a partir do .nsp/.xci (romFile).
  if (
    (entry.romSwitchFs || entry.romSwitchBundle) &&
    entry.origin === 'switch' &&
    extensions.size
  )
    for (const ext of ['nsp', 'xci', 'nsz', 'xcz']) extensions.add(ext)
  return extensions
}

interface RomFileIndex {
  bySystem: Map<string, RomFile[]>
  unclassified: RomFile[]
}

const romIndexCache = new WeakMap<RomFile[], RomFileIndex>()

function getRomIndex(files: RomFile[]): RomFileIndex {
  let index = romIndexCache.get(files)
  if (index) return index
  const bySystem = new Map<string, RomFile[]>()
  const unclassified: RomFile[] = []
  for (const file of files) {
    const system = file.system ?? systemOfPath(file.path)
    if (!system) {
      unclassified.push(file)
      continue
    }
    let bucket = bySystem.get(system)
    if (!bucket) {
      bucket = []
      bySystem.set(system, bucket)
    }
    bucket.push(file)
  }
  index = { bySystem, unclassified }
  romIndexCache.set(files, index)
  return index
}

export function candidatesFor(entry: RecompEntry, files: RomFile[]): RomFile[] {
  const extensions = acceptedExtensions(entry)
  const anyName = !extensions.size || entry.origin === 'arcade'
  const ownFolders = ORIGIN_FOLDERS[entry.origin]
  const ownSystems = ownFolders
    ? new Set(ownFolders.map((folder) => FOLDER_SYSTEM.get(folder) || folder))
    : undefined

  // Quando o console tem pastas conhecidas, consulta apenas os baldes desse console + raiz sem pasta,
  // evitando varrer dezenas de milhares de ROMs de outros consoles a cada busca.
  let pool: RomFile[]
  if (ownSystems && files.length > 64) {
    const index = getRomIndex(files)
    pool = [...index.unclassified]
    for (const sys of ownSystems) {
      const bucket = index.bySystem.get(sys)
      if (bucket) pool.push(...bucket)
    }
  } else {
    pool = files
  }

  return pool.filter((file) => {
    if (otherSystem(entry, file) || isSwitchAddon(file)) return false
    if (anyName || extensions.has(file.ext)) return true
    // ROM compactada (.zip/.7z) na pasta do console: o Ghost extrai na hora de usar.
    if (!isArchiveRom(file)) return false
    const system = file.system ?? systemOfPath(file.path)
    return Boolean(system && ownSystems?.has(system))
  })
}

const FAST_SCAN_CAP = 32

function entryTargetTokenSet(entry: RecompEntry): Set<string> {
  const n64 = entry.origin === 'n64'
  const tokens = new Set<string>()
  const sources = [entry.game, entry.name, ...(entry.romTitles || [])]
  for (const src of sources) {
    if (!src) continue
    for (const token of titleTokens(src)) {
      if (n64 && token === '64') continue
      if (token.length >= 2) tokens.add(token)
    }
  }
  return tokens
}

function sharesAnyToken(file: RomFile, targetTokens: Set<string>): boolean {
  if (!targetTokens.size) return true
  for (const token of file.tokens) {
    if (targetTokens.has(token)) return true
    if (token.length > 4 && token.endsWith('s') && !token.endsWith('ss')) {
      if (targetTokens.has(token.slice(0, -1))) return true
    }
  }
  return false
}

/** Melhor ROM da pasta para o recomp, ou nada quando não há correspondência confiável. */
/**
 * Entre ROMs de jogos irmãos que o recomp aceita pelo ID (Pokémon Scarlet × Violet, Sword × Shield…), a que o
 * próprio recomp cita: nome do recomp, rótulos da atualização e das DLCs ("Pokémon Violet 4.0.0 update"). Conta só
 * as palavras que diferenciam os arquivos (as que não estão em todos); empate fica com o primeiro, como antes.
 */
export function preferredVariant(
  entry: Pick<RecompEntry, 'name' | 'romLabel' | 'autoInputs'>,
  paths: string[]
): string | undefined {
  if (paths.length < 2) return paths[0]
  const tokens = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/\[[^\]]*\]/g, ' ')
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length > 2)
    )
  const names = paths.map((path) => tokens(basename(path)))
  const common = [...names[0]].filter((word) =>
    names.every((name) => name.has(word))
  )
  // O rótulo do jogo ("Scarlet or Violet") cita os dois: só desempata quando é o único texto.
  const cited = tokens(
    [
      entry.name,
      ...(entry.autoInputs || []).map((input) => input.label || '')
    ].join(' ')
  )
  const score = (name: Set<string>) =>
    [...name].filter((word) => !common.includes(word) && cited.has(word)).length
  let best = 0
  for (let i = 1; i < paths.length; i++)
    if (score(names[i]) > score(names[best])) best = i
  return paths[best]
}

export async function matchRom(
  entry: RecompEntry,
  files: RomFile[],
  thorough = false
): Promise<RecompRomMatch | undefined> {
  const candidates = candidatesFor(entry, files)
  if (!candidates.length) return undefined

  const finalize = async (
    match: RecompRomMatch,
    file?: RomFile
  ): Promise<RecompRomMatch> => {
    if ((file?.ext || extname(match.path).slice(1).toLowerCase()) !== 'nup')
      return match
    const check = await validateNupForRecomp(entry, match.path, file?.mtimeMs)
    if (!check.ok) {
      return {
        ...match,
        unverified: true,
        warning: check.shortMessage
      }
    }
    return match
  }

  const targetTokens = entryTargetTokenSet(entry)

  // 1. Dump conhecido (tamanho exato + CRC32 quando dá para conferir rápido).
  if (entry.romDumps?.length) {
    // .zip: confere o tamanho e o CRC32 da ROM de dentro, sem descompactar.
    // Em pastas grandes (ex.: 4.000+ zips de SNES), prioriza os que compartilham palavras com o título
    // e não abre milhares de zips de outros jogos no processo principal durante a busca.
    const zipCandidates = candidates.filter(
      (candidate) => candidate.ext === 'zip'
    )
    const zipsToInspect =
      !thorough && zipCandidates.length > FAST_SCAN_CAP
        ? zipCandidates.filter((file) => sharesAnyToken(file, targetTokens))
        : zipCandidates
    for (let i = 0; i < zipsToInspect.length; i++) {
      if (i > 0 && i % 16 === 0) await yieldToEventLoop()
      const file = zipsToInspect[i]
      const inside = await zipEntries(file.path, file.mtimeMs).catch(() => [])
      if (
        inside.some((rom) =>
          entry.romDumps!.some(
            (dump) =>
              dump.size === rom.size &&
              (!dump.crc32 || dump.crc32.toLowerCase() === rom.crc32)
          )
        )
      )
        return finalize(
          { path: file.path, method: 'dump', confidence: 1 },
          file
        )
    }
    for (const file of candidates) {
      const dumps = entry.romDumps.filter((dump) => dump.size === file.size)
      if (!dumps.length) continue
      const withCrc = dumps.filter((dump) => dump.crc32)
      if (!withCrc.length)
        return finalize(
          { path: file.path, method: 'dump', confidence: 0.9 },
          file
        )
      if (file.size <= CRC_LIMIT || thorough) {
        const crc = await fileCrc32(file.path, file.mtimeMs).catch(() => '')
        if (withCrc.some((dump) => dump.crc32 === crc))
          return finalize(
            { path: file.path, method: 'dump', confidence: 1 },
            file
          )
      } else
        return finalize(
          { path: file.path, method: 'dump', confidence: 0.85 },
          file
        )
    }
  }

  // 2. ID no cabeçalho/disco.
  const romIds = wantedRomIds(entry)
  if (romIds.length) {
    const wanted = romIds.map(normalizeId)
    const headerCandidates =
      !thorough && candidates.length > FAST_SCAN_CAP
        ? candidates.filter((file) => {
            const normName = normalizeId(file.name)
            return (
              wanted.some((want) => normName.includes(want)) ||
              sharesAnyToken(file, targetTokens)
            )
          })
        : candidates
    let fallbackInvalid: RecompRomMatch | undefined
    // Vários IDs aceitos (ex.: Scarlet e Violet): junta todos os que batem e escolhe a variante que o recomp cita.
    const several = wanted.length > 1
    const valid: RecompRomMatch[] = []
    for (let i = 0; i < headerCandidates.length; i++) {
      if (i > 0 && i % 16 === 0) await yieldToEventLoop()
      const file = headerCandidates[i]
      const ids = await readRomIds(file)
      if (
        ids.some((id) =>
          wanted.some(
            (want) =>
              normalizeId(id).startsWith(want) ||
              want.startsWith(normalizeId(id))
          )
        )
      ) {
        const result = await finalize(
          { path: file.path, method: 'header', confidence: 0.95 },
          file
        )
        if (!result.warning) {
          if (!several) return result
          valid.push(result)
        } else if (!fallbackInvalid) fallbackInvalid = result
      }
    }
    if (valid.length) {
      const best = preferredVariant(
        entry,
        valid.map((match) => match.path)
      )
      return valid.find((match) => match.path === best) || valid[0]
    }
    if (fallbackInvalid) return fallbackInvalid
  }

  // 3. Nome do arquivo (e validação de `.nup` para desempatar duplicatas Switch 1 × Switch 2).
  // No N64 o "64" do título quase nunca está no nome do arquivo ("Castlevania 64" = "Castlevania (USA).z64").
  const n64 = entry.origin === 'n64'
  const clean = (tokens: string[]) =>
    n64 && tokens.length > 1 ? tokens.filter((token) => token !== '64') : tokens
  // Título principal sem o subtítulo, só quando tem número ("Phantasy Star IV: The End of…" = "Phantasy Star IV").
  const main = titleTokens((entry.game || '').split(':')[0])
  const targets = [
    titleTokens(entry.game),
    titleTokens(entry.name),
    ...(entry.romTitles || []).map(titleTokens),
    entry.game.includes(':') && titleNumbers(main).size && main.length >= 3
      ? main
      : []
  ]
    .map(clean)
    .filter((tokens) => tokens.length)
  const wantedRegion = requiredRomRegion(entry)
  const ranked: Array<{
    file: RomFile
    score: number
    headerRegion?: RomRegion
  }> = []
  for (let i = 0; i < candidates.length; i++) {
    if (i > 0 && i % 256 === 0) await yieldToEventLoop()
    const file = candidates[i]
    const score = Math.max(
      ...targets.map((tokens) => {
        // Continuação diferente (ou o jogo sem o número / com número a mais): não é a mesma ROM.
        const fileTokens = clean(file.tokens)
        if (!sameSequel(tokens, fileTokens)) return 0
        return nameScore(fileTokens, tokens)
      })
    )
    // Para imagens 3DS (.3ds/.cci/.cxi) candidatas ao jogo, consulta o cabeçalho NCSD/NCCH se a região não estiver no nome.
    let headerRegion: RomRegion | undefined
    if (score >= 0.7 && ['3ds', 'cci', 'cxi'].includes(file.ext)) {
      headerRegion = (await read3dsHeader(file.path))?.region
    }
    // Quando o recomp pede uma região específica, prioriza essa região; senão, USA > World/Europe.
    const detectedRegion = headerRegion || fileRomRegion(file.name)
    const region = wantedRegion
      ? detectedRegion === wantedRegion
        ? 0.03
        : detectedRegion
          ? -0.03
          : 0
      : /\b(usa|us|ntsc-u)\b/i.test(file.name)
        ? 0.02
        : /\b(world|europe|en)\b/i.test(file.name)
          ? 0.01
          : 0
    // ROM sem compactar vence a .zip do mesmo jogo (não precisa extrair).
    const bonus =
      region - variantPenalty(file.name) + (isArchiveRom(file) ? 0 : 0.005)
    const total = score + bonus
    // 0.75 deixava passar o jogo irmão ("Oracle of Seasons" × "Oracle of Ages").
    if (total >= 0.78) ranked.push({ file, score: total, headerRegion })
  }
  ranked.sort((a, b) => b.score - a.score)

  // O README do projeto traz o hash da ROM certa: entre os arquivos parecidos, o que confere é a ROM do recomp.
  const readmeChecked = new Map<string, boolean | undefined>()
  if (entry.romReadme?.hashes.length) {
    for (const { file } of ranked.slice(0, 3)) {
      const ok = await readmeHashMatches(entry, file)
      readmeChecked.set(file.path, ok)
      if (ok)
        return finalize(
          { path: file.path, method: 'dump', confidence: 1 },
          file
        )
    }
  }
  const readmeWarning = (file: RomFile) =>
    readmeChecked.get(file.path) === false
      ? 'Este arquivo não confere com o hash da ROM que o projeto indica: pode ser outra região ou versão.'
      : undefined

  let fallbackInvalid: RecompRomMatch | undefined
  const checkedNups = new Set<string>()
  for (const { file, score, headerRegion } of ranked) {
    const regionWarn = romRegionWarning(entry, file.path, headerRegion)
    if (file.ext === 'nup') {
      checkedNups.add(file.path)
      const check = await validateNupForRecomp(entry, file.path, file.mtimeMs)
      if (check.ok) {
        // Quando `check.nup_build_id` foi conferido com sucesso, temos confirmação exata do binário.
        if (entry.romNupBuildIds?.length)
          return { path: file.path, method: 'header', confidence: 0.98 }
        return {
          path: file.path,
          method: 'name',
          confidence: Math.min(0.8, score),
          unverified:
            Boolean(regionWarn || entry.romDumps?.length || romIds.length) ||
            undefined,
          warning: regionWarn
        }
      }
      if (!fallbackInvalid) {
        fallbackInvalid = {
          path: file.path,
          method: 'name',
          confidence: Math.min(0.8, score),
          unverified: true,
          warning: check.shortMessage
        }
      }
      continue
    }
    const hashWarn = readmeWarning(file)
    return {
      path: file.path,
      method: 'name',
      confidence: Math.min(0.8, score),
      // O RecompLauncher (ou o README do projeto) diz qual é a ROM certa e esta não conferiu: avisar em vez de fingir.
      unverified:
        Boolean(
          regionWarn || hashWarn || entry.romDumps?.length || romIds.length
        ) || undefined,
      warning: regionWarn || hashWarn
    }
  }

  // Fallback por Build ID exato (`check.nup_build_id`) nos demais `.nup` da pasta,
  // caso o arquivo válido tenha nome diferente do título no catálogo.
  if (entry.romNupBuildIds?.length) {
    for (const file of candidates) {
      if (file.ext !== 'nup' || checkedNups.has(file.path)) continue
      const check = await validateNupForRecomp(entry, file.path, file.mtimeMs)
      if (check.ok)
        return { path: file.path, method: 'header', confidence: 0.98 }
    }
  }

  return fallbackInvalid
}

/** Nomes de BIOS conhecidos por console, na ordem de preferência (a japonesa primeiro quando o texto pede). */
const KNOWN_BIOS: Record<string, { japan: string[]; other: string[] }> = {
  saturn: {
    japan: ['sega_101.bin', 'sega_100.bin'],
    other: ['mpr-17933.bin', 'saturn_bios.bin', 'sega_101.bin']
  },
  ps1: {
    japan: ['scph5500.bin'],
    other: ['scph5501.bin', 'scph1001.bin', 'scph7001.bin']
  }
}

/** BIOS do console na pasta bios do RetroBat (ou ao lado da pasta de ROMs). */
export async function findBios(
  romsDirectory: string | undefined,
  origin: string,
  label = '',
  extensions: string[] = []
): Promise<string | undefined> {
  if (!romsDirectory) return undefined
  const retro = dirname(romsDirectory)
  const folders = [
    join(retro, 'bios'),
    join(retro, 'bios', origin),
    join(romsDirectory, origin)
  ]
  const known = KNOWN_BIOS[origin]
  const names = known
    ? /\bjapan|japanese\b/i.test(label)
      ? [...known.japan, ...known.other]
      : [...known.other, ...known.japan]
    : []
  for (const name of names)
    for (const folder of folders) {
      const path = join(folder, name)
      if ((await stat(path).catch(() => undefined))?.isFile()) return path
    }
  // Sem nome conhecido: arquivo da extensão pedida com o nome do console ("saturn_bios.bin").
  for (const folder of folders) {
    const files = await readdir(folder).catch((): string[] => [])
    const hit = files.find(
      (file) =>
        file.toLowerCase().includes(origin.toLowerCase()) &&
        (!extensions.length ||
          extensions.includes(extname(file).slice(1).toLowerCase()))
    )
    if (hit) return join(folder, hit)
  }
  return undefined
}
