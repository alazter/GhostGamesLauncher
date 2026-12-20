import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { folderFileFromText, normalizeCatalog } from '../catalog'
import { matchRom, scanRomFolder } from '../roms'

const baseApp = {
  repo: 'fthomys/ReSettlered4',
  tag: 'v1.2.5',
  version: '1.2.5',
  systems: ['windows'],
  assets: { windows: 'ReSettlered4-*-windows-x86_64.zip' },
  files: {
    windows: {
      name: 'ReSettlered4-v1.2.5-windows-x86_64.zip',
      sha256: 'ABC',
      scan: 'green'
    }
  }
}

const settlers = (help?: string) =>
  normalizeCatalog({
    apps: [
      {
        ...baseApp,
        id: 'resettlered4',
        name: 'ReSettlered IV',
        game: 'The Settlers IV: Gold Edition',
        origin: 'pc',
        launcher: {
          inputs: [
            {
              id: 'game',
              role: 'game',
              label:
                "The Settlers IV Gold: your installed game folder, or GOG's offline installer (.exe)",
              help,
              formats: [
                { type: 'file', extensions: ['exe'] },
                { type: 'folder' }
              ],
              dumps: [
                {
                  name: 'GOG offline installer 2.50.1516 v2 (30536)',
                  size: 662508360,
                  crc32: 'a520753d'
                }
              ]
            }
          ],
          start: {
            program: ['ReSettlered4.exe'],
            args: ['--game', '{data}/game']
          },
          prepare: {
            program: ['ReSettlered4.exe'],
            args: ['--prepare', '--game={input:game}']
          }
        }
      }
    ]
  }).entries[0]

const HELP =
  'GOG version 2.50.1516: the folder that holds Exe/S4_Main.exe, or setup_the_settlers_4_gold_2.50.1516_v2_(30536).exe.'

describe('PC game folder as ROM (ReSettlered IV)', () => {
  let roms: string
  beforeEach(() => {
    roms = mkdtempSync(join(tmpdir(), 'ghost-pcfolder-'))
  })
  afterEach(() => rmSync(roms, { recursive: true, force: true }))

  const install = (...parts: string[]) => {
    const exeDir = join(roms, ...parts, 'Exe')
    mkdirSync(exeDir, { recursive: true })
    writeFileSync(join(exeDir, 'S4_Main.exe'), Buffer.alloc(1024))
    writeFileSync(join(roms, ...parts, 'unins000.exe'), Buffer.alloc(1024))
    return join(roms, ...parts)
  }

  it('reads the exe the project cites inside the game folder', () => {
    expect(folderFileFromText(HELP)).toBe('Exe/S4_Main.exe')
    expect(folderFileFromText('setup_game.exe or unins000.exe')).toBe(undefined)
    expect(settlers(HELP).romFolderFile).toBe('Exe/S4_Main.exe')
    expect(settlers(HELP).romAcceptsFolder).toBe(true)
  })

  it('finds the installed GOG folder in roms/gog by the cited exe', async () => {
    const game = install('gog', 'Settlers 4 Gold')
    writeFileSync(join(roms, 'gog', 'gamelist.xml'), '<gameList/>')
    const match = await matchRom(settlers(HELP), await scanRomFolder(roms))
    expect(match?.path).toBe(game)
    expect(match?.method).toBe('header')
  })

  it('finds it by name ("4" = "IV") when the project cites no exe', async () => {
    const game = install('gog', 'Settlers 4 Gold')
    const match = await matchRom(settlers(), await scanRomFolder(roms))
    expect(match?.path).toBe(game)
    expect(match?.method).toBe('name')
  })

  it('does not take a different game folder', async () => {
    mkdirSync(join(roms, 'gog', 'Settlers 2 Gold'), { recursive: true })
    writeFileSync(
      join(roms, 'gog', 'Settlers 2 Gold', 'S2.exe'),
      Buffer.alloc(1024)
    )
    const match = await matchRom(settlers(), await scanRomFolder(roms))
    expect(match).toBeUndefined()
  })

  it('uses the exe folder when the game sits one level deeper', async () => {
    const game = install('pc', 'Blue Byte', 'Siedler IV')
    const match = await matchRom(settlers(HELP), await scanRomFolder(roms))
    expect(match?.path).toBe(game)
  })
})
