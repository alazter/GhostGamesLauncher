/**
 * Leitor nativo de conteúdo de Switch (NCA), sem ferramenta externa.
 *
 * Abre os .nca direto de dentro do .nsp/.xci, só para leitura, com as chaves do prod.keys do usuário e as title
 * keys dos tickets. Entende o formato atual da Nintendo, incluindo atualizações (patch/BKTR: tabela indireta
 * sobre o jogo base, criptografia AES-CTR-EX), compressão (LZ4) e as camadas de hash. Os formatos seguem a
 * implementação aberta do sistema de arquivos do Switch no Atmosphère (fssystem).
 */
import { createCipheriv, createDecipheriv, createHash } from 'crypto'
import { open, type FileHandle } from 'fs/promises'

// ---------------------------------------------------------------------------------------------------------
// Armazenamentos em camadas: cada um lê de outro e entrega bytes já decifrados/remontados.
// ---------------------------------------------------------------------------------------------------------

export interface Storage {
  size: number
  read(offset: number, length: number): Promise<Buffer>
}

/** Arquivo aberto só para leitura. Fechado por quem criou (`close`). */
export class FileStorage implements Storage {
  private constructor(
    private handle: FileHandle,
    public size: number
  ) {}

  static async open(path: string) {
    const handle = await open(path, 'r')
    const { size } = await handle.stat()
    return new FileStorage(handle, size)
  }

  async read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    const buffer = Buffer.alloc(Math.max(0, end - offset))
    let done = 0
    while (done < buffer.length) {
      const { bytesRead } = await this.handle.read(
        buffer,
        done,
        buffer.length - done,
        offset + done
      )
      if (!bytesRead) break
      done += bytesRead
    }
    return done === buffer.length ? buffer : buffer.subarray(0, done)
  }

  close() {
    return this.handle.close()
  }
}

export class SubStorage implements Storage {
  constructor(
    private base: Storage,
    private start: number,
    public size: number
  ) {
    if (start < 0 || size < 0 || start + size > base.size)
      throw new NcaError('Região fora do arquivo (conteúdo corrompido).')
  }

  read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    if (end <= offset) return Promise.resolve(Buffer.alloc(0))
    return this.base.read(this.start + offset, end - offset)
  }
}

export class NcaError extends Error {}

/** IV do AES-CTR do Switch: 8 bytes "de cima" (geração e valor seguro) e o bloco de 16 bytes em big-endian. */
function ctrIv(upper: Buffer, absoluteOffset: number) {
  const iv = Buffer.alloc(16)
  upper.copy(iv, 0, 0, 8)
  iv.writeBigUInt64BE(BigInt(Math.floor(absoluteOffset / 16)), 8)
  return iv
}

function aesCtr(key: Buffer, iv: Buffer, data: Buffer) {
  const decipher = createDecipheriv('aes-128-ctr', key, iv)
  return Buffer.concat([decipher.update(data), decipher.final()])
}

/** Lê `base` decifrando com AES-CTR; `counterOffset` é a posição de `base` dentro do .nca. */
class CtrStorage implements Storage {
  size: number
  constructor(
    private base: Storage,
    private key: Buffer,
    private upper: Buffer,
    private counterOffset: number
  ) {
    this.size = base.size
  }

  async read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    if (end <= offset) return Buffer.alloc(0)
    const start = offset - (offset % 16)
    const data = await this.base.read(start, end - start)
    const plain = aesCtr(
      this.key,
      ctrIv(this.upper, this.counterOffset + start),
      data
    )
    return plain.subarray(offset - start, end - start)
  }
}

/** Entrada de uma "bucket tree" (tabela ordenada por posição virtual). */
interface Located {
  offset: number
}

function locate<T extends Located>(entries: T[], offset: number) {
  let low = 0
  let high = entries.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (entries[middle].offset <= offset) low = middle
    else high = middle - 1
  }
  return low
}

const NODE_SIZE = 0x4000

