/**
 * Associação automática entre recomps e as ROMs/imagens da pasta do usuário.
 *
 * Ordem de confiança (adaptada do scanner do RecompLauncher, docs/GAME-SCANNER.md):
 *   1. dump conhecido: mesmo tamanho (e CRC32, quando o arquivo é pequeno o bastante);
 *   2. ID lido do cabeçalho (N64, GameCube/Wii, GBA, DS) ou o serial de PS1/PS2 no disco;
 *   3. nome do arquivo parecido com o nome do jogo.
 */
import { createReadStream } from 'fs'
import { open, readdir, stat } from 'fs/promises'
import { basename, extname, join } from 'path'
import { crc32 } from 'zlib'
import type { RecompEntry, RecompRomMatch } from 'common/types/recomp'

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
  'system volume information'
])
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
  const file = new Set(fileTokens)
  const game = new Set(gameTokens)
  let common = 0
  for (const token of game) if (file.has(token)) common++
  const recall = common / game.size
  const precision = common / file.size
  return recall * 0.7 + precision * 0.3
}

export async function scanRomFolder(root: string): Promise<RomFile[]> {
  const files: RomFile[] = []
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
        if (!ext) continue
        try {
          const info = await stat(path)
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
  const extensions = new Set(entry.romExtensions)
  const text = `${entry.romLabel || ''} ${entry.needs || ''}`.toLowerCase()
  if (extensions.size)
    for (const ext of KNOWN_ROM_EXTENSIONS)
      if (new RegExp(`(^|[^a-z0-9])${ext}([^a-z0-9]|$)`).test(text))
        extensions.add(ext)
  return extensions
}

export function candidatesFor(entry: RecompEntry, files: RomFile[]): RomFile[] {
  const extensions = acceptedExtensions(entry)
  const anyName = !extensions.size || entry.origin === 'arcade'
  const ownFolder = (file: RomFile) => {
    const system = file.system ?? systemOfPath(file.path)
    return Boolean(
      system &&
      ORIGIN_FOLDERS[entry.origin]?.some(
        (folder) => FOLDER_SYSTEM.get(folder) === system
      )
    )
  }
  return files.filter((file) => {
    if (otherSystem(entry, file) || isSwitchAddon(file)) return false
    if (anyName || extensions.has(file.ext)) return true
    // ROM compactada (.zip/.7z) na pasta do console: o Ghost extrai na hora de usar.
    return isArchiveRom(file) && ownFolder(file)
  })
}

/** Melhor ROM da pasta para o recomp, ou nada quando não há correspondência confiável. */
export async function matchRom(
  entry: RecompEntry,
  files: RomFile[],
  thorough = false
): Promise<RecompRomMatch | undefined> {
  const candidates = candidatesFor(entry, files)
  if (!candidates.length) return undefined

  // 1. Dump conhecido (tamanho exato + CRC32 quando dá para conferir rápido).
  if (entry.romDumps?.length) {
    // .zip: confere o tamanho e o CRC32 da ROM de dentro, sem descompactar.
    for (const file of candidates.filter(
      (candidate) => candidate.ext === 'zip'
    )) {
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
        return { path: file.path, method: 'dump', confidence: 1 }
    }
    for (const file of candidates) {
      const dumps = entry.romDumps.filter((dump) => dump.size === file.size)
      if (!dumps.length) continue
      const withCrc = dumps.filter((dump) => dump.crc32)
      if (!withCrc.length)
        return { path: file.path, method: 'dump', confidence: 0.9 }
      if (file.size <= CRC_LIMIT || thorough) {
        const crc = await fileCrc32(file.path, file.mtimeMs).catch(() => '')
        if (withCrc.some((dump) => dump.crc32 === crc))
          return { path: file.path, method: 'dump', confidence: 1 }
      } else return { path: file.path, method: 'dump', confidence: 0.85 }
    }
  }

  // 2. ID no cabeçalho/disco.
  if (entry.romIds?.length) {
    const wanted = entry.romIds.map(normalizeId)
    for (const file of candidates) {
      const ids = await readRomIds(file)
      if (
        ids.some((id) =>
          wanted.some(
            (want) =>
              normalizeId(id).startsWith(want) ||
              want.startsWith(normalizeId(id))
          )
        )
      )
        return { path: file.path, method: 'header', confidence: 0.95 }
    }
  }

  // 3. Nome do arquivo.
  // No N64 o "64" do título quase nunca está no nome do arquivo ("Castlevania 64" = "Castlevania (USA).z64").
  const n64 = entry.origin === 'n64'
  const clean = (tokens: string[]) =>
    n64 && tokens.length > 1 ? tokens.filter((token) => token !== '64') : tokens
  // Título principal sem o subtítulo, só quando tem número ("Phantasy Star IV: The End of…" = "Phantasy Star IV").
  const main = titleTokens((entry.game || '').split(':')[0])
  const targets = [
    titleTokens(entry.game),
    titleTokens(entry.name),
    entry.game.includes(':') && titleNumbers(main).size && main.length >= 3
      ? main
      : []
  ]
    .map(clean)
    .filter((tokens) => tokens.length)
  let best: RomFile | undefined
  let bestScore = 0
  for (const file of candidates) {
    const score = Math.max(
      ...targets.map((tokens) => {
        // Continuação diferente (ou o jogo sem o número / com número a mais): não é a mesma ROM.
        const fileTokens = clean(file.tokens)
        if (!sameSequel(tokens, fileTokens)) return 0
        return nameScore(fileTokens, tokens)
      })
    )
    // Entre empates, preferir a versão americana (como o RecompLauncher), depois a mundial/europeia.
    const region = /\b(usa|us|ntsc-u)\b/i.test(file.name)
      ? 0.02
      : /\b(world|europe|en)\b/i.test(file.name)
        ? 0.01
        : 0
    // ROM sem compactar vence a .zip do mesmo jogo (não precisa extrair).
    const bonus =
      region - variantPenalty(file.name) + (isArchiveRom(file) ? 0 : 0.005)
    if (score + bonus > bestScore) {
      bestScore = score + bonus
      best = file
    }
  }
  // 0.75 deixava passar o jogo irmão ("Oracle of Seasons" × "Oracle of Ages").
  if (best && bestScore >= 0.78)
    return {
      path: best.path,
      method: 'name',
      confidence: Math.min(0.8, bestScore),
      // O RecompLauncher diz qual é a ROM certa (dump/ID) e esta não conferiu: avisar em vez de fingir que está certa.
      unverified:
        Boolean(entry.romDumps?.length || entry.romIds?.length) || undefined
    }
  return undefined
}
