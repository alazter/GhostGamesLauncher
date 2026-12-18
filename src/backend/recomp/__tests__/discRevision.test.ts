import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { normalizeCatalog } from '../catalog'
import { matchRom, readRomRevision, scanRomFolder } from '../roms'
import type { RecompEntry } from 'common/types/recomp'

/** .wbfs de mentira: "WBFS" no começo e o cabeçalho do disco (ID + revisão no byte 7) em 0x200. */
function wbfs(id: string, revision: number) {
  const data = Buffer.alloc(0x400)
  data.write('WBFS', 0, 'latin1')
  data.write(id, 0x200, 'latin1')
  data[0x207] = revision
  return data
}

function nsmbwEntry(): RecompEntry {
  const entry = normalizeCatalog({
    apps: [
      {
        id: 'nsmbw',
        name: 'New Super Mario Bros. Wii',
        game: 'New Super Mario Bros. Wii',
        origin: 'wii',
        repo: 'dev/nsmbw',
        tag: 'v1.0.0',
        version: '1.0.0',
        systems: ['windows'],
        assets: { windows: 'Game-*-Windows.zip' },
        files: {
          windows: {
            name: 'Game-v1.0.0-Windows.zip',
            sha256: 'ABC',
            scan: 'green'
          }
        }
      }
    ]
  }).entries[0]
  return {
    ...entry,
    romExtensions: ['iso', 'wbfs', 'rvz'],
    romLabel: 'New Super Mario Bros. Wii for the USA (SMNE01), revision 1',
    romIds: ['SMNE01']
  }
}

describe('Wii disc revision', () => {
  let folder: string
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-wii-rev-'))
    mkdirSync(join(folder, 'wii'))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('reads the revision from a .wbfs disc header', async () => {
    const path = join(folder, 'wii', 'NSMBW (Rev 2).wbfs')
    writeFileSync(path, wbfs('SMNE01', 2))
    expect(await readRomRevision({ path, ext: 'wbfs', mtimeMs: 1 })).toBe(2)
  })

  it('refuses revision 2 and says which revision works', async () => {
    writeFileSync(
      join(folder, 'wii', 'New Super Mario Bros. Wii (USA) (Rev 2).wbfs'),
      wbfs('SMNE01', 2)
    )
    const match = await matchRom(nsmbwEntry(), await scanRomFolder(folder))
    expect(match?.incompatible).toBe(true)
    expect(match?.warning).toContain('revisão 2')
    expect(match?.warning).toContain('revisão 1')
  })

  it('picks revision 1 when both are in the folder', async () => {
    writeFileSync(
      join(folder, 'wii', 'New Super Mario Bros. Wii (USA) (Rev 2).wbfs'),
      wbfs('SMNE01', 2)
    )
    const rev1 = join(
      folder,
      'wii',
      'New Super Mario Bros. Wii (USA) (Rev 1).wbfs'
    )
    writeFileSync(rev1, wbfs('SMNE01', 1))
    const match = await matchRom(nsmbwEntry(), await scanRomFolder(folder))
    expect(match?.path).toBe(rev1)
    expect(match?.incompatible).toBeUndefined()
  })
})
