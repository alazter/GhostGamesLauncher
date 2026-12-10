import { createReadStream, statSync } from 'graceful-fs'
import { crc32 } from 'zlib'

/**
 * Gerador de .zip em fluxo, sem compressão (método STORE), para o backup.
 *
 * Por que sem compressão: o tamanho final fica conhecido antes de gerar o
 * arquivo, o que o OneDrive exige no envio em partes; não gasta CPU
 * comprimindo gigabytes; e o .zip abre em qualquer programa (Windows, 7-Zip,
 * WinRAR). O CRC de cada arquivo é calculado numa leitura anterior, então
 * não há "data descriptor", que alguns leitores antigos não entendem.
 *
 * Nada do pacote é montado em memória: os arquivos são lidos em blocos e
 * repassados conforme o envio pede.
 */
export interface ZipEntry {
  /** Caminho dentro do .zip, com barras normais. */
  name: string
  size: number
  crc: number
  mtime: Date
  /** Conteúdo em memória (ex.: backup.json) ou arquivo no disco. */
  data?: Buffer
  path?: string
}

const ZIP64_LIMIT = 0xffffffff
const UTF8_NAMES = 0x0800
const crcCache = new Map<string, number>()

/** CRC de um arquivo, lendo em blocos; reaproveita enquanto o arquivo não muda. */
export async function fileCrc(path: string, size: number, mtimeMs: number) {
  const key = `${path}|${size}|${mtimeMs}`
  const cached = crcCache.get(key)
  if (cached !== undefined) return cached
  let crc = 0
  for await (const chunk of createReadStream(path, {
    highWaterMark: 1 << 20
  }))
    crc = crc32(chunk as Buffer, crc)
  crcCache.set(key, crc)
  return crc
}

export async function fileEntry(name: string, path: string): Promise<ZipEntry> {
  const stat = statSync(path)
  return {
    name,
    path,
    size: stat.size,
    mtime: stat.mtime,
    crc: await fileCrc(path, stat.size, stat.mtimeMs)
  }
}

export function bufferEntry(name: string, data: Buffer): ZipEntry {
  return { name, data, size: data.length, crc: crc32(data), mtime: new Date() }
}

function dosDateTime(date: Date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  return {
    time:
      (date.getHours() << 11) |
      (date.getMinutes() << 5) |
      Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  }
}

interface Layout {
  entry: ZipEntry
  name: Buffer
  offset: number
  zip64: boolean
}

function plan(entries: ZipEntry[]) {
  const layout: Layout[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const zip64 = entry.size >= ZIP64_LIMIT
    layout.push({ entry, name, offset, zip64 })
    offset += 30 + name.length + (zip64 ? 20 : 0) + entry.size
  }
  const centralStart = offset
  let centralSize = 0
  for (const item of layout) {
    const extra = (item.zip64 ? 16 : 0) + (item.offset >= ZIP64_LIMIT ? 8 : 0)
    centralSize += 46 + item.name.length + (extra ? 4 + extra : 0)
  }
  const needsZip64End =
    layout.length >= 0xffff ||
    centralStart >= ZIP64_LIMIT ||
    centralSize >= ZIP64_LIMIT
  const total = centralStart + centralSize + (needsZip64End ? 56 + 20 : 0) + 22
  return { layout, centralStart, centralSize, needsZip64End, total }
}

/** Tamanho exato do .zip que zipChunks vai gerar. */
export function zipSize(entries: ZipEntry[]) {
  return plan(entries).total
}

function localHeader(item: Layout) {
  const { entry, name, zip64 } = item
  const { time, date } = dosDateTime(entry.mtime)
  const header = Buffer.alloc(30 + name.length + (zip64 ? 20 : 0))
  header.writeUInt32LE(0x04034b50, 0)
  header.writeUInt16LE(zip64 ? 45 : 20, 4)
  header.writeUInt16LE(UTF8_NAMES, 6)
  header.writeUInt16LE(0, 8)
  header.writeUInt16LE(time, 10)
  header.writeUInt16LE(date, 12)
  header.writeUInt32LE(entry.crc >>> 0, 14)
  header.writeUInt32LE(zip64 ? ZIP64_LIMIT : entry.size, 18)
  header.writeUInt32LE(zip64 ? ZIP64_LIMIT : entry.size, 22)
  header.writeUInt16LE(name.length, 26)
  header.writeUInt16LE(zip64 ? 20 : 0, 28)
  name.copy(header, 30)
  if (zip64) {
    const at = 30 + name.length
    header.writeUInt16LE(0x0001, at)
    header.writeUInt16LE(16, at + 2)
    header.writeBigUInt64LE(BigInt(entry.size), at + 4)
    header.writeBigUInt64LE(BigInt(entry.size), at + 12)
  }
  return header
}