/** Lê as entradas de uma bucket tree (cabeçalho "BKTR" + nós + conjuntos de entradas). */
function bucketEntries<T>(
  header: Buffer,
  table: Buffer,
  entrySize: number,
  parse: (entry: Buffer) => T
): { entries: T[]; end: number } {
  if (header.toString('latin1', 0, 4) !== 'BKTR')
    throw new NcaError('Tabela da atualização inválida (BKTR).')
  const count = header.readInt32LE(8)
  if (count <= 0) return { entries: [], end: 0 }
  const perNode = Math.floor((NODE_SIZE - 0x10) / entrySize)
  const offsetsPerNode = Math.floor((NODE_SIZE - 0x10) / 8)
  const sets = Math.ceil(count / perNode)
  let l2 = 0
  if (sets > offsetsPerNode) {
    const nodes = Math.ceil(sets / offsetsPerNode)
    l2 = Math.ceil((sets - (offsetsPerNode - (nodes - 1))) / offsetsPerNode)
  }
  const nodeBytes = (1 + l2) * NODE_SIZE
  const entries: T[] = []
  let end = 0
  for (let set = 0; set < sets; set++) {
    const at = nodeBytes + set * NODE_SIZE
    if (at + 0x10 > table.length)
      throw new NcaError('Tabela da atualização incompleta.')
    const inSet = table.readInt32LE(at + 4)
    end = Number(table.readBigInt64LE(at + 8))
    for (let index = 0; index < inSet; index++) {
      const start = at + 0x10 + index * entrySize
      entries.push(parse(table.subarray(start, start + entrySize)))
    }
  }
  if (entries.length !== count)
    throw new NcaError('Tabela da atualização com contagem errada.')
  return { entries, end }
}

interface CtrExEntry extends Located {
  encrypted: boolean
  generation: number
}

/** AES-CTR com a geração trocando por trecho (dados novos da atualização). */
class CtrExStorage implements Storage {
  constructor(
    private base: Storage,
    private entries: CtrExEntry[],
    public size: number,
    private key: Buffer,
    private secureValue: number,
    private counterOffset: number
  ) {}

  async read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    const parts: Buffer[] = []
    let position = offset
    while (position < end) {
      const index = locate(this.entries, position)
      const entry = this.entries[index]
      const entryEnd = this.entries[index + 1]?.offset ?? this.size
      const pieceEnd = Math.min(end, entryEnd)
      if (!entry.encrypted) {
        parts.push(await this.base.read(position, pieceEnd - position))
      } else {
        const start = position - (position % 16)
        const data = await this.base.read(start, pieceEnd - start)
        const upper = Buffer.alloc(8)
        upper.writeUInt32BE(this.secureValue >>> 0, 0)
        upper.writeUInt32BE(entry.generation >>> 0, 4)
        parts.push(
          aesCtr(
            this.key,
            ctrIv(upper, this.counterOffset + start),
            data
          ).subarray(position - start)
        )
      }
      position = pieceEnd
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts)
  }
}

interface IndirectEntry extends Located {
  physical: number
  storage: number
}

/** Remonta a seção atualizada: cada trecho vem do jogo base (0) ou dos dados da atualização (1). */
class IndirectStorage implements Storage {
  constructor(
    private entries: IndirectEntry[],
    public size: number,
    private storages: Storage[]
  ) {}

  async read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    const parts: Buffer[] = []
    let position = offset
    while (position < end) {
      const index = locate(this.entries, position)
      const entry = this.entries[index]
      const entryEnd = this.entries[index + 1]?.offset ?? this.size
      const pieceEnd = Math.min(end, entryEnd)
      const source = this.storages[entry.storage]
      if (!source)
        throw new NcaError(
          'A atualização aponta para um armazenamento que não existe.'
        )
      const piece = await source.read(
        entry.physical + (position - entry.offset),
        pieceEnd - position
      )
      if (piece.length !== pieceEnd - position)
        throw new NcaError(
          'A atualização aponta para fora do jogo base. Confira se o jogo base é o certo.'
        )
      parts.push(piece)
      position = pieceEnd
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts)
  }
}

