import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import * as zlib from 'zlib'
import type { RecompEntry } from 'common/types/recomp'
import {
  canReadWua,
  describeWuaTitle,
  extractWuaFolder,
  readWuaTitles,
  wuaFolderMislabeled
} from '../wiiuArchive'
import { applyWuaCheck } from '../roms'

const compress = (
  zlib as unknown as { zstdCompressSync?: (b: Buffer) => Buffer }
).zstdCompressSync

/** .wua mínimo (ZArchive): uma pasta de título com os arquivos dados, em blocos de 64 KiB comprimidos com zstd. */
function buildWua(folder: string, files: Record<string, Buffer>): Buffer {
  const BLOCK = 64 * 1024
  const names: Buffer[] = []
  let namesSize = 0
  const nameOffset = (name: string) => {
    const at = namesSize
    const bytes = Buffer.from(name, 'utf8')
    const piece = Buffer.concat([Buffer.from([bytes.length]), bytes])
    names.push(piece)
    namesSize += piece.length
    return at
  }
  // Árvore: raiz → pasta do título → code, meta → arquivos.
  const raw: Buffer[] = []
  let rawSize = 0
  const placed: Record<string, { offset: number; size: number }> = {}
  for (const [path, data] of Object.entries(files)) {
    placed[path] = { offset: rawSize, size: data.length }
    raw.push(data)
    rawSize += data.length
  }
  let data = Buffer.concat(raw)
  const pad = (BLOCK - (data.length % BLOCK)) % BLOCK
  data = Buffer.concat([data, Buffer.alloc(pad)])
  const blocks: Buffer[] = []
  const sizes: number[] = []
  for (let i = 0; i < data.length; i += BLOCK) {
    const packed = compress!(data.subarray(i, i + BLOCK))
    const stored = packed.length >= BLOCK ? data.subarray(i, i + BLOCK) : packed
    blocks.push(stored)
    sizes.push(stored.length)
  }
  const records: Buffer[] = []
  let base = 0
  for (let r = 0; r < sizes.length; r += 16) {
    const rec = Buffer.alloc(40)
    rec.writeBigUInt64BE(BigInt(base), 0)
    for (let i = 0; i < 16; i++) {
      const size = sizes[r + i] ?? 1
      rec.writeUInt16BE(size - 1, 8 + i * 2)
      if (r + i < sizes.length) base += size
    }
    records.push(rec)
  }
  const dirs: Record<string, string[]> = {}
  for (const path of Object.keys(files)) {
    const [dir, file] = path.split('/')
    ;(dirs[dir] ||= []).push(file)
  }
  const dirNames = Object.keys(dirs)
  const entries: Buffer[] = []
  const entry = (a: number, b: number, c: number, d: number) => {
    const e = Buffer.alloc(16)
    e.writeUInt32BE(a >>> 0, 0)
    e.writeUInt32BE(b, 4)
    e.writeUInt32BE(c, 8)
    e.writeUInt32BE(d, 12)
    entries.push(e)
  }
  entry(0x7fffffff, 1, 1, 0) // raiz
  entry(nameOffset(folder), 2, dirNames.length, 0) // pasta do título
  let next = 2 + dirNames.length
  const fileStart: number[] = []
  for (const dir of dirNames) {
    fileStart.push(next)
    next += dirs[dir].length
  }
  dirNames.forEach((dir, i) => entry(nameOffset(dir), fileStart[i], dirs[dir].length, 0))
  for (const dir of dirNames)
    for (const file of dirs[dir]) {
      const { offset, size } = placed[`${dir}/${file}`]
      entry((nameOffset(file) | 0x80000000) >>> 0, offset, size, 0)
    }
  const sections = [
    Buffer.concat(blocks),
    Buffer.concat(records),
    Buffer.concat(names),
    Buffer.concat(entries)
  ]
  const footer = Buffer.alloc(144)
  let at = 0
  sections.forEach((section, i) => {
    footer.writeBigUInt64BE(BigInt(at), i * 16)
    footer.writeBigUInt64BE(BigInt(section.length), i * 16 + 8)
    at += section.length
  })
  for (let i = 4; i < 6; i++) footer.writeBigUInt64BE(BigInt(at), i * 16)
  footer.writeBigUInt64BE(BigInt(at + 144), 128)
  footer.writeUInt32BE(0x61bf3a01, 136)
  footer.writeUInt32BE(0x169f52d6, 140)
  return Buffer.concat([...sections, footer])
}

