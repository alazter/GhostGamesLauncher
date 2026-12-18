/**
 * Leitor do arquivo do Cemu (.wua, formato ZArchive) para os recomps de Wii U.
 *
 * O .wua guarda um ou mais títulos, cada um numa pasta "<title id>_v<versão>" (ex.: 0005000010101d00_v0) com
 * code/, content/ e meta/. O setup dos recomps (ex.: nsmbu-recomp) acha o jogo pelo NOME dessa pasta. Há .wua
 * feitos a partir de pastas sem o meta certo, em que a pasta sai "0000000000000000_v0" mesmo com o jogo certo
 * dentro: o meta/meta.xml diz o título real. Este módulo lê o diretório e o meta.xml de cada pasta sem extrair o
 * arquivo, e extrai uma pasta quando o recomp precisa recebê-la como pasta do jogo.
 *
 * Formato (ZArchive, Exzap): rodapé de 144 bytes no fim (6 seções {offset u64, tamanho u64}, hash SHA-256,
 * tamanho total u64, versão u32, magic u32 0x169f52d6), dados em blocos de 64 KiB comprimidos com zstd,
 * registros de offset (base u64 + 16 tamanhos u16, guardados como tamanho-1; bloco do tamanho cheio = sem
 * compressão), nomes (1 byte de tamanho, ou 2 com o bit alto) e a árvore (entradas de 16 bytes, big endian).
 */
import { mkdir, open, rename, rm, type FileHandle } from 'fs/promises'
import { dirname, join } from 'path'
import * as zlib from 'zlib'

const MAGIC = 0x169f52d6
const FOOTER_SIZE = 144
const BLOCK_SIZE = 64 * 1024
const BLOCKS_PER_RECORD = 16
const RECORD_SIZE = 8 + BLOCKS_PER_RECORD * 2
/** Diretório/árvore maiores que isso não são de um .wua de verdade. */
const MAX_TABLE_BYTES = 64 * 1024 * 1024

export interface WuaFile {
  /** Caminho dentro do .wua, sem a pasta do título ("code/app.xml"). */
  path: string
  offset: number
  size: number
}

export interface WuaTitle {
  /** Nome da pasta no .wua ("0005000010101d00_v0"). */
  folder: string
  /** Title id e versão que o NOME da pasta diz (o que o setup do recomp lê). */
  folderTitleId?: string
  folderVersion?: number
  /** Title id e versão do meta/meta.xml (o que o jogo é de verdade). */
  titleId?: string
  version?: number
  productCode?: string
  files: number
  bytes: number
}

interface Archive {
  handle: FileHandle
  dataOffset: number
  records: Buffer
  folders: Map<string, WuaFile[]>
}

const zstd = (zlib as unknown as { zstdDecompressSync?: (b: Buffer) => Buffer })
  .zstdDecompressSync

/** O Node/Electron em uso descomprime zstd (zlib.zstdDecompressSync, Node 22.15+). */
export const canReadWua = () => typeof zstd === 'function'

const u64 = (buf: Buffer, at: number) => Number(buf.readBigUInt64BE(at))

async function readAt(handle: FileHandle, position: number, length: number) {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await handle.read(buffer, 0, length, position)
  return buffer.subarray(0, bytesRead)
}