/** Descompressão de um bloco LZ4 (formato "block", sem cabeçalho de quadro). */
export function lz4Block(input: Buffer, outputSize: number) {
  const output = Buffer.alloc(outputSize)
  let source = 0
  let target = 0
  while (source < input.length) {
    const token = input[source++]
    let literals = token >> 4
    if (literals === 15) {
      let byte = 255
      while (byte === 255 && source < input.length) {
        byte = input[source++]
        literals += byte
      }
    }
    if (target + literals > outputSize || source + literals > input.length)
      throw new NcaError('Bloco comprimido corrompido (LZ4).')
    input.copy(output, target, source, source + literals)
    source += literals
    target += literals
    if (source >= input.length) break
    const distance = input[source] | (input[source + 1] << 8)
    source += 2
    if (!distance || distance > target)
      throw new NcaError('Bloco comprimido corrompido (LZ4).')
    let match = (token & 15) + 4
    if ((token & 15) === 15) {
      let byte = 255
      while (byte === 255 && source < input.length) {
        byte = input[source++]
        match += byte
      }
    }
    if (target + match > outputSize)
      throw new NcaError('Bloco comprimido corrompido (LZ4).')
    let from = target - distance
    // Cópia byte a byte quando a origem encosta no destino (repetição).
    if (distance >= match) {
      output.copy(output, target, from, from + match)
      target += match
    } else {
      for (let index = 0; index < match; index++)
        output[target++] = output[from++]
    }
  }
  if (target !== outputSize)
    throw new NcaError('Bloco comprimido com tamanho inesperado (LZ4).')
  return output
}

interface CompressedEntry extends Located {
  physical: number
  type: number
  physicalSize: number
}

class CompressedStorage implements Storage {
  private cache?: { offset: number; data: Buffer }

  constructor(
    private entries: CompressedEntry[],
    public size: number,
    private data: Storage
  ) {}

  async read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    const parts: Buffer[] = []
    let position = offset
    while (position < end) {
      const index = locate(this.entries, position)
      const entry = this.entries[index]
      const entryEnd = this.entries[index + 1]?.offset ?? this.size
      const pieceEnd = Math.min(end, entryEnd)
      const inside = position - entry.offset
      if (entry.type === 0) {
        parts.push(
          await this.data.read(entry.physical + inside, pieceEnd - position)
        )
      } else if (entry.type === 1) {
        parts.push(Buffer.alloc(pieceEnd - position))
      } else if (entry.type === 3) {
        if (this.cache?.offset !== entry.offset) {
          const packed = await this.data.read(
            entry.physical,
            entry.physicalSize
          )
          this.cache = {
            offset: entry.offset,
            data: lz4Block(packed, entryEnd - entry.offset)
          }
        }
        parts.push(
          this.cache.data.subarray(inside, inside + (pieceEnd - position))
        )
      } else {
        throw new NcaError(
          `Tipo de compressão desconhecido (${entry.type}) no conteúdo do jogo.`
        )
      }
      position = pieceEnd
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts)
  }
}

/**
 * Confere cada bloco lido contra a tabela de SHA-256 da camada de hash da seção: garante que a remontagem
 * (jogo base + atualização) saiu idêntica ao que a Nintendo publicou.
 */
class VerifiedStorage implements Storage {
  private checked: Uint8Array

  constructor(
    private data: Storage,
    private hashes: Buffer,
    private blockSize: number
  ) {
    this.checked = new Uint8Array(Math.ceil(data.size / blockSize))
    if (hashes.length < this.checked.length * 32)
      throw new NcaError('Tabela de hashes da seção incompleta.')
  }

  get size() {
    return this.data.size
  }

