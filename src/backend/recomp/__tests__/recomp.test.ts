import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, sep } from 'path'
import { crc32 } from 'zlib'
import { normalizeCatalog } from '../catalog'
import {
  matchRom,
  nameScore,
  readSwitchTitleIds,
  scanRomFolder,
  titleTokens
} from '../roms'
import { buildCompatibleRomInfo } from 'frontend/screens/ExternalGames/Recomp/romCompatibility'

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

describe('normalizeCatalog', () => {
  it('reads the launcher manifest: program, args and the ROM input', () => {
    const { entries } = normalizeCatalog({
      origins: [{ id: 'gc', name: 'GameCube' }],
      apps: [
        {
          ...baseApp,
          id: 'dusk',
          name: 'Dusk',
          game: 'Twilight',
          origin: 'gc',
          launcher: {
            inputs: [
              {
                id: 'game',
                formats: [{ type: 'file', extensions: ['iso', 'rvz'] }],
                check: { ids: ['GZ2E'] }
              }
            ],
            start: { program: ['dusk.exe'], args: ['--dvd', '{input:game}'] }
          }
        }
      ]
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
        {
          ...baseApp,
          id: 'conker',
          name: 'Conker',
          game: 'Conker',
          origin: 'n64',
          boot: { start: 'c.exe', files: { how: 'flag', flag: '--rom' } }
        },
        { ...baseApp, id: 'pcport', name: 'PC', game: 'PC', origin: 'pc' },
        {
          ...baseApp,
          id: 'linuxonly',
          name: 'L',
          game: 'L',
          origin: 'n64',
          systems: ['linux']
        }
      ]
    })
    expect(entries.map((entry) => entry.id)).toEqual(['conker'])
    expect(entries[0]).toMatchObject({
      romHow: 'flag',
      romFlag: '--rom',
      romExtensions: ['z64', 'n64', 'v64']
    })
  })

  it('marks recomps that need files the Ghost cannot pick as unsupported', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'multi',
          name: 'Multi',
          game: 'Multi',
          origin: 'ps1',
          launcher: {
            inputs: [
              { id: 'disc1', role: 'disc', formats: [{ type: 'file' }] },
              {
                id: 'disc2',
                role: 'disc',
                label: 'Disc 2',
                formats: [{ type: 'file' }]
              }
            ],
            start: {
              program: ['m.exe'],
              args: ['{input:disc1}', '{input:disc2}']
            }
          }
        }
      ]
    })
    // O disco 2 o Ghost procura sozinho na pasta de ROMs.
    expect(entries[0].supported).toBe(true)
    expect(entries[0].autoInputs).toEqual([
      expect.objectContaining({ id: 'disc2', kind: 'rom', disc: 2 })
    ])
    // Já uma pasta de atualização (PS3) não tem como ser achada sozinha.
    const folder = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'kz2',
          name: 'KZ2',
          game: 'KZ2',
          origin: 'ps3',
          launcher: {
            inputs: [
              { id: 'game', role: 'game', formats: [{ type: 'folder' }] },
              {
                id: 'update',
                role: 'update',
                label: 'The 1.29 update folder',
                formats: [{ type: 'folder' }]
              }
            ],
            start: {
              program: ['m.exe'],
              args: ['{input:game}', '{input:update}']
            }
          }
        }
      ]
    }).entries[0]
    expect(folder.supported).toBe(false)
    expect(folder.unsupportedReason).toContain('1.29 update folder')
  })

  it('blocks files flagged red by the RecompLauncher scan', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'bad',
          name: 'Bad',
          game: 'Bad',
          origin: 'n64',
          files: { windows: { name: 'x.zip', scan: 'red' } }
        }
      ]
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

  const entry = (overrides: object) =>
    normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'zelda',
          name: 'Zelda 64: Recompiled',
          game: "The Legend of Zelda: Majora's Mask",
          origin: 'n64',
          ...overrides
        }
      ]
    }).entries[0]

  it('matches by file name', async () => {
    writeFileSync(
      join(folder, "Legend of Zelda, The - Majora's Mask (USA).z64"),
      Buffer.alloc(16)
    )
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
    const match = await matchRom(
      entry({
        launcher: {
          game: { kind: 'iso', dumps: [{ size: data.length, crc32: crc }] },
          start: { program: 'z.exe' }
        }
      }),
      await scanRomFolder(folder)
    )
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
    const match = await matchRom(
      entry({
        launcher: {
          game: { kind: 'iso', check: { ids: ['NZSE'] } },
          start: { program: 'z.exe' }
        }
      }),
      await scanRomFolder(folder)
    )
    expect(match?.method).toBe('header')
  })

  it('does not match unrelated games', async () => {
    writeFileSync(join(folder, 'Banjo-Kazooie (USA).z64'), Buffer.alloc(16))
    expect(
      await matchRom(entry({}), await scanRomFolder(folder))
    ).toBeUndefined()
  })

  it('scores name tokens ignoring regions and articles', () => {
    expect(
      nameScore(
        titleTokens("Legend of Zelda, The - Majora's Mask (USA) [!]"),
        titleTokens("The Legend of Zelda: Majora's Mask")
      )
    ).toBe(1)
  })
})