function centralHeader(item: Layout) {
  const { entry, name, zip64, offset } = item
  const bigOffset = offset >= ZIP64_LIMIT
  const extra = (zip64 ? 16 : 0) + (bigOffset ? 8 : 0)
  const extraLength = extra ? 4 + extra : 0
  const { time, date } = dosDateTime(entry.mtime)
  const header = Buffer.alloc(46 + name.length + extraLength)
  header.writeUInt32LE(0x02014b50, 0)
  header.writeUInt16LE(extra ? 45 : 20, 4)
  header.writeUInt16LE(extra ? 45 : 20, 6)
  header.writeUInt16LE(UTF8_NAMES, 8)
  header.writeUInt16LE(0, 10)
  header.writeUInt16LE(time, 12)
  header.writeUInt16LE(date, 14)
  header.writeUInt32LE(entry.crc >>> 0, 16)
  header.writeUInt32LE(zip64 ? ZIP64_LIMIT : entry.size, 20)
  header.writeUInt32LE(zip64 ? ZIP64_LIMIT : entry.size, 24)
  header.writeUInt16LE(name.length, 28)
  header.writeUInt16LE(extraLength, 30)
  header.writeUInt32LE(bigOffset ? ZIP64_LIMIT : offset, 42)
  name.copy(header, 46)
  if (extra) {
    let at = 46 + name.length
    header.writeUInt16LE(0x0001, at)
    header.writeUInt16LE(extra, at + 2)
    at += 4
    if (zip64) {
      header.writeBigUInt64LE(BigInt(entry.size), at)
      header.writeBigUInt64LE(BigInt(entry.size), at + 8)
      at += 16
    }
    if (bigOffset) header.writeBigUInt64LE(BigInt(offset), at)
  }
  return header
}

function endRecords(
  count: number,
  centralStart: number,
  centralSize: number,
  zip64: boolean
) {
  const parts: Buffer[] = []
  if (zip64) {
    const record = Buffer.alloc(56)
    record.writeUInt32LE(0x06064b50, 0)
    record.writeBigUInt64LE(BigInt(44), 4)
    record.writeUInt16LE(45, 12)
    record.writeUInt16LE(45, 14)
    record.writeBigUInt64LE(BigInt(count), 24)
    record.writeBigUInt64LE(BigInt(count), 32)
    record.writeBigUInt64LE(BigInt(centralSize), 40)
    record.writeBigUInt64LE(BigInt(centralStart), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(centralStart + centralSize), 8)
    locator.writeUInt32LE(1, 16)
    parts.push(record, locator)
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(Math.min(count, 0xffff), 8)
  end.writeUInt16LE(Math.min(count, 0xffff), 10)
  end.writeUInt32LE(Math.min(centralSize, ZIP64_LIMIT), 12)
  end.writeUInt32LE(Math.min(centralStart, ZIP64_LIMIT), 16)
  parts.push(end)
  return Buffer.concat(parts)
}

/**
 * Gera o .zip em blocos. Confere tamanho e CRC de cada arquivo enquanto lê:
 * se um save mudou depois de medido, para com erro em vez de gravar um .zip
 * com dados que não batem.
 */
export async function* zipChunks(
  entries: ZipEntry[],
  signal?: AbortSignal
): AsyncGenerator<Buffer> {
  const { layout, centralStart, centralSize, needsZip64End } = plan(entries)
  for (const item of layout) {
    signal?.throwIfAborted()
    yield localHeader(item)
    const { entry } = item
    if (entry.data) {
      yield entry.data
      continue
    }
    let read = 0
    let crc = 0
    for await (const chunk of createReadStream(entry.path!, {
      highWaterMark: 1 << 20
    })) {
      signal?.throwIfAborted()
      const buffer = chunk as Buffer
      read += buffer.length
      if (read > entry.size) break
      crc = crc32(buffer, crc)
      yield buffer
    }
    if (read !== entry.size || crc >>> 0 !== entry.crc >>> 0)
      throw new Error(
        `O arquivo mudou durante o backup: ${entry.name}. Tente de novo.`
      )
  }
  for (const item of layout) yield centralHeader(item)
  yield endRecords(layout.length, centralStart, centralSize, needsZip64End)
}

/** Reagrupa o fluxo em blocos de tamanho fixo (o último pode ser menor). */
export async function* fixedChunks(
  source: AsyncIterable<Buffer>,
  size: number
): AsyncGenerator<Buffer> {
  let pending: Buffer[] = []
  let length = 0
  for await (const chunk of source) {
    let rest = chunk
    while (length + rest.length >= size) {
      const take = size - length
      pending.push(rest.subarray(0, take))
      yield Buffer.concat(pending, size)
      rest = rest.subarray(take)
      pending = []
      length = 0
    }
    if (rest.length) {
      pending.push(rest)
      length += rest.length
    }
  }
  if (length) yield Buffer.concat(pending, length)
}
