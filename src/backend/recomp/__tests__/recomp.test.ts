import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { crc32 } from 'zlib'
import { normalizeCatalog } from '../catalog'
import { matchRom, nameScore, scanRomFolder, titleTokens } from '../roms'

const baseApp = {
  repo: 'dev/game',
  tag: 'v1.0.0',
  version: '1.0.0',
  systems: ['windows', 'linux'],
  assets: { windows: 'Game-*-Windows.zip' },
  files: { windows: { name: 'Game-v1.0.0-Windows.zip', sha256: 'ABC', scan: 'green' } }
}

describe('normalizeCatalog', () => {
  it('reads the launcher manifest: program, args and the ROM input', () => {
    const { entries } = normalizeCatalog({
      origins: [{ id: 'gc', name: 'GameCube' }],
      apps: [{
        ...baseApp,
        id: 'dusk',
        name: 'Dusk',
        game: 'Twilight',
        origin: 'gc',
        launcher: {
          inputs: [{ id: 'game', formats: [{ type: 'file', extensions: ['iso', 'rvz'] }], check: { ids: ['GZ2E'] } }],
          start: { program: ['dusk.exe'], args: ['--dvd', '{input:game}'] }
        }
      }]
    })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      romHow: 'args',
      romExtensions: ['iso', 'rvz'],
      romIds: ['GZ2E'],
      programs: ['dusk.exe'],
      originName: 'GameCube',
      sha256: 'abc',
      supported: true
    })
  })

  it('reads the boot summary flag and keeps only Windows console recomps', () => {
    const { entries } = normalizeCatalog({
      apps: [
        { ...baseApp, id: 'conker', name: 'Conker', game: 'Conker', origin: 'n64', boot: { start: 'c.exe', files: { how: 'flag', flag: '--rom' } } },
        { ...baseApp, id: 'pcport', name: 'PC', game: 'PC', origin: 'pc' },
        { ...baseApp, id: 'linuxonly', name: 'L', game: 'L', origin: 'n64', systems: ['linux'] }
      ]
    })
    expect(entries.map((entry) => entry.id)).toEqual(['conker'])
    expect(entries[0]).toMatchObject({ romHow: 'flag', romFlag: '--rom', romExtensions: ['z64', 'n64', 'v64'] })
  })

  it('marks recomps that need files the Ghost cannot pick as unsupported', () => {
    const { entries } = normalizeCatalog({
      apps: [{
        ...baseApp,
        id: 'multi',
        name: 'Multi',
        game: 'Multi',
        origin: 'ps1',
        launcher: {
          inputs: [
            { id: 'disc1', role: 'disc', formats: [{ type: 'file' }] },
            { id: 'disc2', role: 'disc', label: 'Disc 2', formats: [{ type: 'file' }] }
          ],
          start: { program: ['m.exe'], args: ['{input:disc1}', '{input:disc2}'] }
        }
      }]
    })
    expect(entries[0].supported).toBe(false)
    expect(entries[0].unsupportedReason).toContain('Disc 2')
  })

  it('blocks files flagged red by the RecompLauncher scan', () => {
    const { entries } = normalizeCatalog({
      apps: [{ ...baseApp, id: 'bad', name: 'Bad', game: 'Bad', origin: 'n64', files: { windows: { name: 'x.zip', scan: 'red' } } }]
    })
    expect(entries[0].supported).toBe(false)
  })
})

describe('ROM matching', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-recomp-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const entry = (overrides: object) => normalizeCatalog({
    apps: [{ ...baseApp, id: 'zelda', name: 'Zelda 64: Recompiled', game: "The Legend of Zelda: Majora's Mask", origin: 'n64', ...overrides }]
  }).entries[0]

  it('matches by file name', async () => {
    writeFileSync(join(folder, "Legend of Zelda, The - Majora's Mask (USA).z64"), Buffer.alloc(16))
    writeFileSync(join(folder, 'Super Mario 64 (USA).z64'), Buffer.alloc(16))
    const match = await matchRom(entry({}), await scanRomFolder(folder))
    expect(match?.method).toBe('name')
    expect(match?.path).toContain('Majora')
  })

  it('prefers a known dump (size + crc32) over the name', async () => {
    const data = Buffer.from('rom-data-for-test')
    writeFileSync(join(folder, 'renamed.z64'), data)
    writeFileSync(join(folder, "Majora's Mask.z64"), Buffer.alloc(4))
    const crc = (crc32(data) >>> 0).toString(16).padStart(8, '0')
    const match = await matchRom(entry({ launcher: { game: { kind: 'iso', dumps: [{ size: data.length, crc32: crc }] }, start: { program: 'z.exe' } } }), await scanRomFolder(folder))
    expect(match).toMatchObject({ method: 'dump', confidence: 1 })
    expect(match?.path).toContain('renamed')
  })

  it('reads the N64 game code from any byte order', async () => {
    const header = Buffer.alloc(0x40)
    header.writeUInt32BE(0x80371240, 0)
    header.write('NZSE', 0x3b, 'latin1')
    const swapped = Buffer.alloc(0x40)
    for (let i = 0; i < 0x40; i += 2) {
      swapped[i] = header[i + 1]
      swapped[i + 1] = header[i]
    }
    writeFileSync(join(folder, 'unknown.v64'), swapped)
    const match = await matchRom(entry({ launcher: { game: { kind: 'iso', check: { ids: ['NZSE'] } }, start: { program: 'z.exe' } } }), await scanRomFolder(folder))
    expect(match?.method).toBe('header')
  })

  it('does not match unrelated games', async () => {
    writeFileSync(join(folder, 'Banjo-Kazooie (USA).z64'), Buffer.alloc(16))
    expect(await matchRom(entry({}), await scanRomFolder(folder))).toBeUndefined()
  })

  it('scores name tokens ignoring regions and articles', () => {
    expect(nameScore(titleTokens('Legend of Zelda, The - Majora\'s Mask (USA) [!]'), titleTokens("The Legend of Zelda: Majora's Mask"))).toBe(1)
  })
})
