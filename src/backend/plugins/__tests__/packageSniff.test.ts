import { mkdtemp, rm, writeFile, readdir } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  classifyIncomingDownload,
  finalizeArchive,
  sniffArchive
} from '../packageSniff'
import { UNVERIFIED_PACKAGE_SUFFIX } from '../externalFiles'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ghost-sniff-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('classificação do arquivo recebido', () => {
  it('aceita nome com extensão de pacote', () => {
    expect(
      classifyIncomingDownload(
        'Terraria.rar',
        'application/octet-stream',
        1.4e9
      )
    ).toEqual({ extension: 'rar' })
  })
  it('aceita nome sem extensão (ID da hospedagem) com tipo genérico ou de pacote', () => {
    // Caso do FilesYard: arquivo entregue como "4XDndthMTM".
    expect(
      classifyIncomingDownload('4XDndthMTM', 'application/octet-stream', 1.4e9)
    ).toEqual({ extension: 'bin' })
    expect(classifyIncomingDownload('download', '', 1.4e9)).toEqual({
      extension: 'bin'
    })
    expect(
      classifyIncomingDownload(
        '4XDndthMTM',
        'application/x-rar-compressed',
        1.4e9
      )
    ).toEqual({ extension: 'rar' })
    expect(classifyIncomingDownload('file', 'application/zip', 1.4e9)).toEqual({
      extension: 'zip'
    })
  })
  it('recusa instaladores, torrents, páginas e arquivos minúsculos', () => {
    expect(
      classifyIncomingDownload('setup.exe', 'application/octet-stream', 5e6)
    ).toEqual({ reason: 'extension-exe' })
    expect(
      classifyIncomingDownload('game.torrent', 'application/x-bittorrent', 5e4)
    ).toEqual({ reason: 'extension-torrent' })
    expect(
      classifyIncomingDownload('index', 'text/html; charset=utf-8', 5e4)
    ).toEqual({ reason: 'mime-text_html' })
    expect(classifyIncomingDownload('file', 'application/json', 5e6)).toEqual({
      reason: 'mime-application_json'
    })
    expect(
      classifyIncomingDownload('4XDndthMTM', 'application/octet-stream', 2048)
    ).toEqual({ reason: 'too-small' })
  })
  it('aceita o 1º volume de pacote dividido mesmo com MIME errado (FilesYard: Terraria.7z.001 como text/plain)', () => {
    expect(
      classifyIncomingDownload('Terraria.7z.001', 'text/plain', 1.37e9)
    ).toEqual({ extension: 'bin', split: true })
    expect(
      classifyIncomingDownload('Game.zip.001', 'application/octet-stream', 1e9)
    ).toEqual({ extension: 'bin', split: true })
    expect(
      classifyIncomingDownload(
        'Game.part1.rar',
        'application/octet-stream',
        1e9
      )
    ).toEqual({ extension: 'rar', split: true })
    expect(
      classifyIncomingDownload('Terraria.7z.002', 'text/plain', 1e8)
    ).toEqual({ reason: 'split-volume-not-first' })
    expect(
      classifyIncomingDownload(
        'Game.part2.rar',
        'application/octet-stream',
        1e9
      )
    ).toEqual({ reason: 'split-volume-not-first' })
    // Sem extensão e com text/plain: aceito e conferido pelos bytes.
    expect(classifyIncomingDownload('4XDndthMTM', 'text/plain', 1.4e9)).toEqual(
      { extension: 'bin' }
    )
  })

  it('ROMs mantêm NSP/XCI', () => {
    expect(
      classifyIncomingDownload(
        'Game.nsp',
        'application/octet-stream',
        5e9,
        true
      )
    ).toEqual({ extension: 'nsp' })
  })
})

describe('assinatura do pacote', () => {
  it('identifica ZIP, RAR, 7Z e TAR pelos bytes iniciais', () => {
    expect(sniffArchive(Buffer.from('PK\x03\x04rest', 'latin1'))).toBe('zip')
    expect(sniffArchive(Buffer.from('Rar!\x1a\x07\x01\x00', 'latin1'))).toBe(
      'rar'
    )
    expect(
      sniffArchive(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]))
    ).toBe('7z')
    const tar = Buffer.alloc(512)
    tar.write('ustar', 257, 'latin1')
    expect(sniffArchive(tar)).toBe('tar')
    expect(sniffArchive(Buffer.from('<!DOCTYPE html><html>'))).toBeUndefined()
  })

  it('renomeia o .bin para a extensão real, levando o marcador de CRC junto', async () => {
    const path = join(root, 'package-ranged.bin')
    await writeFile(path, Buffer.from('Rar!\x1a\x07\x01\x00 payload', 'latin1'))
    await writeFile(`${path}${UNVERIFIED_PACKAGE_SUFFIX}`, 'crc-check-required')
    const final = await finalizeArchive(path)
    expect(final).toBe(join(root, 'package-ranged.rar'))
    expect((await readdir(root)).sort()).toEqual([
      'package-ranged.rar',
      `package-ranged.rar${UNVERIFIED_PACKAGE_SUFFIX}`
    ])
  })

  it('recusa um .bin que é página de erro', async () => {
    const path = join(root, 'package.bin')
    await writeFile(path, '<!DOCTYPE html><title>File not found</title>')
    await expect(finalizeArchive(path)).rejects.toThrow(/não é um pacote/)
  })

  it('não toca em arquivos que já chegaram com extensão', async () => {
    expect(await finalizeArchive(join(root, 'package.zip'))).toBe(
      join(root, 'package.zip')
    )
  })
})