/** Casos reais de uma coleção RetroBat (pasta roms/<console>/...). */
describe('ROM matching in a RetroBat collection', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-retrobat-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const put = (path: string) => {
    const full = join(folder, ...path.split('/'))
    mkdirSync(join(full, '..'), { recursive: true })
    writeFileSync(full, Buffer.alloc(16))
  }
  const game = (origin: string, title: string, extra: object = {}) =>
    normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'x',
          name: `${title} Recomp`,
          game: title,
          origin,
          ...extra
        }
      ]
    }).entries[0]
  const find = async (origin: string, title: string, extra: object = {}) =>
    (
      await matchRom(game(origin, title, extra), await scanRomFolder(folder))
    )?.path
      .replace(folder, '')
      .split(sep)
      .join('/')

  it('accepts zipped cartridge ROMs in the console folder', async () => {
    put('snes/Super Mario World (USA).zip')
    expect(await find('snes', 'Super Mario World')).toBe(
      '/snes/Super Mario World (USA).zip'
    )
  })

  it('ignores zips and ROMs from another console', async () => {
    put('gba/Donkey Kong Country (USA).zip')
    put('psp/Metal Gear Solid - Portable Ops (US).iso')
    put('gamegear/Mortal Kombat (USA, Europe).zip')
    expect(await find('snes', 'Donkey Kong Country')).toBeUndefined()
    expect(await find('ps1', 'Metal Gear Solid')).toBeUndefined()
    expect(await find('arcade', 'Mortal Kombat')).toBeUndefined()
  })

  it('skips Switch updates and DLC, keeping the base game', async () => {
    put(
      'switch updates e dlcs/Super Mario Odyssey[0100000000010800][US][v262144].nsp'
    )
    put('switch updates e dlcs/Pokemon Legends Z-A [DLC Mega Dimension].nsp')
    expect(await find('switch', 'Super Mario Odyssey')).toBeUndefined()
    put('switch/Super Mario Odyssey [0100000000010000][v0].nsp')
    expect(await find('switch', 'Super Mario Odyssey')).toBe(
      '/switch/Super Mario Odyssey [0100000000010000][v0].nsp'
    )
  })

  it('does not take another game of the series', async () => {
    put('psx/Syphon Filter 3.PBP')
    put('psx/Spyro 3 Year Of The Dragon.PBP')
    put("nes/Solomon's Key (USA).nes")
    put('gbc/Legend of Zelda, The - Oracle of Ages (USA).zip')
    expect(await find('ps1', 'Syphon Filter')).toBeUndefined()
    expect(await find('ps1', 'Spyro the Dragon')).toBeUndefined()
    expect(await find('nes', "Solomon's Key 2")).toBeUndefined()
    expect(
      await find('gbc', 'The Legend of Zelda: Oracle of Seasons')
    ).toBeUndefined()
  })

  it('handles numbers written differently in the file name', async () => {
    put('n64/007 - GoldenEye (USA).n64')
    put('n64/007 - The World Is Not Enough (USA).n64')
    put('n64/Castlevania (USA) (Rev B).n64')
    put('psx/Crash Bandicoot - Warped.PBP')
    expect(await find('n64', 'GoldenEye 007')).toContain('GoldenEye')
    expect(await find('n64', 'The World Is Not Enough')).toContain(
      'World Is Not Enough'
    )
    expect(await find('n64', 'Castlevania 64')).toContain('Castlevania (USA)')
    expect(await find('ps1', 'Crash Bandicoot 3: Warped')).toContain('Warped')
  })

  it('prefers the plain USA cartridge over betas, special editions and re-releases', async () => {
    put('snes/Donkey Kong Country (USA) (Competition Edition).zip')
    put('snes/Donkey Kong Country (USA) (Rev 1).zip')
    put('snes/Donkey Kong Country (Europe) (En,Fr,De) (Rev 1).zip')
    put('snes/EarthBound (USA) (Beta).zip')
    put('snes/EarthBound (USA).zip')
    put(
      'megadrive/Sonic The Hedgehog (USA, Europe) (Sonic Classic Collection).zip'
    )
    put('megadrive/Sonic The Hedgehog (USA, Europe).zip')
    expect(await find('snes', 'Donkey Kong Country')).toBe(
      '/snes/Donkey Kong Country (USA) (Rev 1).zip'
    )
    expect(await find('snes', 'EarthBound')).toBe('/snes/EarthBound (USA).zip')
    expect(await find('genesis', 'Sonic the Hedgehog')).toBe(
      '/megadrive/Sonic The Hedgehog (USA, Europe).zip'
    )
  })

  it('accepts the formats a recomp mentions besides its manifest (base XCI/NSP)', async () => {
    put('switch/Splatoon 2 [0100F8F0000A2000][v0].nsp')
    put('switch/Pokemon Legends Z-A v1.0.0[0100F43008C44000][v0][APP].nsp')
    const nup = {
      launcher: {
        inputs: [
          { id: 'game', formats: [{ type: 'file', extensions: ['nup'] }] }
        ],
        start: { program: 'g.exe', args: ['{input:game}'] }
      }
    }
    expect(
      await find('switch', 'Splatoon 2', {
        ...nup,
        launcher: {
          ...nup.launcher,
          inputs: [
            {
              ...nup.launcher.inputs[0],
              label:
                'Splatoon 2 USA v5.5.2 (.nup, extracted folder, or base XCI/NSP)'
            }
          ]
        }
      })
    ).toContain('Splatoon 2')
    expect(
      await find('switch', 'Pokémon Legends: Z-A', {
        launcher: {
          inputs: [
            {
              id: 'game',
              formats: [{ type: 'file', extensions: ['nsp', 'xci'] }]
            }
          ],
          start: { program: 'g.exe', args: ['{input:game}'] }
        }
      })
    ).toContain('Z-A')
  })
})