async function openArchive(path: string): Promise<Archive | undefined> {
  const handle = await open(path, 'r')
  try {
    const size = (await handle.stat()).size
    if (size < FOOTER_SIZE) throw new Error('short')
    const footer = await readAt(handle, size - FOOTER_SIZE, FOOTER_SIZE)
    if (footer.readUInt32BE(140) !== MAGIC) throw new Error('magic')
    const sections = [0, 1, 2, 3].map((i) => ({
      offset: u64(footer, i * 16),
      size: u64(footer, i * 16 + 8)
    }))
    for (const section of sections.slice(1))
      if (section.size > MAX_TABLE_BYTES || section.offset + section.size > size)
        throw new Error('section')
    const [data, recordSection, nameSection, treeSection] = sections
    const records = await readAt(handle, recordSection.offset, recordSection.size)
    const names = await readAt(handle, nameSection.offset, nameSection.size)
    const tree = await readAt(handle, treeSection.offset, treeSection.size)
    const nameAt = (at: number) => {
      if (at === 0x7fffffff || at >= names.length) return ''
      let length = names[at++]
      if (length & 0x80) length = (length & 0x7f) | (names[at++] << 7)
      return names.subarray(at, at + length).toString('utf8')
    }
    const entries = tree.length >> 4
    const folders = new Map<string, WuaFile[]>()
    const walk = (index: number, path: string, out: WuaFile[], depth: number) => {
      if (index >= entries || depth > 64) return
      const at = index * 16
      const head = tree.readUInt32BE(at)
      const name = nameAt(head & 0x7fffffff)
      const here = path ? `${path}/${name}` : name
      if (head >>> 31) {
        const high = tree.readUInt32BE(at + 12)
        out.push({
          path: here,
          offset: tree.readUInt32BE(at + 4) + (high & 0xffff) * 2 ** 32,
          size: tree.readUInt32BE(at + 8) + (high >>> 16) * 2 ** 32
        })
        return
      }
      const start = tree.readUInt32BE(at + 4)
      const count = tree.readUInt32BE(at + 8)
      for (let i = start; i < start + count && i < entries; i++)
        walk(i, here, out, depth + 1)
    }
    if (!entries || tree.readUInt32BE(0) >>> 31) throw new Error('root')
    const rootStart = tree.readUInt32BE(4)
    const rootCount = tree.readUInt32BE(8)
    for (let i = rootStart; i < rootStart + rootCount && i < entries; i++) {
      const head = tree.readUInt32BE(i * 16)
      if (head >>> 31) continue
      const files: WuaFile[] = []
      walk(i, '', files, 0)
      const folder = nameAt(head & 0x7fffffff)
      folders.set(
        folder,
        files.map((file) => ({ ...file, path: file.path.slice(folder.length + 1) }))
      )
    }
    return { handle, dataOffset: data.offset, records, folders }
  } catch {
    await handle.close().catch(() => undefined)
    return undefined
  }
}

/** Lê os blocos do .wua com um cache de um bloco (a extração lê os arquivos na ordem dos dados). */
function blockReader(archive: Archive) {
  let cachedIndex = -1
  let cached: Buffer = Buffer.alloc(0)
  return async (index: number): Promise<Buffer> => {
    if (index === cachedIndex) return cached
    const record = Math.floor(index / BLOCKS_PER_RECORD) * RECORD_SIZE
    if (record + RECORD_SIZE > archive.records.length)
      throw new Error('O .wua está incompleto (bloco fora do índice).')
    let offset = u64(archive.records, record)
    const slot = index % BLOCKS_PER_RECORD
    for (let i = 0; i < slot; i++)
      offset += archive.records.readUInt16BE(record + 8 + i * 2) + 1
    const size = archive.records.readUInt16BE(record + 8 + slot * 2) + 1
    const raw = await readAt(archive.handle, archive.dataOffset + offset, size)
    if (raw.length !== size) throw new Error('O .wua está incompleto.')
    cached = size === BLOCK_SIZE ? raw : zstd!(raw)
    cachedIndex = index
    return cached
  }
}

async function readEntry(
  read: (index: number) => Promise<Buffer>,
  file: WuaFile,
  onChunk: (chunk: Buffer) => Promise<void> | void
) {
  let position = file.offset
  const end = file.offset + file.size
  while (position < end) {
    const block = await read(Math.floor(position / BLOCK_SIZE))
    const start = position % BLOCK_SIZE
    const take = Math.min(block.length - start, end - position)
    if (take <= 0) throw new Error('O .wua está incompleto.')
    await onChunk(block.subarray(start, start + take))
    position += take
  }
}

const xmlValue = (xml: string, tag: string) =>
  new RegExp(`<${tag}\\b[^>]*>([^<]*)</${tag}>`, 'i').exec(xml)?.[1]?.trim()

const cache = new Map<string, WuaTitle[]>()

/**
 * Títulos dentro do .wua: pasta, o que o nome da pasta diz e o que o meta/meta.xml diz. Vazio quando não é um .wua
 * legível (ou o Node não tem zstd; aí o meta.xml fica sem ler e só o nome da pasta vale).
 */
