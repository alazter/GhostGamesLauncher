import { createHash } from 'crypto'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { crc32, deflateRawSync } from 'zlib'
import { normalizeCatalog } from '../catalog'
import {
  archiveRomInfo,
  checkArchiveRom,
  matchRom,
  parseNdsHeader,
  readRomIds,
  readZipEntryHead,
  scanRomFolder,
  zipEntries,
  zipEntryDigest
} from '../roms'
import type { RecompEntry } from 'common/types/recomp'

/** .zip com várias entradas; `deflate` comprime como os .zip de coleções de ROM. */
function makeZip(files: Array<{ name: string; data: Buffer }>, deflate = true) {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const crc = crc32(file.data) >>> 0
    const body = deflate ? deflateRawSync(file.data) : file.data
    const fileName = Buffer.from(file.name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(file.data.length, 22)
    local.writeUInt16LE(fileName.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(deflate ? 8 : 0, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(file.data.length, 24)
    central.writeUInt16LE(fileName.length, 28)
    central.writeUInt32LE(offset, 42)
    const localPart = Buffer.concat([local, fileName, body])
    locals.push(localPart)
    centrals.push(Buffer.concat([central, fileName]))
    offset += localPart.length
  }
  const centralPart = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralPart.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralPart, end])
}

/** ROM de DS de mentira: cabeçalho com título, game code e versão, mais dados pouco compressíveis. */
function ndsRom(title: string, code: string, version = 0, size = 256 * 1024) {
  const rom = Buffer.alloc(size)
  rom.write(title, 0, 'latin1')
  rom.write(code, 0x0c, 'latin1')
  rom.write('01', 0x10, 'latin1')
  rom[0x1e] = version
  let seed = code.charCodeAt(0) * 7 + version
  for (let i = 0x200; i < size; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0
    rom[i] = seed >>> 24
  }
  return rom
}

const baseApp = {
  repo: 'dev/game',
  tag: 'v1.0.0',
  version: '1.0.0',
  systems: ['windows', 'linux'],
  assets: { windows: 'Game-*-Windows.zip' },
  files: {
    windows: { name: 'Game-v1.0.0-Windows.zip', sha256: 'ABC', scan: 'green' }
  }
}

function dsEntry(overrides: Partial<RecompEntry> = {}): RecompEntry {
  const entry = normalizeCatalog({
    apps: [
      {
        ...baseApp,
        id: 'mkds',
        name: 'Mario Kart DS Native',
        game: 'Mario Kart DS',
        origin: 'ds'
      }
    ]
  }).entries[0]
  return {
    ...entry,
    romExtensions: ['nds'],
    romLabel:
      'Your Mario Kart DS cartridge dump (.nds): USA (AMCE) or Europe (AMCP), revision 0',
    romIds: ['AMCE', 'AMCP'],
    ...overrides
  }
}