/** .zip mínimo (sem compressão) com um arquivo, para testar a conferência pelo diretório central. */
function storedZip(name: string, data: Buffer) {
  const crc = crc32(data) >>> 0
  const fileName = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(fileName.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(data.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(fileName.length, 28)
  const localPart = Buffer.concat([local, fileName, data])
  const centralPart = Buffer.concat([central, fileName])
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(centralPart.length, 12)
  end.writeUInt32LE(localPart.length, 16)
  return Buffer.concat([localPart, centralPart, end])
}

describe('ROM checked against the RecompLauncher dumps', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-dumps-'))
    mkdirSync(join(folder, 'snes'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const rom = Buffer.from('super-mario-world-usa')
  const crc = (crc32(rom) >>> 0).toString(16).padStart(8, '0')
  const entry = () =>
    normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'smw',
          name: 'SMW Recomp',
          game: 'Super Mario World',
          origin: 'snes',
          launcher: {
            game: { kind: 'iso', dumps: [{ size: rom.length, crc32: crc }] },
            start: { program: 'g.exe' }
          }
        }
      ]
    }).entries[0]

  it('verifies a zipped ROM by the size and CRC32 inside the zip', async () => {
    writeFileSync(
      join(folder, 'snes', 'renamed.zip'),
      storedZip('smw.sfc', rom)
    )
    expect(await matchRom(entry(), await scanRomFolder(folder))).toMatchObject({
      method: 'dump',
      confidence: 1
    })
  })

  it('flags a name-only match when the catalog names the exact dump', async () => {
    writeFileSync(
      join(folder, 'snes', 'Super Mario World (Europe).zip'),
      storedZip('smw.sfc', Buffer.from('other-revision'))
    )
    expect(await matchRom(entry(), await scanRomFolder(folder))).toMatchObject({
      method: 'name',
      unverified: true
    })
  })
})

