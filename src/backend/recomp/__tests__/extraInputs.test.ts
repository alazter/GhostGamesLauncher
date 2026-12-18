import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { nameFromLabel, normalizeCatalog } from '../catalog'
import { findBios, findExtraFile, matchRom, scanRomFolder } from '../roms'

const app = (id: string, origin: string, inputs: object[], args: string[]) => ({
  id,
  name: id,
  game: id,
  origin,
  repo: 'dev/game',
  tag: 'v1',
  version: '1',
  systems: ['windows'],
  assets: { windows: 'Game.zip' },
  files: { windows: { name: 'Game.zip', sha256: 'ABC', scan: 'green' } },
  launcher: {
    inputs,
    start: { program: ['game.exe'] },
    prepare: { program: ['setup.exe'], args }
  }
})

const entryOf = (raw: object) => {
  const { entries } = normalizeCatalog({ origins: [], apps: [raw] })
  return entries[0]
}

describe('arquivos extras que o recomp pede', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-extras-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))
  const put = (path: string, bytes: Buffer | string = 'x'.repeat(1024)) => {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), bytes)
  }

  it('tira o nome do jogo do texto da entrada', () => {
    expect(nameFromLabel("Your Big Bumpin' disc image.")).toBe("Big Bumpin'")
    expect(nameFromLabel('Title Update 2 for Angry Birds Trilogy.')).toBe(
      'Angry Birds Trilogy'
    )
    expect(
      nameFromLabel(
        'Your ROM of Dragon Ball Z: The Legacy of Goku II (USA): the .gba file'
      )
    ).toBe('Dragon Ball Z: The Legacy of Goku II')
    expect(
      nameFromLabel(
        'The 1.01 update package: UP0082-BLUS31197_00-DOD3PATCH0000000-A0101-V0101-PE.pkg (172 MB)'
      )
    ).toBeUndefined()
    expect(nameFromLabel('Title Update 3')).toBeUndefined()
  })

  it('libera o recomp de vários discos e acha o disco 2 sem repetir o disco 1', async () => {
    const entry = entryOf(
      app(
        'parasite',
        'ps1',
        [
          {
            id: 'disc1',
            role: 'disc',
            label: 'Disc 1',
            formats: [{ type: 'file', extensions: ['chd'] }]
          },
          {
            id: 'disc2',
            role: 'disc',
            label: 'Your dump of Parasite Eve II (USA), disc 2',
            formats: [{ type: 'file', extensions: ['chd'] }]
          }
        ],
        ['--a={input:disc1}', '--b={input:disc2}']
      )
    )
    expect(entry.supported).toBe(true)
    const disc2 = entry.autoInputs!.find((input) => input.id === 'disc2')!
    expect(disc2).toMatchObject({ kind: 'rom', disc: 2, name: undefined })
    put('psx/Parasite Eve II (USA) (Disc 1).chd')
    put('psx/Parasite Eve II (USA) (Disc 2).chd')
    put('psx/Parasite Eve (USA) (Disc 2).chd')
    const files = await scanRomFolder(folder)
    const disc1 = join(folder, 'psx', 'Parasite Eve II (USA) (Disc 1).chd')
    expect(
      await findExtraFile(
        { ...entry, game: 'Parasite Eve II' },
        disc2,
        files,
        new Set([disc1])
      )
    ).toBe(join(folder, 'psx', 'Parasite Eve II (USA) (Disc 2).chd'))
  })

  it('acha cada jogo da coletânea pelo nome, sem trocar um pelo outro', async () => {
    const entry = entryOf(
      app(
        'goku',
        'gba',
        [
          {
            id: 'rom-log',
            label:
              'Your ROM of Dragon Ball Z: The Legacy of Goku (USA): the .gba file',
            formats: [{ type: 'file', extensions: ['gba', 'zip'] }]
          },
          {
            id: 'rom-log2',
            label:
              'Your ROM of Dragon Ball Z: The Legacy of Goku II (USA): the .gba file',
            formats: [{ type: 'file', extensions: ['gba', 'zip'] }]
          }
        ],
        ['--rom={input:rom-log}', '--rom={input:rom-log2}']
      )
    )
    expect(entry.supported).toBe(true)
    put('gba/Dragon Ball Z - The Legacy of Goku II (USA).zip')
    put('gba/Dragon Ball Z - The Legacy of Goku (USA).zip')
    const files = await scanRomFolder(folder)
    const used = new Set<string>()
    const found = []
    for (const input of entry.autoInputs!) {
      const path = await findExtraFile(entry, input, files, used)
      found.push(path)
      if (path) used.add(path)
    }
    expect(found).toEqual([
      join(folder, 'gba', 'Dragon Ball Z - The Legacy of Goku (USA).zip'),
      join(folder, 'gba', 'Dragon Ball Z - The Legacy of Goku II (USA).zip')
    ])
  })

  it('acha a Title Update do Xbox 360 pelo cabeçalho do pacote', async () => {
    const entry = entryOf(
      app(
        'kaloki',
        'x360',
        [
          {
            id: 'game',
            label: 'Your Outpost Kaloki X package from Xbox Live Arcade.',
            check: { ids: ['584107DB'] }
          },
          {
            id: 'update',
            role: 'update',
            label: 'Title Update 2 for Outpost Kaloki X.',
            check: { ids: ['584107DB'] }
          }
        ],
        ['--game={input:game}', '--update={input:update}']
      )
    )
    expect(entry.supported).toBe(true)
    const stfs = (type: number) => {
      const head = Buffer.alloc(0x10000)
      head.write('LIVE', 0, 'latin1')
      head.writeUInt32BE(type, 0x344)
      head.writeUInt32BE(0x584107db, 0x360)
      return head
    }
    put('xbox360/584107DB000D0000ABCDEF', stfs(0x000d0000))
    put('xbox360/TU_1C422DA_0000004000000.00000000000G1', stfs(0x000b0000))
    const files = await scanRomFolder(folder)
    const update = entry.autoInputs!.find((input) => input.id === 'update')!
    expect(await findExtraFile(entry, update, files, new Set())).toBe(
      join(folder, 'xbox360', 'TU_1C422DA_0000004000000.00000000000G1')
    )
  })

  it('acha o pacote XBLA sem extensão mesmo quando o recomp cita .iso/.xex (Battlefield 1943)', async () => {
    const entry = entryOf(
      app(
        'bf1943',
        'x360',
        [
          {
            id: 'game',
            label:
              'Your Battlefield 1943 (Xbox 360) package: the single file in 5841097E\\000D0000.',
            formats: [{ type: 'file', extensions: ['iso', 'xex'] }],
            check: { ids: ['5841097E'] }
          }
        ],
        ['--install_game={input:game}']
      )
    )
    const head = Buffer.alloc(0x10000)
    head.write('LIVE', 0, 'latin1')
    head.writeUInt32BE(0x000d0000, 0x344)
    head.writeUInt32BE(0x5841097e, 0x360)
    const rel =
      'xbox360/Battlefield 1943 (World) (XBLA)/5841097E/000D0000/945CD965D6B2B2584A9C06CE16F38A075A6D390558'
    put(rel, head)
    const match = await matchRom(entry, await scanRomFolder(folder))
    expect(match?.path).toBe(join(folder, rel))
  })

  it('em formato da plataforma que o recomp não cita, só aceita com o conteúdo confirmando (dump), nunca só pelo nome', async () => {
    const withDump = entryOf(
      app(
        'supergame',
        'snes',
        [
          {
            id: 'game',
            label: 'Your Super Game (USA) ROM.',
            formats: [{ type: 'file', extensions: ['sfc'] }],
            dumps: [{ name: 'Super Game (USA)', size: 4096, crc32: '02fb8d56' }]
          }
        ],
        ['--rom={input:game}']
      )
    )
    put('snes/qualquer nome.smc', 'S'.repeat(4096))
    const files = await scanRomFolder(folder)
    expect((await matchRom(withDump, files))?.path).toBe(
      join(folder, 'snes', 'qualquer nome.smc')
    )

    const nameOnly = entryOf(
      app(
        'othergame',
        'snes',
        [
          {
            id: 'game',
            label: 'Your Other Game (USA) ROM.',
            formats: [{ type: 'file', extensions: ['sfc'] }]
          }
        ],
        ['--rom={input:game}']
      )
    )
    put('snes/Other Game (USA).smc', 'O'.repeat(4096))
    expect(await matchRom(nameOnly, await scanRomFolder(folder))).toBeUndefined()
  })

  it('acha o arquivo citado pelo nome exato e a BIOS do Saturn na pasta bios', async () => {
    const entry = entryOf(
      app(
        'baroque',
        'saturn',
        [
          {
            id: 'disc',
            role: 'disc',
            label: 'Baroque (Japan): your disc image',
            formats: [{ type: 'file', extensions: ['cue'] }]
          },
          {
            id: 'bios',
            role: 'game',
            label:
              'Your Sega Saturn BIOS (512 KB .bin). A Japanese one is recommended for this game.',
            formats: [{ type: 'file', extensions: ['bin'] }]
          }
        ],
        ['-Disc', '{input:disc}', '-Bios', '{input:bios}']
      )
    )
    expect(entry.supported).toBe(true)
    expect(entry.autoInputs).toEqual([
      expect.objectContaining({ id: 'bios', kind: 'bios' })
    ])
    put('roms/saturn/Baroque (Japan).cue')
    put('bios/mpr-17933.bin')
    put('bios/sega_101.bin')
    expect(
      await findBios(
        join(folder, 'roms'),
        'saturn',
        entry.autoInputs![0].label,
        ['bin']
      )
    ).toBe(join(folder, 'bios', 'sega_101.bin'))
  })
})

