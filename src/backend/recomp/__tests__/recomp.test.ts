import { createHash } from 'crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, sep } from 'path'
import { crc32 } from 'zlib'
import { dlcNameFromLabel, normalizeCatalog } from '../catalog'
import {
  chooseSwitchDlc,
  dlcNameFromFile,
  findDlcs,
  isDlcOf,
  rankSwitchDlcs
} from '../switchGame'
import {
  contentSignature,
  evaluateContent,
  shouldAutoPrepare,
  updateRetry
} from '../contentCheck'
import {
  fillArgs,
  helpSaysRepeatable,
  joinedFlag,
  MULTI_DLC_RECOMPS
} from '../manager'
import type {
  RecompEntry,
  RecompInstalled,
  RecompListItem
} from 'common/types/recomp'
import {
  contentStatus,
  needText
} from 'frontend/screens/ExternalGames/Recomp/contentStatus'
import {
  inspect3dsMissingNoCryptoFlag,
  isIgnoredWatchPath,
  matchRom,
  nameScore,
  normalize3dsNoCryptoRom,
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

  it('reads the boot summary flag and lists recomps without a Windows build as unsupported', () => {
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
        },
        {
          // Tomodachi LTD Recomp: sem release, só o código (systems e assets vazios).
          ...baseApp,
          id: 'sourceonly',
          name: 'S',
          game: 'S',
          origin: 'switch',
          tag: undefined,
          systems: [],
          assets: [],
          files: undefined
        }
      ]
    })
    expect(entries.map((entry) => entry.id)).toEqual([
      'conker',
      'pcport',
      'linuxonly',
      'sourceonly'
    ])
    expect(entries[0]).toMatchObject({
      romHow: 'flag',
      romFlag: '--rom',
      romExtensions: ['z64', 'n64', 'v64'],
      supported: true
    })
    expect(entries[1]).toMatchObject({
      origin: 'pc',
      supported: true
    })
    expect(entries[2].supported).toBe(false)
    expect(entries[2].unsupportedReason).toMatch(
      /Sem versão para Windows.*Linux/
    )
    expect(entries[2].assetPattern).toBeUndefined()
    expect(entries[3].supported).toBe(false)
    expect(entries[3].unsupportedReason).toMatch(/Sem versão para Windows/)
  })

  it('resolves developer display names from raw.developers using app.dev and falls back safely to app.author', () => {
    const { entries } = normalizeCatalog({
      origins: [
        { id: 'switch', name: 'Nintendo Switch' },
        { id: 'ps1', name: 'PlayStation' }
      ],
      developers: [
        {
          slug: 'fulixts',
          name: 'Gabriel Fuli Valcarce',
          verified: true
        },
        {
          slug: 'adriadam10',
          name: 'AdriÃ\u00a0',
          verified: true
        },
        {
          slug: 'krystalgamer',
          name: 'Unchiga',
          verified: false
        }
      ],
      apps: [
        {
          ...baseApp,
          id: 'openjamboree-2',
          name: 'Super Mario Party Jamboree',
          game: 'Super Mario Party Jamboree',
          origin: 'switch',
          repo: 'Fulixts/OpenJamboree',
          author: 'Fulixts',
          dev: 'Fulixts'
        },
        {
          ...baseApp,
          id: 'mkw-recomp',
          name: 'MKW Recomp',
          game: 'Mario Kart World',
          origin: 'switch',
          repo: 'adriadam10/mkw-recomp',
          author: 'adriadam10',
          dev: 'adriadam10'
        },
        {
          ...baseApp,
          id: 'spidey-decomp',
          name: 'Spidey Decomp',
          game: 'Spider-Man',
          origin: 'ps1',
          repo: 'krystalgamer/spidey-decomp',
          author: 'krystalgamer'
        },
        {
          ...baseApp,
          id: 'unknown-dev',
          name: 'Unknown Dev Recomp',
          game: 'Unknown Game',
          origin: 'switch',
          repo: 'WitherBlitz/nsmb',
          author: 'WitherBlitz',
          dev: 'witherblitz'
        }
      ]
    })

    const byId = Object.fromEntries(entries.map((e) => [e.id, e]))
    expect(byId['openjamboree-2'].author).toBe('Gabriel Fuli Valcarce')
    expect(byId['mkw-recomp'].author).toBe('Adrià')
    // Sem `app.dev`, nunca herda um nome de outro desenvolvedor por colisão de slug.
    expect(byId['spidey-decomp'].author).toBe('krystalgamer')
    // Quando `app.dev` não existe em `raw.developers`, mantém `app.author`.
    expect(byId['unknown-dev'].author).toBe('WitherBlitz')
  })

  it('expands multi-game packages (app.games and launcher.games) into individual entries with isolated args, covers, about, and inputs', () => {
    const { entries } = normalizeCatalog({
      origins: [
        { id: 'switch', name: 'Nintendo Switch' },
        { id: 'ds', name: 'Nintendo DS' },
        { id: 'ps4', name: 'PlayStation 4' },
        { id: 'x360', name: 'Xbox 360' }
      ],
      apps: [
        {
          ...baseApp,
          id: 'country-box',
          name: 'Country-Box',
          game: 'Donkey Kong Country Returns HD and Donkey Kong Country: Tropical Freeze',
          origin: 'switch',
          repo: 'zWalt01/Country-Box',
          author: 'zWalt01',
          cover: 'https://example.com/parent.jpg',
          games: [
            {
              id: 'dkcrhd',
              name: 'Donkey Kong Country Returns HD',
              args: ['--play', 'dkcrhd'],
              cover: 'https://example.com/dkcrhd.jpg',
              about: { name: 'Donkey Kong Country Returns HD', rating: 80 }
            },
            {
              id: 'dkctf',
              name: 'Donkey Kong Country: Tropical Freeze',
              args: ['--play', 'dkctf'],
              cover: 'https://example.com/dkctf.jpg',
              about: {
                name: 'Donkey Kong Country: Tropical Freeze',
                rating: 82
              }
            }
          ],
          launcher: {
            game: {
              kind: 'folder',
              label: 'Extracted Switch folder',
              check: { file: 'exefs/main.npdm' }
            },
            games: [
              {
                id: 'dkcrhd',
                name: 'Donkey Kong Country Returns HD',
                args: ['--play', 'dkcrhd']
              },
              {
                id: 'dkctf',
                name: 'Donkey Kong Country: Tropical Freeze',
                args: ['--play', 'dkctf']
              }
            ],
            start: { program: ['country-box-launcher.exe'], args: [] },
            prepare: {
              program: ['country-box-launcher.exe'],
              args: ['--setup', 'auto={game}']
            }
          }
        },
        {
          ...baseApp,
          id: 'eidos',
          name: 'Pokémon Black and White (Eidos)',
          game: 'Pokemon Black / Pokemon White',
          origin: 'ds',
          repo: 'dev/eidos',
          games: [
            {
              id: 'black',
              name: 'Pokémon Black',
              args: ['--game=black'],
              inputs: ['rom-black']
            },
            {
              id: 'white',
              name: 'Pokémon White',
              args: ['--game=white'],
              inputs: ['rom-white']
            }
          ],
          launcher: {
            inputs: [
              {
                id: 'rom-black',
                label: 'Pokémon Black ROM',
                formats: [{ type: 'file', extensions: ['nds'] }]
              },
              {
                id: 'rom-white',
                label: 'Pokémon White ROM',
                formats: [{ type: 'file', extensions: ['nds'] }]
              }
            ],
            games: [
              {
                id: 'black',
                name: 'Pokémon Black',
                args: ['--game=black'],
                inputs: ['rom-black']
              },
              {
                id: 'white',
                name: 'Pokémon White',
                args: ['--game=white'],
                inputs: ['rom-white']
              }
            ],
            start: { program: ['eidos.exe'], args: ['--standalone'] },
            prepare: {
              program: ['eidos.exe'],
              args: [
                '--no-window',
                '--rom={input:rom-black}',
                '--rom={input:rom-white}'
              ]
            }
          }
        },
        {
          ...baseApp,
          id: 'whopping',
          name: 'Whopping Collection',
          game: "Sneak King and Big Bumpin'",
          origin: 'x360',
          repo: 'dev/whopping',
          launcher: {
            inputs: [
              {
                id: 'disc1',
                role: 'disc',
                formats: [{ type: 'file', extensions: ['iso'] }]
              },
              {
                id: 'disc2',
                role: 'disc',
                formats: [{ type: 'file', extensions: ['iso'] }]
              }
            ],
            games: [
              {
                id: 'sneak_king',
                name: 'Sneak King',
                args: ['--game-id=sneak_king'],
                title_id: '4D538802',
                inputs: ['disc1']
              },
              {
                id: 'big_bumpin',
                name: "Big Bumpin'",
                args: ['--game-id=big_bumpin'],
                title_id: '4D538801',
                inputs: ['disc2']
              }
            ],
            start: { program: ['whopping.exe'], args: [] },
            prepare: {
              program: ['whopping.exe'],
              args: ['--disc1={input:disc1}', '--disc2={input:disc2}']
            }
          }
        }
      ]
    })

    const byId = Object.fromEntries(entries.map((entry) => [entry.id, entry]))
    expect(Object.keys(byId).sort()).toEqual([
      'country-box--dkcrhd',
      'country-box--dkctf',
      'eidos--black',
      'eidos--white',
      'whopping--big_bumpin',
      'whopping--sneak_king'
    ])

    expect(byId['country-box--dkctf']).toMatchObject({
      name: 'Country-Box',
      game: 'Donkey Kong Country: Tropical Freeze',
      packageId: 'country-box',
      packageName: 'Country-Box',
      packageGameId: 'dkctf',
      packageGameCount: 2,
      cover: 'https://example.com/dkctf.jpg',
      args: ['--play', 'dkctf'],
      supported: true,
      romHow: 'args'
    })
    expect(byId['country-box--dkctf'].about?.rating).toBe(82)
    expect(byId['country-box--dkcrhd'].about?.rating).toBe(80)

    expect(byId['eidos--white']).toMatchObject({
      game: 'Pokémon White',
      args: ['--standalone', '--game=white'],
      supported: true,
      romHow: 'args',
      romLabel: 'Pokémon White ROM'
    })
    expect(byId['eidos--white'].prepare?.args).toEqual([
      '--no-window',
      '--rom={input:game}'
    ])
    expect(byId['eidos--white'].extraInputs).toEqual([])

    expect(byId['whopping--big_bumpin']).toMatchObject({
      game: "Big Bumpin'",
      args: ['--game-id=big_bumpin'],
      romIds: ['4D538801'],
      supported: true,
      romHow: 'args'
    })
    expect(byId['whopping--big_bumpin'].prepare?.args).toEqual([
      '--disc2={input:game}'
    ])
  })

  it('asks the user for the files the Ghost cannot pick instead of blocking the install', () => {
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
    // Não bloqueia mais: o Ghost pede a pasta ao usuário antes de instalar.
    expect(folder.supported).toBe(true)
    expect(folder.manualInputs).toEqual([
      {
        id: 'update',
        label: 'The 1.29 update folder',
        extensions: [],
        acceptsFile: false,
        acceptsFolder: true
      }
    ])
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

  it('skips RetroBat media/saves folders and non-ROM files while preserving Mega Drive .md ROMs', async () => {
    mkdirSync(join(folder, 'snes', 'images'), { recursive: true })
    mkdirSync(join(folder, 'snes', 'videos'), { recursive: true })
    mkdirSync(join(folder, 'snes', 'manuals'), { recursive: true })
    mkdirSync(join(folder, 'saves'), { recursive: true })
    mkdirSync(join(folder, 'genesis'), { recursive: true })

    writeFileSync(join(folder, 'snes', 'images', 'mario.png'), 'png')
    writeFileSync(join(folder, 'snes', 'videos', 'mario.mp4'), 'mp4')
    writeFileSync(join(folder, 'snes', 'manuals', 'mario.pdf'), 'pdf')
    writeFileSync(join(folder, 'saves', 'mario.sav'), 'sav')
    writeFileSync(join(folder, 'snes', 'gamelist.xml'), '<xml/>')
    writeFileSync(join(folder, 'snes', 'Super Mario World (USA).sfc'), 'rom')
    writeFileSync(join(folder, 'genesis', 'Sonic The Hedgehog.md'), 'mdrom')

    const scanned = await scanRomFolder(folder)
    const names = scanned.map((f) => `${f.name}.${f.ext}`).sort()
    expect(names).toEqual([
      'Sonic The Hedgehog.md',
      'Super Mario World (USA).sfc'
    ])

    expect(isIgnoredWatchPath('snes\\images\\box.png')).toBe(true)
    expect(isIgnoredWatchPath('saves/zelda.sav')).toBe(true)
    expect(isIgnoredWatchPath('snes/gamelist.xml')).toBe(true)
    expect(isIgnoredWatchPath('switch/Mario.nsp')).toBe(false)
    expect(isIgnoredWatchPath('genesis/Sonic.md')).toBe(false)
  })
})