export async function readWuaTitles(
  path: string,
  mtimeMs = 0
): Promise<WuaTitle[]> {
  const key = `${path}|${mtimeMs}`
  const hit = cache.get(key)
  if (hit) return hit
  const archive = await openArchive(path)
  if (!archive) return []
  const titles: WuaTitle[] = []
  try {
    const read = blockReader(archive)
    for (const [folder, files] of archive.folders) {
      const named = /^([0-9a-f]{16})_v(\d+)$/i.exec(folder)
      const title: WuaTitle = {
        folder,
        folderTitleId: named?.[1].toLowerCase(),
        folderVersion: named ? Number(named[2]) : undefined,
        files: files.length,
        bytes: files.reduce((sum, file) => sum + file.size, 0)
      }
      const meta = files.find((file) => file.path.toLowerCase() === 'meta/meta.xml')
      if (meta && meta.size < 1024 * 1024 && canReadWua()) {
        const parts: Buffer[] = []
        await readEntry(read, meta, (chunk) => {
          parts.push(Buffer.from(chunk))
        }).catch(() => undefined)
        const xml = Buffer.concat(parts).toString('utf8')
        const id = xmlValue(xml, 'title_id')
        if (id && /^[0-9a-f]{16}$/i.test(id)) title.titleId = id.toLowerCase()
        const version = xmlValue(xml, 'title_version')
        if (version && /^\d+$/.test(version)) title.version = Number(version)
        title.productCode = xmlValue(xml, 'product_code') || undefined
      }
      titles.push(title)
    }
  } finally {
    await archive.handle.close().catch(() => undefined)
  }
  cache.set(key, titles)
  return titles
}

/** Title id que vale para o título: o do meta.xml; sem ele, o do nome da pasta. */
export const wuaTitleId = (title: WuaTitle) =>
  title.titleId || title.folderTitleId

/** Pasta com nome que não bate com o meta.xml (ex.: "0000000000000000_v0" com o jogo 0005000010101d00 dentro). */
export const wuaFolderMislabeled = (title: WuaTitle) =>
  !!title.titleId &&
  (title.folderTitleId !== title.titleId ||
    (title.version !== undefined && title.folderVersion !== title.version))

/** "0005000010101d00" → "00050000-10101D00", como o setup dos recomps escreve. */
export const formatWiiuTitleId = (id: string) =>
  `${id.slice(0, 8)}-${id.slice(8)}`.toUpperCase()

export function describeWuaTitle(title: WuaTitle): string {
  const id = wuaTitleId(title)
  return [
    id ? formatWiiuTitleId(id) : `pasta ${title.folder}`,
    title.version ?? title.folderVersion,
    title.productCode
  ]
    .map((part, index) =>
      part === undefined || part === ''
        ? ''
        : index === 1
          ? `versão ${part}`
          : String(part)
    )
    .filter(Boolean)
    .join(', ')
}

/**
 * Extrai uma pasta de título do .wua para `target` (que passa a ter code/, content/, meta/). Escreve em
 * `target.partial` e só troca no fim; o .wua só é lido.
 */
export async function extractWuaFolder(
  path: string,
  folder: string,
  target: string,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!canReadWua())
    throw new Error(
      'Esta versão do Ghost não consegue ler o .wua (falta zstd no Node).'
    )
  const archive = await openArchive(path)
  if (!archive) throw new Error('Não consegui ler o .wua.')
  const partial = `${target}.partial`
  try {
    const files = [...(archive.folders.get(folder) || [])].sort(
      (a, b) => a.offset - b.offset
    )
    if (!files.length) throw new Error(`O .wua não tem a pasta ${folder}.`)
    const total = files.reduce((sum, file) => sum + file.size, 0)
    let done = 0
    let lastReport = 0
    await rm(partial, { recursive: true, force: true })
    await mkdir(partial, { recursive: true })
    const read = blockReader(archive)
    for (const file of files) {
      if (signal?.aborted) throw new Error('Cancelado.')
      if (file.path.split('/').some((part) => part === '..' || part === ''))
        continue
      const out = join(partial, ...file.path.split('/'))
      await mkdir(dirname(out), { recursive: true })
      const handle = await open(out, 'w')
      try {
        await readEntry(read, file, async (chunk) => {
          await handle.write(chunk)
          done += chunk.length
          if (onProgress && done - lastReport >= 16 * 1024 * 1024) {
            lastReport = done
            onProgress(done, total)
          }
        })
      } finally {
        await handle.close()
      }
    }
    onProgress?.(total, total)
    await rm(target, { recursive: true, force: true })
    await rename(partial, target)
  } catch (error) {
    await rm(partial, { recursive: true, force: true }).catch(() => undefined)
    throw error
  } finally {
    await archive.handle.close().catch(() => undefined)
  }
}