  async read(offset: number, length: number) {
    const end = Math.min(this.size, offset + length)
    if (end <= offset) return Buffer.alloc(0)
    const first = Math.floor(offset / this.blockSize)
    const last = Math.ceil(end / this.blockSize)
    let pending = false
    for (let block = first; block < last; block++)
      if (!this.checked[block]) pending = true
    if (!pending) return this.data.read(offset, end - offset)
    const start = first * this.blockSize
    const data = await this.data.read(
      start,
      Math.min(this.size, last * this.blockSize) - start
    )
    for (let block = first; block < last; block++) {
      if (this.checked[block]) continue
      const at = (block - first) * this.blockSize
      const piece = data.subarray(at, at + this.blockSize)
      const expected = this.hashes.subarray(block * 32, block * 32 + 32)
      // O último bloco, quando incompleto, é conferido como está (SHA-256 em camadas) ou completado com zeros
      // (IVFC); algumas camadas ainda marcam o bit mais alto do último byte do hash.
      const variants =
        piece.length < this.blockSize
          ? [
              piece,
              Buffer.concat([
                piece,
                Buffer.alloc(this.blockSize - piece.length)
              ])
            ]
          : [piece]
      const matches = variants.some((variant) => {
        const hash = createHash('sha256').update(variant).digest()
        if (hash.equals(expected)) return true
        hash[31] |= 0x80
        return hash.equals(expected)
      })
      if (!matches)
        throw new NcaError(
          `O conteúdo do jogo não confere com os hashes da Nintendo (bloco ${block}). O jogo base e a atualização podem não combinar ou estar corrompidos.`
        )
      this.checked[block] = 1
    }
    return data.subarray(offset - start, end - start)
  }
}

// ---------------------------------------------------------------------------------------------------------
// Chaves
// ---------------------------------------------------------------------------------------------------------

export interface SwitchKeys {
  header: Buffer
  keyArea: Map<number, Buffer>
  titlekek: Map<number, Buffer>
}

export function parseProdKeys(text: string): SwitchKeys {
  const values = new Map<string, Buffer>()
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-z0-9_]+)\s*=\s*([0-9a-f]+)\s*$/i.exec(line)
    if (match && match[2].length % 2 === 0)
      values.set(match[1].toLowerCase(), Buffer.from(match[2], 'hex'))
  }
  const header = values.get('header_key')
  if (!header || header.length !== 32)
    throw new NcaError('O prod.keys não tem a header_key.')
  const generations = (prefix: string) => {
    const map = new Map<number, Buffer>()
    for (const [name, value] of values) {
      if (!name.startsWith(prefix) || value.length !== 16) continue
      const generation = parseInt(name.slice(prefix.length), 16)
      if (!Number.isNaN(generation)) map.set(generation, value)
    }
    return map
  }
  return {
    header,
    keyArea: generations('key_area_key_application_'),
    titlekek: generations('titlekek_')
  }
}

function aesEcb(key: Buffer, data: Buffer, encrypt: boolean) {
  const cipher = encrypt
    ? createCipheriv('aes-128-ecb', key, null)
    : createDecipheriv('aes-128-ecb', key, null)
  cipher.setAutoPadding(false)
  return Buffer.concat([cipher.update(data), cipher.final()])
}

/**
 * AES-XTS do Switch, feito à mão: o Electron (BoringSSL) não tem o modo XTS do OpenSSL. O tweak leva o setor em
 * big-endian (o padrão usa little-endian), com setores de 0x200 bytes.
 */
