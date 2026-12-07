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
}

const MAX_FILES = 200000
const MAX_DEPTH = 6
const CRC_LIMIT = 128 * 1024 * 1024
const SERIAL_SCAN_BYTES = 8 * 1024 * 1024
const SKIP_DIRS = new Set(['node_modules', 'windows', '$recycle.bin', 'system volume information'])
const STOP_WORDS = new Set(['the', 'of', 'and', 'a', 'an', 'de', 'da', 'do', 'recomp', 'recompiled', 'usa', 'europe', 'japan', 'world', 'rev', 'en', 'ja', 'fr', 'de', 'es', 'it'])

export function titleTokens(value: string): string[] {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token && !STOP_WORDS.has(token))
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
        if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name.toLowerCase())) continue
        await walk(path, depth + 1)
      } else if (entry.isFile()) {
        const ext = extname(entry.name).slice(1).toLowerCase()
        if (!ext) continue
        try {
          const info = await stat(path)
          const name = basename(entry.name, extname(entry.name))
          files.push({ path, name, ext, size: info.size, mtimeMs: info.mtimeMs, key: titleKey(name), tokens: titleTokens(name) })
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

async function readBytes(path: string, position: number, length: number): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, position)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

const printable = (buffer: Buffer) => /^[A-Z0-9]+$/.test(buffer.toString('latin1'))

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
    } else if (['iso', 'gcm', 'ciso', 'rvz', 'wia', 'wbfs'].includes(file.ext)) {
      const offset = file.ext === 'rvz' || file.ext === 'wia' ? 0x58 : file.ext === 'wbfs' ? 0x200 : file.ext === 'ciso' ? 0x8000 : 0
      const id = (await readBytes(file.path, offset, 6))
      if (id.length === 6 && printable(id)) ids.push(id.toString('latin1'))
    } else if (file.ext === 'gba') {
      const code = await readBytes(file.path, 0xac, 4)
      if (code.length === 4 && printable(code)) ids.push(code.toString('latin1'))
    } else if (file.ext === 'nds') {
      const code = await readBytes(file.path, 0x0c, 4)
      if (code.length === 4 && printable(code)) ids.push(code.toString('latin1'))
    }
    if (['iso', 'bin', 'img'].includes(file.ext) && file.size > 50 * 1024 * 1024) {
      // PS1/PS2: o serial aparece no SYSTEM.CNF e no diretório raiz, perto do começo do disco.
      const head = (await readBytes(file.path, 0, SERIAL_SCAN_BYTES)).toString('latin1')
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
  for await (const chunk of createReadStream(path)) value = crc32(chunk as Buffer, value)
  const hex = (value >>> 0).toString(16).padStart(8, '0')
  crcCache.set(cacheKey, hex)
  return hex
}

const normalizeId = (id: string) => id.toUpperCase().replace(/[^A-Z0-9]/g, '')

export function candidatesFor(entry: RecompEntry, files: RomFile[]): RomFile[] {
  const extensions = new Set(entry.romExtensions)
  const anyName = !extensions.size || entry.origin === 'arcade'
  return files.filter((file) => anyName || extensions.has(file.ext))
}

/** Melhor ROM da pasta para o recomp, ou nada quando não há correspondência confiável. */
export async function matchRom(entry: RecompEntry, files: RomFile[], thorough = false): Promise<RecompRomMatch | undefined> {
  const candidates = candidatesFor(entry, files)
  if (!candidates.length) return undefined

  // 1. Dump conhecido (tamanho exato + CRC32 quando dá para conferir rápido).
  if (entry.romDumps?.length) {
    for (const file of candidates) {
      const dumps = entry.romDumps.filter((dump) => dump.size === file.size)
      if (!dumps.length) continue
      const withCrc = dumps.filter((dump) => dump.crc32)
      if (!withCrc.length) return { path: file.path, method: 'dump', confidence: 0.9 }
      if (file.size <= CRC_LIMIT || thorough) {
        const crc = await fileCrc32(file.path, file.mtimeMs).catch(() => '')
        if (withCrc.some((dump) => dump.crc32 === crc)) return { path: file.path, method: 'dump', confidence: 1 }
      } else return { path: file.path, method: 'dump', confidence: 0.85 }
    }
  }

  // 2. ID no cabeçalho/disco.
  if (entry.romIds?.length) {
    const wanted = entry.romIds.map(normalizeId)
    for (const file of candidates) {
      const ids = await readRomIds(file)
      if (ids.some((id) => wanted.some((want) => normalizeId(id).startsWith(want) || want.startsWith(normalizeId(id)))))
        return { path: file.path, method: 'header', confidence: 0.95 }
    }
  }

  // 3. Nome do arquivo.
  const targets = [titleTokens(entry.game), titleTokens(entry.name)].filter((tokens) => tokens.length)
  let best: RomFile | undefined
  let bestScore = 0
  for (const file of candidates) {
    const score = Math.max(...targets.map((tokens) => nameScore(file.tokens, tokens)))
    // Entre empates, preferir a versão americana (como o RecompLauncher).
    const bonus = /\b(usa|us|ntsc-u)\b/i.test(file.name) ? 0.01 : 0
    if (score + bonus > bestScore) {
      bestScore = score + bonus
      best = file
    }
  }
  if (best && bestScore >= 0.75) return { path: best.path, method: 'name', confidence: Math.min(0.8, bestScore) }
  return undefined
}