const meta = (id: string, version: number) =>
  Buffer.from(
    `<?xml version="1.0" encoding="utf-8"?>\n<menu type="complex" access="777">\n  <product_code type="string" length="32">WUP-P-ARPE</product_code>\n  <title_version type="unsignedInt" length="4">${version}</title_version>\n  <title_id type="hexBinary" length="8">${id}</title_id>\n</menu>\n`
  )

const describeIf = canReadWua() && compress ? describe : describe.skip

describeIf('wua (arquivo do Cemu)', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ghost-wua-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const big = Buffer.alloc(200 * 1024)
  for (let i = 0; i < big.length; i++) big[i] = (i * 31) & 0xff

  it('lê o título real do meta.xml numa pasta com nome errado e extrai a pasta', async () => {
    const wua = join(dir, 'NSMBU.wua')
    writeFileSync(
      wua,
      buildWua('0000000000000000_v0', {
        'code/red-pro2.rpx': big,
        'meta/meta.xml': meta('0005000010101D00', 0)
      })
    )
    const titles = await readWuaTitles(wua, 1)
    expect(titles).toHaveLength(1)
    expect(titles[0]).toMatchObject({
      folder: '0000000000000000_v0',
      folderTitleId: '0000000000000000',
      titleId: '0005000010101d00',
      version: 0,
      productCode: 'WUP-P-ARPE'
    })
    expect(wuaFolderMislabeled(titles[0])).toBe(true)
    expect(describeWuaTitle(titles[0])).toBe(
      '00050000-10101D00, versão 0, WUP-P-ARPE'
    )
    const out = join(dir, 'out', '0005000010101d00_v0')
    await extractWuaFolder(wua, titles[0].folder, out)
    expect(readFileSync(join(out, 'code', 'red-pro2.rpx')).equals(big)).toBe(
      true
    )
    expect(readFileSync(join(out, 'meta', 'meta.xml'), 'utf8')).toContain(
      '0005000010101D00'
    )
  })

  it('pasta com o nome certo não é marcada', async () => {
    const wua = join(dir, 'ok.wua')
    writeFileSync(
      wua,
      buildWua('0005000010101d00_v0', {
        'meta/meta.xml': meta('0005000010101D00', 0)
      })
    )
    const [title] = await readWuaTitles(wua, 2)
    expect(wuaFolderMislabeled(title)).toBe(false)
  })

  it('outro jogo no .wua fica incompatível, com o que tem e o que serve', async () => {
    const wua = join(dir, 'other.wua')
    writeFileSync(
      wua,
      buildWua('000500001010ec00_v0', {
        'meta/meta.xml': meta('000500001010EC00', 0)
      })
    )
    const entry = {
      id: 'nsmbu-recomp',
      game: 'New Super Mario Bros. U',
      romIds: ['0005000010101d00', '0005000010101e00']
    } as unknown as RecompEntry
    const result = await applyWuaCheck(
      entry,
      { path: wua, method: 'name', confidence: 0.6 },
      { path: wua, mtimeMs: 3 }
    )
    expect(result.incompatible).toBe(true)
    expect(result.warning).toContain('00050000-1010EC00')
    expect(result.warning).toContain('00050000-10101D00')
    const good = join(dir, 'good.wua')
    writeFileSync(
      good,
      buildWua('0000000000000000_v0', {
        'meta/meta.xml': meta('0005000010101D00', 0)
      })
    )
    const ok = await applyWuaCheck(
      entry,
      { path: good, method: 'name', confidence: 0.6 },
      { path: good, mtimeMs: 4 }
    )
    expect(ok.incompatible).toBeUndefined()
    expect(ok.method).toBe('header')
  })
})