describe('everything the RecompLauncher lists', () => {
  it('reads the apps gated by a launcher version (apps_min), but not the hidden 99.0.0 group', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'shipwright',
          name: 'Ship of Harkinian',
          game: 'Ocarina of Time',
          origin: 'n64'
        }
      ],
      apps_min: [
        {
          min: '0.90.0-beta.44',
          apps: [
            {
              ...baseApp,
              id: 'longshot',
              name: 'Longshot',
              game: 'Ocarina of Time',
              origin: 'switch2',
              host: 'forgejo',
              repo: 'git.magicbean.dev/MagicBeanDev/Longshot'
            }
          ]
        },
        {
          min: '99.0.0',
          apps: [
            {
              ...baseApp,
              id: 'android-only',
              name: 'A',
              game: 'A',
              origin: 'n64'
            }
          ]
        }
      ],
      titles: [
        { pick: 'pc:longshot', why: 'Easy Setup · 98% from players' }
      ] as never
    })
    expect(entries.map((entry) => entry.id)).toEqual(['shipwright', 'longshot'])
    expect(entries[1]).toMatchObject({
      recommended: true,
      playersApproval: 98,
      host: 'forgejo',
      repoUrl: 'https://git.magicbean.dev/MagicBeanDev/Longshot',
      hostName: 'git.magicbean.dev'
    })
  })

  it('keeps archived, coming-soon and source-only recomps visible, with the reason', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'old',
          name: 'Old',
          game: 'Old',
          origin: 'n64',
          archived: true
        },
        {
          ...baseApp,
          id: 'soon',
          name: 'Soon',
          game: 'Soon',
          origin: 'switch',
          soon: true
        },
        {
          ...baseApp,
          id: 'src',
          name: 'Src',
          game: 'Src',
          origin: 'x360',
          boot: { kind: 'source', player_note: 'Build it.' }
        }
      ]
    })
    expect(entries.map((entry) => [entry.id, entry.supported])).toEqual([
      ['old', true],
      ['soon', false],
      ['src', false]
    ])
    expect(entries[0].archived).toBe(true)
    expect(entries[2].unsupportedReason).toContain('Build it.')
  })
})

describe('catalog coverage guard', () => {
  it('reports recomps the catalog cites but the Ghost cannot see, and new top-level lists', async () => {
    const { catalogCoverage } = await import('../catalog')
    const raw = {
      apps: [{ ...baseApp, id: 'a', name: 'A', game: 'A', origin: 'n64' }],
      apps_min: [{ min: '99.0.0', apps: [{ id: 'hidden' }] }],
      titles: [{ pc: ['a', 'hidden', 'new-one'] }],
      apps_v2: [],
      boot_all: true
    }
    expect(catalogCoverage(raw as never)).toEqual({
      missing: ['new-one'],
      unknownKeys: ['apps_v2']
    })
  })
})

function makePfs0(files: Array<{ name: string; data?: Buffer }>): Buffer {
  const names = files.map((f) => Buffer.from(`${f.name}\0`, 'latin1'))
  const strTable = Buffer.concat(names)
  const head = Buffer.alloc(16 + files.length * 24)
  head.write('PFS0', 0, 'latin1')
  head.writeUInt32LE(files.length, 4)
  head.writeUInt32LE(strTable.length, 8)
  const payloads: Buffer[] = []
  let dataOffset = 0
  let strOffset = 0
  for (let i = 0; i < files.length; i++) {
    const payload = files[i].data ?? Buffer.alloc(0)
    const pos = 16 + i * 24
    head.writeBigUInt64LE(BigInt(dataOffset), pos)
    head.writeBigUInt64LE(BigInt(payload.length), pos + 8)
    head.writeUInt32LE(strOffset, pos + 16)
    dataOffset += payload.length
    strOffset += names[i].length
    payloads.push(payload)
  }
  return Buffer.concat([head, strTable, ...payloads])
}

function makeHfs0(files: Array<{ name: string; data?: Buffer }>): Buffer {
  const names = files.map((f) => Buffer.from(`${f.name}\0`, 'latin1'))
  const strTable = Buffer.concat(names)
  const head = Buffer.alloc(16 + files.length * 64)
  head.write('HFS0', 0, 'latin1')
  head.writeUInt32LE(files.length, 4)
  head.writeUInt32LE(strTable.length, 8)
  const payloads: Buffer[] = []
  let dataOffset = 0
  let strOffset = 0
  for (let i = 0; i < files.length; i++) {
    const payload = files[i].data ?? Buffer.alloc(0)
    const pos = 16 + i * 64
    head.writeBigUInt64LE(BigInt(dataOffset), pos)
    head.writeBigUInt64LE(BigInt(payload.length), pos + 8)
    head.writeUInt32LE(strOffset, pos + 16)
    dataOffset += payload.length
    strOffset += names[i].length
    payloads.push(payload)
  }
  return Buffer.concat([head, strTable, ...payloads])
}