describe('DLC, atualização e versão do jogo que o recomp aceita', () => {
  const switchApp = (id: string, launcher: Record<string, unknown>) => ({
    ...baseApp,
    id,
    name: id,
    game: id,
    origin: 'switch',
    launcher
  })

  it('a DLC de Switch vira entrada opcional procurada pelo Ghost (ACNH)', () => {
    const { entries } = normalizeCatalog({
      apps: [
        switchApp('horizons', {
          inputs: [
            {
              id: 'game',
              role: 'game',
              label: 'Your own copy with update 3.0.3',
              formats: [
                { type: 'file', extensions: ['nup'] },
                {
                  type: 'file',
                  extensions: ['xci', 'nsp'],
                  requires: ['update', 'prod']
                }
              ],
              check: { ids: ['01006F8002326000'] }
            },
            {
              id: 'update',
              role: 'update',
              label: 'Update 3.0.3 (.nsp)',
              formats: [{ type: 'file', extensions: ['nsp'] }]
            },
            {
              id: 'dlc',
              role: 'dlc',
              optional: true,
              label:
                "Happy Home Paradise: your own add-on's .nsp (with keys), or its extracted RomFS folder",
              formats: [
                { type: 'folder' },
                { type: 'file', extensions: ['nsp'], requires: ['prod'] }
              ]
            },
            {
              id: 'prod',
              role: 'key',
              label: "Your Switch's prod.keys",
              formats: [{ type: 'file', extensions: ['keys'] }]
            }
          ],
          prepare: {
            program: ['acnh_prepare.exe'],
            args: [
              '{input:game}',
              '--update={input:update}',
              '--dlc={input:dlc}',
              '--prod-keys={input:prod}'
            ]
          },
          start: { program: ['acnh.exe'], args: [] }
        })
      ]
    })
    const entry = entries[0]
    expect(entry.supported).toBe(true)
    expect(entry.autoInputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'update', kind: 'switch-update' }),
        {
          id: 'dlc',
          kind: 'switch-dlc',
          label: expect.stringContaining('Happy Home Paradise'),
          extensions: ['nsp'],
          name: 'Happy Home Paradise',
          optional: true
        }
      ])
    )
    expect(entry.contentNeeds).toEqual([
      expect.objectContaining({
        kind: 'game',
        titleId: '01006F8002326000',
        versions: ['3.0.3'],
        extensions: ['nup', 'xci', 'nsp']
      }),
      expect.objectContaining({
        kind: 'update',
        id: 'update',
        titleId: '01006F8002326800',
        versions: ['3.0.3'],
        extensions: ['nsp'],
        optional: false
      }),
      expect.objectContaining({
        kind: 'dlc',
        id: 'dlc',
        name: 'Happy Home Paradise',
        titleId: '01006F8002327…',
        optional: true
      }),
      expect.objectContaining({ kind: 'keys', id: 'prod', name: 'prod.keys' })
    ])
  })

  it('pasta do jogo com DLCs em aoc1/aoc2 (BotW): o Ghost monta as pastas', () => {
    const { entries } = normalizeCatalog({
      apps: [
        switchApp('savage', {
          inputs: [
            {
              id: 'game',
              role: 'game',
              label:
                'Your own extracted copy, version 1.9.0: the folder with exefs and romfs (and the DLC folders aoc1 and aoc2, if you have them).',
              formats: [{ type: 'folder' }]
            }
          ],
          prepare: { program: ['sw.exe'], args: ['--game', '{game}'] },
          start: { program: ['sw.exe'], args: ['--game'] }
        })
      ]
    })
    expect(entries[0].romSwitchFs).toEqual({ buildIds: [], dlcFolders: true })
    expect(entries[0].contentNeeds).toEqual([
      expect.objectContaining({ kind: 'game', versions: ['1.9.0'] }),
      expect.objectContaining({ kind: 'dlc', id: 'aoc', optional: true })
    ])
  })

  it('tira o nome da DLC do texto do recomp', () => {
    expect(dlcNameFromLabel('Booster Course Pass (optional NSP/NSZ)')).toBe(
      'Booster Course Pass'
    )
    expect(dlcNameFromLabel('Your DLC dump (.nup), if you have it')).toBe(
      undefined
    )
  })

  it('reconhece o ID de DLC do jogo', () => {
    expect(isDlcOf('01006F8002326000', '01006F80023273E8')).toBe(true)
    expect(isDlcOf('01006F8002326000', '01006F8002326800')).toBe(false)
    expect(isDlcOf('01006F8002326000', '01006F8002327000')).toBe(false)
    expect(isDlcOf('01007EF00011E000', '01007EF00011F002')).toBe(true)
  })

  it('acha as DLCs na pasta de ROMs, uma por ID, e escolhe a citada pelo recomp', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ghost-dlc-'))
    try {
      const folder = join(root, 'switch updates e dlcs', 'Animal Crossing')
      mkdirSync(join(folder, 'old'), { recursive: true })
      const put = (path: string, bytes: number) =>
        writeFileSync(path, Buffer.alloc(bytes))
      put(
        join(folder, 'ACNH - Happy Home Paradise [01006F80023273E8][v0].nsp'),
        300
      )
      put(
        join(
          folder,
          'old',
          'ACNH [Happy Home Paradise DLC][01006F80023273E8][v0].nsp'
        ),
        300
      )
      put(join(folder, 'ACNH - Member Items [01006F800232712D][v0].nsp'), 10)
      put(join(folder, 'ACNH [01006F8002326800][v2228224].nsp'), 50)
      put(join(root, 'Outro Jogo [0100F2C0115B7001][v0].nsp'), 10)

      const dlcs = await findDlcs(root, '01006F8002326000')
      expect(dlcs.map((dlc) => dlc.titleId)).toEqual([
        '01006f800232712d',
        '01006f80023273e8'
      ])
      // A cópia fora de "old" ganha.
      expect(dlcs[1].path).not.toContain(`${sep}old${sep}`)

      const rom = join(root, 'ACNH [01006F8002326000][v0].nsp')
      put(rom, 1)
      const chosen = await chooseSwitchDlc({
        rom,
        romsDirectory: root,
        name: 'Happy Home Paradise'
      })
      expect(chosen?.titleId).toBe('01006f80023273e8')
      // Sem nome citado, fica a maior.
      const any = await chooseSwitchDlc({ rom, romsDirectory: root })
      expect(any?.titleId).toBe('01006f80023273e8')
      // Já usada por outra entrada: sobra a outra DLC.
      const other = await chooseSwitchDlc({
        rom,
        romsDirectory: root,
        used: new Set([chosen!.path])
      })
      expect(other?.titleId).toBe('01006f800232712d')
      // Jogo sem DLC na pasta: nada, sem erro.
      expect(
        await chooseSwitchDlc({
          rom: join(root, 'Jogo [0100000000010000][v0].nsp'),
          romsDirectory: root
        })
      ).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('a tela do recomp lista o que falta e o que foi usado', () => {
    const needs = [
      {
        kind: 'update' as const,
        id: 'update',
        versions: ['2.3.0'],
        optional: false
      },
      {
        kind: 'dlc' as const,
        id: 'dlc',
        name: 'Happy Home Paradise',
        optional: true
      }
    ]
    const item = (installed: Record<string, unknown>) =>
      ({
        id: 'x',
        contentNeeds: needs,
        installed: { id: 'x', directory: 'N:/x', ...installed }
      }) as unknown as RecompListItem

    // Instalado antes desta verificação: DLC ainda não procurada.
    const before = contentStatus(
      item({ prepared: true, inputs: { update: 'T:/u.nsp' } })
    )
    expect(before?.incomplete).toBe(false)
    expect(before?.unchecked).toBe(true)
    expect(before?.lines.map((line) => line.state)).toEqual([
      'found',
      'unchecked'
    ])

    // Preparado de novo sem a DLC na pasta de ROMs: incompleta, DLC opcional.
    const missing = contentStatus(
      item({
        prepared: true,
        inputs: { update: 'T:/u.nsp' },
        missing: [needs[1]]
      })
    )
    expect(missing?.incomplete).toBe(true)
    expect(needText(missing!.lines[1].need)).toBe('DLC Happy Home Paradise')

    // Atualização obrigatória na versão errada (Jamboree): aparece com a versão pedida.
    const blocked = contentStatus(
      item({ prepared: false, missing: [needs[0]] })
    )
    expect(blocked?.lines[0]).toMatchObject({ state: 'missing' })
    expect(needText(blocked!.lines[0].need)).toBe('Atualização 2.3.0')

    // Tudo usado: completa.
    const done = contentStatus(
      item({ prepared: true, inputs: { update: 'T:/u.nsp', dlc: 'T:/d.nsp' } })
    )
    expect(done).toMatchObject({ incomplete: false, unchecked: false })
  })
})

