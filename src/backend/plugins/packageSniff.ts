import { open, rename } from 'fs/promises'
import { existsSync } from 'fs'
import { UNVERIFIED_PACKAGE_SUFFIX } from './externalFiles'

type ArchiveKind = 'zip' | 'rar' | '7z' | 'tar'
const ARCHIVES = /\.(zip|rar|7z|tar)$/i
const ROMS =
  /\.(zip|rar|7z|tar|nsp|xci|nsz|xcz|nup|pkg|iso|cso|chd|3ds|cia|cci|nds|wua|wux|wud|wbfs|rvz|gcm|gcz|vpk|bin|cue|gba|gbc|gb|sfc|smc|nes|z64|n64|v64|md|gen|sms|gg|pce|gdi|cdi|xiso)$/i

/** Extensão de pacote pelo nome do arquivo (ROMs aceitam também NSP/XCI/NSZ/XCZ). */
function archiveExtensionFromName(
  name: string,
  rom = false
): string | undefined {
  return (rom ? ROMS : ARCHIVES).exec(name || '')?.[1]?.toLowerCase()
}

/** Tipo MIME de pacote → extensão. */
function archiveExtensionFromMime(mime: string): ArchiveKind | undefined {
  const value = (mime || '').toLowerCase()
  if (/zip/.test(value)) return 'zip'
  if (/rar/.test(value)) return 'rar'
  if (/7z/.test(value)) return '7z'
  if (/x-tar\b/.test(value)) return 'tar'
  return undefined
}

/**
 * MIME que com certeza não é pacote. Qualquer outro (inclusive `text/plain`,
 * que o FilesYard usa para `.7z.001`) é aceito e conferido pela assinatura.
 */
const NON_PACKAGE_MIME =
  /^(?:text\/html|application\/(?:json|xhtml\+xml|x-bittorrent|x-msdownload|x-msdos-program|vnd\.microsoft\.portable-executable|x-dosexec)|image\/|video\/|audio\/)/i

/** Volume dividido: `Jogo.7z.001`, `Jogo.zip.001`, `Jogo.part1.rar`, `Jogo.001`. */
function splitVolume(
  name: string
): { kind?: ArchiveKind; first: boolean } | undefined {
  const base = (name || '').split(/[\\/]/).pop() || ''
  const numbered = /(?:\.(7z|zip|rar|tar))?\.(\d{3})$/i.exec(base)
  if (numbered)
    return {
      kind: numbered[1]?.toLowerCase() as ArchiveKind | undefined,
      first: Number(numbered[2]) === 1
    }
  const part = /\.part(\d+)\.rar$/i.exec(base)
  if (part) return { kind: 'rar', first: Number(part[1]) === 1 }
  return undefined
}

/**
 * Decide se um download recebido pode ser o pacote do jogo.
 * - nome com extensão de pacote → aceito;
 * - 1º volume de pacote dividido (.7z.001, .part1.rar) → aceito e conferido
 *   pela assinatura; volumes seguintes sozinhos não servem;
 * - nome com extensão que não é pacote (.exe, .torrent, .html…) → recusado;
 * - sem extensão → aceito salvo MIME de página/executável/mídia; salvo como
 *   .bin e conferido pela assinatura ao terminar.
 */
export function classifyIncomingDownload(
  name: string,
  mime: string,
  totalBytes: number,
  rom = false
): { extension: string; split?: boolean } | { reason: string } {
  const volume = splitVolume(name)
  if (volume) {
    if (!volume.first) return { reason: 'split-volume-not-first' }
    // .part1.rar já é RAR válido; .7z.001/.zip.001 são conferidos pelos bytes.
    return {
      extension: /\.part1\.rar$/i.test(name) ? 'rar' : 'bin',
      split: true
    }
  }
  const named = archiveExtensionFromName(name, rom)
  if (named) return { extension: named }
  const base = (name || '').split(/[\\/]/).pop() || ''
  const other = /\.([a-z0-9]{1,8})$/i.exec(base)?.[1]?.toLowerCase()
  if (other && !/^\d+$/.test(other)) return { reason: `extension-${other}` }
  const byMime = archiveExtensionFromMime(mime)
  if (byMime) return { extension: byMime }
  const type = (mime || '').split(';')[0].trim()
  if (NON_PACKAGE_MIME.test(type))
    return {
      reason: `mime-${type.replace(/[^a-z0-9.+-]/gi, '_').slice(0, 40)}`
    }
  // Arquivos minúsculos sem nome nem tipo costumam ser páginas/propaganda.
  if (totalBytes > 0 && totalBytes < 1024 * 1024) return { reason: 'too-small' }
  return { extension: 'bin' }
}

/** Formato real pelos bytes iniciais (assinatura). */
export function sniffArchive(head: Buffer): ArchiveKind | undefined {
  if (
    head.length >= 4 &&
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    [0x03, 0x05, 0x07].includes(head[2])
  )
    return 'zip'
  if (head.subarray(0, 6).equals(Buffer.from('Rar!\x1a\x07', 'latin1')))
    return 'rar'
  if (
    head
      .subarray(0, 6)
      .equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))
  )
    return '7z'
  if (
    head.length >= 262 &&
    head.subarray(257, 262).toString('latin1') === 'ustar'
  )
    return 'tar'
  return undefined
}

/**
 * Pacote recebido sem extensão (salvo como .bin): identifica o formato pela
 * assinatura e renomeia para .zip/.rar/.7z/.tar; recusa se não for pacote.
 */
export async function finalizeArchive(path: string): Promise<string> {
  const current = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  // Extensão declarada pela hospedagem: o extrator já valida o formato.
  if (current !== 'bin') return path
  const file = await open(path, 'r')
  let head: Buffer
  try {
    head = Buffer.alloc(512)
    const { bytesRead } = await file.read(head, 0, 512, 0)
    head = head.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
  const kind = sniffArchive(head)
  if (!kind) {
    throw new Error(
      'O arquivo recebido não é um pacote ZIP, RAR, 7Z ou TAR (a hospedagem pode ter entregue uma página de erro). Use Retomar e escolha outro espelho.'
    )
  }
  const target = path.replace(/\.[a-z0-9]+$/i, `.${kind}`)
  await rename(path, target)
  if (existsSync(`${path}${UNVERIFIED_PACKAGE_SUFFIX}`))
    await rename(
      `${path}${UNVERIFIED_PACKAGE_SUFFIX}`,
      `${target}${UNVERIFIED_PACKAGE_SUFFIX}`
    ).catch(() => undefined)
  return target
}