function xts(key: Buffer, data: Buffer, firstSector: number, encrypt: boolean) {
  const dataKey = key.subarray(0, 16)
  const tweakKey = key.subarray(16, 32)
  const output = Buffer.alloc(data.length)
  for (let at = 0; at < data.length; at += 0x200) {
    const sector = data.subarray(at, Math.min(data.length, at + 0x200))
    const tweak = Buffer.alloc(16)
    tweak.writeBigUInt64BE(BigInt(firstSector + at / 0x200), 8)
    let value = aesEcb(tweakKey, tweak, true)
    const masks = Buffer.alloc(sector.length)
    for (let block = 0; block < sector.length; block += 16) {
      value.copy(masks, block)
      // Multiplica o tweak por x no GF(2^128), em little-endian.
      const next = Buffer.alloc(16)
      const carry = value[15] >> 7
      for (let index = 15; index > 0; index--)
        next[index] = ((value[index] << 1) | (value[index - 1] >> 7)) & 0xff
      next[0] = ((value[0] << 1) & 0xff) ^ (carry ? 0x87 : 0)
      value = next
    }
    const mixed = Buffer.alloc(sector.length)
    for (let index = 0; index < sector.length; index++)
      mixed[index] = sector[index] ^ masks[index]
    const done = aesEcb(dataKey, mixed, encrypt)
    for (let index = 0; index < sector.length; index++)
      output[at + index] = done[index] ^ masks[index]
  }
  return output
}

const xtsDecrypt = (key: Buffer, data: Buffer, firstSector: number) =>
  xts(key, data, firstSector, false)

// Mantido para testes: cifra um cabeçalho como o console faz.
export const xtsEncryptForTest = (
  key: Buffer,
  data: Buffer,
  firstSector: number
) => xts(key, data, firstSector, true)

// ---------------------------------------------------------------------------------------------------------
// NCA
// ---------------------------------------------------------------------------------------------------------

export interface FsSection {
  index: number
  /** Posição da seção dentro do .nca. */
  start: number
  end: number
  header: Buffer
  /** 0 RomFS, 1 PartitionFS. */
  fsType: number
  hashType: number
  encryption: number
  metaHashType: number
}

export interface Nca {
  storage: Storage
  contentType: number
  titleId: string
  rightsId: string
  keyGeneration: number
  sections: FsSection[]
  ctrKey?: Buffer
}

const zeroRights = '0'.repeat(32)

/**
 * Abre um .nca. `titleKeys`: rights ID → title key ainda cifrada (do ticket). Lança NcaError com mensagem em PT
 * quando falta chave.
 */
export async function openNca(
  storage: Storage,
  keys: SwitchKeys,
  titleKeys: Map<string, Buffer>,
  label: string
): Promise<Nca> {
  const raw = await storage.read(0, 0xc00)
  if (raw.length < 0xc00) throw new NcaError(`${label} está incompleto.`)
  const header = xtsDecrypt(keys.header, raw, 0)
  const magic = header.toString('latin1', 0x200, 0x204)
  if (magic !== 'NCA3')
    throw new NcaError(
      magic.startsWith('NCA')
        ? `${label} usa um formato antigo (${magic}) que o Ghost ainda não lê.`
        : `O prod.keys não abre ${label} (header_key diferente). Faça um novo dump das chaves do seu console.`
    )
  const contentType = header[0x205]
  const generation = Math.max(header[0x206], header[0x220])
  const keyGeneration = generation > 0 ? generation - 1 : 0
  const keyIndex = header[0x207]
  const titleId = header.readBigUInt64LE(0x210).toString(16).padStart(16, '0')
  const rightsId = header.toString('hex', 0x230, 0x240)

  let ctrKey: Buffer | undefined
  if (rightsId !== zeroRights) {
    const encrypted = titleKeys.get(rightsId)
    if (!encrypted)
      throw new NcaError(
        `Falta a title key de ${label}. O pacote precisa trazer o ticket (.tik) do jogo.`
      )
    const kek = keys.titlekek.get(keyGeneration)
    if (!kek)
      throw new NcaError(
        `O prod.keys não tem a titlekek_${keyGeneration.toString(16).padStart(2, '0')}, necessária para ${label}. Faça um novo dump das chaves com uma firmware mais nova.`
      )
    ctrKey = aesEcb(kek, encrypted, false)
  } else {
    if (keyIndex !== 0)
      throw new NcaError(
        `${label} usa uma chave de sistema que o Ghost não usa.`
      )
    const kak = keys.keyArea.get(keyGeneration)
    if (!kak)
      throw new NcaError(
        `O prod.keys não tem a key_area_key_application_${keyGeneration.toString(16).padStart(2, '0')}, necessária para ${label}. Faça um novo dump das chaves com uma firmware mais nova.`
      )
    ctrKey = aesEcb(kak, header.subarray(0x300 + 0x20, 0x300 + 0x30), false)
  }

  const sections: FsSection[] = []
  for (let index = 0; index < 4; index++) {
    const startSector = header.readUInt32LE(0x240 + index * 0x10)
    const endSector = header.readUInt32LE(0x244 + index * 0x10)
    if (!endSector) continue
    const fsHeader = header.subarray(
      0x400 + index * 0x200,
      0x600 + index * 0x200
    )
    sections.push({
      index,
      start: startSector * 0x200,
      end: endSector * 0x200,
      header: fsHeader,
      fsType: fsHeader[2],
      hashType: fsHeader[3],
      encryption: fsHeader[4],
      metaHashType: fsHeader[5]
    })
  }
  return {
    storage,
    contentType,
    titleId,
    rightsId,
    keyGeneration,
    sections,
    ctrKey
  }
}