describe('nome do jogo diferente do nome do recomp', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-titles-'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('acha o Mario Wonder do Switch 2 para o Wondershot, mesmo com "Wonders" no arquivo', async () => {
    const entry = entryOf({
      ...app(
        'wondershot',
        'switch2',
        [
          {
            id: 'game',
            role: 'game',
            label:
              'Your copy of Super Mario Bros. Wonder â€“ Nintendo Switch 2 Edition, as a .nup or an extracted folder containing exefs and romfs (build ec47e6f8).',
            formats: [{ type: 'file', extensions: ['nup'] }, { type: 'folder' }]
          }
        ],
        ['--game={input:game}']
      ),
      name: 'Wondershot (Super Mario Bros. Wonder Switch 2 Edition)',
      game: 'Wondershot'
    })
    expect(entry.romLabel).toContain('Wonder – Nintendo Switch 2 Edition')
    mkdirSync(join(folder, 'switch2'))
    mkdirSync(join(folder, 'switch'))
    writeFileSync(
      join(
        folder,
        'switch2',
        'Super Mario Bros Wonders Switch 2 Edition [010015100B514000].nup'
      ),
      'x'
    )
    writeFileSync(
      join(
        folder,
        'switch',
        'Super Mario Bros. Wonder [010015100B514000][v0].nsp'
      ),
      'x'
    )
    const match = await matchRom(entry, await scanRomFolder(folder))
    expect(match?.path).toBe(
      join(
        folder,
        'switch2',
        'Super Mario Bros Wonders Switch 2 Edition [010015100B514000].nup'
      )
    )
  })
})