describe('Nintendo DS ROM inside a .zip', () => {
  let folder: string
  let nds: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-ds-zip-'))
    nds = join(folder, 'nds')
    mkdirSync(nds)
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const fileOf = (path: string) => {
    const info = statSync(path)
    return { path, ext: 'zip', size: info.size, mtimeMs: info.mtimeMs }
  }

  it('reads the NDS header of the ROM inside a deflated .zip without extracting it', async () => {
    const path = join(nds, 'Mario Kart DS (USA).zip')
    writeFileSync(
      path,
      makeZip([
        { name: 'readme.txt', data: Buffer.from('hello') },
        { name: 'Mario Kart DS (USA).nds', data: ndsRom('MARIOKARTDS', 'AMCE') }
      ])
    )
    const [rom] = await archiveRomInfo(fileOf(path))
    expect(rom).toMatchObject({
      inner: 'Mario Kart DS (USA).nds',
      ext: 'nds',
      ids: ['AMCE'],
      nds: { title: 'MARIOKARTDS', gameCode: 'AMCE', version: 0 }
    })
    const [file] = await scanRomFolder(folder)
    expect(await readRomIds(file)).toEqual(['AMCE'])
  })

  it('installs from a compatible .zip: the game code inside matches', async () => {
    writeFileSync(
      join(nds, 'mkds.zip'),
      makeZip([{ name: 'mkds.nds', data: ndsRom('MARIOKARTDS', 'AMCP') }])
    )
    const match = await matchRom(dsEntry(), await scanRomFolder(folder))
    expect(match).toMatchObject({ method: 'header' })
    expect(match?.incompatible).toBeUndefined()
    expect(match?.warning).toBeUndefined()
  })

  it('refuses a .zip with another game inside and says what was found and what is compatible', async () => {
    const path = join(nds, 'Mario Kart DS (USA).zip')
    writeFileSync(
      path,
      makeZip([{ name: 'ct.nds', data: ndsRom('CHRONOTRIGGE', 'YQUE') }])
    )
    const match = await matchRom(dsEntry(), await scanRomFolder(folder))
    expect(match).toMatchObject({
      path,
      incompatible: true,
      unverified: true
    })
    expect(match?.warning).toContain('CHRONOTRIGGE')
    expect(match?.warning).toContain('YQUE')
    expect(match?.warning).toContain('AMCE (USA) ou AMCP (Europa)')
    expect(match?.warning).toContain('revisão 0')
  })

  it('refuses a .zip with the right game in another revision', async () => {
    const path = join(nds, 'Mario Kart DS (USA) (Rev 1).zip')
    writeFileSync(
      path,
      makeZip([{ name: 'mkds.nds', data: ndsRom('MARIOKARTDS', 'AMCE', 1) }])
    )
    const check = await checkArchiveRom(dsEntry(), fileOf(path))
    expect(check.status).toBe('mismatch')
    expect(check.message).toContain('outra revisão')
    expect(check.message).toContain('revisão 1')
  })

  it('refuses a .zip with no .nds inside', async () => {
    const path = join(nds, 'Mario Kart DS (USA).zip')
    writeFileSync(
      path,
      makeZip([{ name: 'notes.txt', data: Buffer.from('nothing here') }])
    )
    const check = await checkArchiveRom(dsEntry(), fileOf(path))
    expect(check.status).toBe('mismatch')
    expect(check.message).toContain('não tem uma ROM .nds')
    const match = await matchRom(dsEntry(), await scanRomFolder(folder))
    expect(match?.incompatible).toBe(true)
  })

  it('prefers a compatible ROM over an incompatible .zip with a similar name', async () => {
    writeFileSync(
      join(nds, 'Mario Kart DS (USA).zip'),
      makeZip([{ name: 'other.nds', data: ndsRom('OTHERGAME', 'ABCE') }])
    )
    const good = join(nds, 'Mario Kart DS (Europe).zip')
    writeFileSync(
      good,
      makeZip([{ name: 'mkds.nds', data: ndsRom('MARIOKARTDS', 'AMCP') }])
    )
    const match = await matchRom(dsEntry(), await scanRomFolder(folder))
    expect(match).toMatchObject({ path: good, method: 'header' })
    expect(match?.incompatible).toBeUndefined()
  })

  it('checks the region asked in the text when the catalog has no game code', async () => {
    const path = join(nds, 'Mario Kart DS.zip')
    writeFileSync(
      path,
      makeZip([{ name: 'mkds.nds', data: ndsRom('MARIOKARTDS', 'AMCJ') }])
    )
    const entry = dsEntry({
      romIds: undefined,
      romLabel: 'Your Mario Kart DS ROM, USA version'
    })
    const check = await checkArchiveRom(entry, fileOf(path))
    expect(check.status).toBe('mismatch')
    expect(check.message).toContain('Japonesa')
  })

  it('accepts a .zip by the README hash of the ROM inside', async () => {
    const rom = ndsRom('SONICRUSH', 'ASCE')
    const sha1 = createHash('sha1').update(rom).digest('hex')
    const path = join(nds, 'Sonic Rush (USA).zip')
    writeFileSync(path, makeZip([{ name: 'rush.nds', data: rom }]))
    const entry = dsEntry({
      romIds: undefined,
      romLabel: undefined,
      romReadme: {
        ids: [],
        regions: [],
        hashes: [{ algo: 'sha1', value: sha1 }]
      }
    })
    expect((await checkArchiveRom(entry, fileOf(path))).status).toBe('ok')
    const wrong = dsEntry({
      romIds: undefined,
      romLabel: undefined,
      romReadme: {
        ids: [],
        regions: [],
        hashes: [{ algo: 'sha1', value: 'f'.repeat(40) }]
      }
    })
    expect((await checkArchiveRom(wrong, fileOf(path))).status).toBe('warning')
  })

  it('keeps matching a plain .nds as before', async () => {
    const path = join(nds, 'mkds.nds')
    writeFileSync(path, ndsRom('MARIOKARTDS', 'AMCE'))
    const match = await matchRom(dsEntry(), await scanRomFolder(folder))
    expect(match).toMatchObject({ path, method: 'header' })
    expect(match?.incompatible).toBeUndefined()
  })
})

describe('zip helpers', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-zip-helpers-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('inflates only the head of a large entry and streams its hash', async () => {
    const rom = ndsRom('BIGGAME', 'BIGE', 2, 2 * 1024 * 1024)
    const path = join(folder, 'big.zip')
    writeFileSync(path, makeZip([{ name: 'big.nds', data: rom }]))
    const [entry] = await zipEntries(path)
    expect(entry).toMatchObject({
      name: 'big.nds',
      method: 8,
      size: rom.length
    })
    const head = await readZipEntryHead(path, entry, 0x200)
    expect(head.equals(rom.subarray(0, 0x200))).toBe(true)
    expect(parseNdsHeader(head)).toMatchObject({ gameCode: 'BIGE', version: 2 })
    expect(await zipEntryDigest(path, entry, 'sha1')).toBe(
      createHash('sha1').update(rom).digest('hex')
    )
  })

  it('reads stored (uncompressed) entries too', async () => {
    const rom = ndsRom('STORED', 'STRE')
    const path = join(folder, 'stored.zip')
    writeFileSync(path, makeZip([{ name: 'a/stored.nds', data: rom }], false))
    const [entry] = await zipEntries(path)
    const head = await readZipEntryHead(path, entry, 0x200)
    expect(parseNdsHeader(head)?.gameCode).toBe('STRE')
    expect(await zipEntryDigest(path, entry, 'md5')).toBe(
      createHash('md5').update(rom).digest('hex')
    )
  })
})
