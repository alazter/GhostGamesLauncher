import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { archiveCommand, listArchive } from 'backend/plugins/archiveReader'
import { normalizeCatalog } from '../catalog'
import {
  findRomCompanions,
  findRomGameFolder,
  isFlattenedRom,
  restoreRomLayout,
  romFolderCheckFile
} from '../romFolder'

jest.mock('backend/plugins/archiveReader', () => ({
  listArchive: jest.fn(),
  archiveCommand: jest.fn()
}))

const TOP = 'GT7 PC Port'
// Pacote como o do GT7 (jogo em "Gran Turismo 7/Game", módulos e fontes ao lado), com nomes repetidos.
const PACKAGE: Array<[string, string]> = [
  [`${TOP}/README.txt`, 'leia'],
  [`${TOP}/Gran Turismo 7/Game/eboot.bin`, 'EBOOT'],
  [`${TOP}/Gran Turismo 7/Game/libSceSecure.prx`, 'game-secure'],
  [`${TOP}/Gran Turismo 7/Game/sce_sys/param.sfo`, 'SFO'],
  [`${TOP}/Gran Turismo 7/Game/sce_module/libc.prx`, 'game-libc'],
  [`${TOP}/Gran Turismo 7/Game/contents/gt44.vol`, 'VOL'.repeat(50)],
  [`${TOP}/Gran Turismo 7/Modules/libc.prx`, 'mod-libc!'],
  [`${TOP}/Gran Turismo 7/Modules/libSceSecure.prx`, 'mod-secure!'],
  [`${TOP}/Gran Turismo 7/Modules/libSceFont.sprx`, 'font-module'],
  [`${TOP}/Gran Turismo 7/Fonts/font/SST-Roman.otf`, 'sst'],
  [`${TOP}/Gran Turismo 7/Fonts/font2/PS4Icon.ttf`, 'icon'],
  [`${TOP}/Launcher/README.txt`, 'launcher readme']
]

describe('pasta do jogo de PS4 dentro de um .zip', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-romfolder-'))
    jest.mocked(listArchive).mockResolvedValue({
      tool: { kind: '7zip', path: '7z.exe' },
      entries: PACKAGE.map(([name, data]) => ({
        name,
        size: Buffer.byteLength(data)
      })),
      bytes: 0
    })
    // "Extrair de novo" só os arquivos pedidos, nos caminhos certos.
    jest.mocked(archiveCommand).mockImplementation(async (_tool, args) => {
      const names = args.slice(args.indexOf('--') + 2)
      for (const name of names) {
        const original = PACKAGE.find(
          ([path]) => path === name.replace(/\\/g, '/')
        )
        if (!original) continue
        const target = join(folder, ...original[0].split('/'))
        mkdirSync(join(target, '..'), { recursive: true })
        writeFileSync(target, original[1])
      }
      return ''
    })
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const extractFlat = () => {
    // O que a versão antiga fazia: tudo solto na raiz, o último de mesmo nome sobrescrevendo os outros.
    for (const [name, data] of PACKAGE)
      writeFileSync(join(folder, name.split('/').pop()!), data)
  }
  const extractTree = () => {
    for (const [name, data] of PACKAGE) {
      const target = join(folder, ...name.split('/'))
      mkdirSync(join(target, '..'), { recursive: true })
      writeFileSync(target, data)
    }
  }

  it('acha a pasta do jogo, os módulos e as fontes do pacote', async () => {
    extractTree()
    const game = await findRomGameFolder(folder, 'eboot.bin')
    expect(game).toBe(join(folder, TOP, 'Gran Turismo 7', 'Game'))
    expect(await findRomCompanions(folder, game!)).toEqual({
      modules: join(folder, TOP, 'Gran Turismo 7', 'Modules'),
      fonts: join(folder, TOP, 'Gran Turismo 7', 'Fonts')
    })
    expect(await isFlattenedRom(folder, 'eboot.bin')).toBe(false)
  })

  it('refaz as pastas de um pacote achatado movendo e extraindo só o que se perdeu', async () => {
    extractFlat()
    expect(await isFlattenedRom(folder, 'eboot.bin')).toBe(true)
    const result = await restoreRomLayout(folder, 'pacote.zip')
    // Repetidos (libc.prx, libSceSecure.prx, README.txt) voltam do pacote; o resto é movido.
    expect(result.extracted).toBeGreaterThan(0)
    expect(result.moved).toBeGreaterThan(0)
    for (const [name, data] of PACKAGE)
      expect(readFileSync(join(folder, ...name.split('/')), 'utf8')).toBe(data)
    expect(existsSync(join(folder, 'gt44.vol'))).toBe(false)
    const game = await findRomGameFolder(folder, 'eboot.bin')
    expect(game).toBe(join(folder, TOP, 'Gran Turismo 7', 'Game'))
    // Só os que se perderam foram pedidos ao 7-Zip, nunca o jogo inteiro.
    const asked = jest
      .mocked(archiveCommand)
      .mock.calls.flatMap(([, args]) => args.slice(args.indexOf('--') + 2))
    expect(asked).not.toContain(
      `${TOP}\\Gran Turismo 7\\Game\\contents\\gt44.vol`
    )
  })
})

describe('catálogo: pasta do jogo e versão exigida', () => {
  it('lê o check.file da pasta do jogo e a versão da atualização', () => {
    const { entries } = normalizeCatalog({
      origins: [],
      apps: [
        {
          id: 'rygt--gt7',
          name: 'RyGT',
          game: 'Gran Turismo 7',
          origin: 'ps4',
          repo: 'dev/rygt',
          tag: 'v1',
          version: '1',
          systems: ['windows'],
          assets: { windows: 'RyGT.zip' },
          files: {
            windows: { name: 'RyGT.zip', sha256: 'ABC', scan: 'green' }
          },
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label: 'Your GT7 game folder (CUSA24769)',
                formats: [{ type: 'folder' }],
                check: { file: 'eboot.bin', ids: ['CUSA24769'] }
              },
              {
                id: 'gt7_update',
                label: "Your GT7 update 1.71 folder, if it's separate",
                role: 'update',
                optional: true,
                formats: [{ type: 'folder' }]
              }
            ],
            start: { program: ['RyGTLauncher.exe'] },
            prepare: {
              program: ['RyGTLauncher.exe'],
              args: [
                '--gt7-game={input:game}',
                '--gt7-update={input:gt7_update}'
              ]
            }
          }
        }
      ]
    })
    const entry = entries[0]
    expect(entry.romCheckFile).toBe('eboot.bin')
    expect(entry.romVersions).toEqual(['1.71'])
    expect(romFolderCheckFile(entry)).toBe('eboot.bin')
  })
})