describe('Switch NSP/XCI Title ID header verification & compatible ROM hints', () => {
  let folder = ''

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-switch-ids-'))
    mkdirSync(join(folder, 'switch'), { recursive: true })
  })

  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('verifies Switch .nsp by PFS0 ticket Title ID and clears false unverified warning', async () => {
    const nspPath = join(
      folder,
      'switch',
      'Mario Party Superstars[01006FE013472000][US][v0].nsp'
    )
    writeFileSync(
      nspPath,
      makePfs0([
        { name: '01006fe013472000000000000000000b.cert' },
        { name: '01006fe013472000000000000000000b.tik' },
        { name: 'c18c446f19205743363c6d08807134cd.cnmt.nca' }
      ])
    )
    expect(await readSwitchTitleIds(nspPath)).toEqual(['01006FE013472000'])

    const entry = {
      ...normalizeCatalog({
        apps: [
          {
            ...baseApp,
            id: 'superstarsrecomp',
            name: 'SuperstarsRecomp',
            game: 'Mario Party Superstars',
            origin: 'switch',
            launcher: {
              game: {
                kind: 'iso',
                extensions: ['nup', 'nsp', 'xci']
              },
              start: { program: 'mps.exe' }
            }
          }
        ]
      }).entries[0],
      romIds: ['01006FE013472000']
    }

    const match = await matchRom(entry, await scanRomFolder(folder))
    expect(match).toMatchObject({
      path: nspPath,
      method: 'header',
      confidence: 0.95
    })
    expect(match?.unverified).toBeUndefined()

    // E um .nsp com outro Title ID NÃO passa na verificação por cabeçalho:
    rmSync(nspPath)
    const wrongNsp = join(
      folder,
      'switch',
      'Mario Party Superstars [0100999999999000][v0].nsp'
    )
    writeFileSync(
      wrongNsp,
      makePfs0([{ name: '01009999999990000000000000000001.tik' }])
    )
    const wrongMatch = await matchRom(entry, await scanRomFolder(folder))
    expect(wrongMatch).toMatchObject({
      path: wrongNsp,
      method: 'name',
      unverified: true
    })
  })

  it('reads Switch .xci Title ID from secure HFS0 cnmt.xml partition', async () => {
    const secure = makeHfs0([
      {
        name: 'meta.cnmt.xml',
        data: Buffer.from(
          '<ContentMeta><Id>0x0100f2c0115b6000</Id></ContentMeta>',
          'utf8'
        )
      }
    ])
    const rootHfs0 = makeHfs0([{ name: 'secure', data: secure }])
    const xciHeader = Buffer.alloc(0x200)
    xciHeader.write('HEAD', 0x100, 'latin1')
    xciHeader.writeBigUInt64LE(BigInt(0x200), 0x130)
    xciHeader.writeBigUInt64LE(BigInt(rootHfs0.length), 0x138)
    const xciPath = join(folder, 'switch', 'totk.xci')
    writeFileSync(xciPath, Buffer.concat([xciHeader, rootHfs0]))

    expect(await readSwitchTitleIds(xciPath)).toEqual(['0100F2C0115B6000'])
  })

  it('builds clear compatible ROM details (description, IDs, dumps, build IDs and formats)', () => {
    const switchInfo = buildCompatibleRomInfo({
      romLabel:
        'Your Mario Party Superstars copy (v1.0.0, v1.1.0, or v1.1.1 — .nsp, .xci, or extracted folder with exefs and romfs)',
      needs: 'Your own copy of Mario Party Superstars',
      romIds: ['01006FE013472000'],
      romExtensions: ['nup', 'nsp', 'xci'],
      romAcceptsFolder: true,
      originName: 'Nintendo Switch'
    })
    expect(switchInfo.description).toContain('v1.0.0, v1.1.0, or v1.1.1')
    expect(switchInfo.details).toContain('ID esperado: 01006FE013472000')
    expect(switchInfo.details).toContain(
      'Formatos: .nup, .nsp, .xci ou pasta extraída'
    )

    const snesInfo = buildCompatibleRomInfo({
      romLabel: 'Your Final Fantasy Mystic Quest (USA) (Rev 1) SNES ROM',
      romDumps: [{ name: 'USA (Rev 1)' }, { name: 'USA (Rev 1) (.smc)' }],
      romExtensions: ['sfc', 'smc'],
      romAcceptsFolder: false,
      originName: 'Super Nintendo'
    })
    expect(snesInfo.details).toContain('Versões aceitas: USA (Rev 1) (.smc)')
    expect(snesInfo.details).toContain('Formatos: .sfc, .smc')

    const shortLabelInfo = buildCompatibleRomInfo({
      romLabel: 'Disc 1',
      needs: 'Your own copy of Blue Dragon',
      romIds: ['4D5307DF'],
      romNupBuildIds: ['ec47e6f8'],
      romExtensions: ['iso', 'xex'],
      romAcceptsFolder: false,
      originName: 'Xbox 360'
    })
    expect(shortLabelInfo.description).toBe(
      'Your own copy of Blue Dragon (Disc 1)'
    )
    expect(shortLabelInfo.details).toContain('ID esperado: 4D5307DF')
    expect(shortLabelInfo.details).toContain('Build ID: ec47e6f8')
  })
})