const upperIv = (section: FsSection) => {
  // NcaAesCtrUpperIv (u64 little-endian em 0x140) vira os 8 primeiros bytes do IV em big-endian.
  const upper = Buffer.alloc(8)
  upper.writeBigUInt64BE(section.header.readBigUInt64LE(0x140))
  return upper
}

const secureValueOf = (section: FsSection) => section.header.readUInt32LE(0x144)

function hasBucket(header: Buffer, at: number) {
  return (
    Number(header.readBigInt64LE(at + 8)) > 0 &&
    header.toString('latin1', at + 0x10, at + 0x14) === 'BKTR' &&
    header.readInt32LE(at + 0x18) > 0
  )
}

function rawSection(nca: Nca, section: FsSection): Storage {
  if (hasBucket(section.header, 0x148))
    throw new NcaError('Conteúdo "esparso" de Switch ainda não suportado.')
  return new SubStorage(nca.storage, section.start, section.end - section.start)
}

/** Seção decifrada, sem camadas de atualização nem de hash (o "original" que uma atualização referencia). */
function decryptedSection(nca: Nca, section: FsSection): Storage {
  const raw = rawSection(nca, section)
  switch (section.encryption) {
    case 1:
      return raw
    case 3:
    case 5:
      if (!nca.ctrKey) throw new NcaError('Chave da seção ausente.')
      return new CtrStorage(raw, nca.ctrKey, upperIv(section), section.start)
    default:
      throw new NcaError(
        `Criptografia de seção não suportada (${section.encryption}).`
      )
  }
}

/**
 * Região de dados (o PFS0 ou o RomFS) dentro da seção, descontadas as camadas de hash, e a camada logo acima,
 * com os SHA-256 de cada bloco dela.
 */
function hashTarget(section: FsSection) {
  const header = section.header
  switch (section.hashType) {
    case 2: {
      const layers = header.readInt32LE(0x2c)
      const at = 0x30 + (layers - 1) * 0x10
      return {
        offset: Number(header.readBigInt64LE(at)),
        size: Number(header.readBigInt64LE(at + 8)),
        hashes:
          layers >= 2
            ? {
                offset: Number(header.readBigInt64LE(at - 0x10)),
                size: Number(header.readBigInt64LE(at - 8)),
                blockSize: header.readInt32LE(0x28)
              }
            : undefined
      }
    }
    case 3: {
      const layers = header.readUInt32LE(0x14)
      const at = 0x18 + (layers - 2) * 0x18
      return {
        offset: Number(header.readBigInt64LE(at)),
        size: Number(header.readBigInt64LE(at + 8)),
        hashes:
          layers >= 3
            ? {
                offset: Number(header.readBigInt64LE(at - 0x18)),
                size: Number(header.readBigInt64LE(at - 0x10)),
                blockSize: 2 ** header.readInt32LE(at + 0x10)
              }
            : undefined
      }
    }
    case 5:
    case 6:
      throw new NcaError(
        'Esta seção usa hashes SHA-3, formato que o Ghost ainda não lê.'
      )
    default:
      throw new NcaError(
        `Tipo de hash de seção desconhecido (${section.hashType}).`
      )
  }
}