describe('nenhum conteúdo extra ignorado', () => {
  it('entrada que o Ghost não preenche aparece como "não conferida", não some', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...baseApp,
          id: 'aod',
          name: 'Age of Decomp',
          game: 'AoI',
          origin: 'switch2',
          launcher: {
            inputs: [
              {
                id: 'nup',
                role: 'game',
                label: 'Your .nup with update 1.0.3',
                formats: [{ type: 'file', extensions: ['nup'] }],
                check: { ids: ['04003F40232DE000'] }
              },
              {
                id: 'dlc',
                role: 'dlc',
                optional: true,
                label: 'Your DLC dump (.nup), if you have it',
                formats: [{ type: 'file', extensions: ['nup'] }]
              },
              {
                // DLSS agora é preenchido pelo Ghost (nvidia-dlss); o pacote HD continua sendo entrada que ele não preenche.
                id: 'hd',
                optional: true,
                label: 'HD texture pack folder',
                formats: [{ type: 'folder' }]
              }
            ],
            prepare: {
              program: ['aod.exe'],
              args: ['{input:nup}', '--dlc={input:dlc}', '--hd={input:hd}']
            },
            start: { program: ['aod.exe'], args: [] }
          }
        }
      ]
    })
    const needs = entries[0].contentNeeds || []
    expect(needs.map((need) => need.kind)).toEqual(['game', 'dlc', 'other'])
    expect(needs[1]).toMatchObject({
      titleId: '04003F40232DF…',
      extensions: ['nup']
    })
    expect(needs[2]).toMatchObject({ id: 'hd', optional: true })
    // Entrada do jogo com id próprio ("nup"): a ROM associada entra no argumento (antes ficava vazio e o
    // Age of Decomp falhava com "cannot read this file as a .nup").
    expect(entries[0].romHow).toBe('args')
    expect(
      fillArgs(
        entries[0].prepare!.args,
        'I:/r',
        'T:/roms/AoI.nup',
        undefined,
        {}
      )
    ).toEqual(['T:/roms/AoI.nup'])
    expect(entries[0].autoInputs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'dlc',
          kind: 'switch-dlc',
          extensions: ['nup']
        })
      ])
    )
  })

  it('repete --dlc um por DLC e reconhece a ajuda que diz "repeatable"', () => {
    const args = fillArgs(
      ['{input:game}', '--dlc={input:dlc}', '--out', 'x'],
      'I:/r',
      'R:/g.nsp',
      'I:/r/data',
      {
        dlc: 'D:/hhp.nsp',
        'dlc#3': 'D:/c.nsp',
        'dlc#2': 'D:/b.nsp'
      }
    )
    expect(args).toEqual([
      'R:/g.nsp',
      '--dlc=D:/hhp.nsp',
      '--dlc=D:/b.nsp',
      '--dlc=D:/c.nsp',
      '--out',
      'x'
    ])
    // Sem DLC: o argumento sai.
    expect(
      fillArgs(['--dlc={input:dlc}'], 'I:/r', 'R:/g.nsp', undefined, {})
    ).toEqual([])
    expect(joinedFlag(['--dlc={input:dlc}'], 'dlc')).toBe('--dlc')
    expect(joinedFlag(['{input:dlc1}'], 'dlc1')).toBeUndefined()
    const help = [
      'usage: acnh_prepare --exefs DIR --romfs DIR [--dlc DIR[:index]]... --out DIR',
      "  --dlc DIR[:index]   add-on content's RomFS (Happy Home Paradise: index 1000, the default when its folder's name",
      '                      does not say); repeatable (also as --dlc=DIR)'
    ].join('\n')
    expect(helpSaysRepeatable(help, '--dlc')).toBe(true)
    expect(helpSaysRepeatable('  --dlc FILE   the add-on .nsp', '--dlc')).toBe(
      false
    )
    expect(MULTI_DLC_RECOMPS.has('horizons')).toBe(true)
  })

  const acnhEntry = {
    id: 'horizons',
    name: 'Project Horizons',
    game: 'ACNH',
    romIds: ['01006F8002326000'],
    prepare: { programs: [], args: ['--dlc={input:dlc}'], env: {} },
    autoInputs: [
      {
        id: 'dlc',
        kind: 'switch-dlc',
        name: 'Happy Home Paradise',
        optional: true
      }
    ]
  } as unknown as RecompEntry
  const dlc = (titleId: string, name: string) => ({
    path: `T:/roms/switch updates e dlcs/ACNH - ${name} [${titleId}][v0].nsp`,
    titleId: titleId.toLowerCase(),
    version: 0,
    size: 1
  })
  const hhp = dlc('01006F80023273E8', 'Happy Home Paradise')
  const ticket = dlc('01006F800232712C', 'Special Order Ticket')

  it('reavaliação ao abrir: acha DLC aceita e não usada, e DLC que o recomp não declara', () => {
    const installed = {
      id: 'horizons',
      prepared: true,
      rom: 'T:/roms/switch/ACNH [01006F8002326000].nsp',
      inputs: { update: 'T:/u.nsp' }
    } as unknown as RecompInstalled
    const check = evaluateContent(acnhEntry, installed, [hhp], 'T:/roms')
    expect(check.unusedDlcs.map((item) => item.name)).toEqual([
      'Happy Home Paradise'
    ])
    // Uma entrada de DLC e o recomp sem --dlc repetido: só uma DLC conta.
    expect(
      evaluateContent(acnhEntry, installed, [hhp, ticket], 'T:/roms').unusedDlcs
    ).toHaveLength(1)
    // Com várias DLCs aceitas (multiDlc): todas.
    expect(
      evaluateContent(
        acnhEntry,
        { ...installed, multiDlc: true },
        [hhp, ticket],
        'T:/roms'
      ).unusedDlcs
    ).toHaveLength(2)
    // Já usada: nada a fazer.
    const used = { ...installed, inputs: { dlc: hhp.path } } as RecompInstalled
    expect(
      evaluateContent(acnhEntry, used, [hhp], 'T:/roms').unusedDlcs
    ).toEqual([])
    // Recomp sem DLC declarada (ex.: Hotel Luigi): aparece como não declarada, não como não usada.
    const plain = { ...acnhEntry, autoInputs: [] } as unknown as RecompEntry
    const other = evaluateContent(plain, installed, [hhp], 'T:/roms')
    expect(other.unusedDlcs).toEqual([])
    expect(other.undeclaredDlcs).toHaveLength(1)
    // A tela mostra a DLC como "na pasta de ROMs, ainda não aplicada".
    const status = contentStatus({
      id: 'horizons',
      contentNeeds: [
        { kind: 'dlc', id: 'dlc', name: 'Happy Home Paradise', optional: true }
      ],
      installed: { ...installed, contentCheck: check }
    } as unknown as RecompListItem)
    expect(status?.actionable).toBe(true)
    expect(status?.lines.some((line) => line.state === 'unused')).toBe(true)
  })

  it('parou por falta da atualização: tenta de novo só quando chega atualização nova na pasta de ROMs', () => {
    const jamboree = {
      id: 'openjamboree-2',
      prepared: false,
      rom: 'T:/roms/switch/Jamboree [0100965017338000].nsp',
      inputs: {}
    } as unknown as RecompInstalled
    const failure =
      'Este recomp aceita a atualização 2.3.0 do jogo, e a que está na pasta de ROMs é a 2.4.0, 1.1.0.'
    const have = [
      'T:/roms/switch updates e dlcs/Jamboree [0100965017338800][v524288].nsp',
      'T:/roms/switch updates e dlcs/Jamboree [0100965017338800][v65536].nsp'
    ]
    const idle = { running: false, busy: false }
    // Primeira vez: com esses arquivos já falhou, só guarda.
    expect(updateRetry(jamboree, have, failure, idle)).toBe('remember')
    const seen = {
      ...jamboree,
      autoUpdate: {
        signature: have
          .map((path) => path.toLowerCase())
          .sort()
          .join('|'),
        status: 'failed' as const,
        at: ''
      }
    }
    expect(updateRetry(seen, have, failure, idle)).toBeUndefined()
    // O 2.3.0 chegou numa subpasta qualquer: tenta uma vez.
    const more = [
      ...have,
      'T:/roms/outra pasta/Jamboree [0100965017338800][v458752].nsp'
    ]
    expect(updateRetry(seen, more, failure, idle)).toBe('queue')
    // Jogo aberto, fila ocupada, já pronto ou falha que não é da atualização: não mexe.
    expect(
      updateRetry(seen, more, failure, { running: true, busy: false })
    ).toBeUndefined()
    expect(
      updateRetry({ ...seen, prepared: true }, more, failure, idle)
    ).toBeUndefined()
    expect(
      updateRetry(seen, more, 'A ROM associada não serve', idle)
    ).toBeUndefined()
  })

  it('prepara de novo sozinho uma vez só por conjunto de arquivos (sem loop)', () => {
    const installed = {
      id: 'horizons',
      prepared: true,
      rom: 'T:/roms/switch/ACNH.nsp',
      inputs: {}
    } as unknown as RecompInstalled
    const check = evaluateContent(acnhEntry, installed, [hhp], 'T:/roms')
    const idle = { running: false, busy: false }
    expect(shouldAutoPrepare(installed, check, idle)).toBe(true)
    // Jogo aberto ou fila ocupada: espera.
    expect(
      shouldAutoPrepare(installed, check, { running: true, busy: false })
    ).toBe(false)
    expect(
      shouldAutoPrepare(installed, check, { running: false, busy: true })
    ).toBe(false)
    // Já tentou com esses arquivos (falhou ou não): não tenta de novo.
    for (const status of ['queued', 'done', 'failed'] as const)
      expect(
        shouldAutoPrepare(
          {
            ...installed,
            autoContent: { signature: contentSignature(check), status, at: '' }
          },
          check,
          idle
        )
      ).toBe(false)
    // DLC recusada pelo recomp numa preparação: não conta mais como não usada.
    const refused = {
      ...installed,
      missing: [
        {
          kind: 'dlc',
          id: 'dlc',
          label: `o recomp não aceitou ${hhp.path.split('/').pop()}`,
          optional: true
        }
      ]
    } as RecompInstalled
    expect(
      evaluateContent(acnhEntry, refused, [hhp], 'T:/roms').unusedDlcs
    ).toEqual([])
    // Arquivo novo (outra DLC): assinatura nova, tenta uma vez.
    const next = evaluateContent(
      acnhEntry,
      { ...installed, multiDlc: true },
      [hhp, ticket],
      'T:/roms'
    )
    expect(
      shouldAutoPrepare(
        {
          ...installed,
          autoContent: {
            signature: contentSignature(check),
            status: 'failed',
            at: ''
          }
        },
        next,
        idle
      )
    ).toBe(true)
    // Jogo ainda não preparado: não entra aqui (fica o card "Precisa preparar").
    expect(
      shouldAutoPrepare({ ...installed, prepared: false }, check, idle)
    ).toBe(false)
  })

  it('a ordem das DLCs põe a citada pelo recomp primeiro', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ghost-dlcs-'))
    try {
      writeFileSync(
        join(root, 'ACNH - Ticket [01006F800232712C][v0].nsp'),
        Buffer.alloc(900)
      )
      writeFileSync(
        join(root, 'ACNH - Happy Home Paradise [01006F80023273E8][v0].nsp'),
        Buffer.alloc(10)
      )
      const ranked = await rankSwitchDlcs({
        rom: join(root, 'ACNH [01006F8002326000].nsp'),
        romsDirectory: root,
        name: 'Happy Home Paradise'
      })
      expect(ranked.map((item) => item.titleId)).toEqual([
        '01006f80023273e8',
        '01006f800232712c'
      ])
      expect(dlcNameFromFile(ranked[0].path)).toBe('Happy Home Paradise')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('detecta e normaliza ROM 3DS (.3ds/.cxi) já descriptografada mas sem flag NoCrypto, preservando a original e ignorando criptografadas', async () => {
    const root = mkdtempSync(join(tmpdir(), 'ghost-3ds-nocrypto-'))
    const buildNcch = (opts: {
      flag7: number
      corruptPayload?: boolean
    }): Buffer => {
      const unit = 0x200
      const exhdr = Buffer.alloc(0x400, 0x41)
      exhdr.write('BIGRED\0\0', 0, 'ascii')
      const exefs = Buffer.alloc(unit, 0x42)
      exefs.write('.code\0\0\0', 0, 'ascii')
      const romfs = Buffer.alloc(unit, 0x43)
      romfs.write('IVFC', 0, 'ascii')

      const ncch = Buffer.alloc(0x1000)
      ncch.write('NCCH', 0x100, 'ascii')
      ncch.writeUInt32LE(ncch.length / unit, 0x104)
      ncch.writeUInt32LE(exhdr.length, 0x180)
      ncch[0x18e] = 0 // media unit = 512
      ncch[0x18f] = opts.flag7
      ncch.writeUInt32LE(0x600 / unit, 0x1a0) // exefs off
      ncch.writeUInt32LE(1, 0x1a4) // exefs size
      ncch.writeUInt32LE(1, 0x1a8) // exefs hash size
      ncch.writeUInt32LE(0x800 / unit, 0x1b0) // romfs off
      ncch.writeUInt32LE(1, 0x1b4) // romfs size
      ncch.writeUInt32LE(1, 0x1b8) // romfs hash size

      createHash('sha256').update(exhdr).digest().copy(ncch, 0x160)
      createHash('sha256').update(exefs).digest().copy(ncch, 0x1c0)
      createHash('sha256').update(romfs).digest().copy(ncch, 0x1e0)

      if (opts.corruptPayload) exhdr[0] ^= 0xff
      exhdr.copy(ncch, 0x200)
      exefs.copy(ncch, 0x600)
      romfs.copy(ncch, 0x800)
      return ncch
    }
    const wrapNcsd = (ncch: Buffer): Buffer => {
      const ncsd = Buffer.alloc(0x4000 + ncch.length)
      ncsd.write('NCSD', 0x100, 'ascii')
      ncsd[0x18e] = 0 // media unit = 512
      ncsd.writeUInt32LE(0x4000 / 0x200, 0x120)
      ncsd.writeUInt32LE(ncch.length / 0x200, 0x124)
      ncch.copy(ncsd, 0x4000)
      return ncsd
    }
    try {
      const missingFlag3ds = join(root, 'NSMB2 (Europe) Decrypted.3ds')
      writeFileSync(missingFlag3ds, wrapNcsd(buildNcch({ flag7: 0x00 })))
      expect(await inspect3dsMissingNoCryptoFlag(missingFlag3ds)).toEqual({
        ncchOffset: 0x4000,
        flagOffset: 0x418f
      })

      const fixedDir = join(root, 'rom-fixed')
      const normalized = await normalize3dsNoCryptoRom(missingFlag3ds, fixedDir)
      expect(normalized.fixed).toBe(true)
      expect(normalized.path).not.toBe(missingFlag3ds)
      // Cópia tem o bit NoCrypto (0x04) ligado; original permanece intacta.
      expect(readFileSync(normalized.path)[0x418f] & 0x04).toBe(0x04)
      expect(readFileSync(missingFlag3ds)[0x418f]).toBe(0x00)
      expect(
        await inspect3dsMissingNoCryptoFlag(normalized.path)
      ).toBeUndefined()

      // ROM realmente criptografada (hashes não batem em texto claro): nunca é alterada.
      const encrypted3ds = join(root, 'NSMB2 Encrypted.3ds')
      writeFileSync(
        encrypted3ds,
        wrapNcsd(buildNcch({ flag7: 0x00, corruptPayload: true }))
      )
      expect(await inspect3dsMissingNoCryptoFlag(encrypted3ds)).toBeUndefined()
      expect(await normalize3dsNoCryptoRom(encrypted3ds, fixedDir)).toEqual({
        path: encrypted3ds,
        fixed: false
      })

      // .cxi (NCCH puro) sem flag também é detectado no offset 0x18F.
      const cxiPath = join(root, 'NSMB2.cxi')
      writeFileSync(cxiPath, buildNcch({ flag7: 0x00 }))
      expect(await inspect3dsMissingNoCryptoFlag(cxiPath)).toEqual({
        ncchOffset: 0,
        flagOffset: 0x18f
      })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