/**
 * Abre o conteúdo de uma seção (PFS0 ou RomFS), aplicando a atualização quando `original` (a mesma seção no
 * jogo base) é passada.
 */
export async function openSection(
  nca: Nca,
  section: FsSection,
  original?: { nca: Nca; section: FsSection },
  options: { verify?: boolean } = {}
): Promise<Storage> {
  const header = section.header
  const indirectOffset = Number(header.readBigInt64LE(0x100))
  const indirectSize = Number(header.readBigInt64LE(0x108))
  const ctrExOffset = Number(header.readBigInt64LE(0x120))
  const ctrExSize = Number(header.readBigInt64LE(0x128))
  const hasIndirect =
    indirectSize > 0 && header.toString('latin1', 0x110, 0x114) === 'BKTR'
  const hasCtrEx =
    ctrExSize > 0 && header.toString('latin1', 0x130, 0x134) === 'BKTR'

  let storage: Storage
  if (hasCtrEx) {
    if (!nca.ctrKey) throw new NcaError('Chave da seção ausente.')
    const raw = rawSection(nca, section)
    const plain = new CtrStorage(
      raw,
      nca.ctrKey,
      upperIv(section),
      section.start
    )
    const table = await plain.read(ctrExOffset, ctrExSize)
    const { entries } = bucketEntries(
      header.subarray(0x130, 0x140),
      table,
      0x10,
      (entry) => ({
        offset: Number(entry.readBigInt64LE(0)),
        encrypted: entry[8] === 0,
        generation: entry.readInt32LE(12)
      })
    )
    storage = new CtrExStorage(
      new SubStorage(raw, 0, ctrExOffset),
      entries,
      ctrExOffset,
      nca.ctrKey,
      secureValueOf(section),
      section.start
    )
  } else {
    storage = decryptedSection(nca, section)
  }

  if (hasIndirect) {
    if (!original)
      throw new NcaError(
        'Esta é uma atualização: para ler o conteúdo é preciso o jogo base junto.'
      )
    // Com a camada de hash dos metadados (patches novos), as tabelas são lidas com o AES-CTR simples;
    // sem ela, saem do armazenamento CTR-EX.
    let table: Buffer
    if (section.metaHashType === 1 || !hasCtrEx) {
      if (!nca.ctrKey && section.encryption !== 1)
        throw new NcaError('Chave da seção ausente.')
      const plain =
        section.encryption === 1
          ? rawSection(nca, section)
          : new CtrStorage(
              rawSection(nca, section),
              nca.ctrKey!,
              upperIv(section),
              section.start
            )
      table = await plain.read(indirectOffset, indirectSize)
    } else {
      table = await storage.read(indirectOffset, indirectSize)
    }
    const { entries, end } = bucketEntries(
      header.subarray(0x110, 0x120),
      table,
      0x14,
      (entry) => ({
        offset: Number(entry.readBigInt64LE(0)),
        physical: Number(entry.readBigInt64LE(8)),
        storage: entry.readInt32LE(16)
      })
    )
    storage = new IndirectStorage(entries, end, [
      decryptedSection(original.nca, original.section),
      new SubStorage(storage, 0, indirectOffset)
    ])
  }

  const target = hashTarget(section)
  const hashed = storage
  storage = new SubStorage(hashed, target.offset, target.size)
  if (options.verify && target.hashes) {
    const { blockSize } = target.hashes
    if (
      blockSize < 0x200 ||
      blockSize > 0x1000000 ||
      blockSize & (blockSize - 1)
    )
      throw new NcaError('Tamanho de bloco de hash inválido na seção.')
    storage = new VerifiedStorage(
      storage,
      await hashed.read(target.hashes.offset, target.hashes.size),
      blockSize
    )
  }

  if (hasBucket(header, 0x178)) {
    const tableOffset = Number(header.readBigInt64LE(0x178))
    const tableSize = Number(header.readBigInt64LE(0x180))
    const table = await storage.read(tableOffset, tableSize)
    const { entries, end } = bucketEntries(
      header.subarray(0x188, 0x198),
      table,
      0x18,
      (entry) => ({
        offset: Number(entry.readBigInt64LE(0)),
        physical: Number(entry.readBigInt64LE(8)),
        type: entry[0x10],
        physicalSize: entry.readInt32LE(0x14)
      })
    )
    storage = new CompressedStorage(
      entries,
      end,
      new SubStorage(storage, 0, tableOffset)
    )
  }
  return storage
}

// ---------------------------------------------------------------------------------------------------------
// Sistemas de arquivos: PFS0 (exefs, metadados) e RomFS
// ---------------------------------------------------------------------------------------------------------

export interface FsFile {
  path: string
  offset: number
  size: number
}

export async function pfs0Files(storage: Storage): Promise<FsFile[]> {
  const head = await storage.read(0, 0x10)
  if (head.toString('latin1', 0, 4) !== 'PFS0')
    throw new NcaError(
      'Seção PFS0 inválida (chave errada ou conteúdo corrompido).'
    )
  const count = head.readUInt32LE(4)
  const stringsSize = head.readUInt32LE(8)
  if (count > 4096) throw new NcaError('Seção PFS0 corrompida.')
  const table = await storage.read(0x10, count * 0x18 + stringsSize)
  const strings = table.subarray(count * 0x18)
  const dataStart = 0x10 + count * 0x18 + stringsSize
  const files: FsFile[] = []
  for (let index = 0; index < count; index++) {
    const entry = table.subarray(index * 0x18)
    const nameOffset = entry.readUInt32LE(16)
    const end = strings.indexOf(0, nameOffset)
    files.push({
      path: strings.toString('utf8', nameOffset, end < 0 ? undefined : end),
      offset: dataStart + Number(entry.readBigUInt64LE(0)),
      size: Number(entry.readBigUInt64LE(8))
    })
  }
  return files
}

const NONE = 0xffffffff

export async function romfsFiles(storage: Storage): Promise<FsFile[]> {
  const head = await storage.read(0, 0x50)
  if (head.length < 0x50 || Number(head.readBigUInt64LE(0)) !== 0x50)
    throw new NcaError(
      'RomFS inválido (chave errada, jogo base diferente ou conteúdo corrompido).'
    )
  const field = (index: number) => Number(head.readBigUInt64LE(index * 8))
  const dirMeta = await storage.read(field(3), field(4))
  const fileMeta = await storage.read(field(7), field(8))
  const dataOffset = field(9)
  const files: FsFile[] = []
  const nameOf = (table: Buffer, at: number, nameAt: number) =>
    table.toString(
      'utf8',
      at + nameAt,
      at + nameAt + table.readUInt32LE(at + nameAt - 4)
    )

  const walk = (dirOffset: number, prefix: string, depth: number) => {
    if (depth > 64) throw new NcaError('RomFS com pastas demais (corrompido).')
    let file = dirMeta.readUInt32LE(dirOffset + 12)
    let guard = 0
    while (file !== NONE) {
      if (++guard > 1_000_000) throw new NcaError('RomFS corrompido.')
      const name = nameOf(fileMeta, file, 0x20)
      files.push({
        path: prefix + name,
        offset: dataOffset + Number(fileMeta.readBigUInt64LE(file + 8)),
        size: Number(fileMeta.readBigUInt64LE(file + 16))
      })
      file = fileMeta.readUInt32LE(file + 4)
    }
    let child = dirMeta.readUInt32LE(dirOffset + 8)
    while (child !== NONE) {
      const name = nameOf(dirMeta, child, 0x18)
      walk(child, `${prefix}${name}/`, depth + 1)
      child = dirMeta.readUInt32LE(child + 4)
    }
  }
  walk(0, '', 0)
  return files
}
