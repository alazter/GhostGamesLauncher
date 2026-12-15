import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { normalizeCatalog } from '../catalog'
import { acceptedExtensions, preferredVariant } from '../roms'
import {
  acceptsDlcs,
  buildSwitchBundle,
  updateRequiredByLabel,
  wantsPackageFolder
} from '../switchBundle'

const AOC_LABEL =
  'Your folder with the Switch base game NSP, the 1.3.0 update NSP, any DLC NSPs and your prod.keys.'
const CADENCE_LABEL =
  "A folder with your own dump of Cadence of Hyrule for Nintendo Switch: the base game 1.0.0 (NSP, XCI, NSZ or XCZ), the 1.5.0 update (NSP or NSZ) and your console's prod.keys."

describe('pasta com os pacotes do Switch (Age of Calamity, Cadence)', () => {
  it('reconhece o pedido da pasta com os pacotes, e não a extraída', () => {
    expect(wantsPackageFolder(AOC_LABEL)).toBe(true)
    expect(wantsPackageFolder(CADENCE_LABEL)).toBe(true)
    expect(
      wantsPackageFolder(
        "a folder with the 1.1.1 update's exefs and romfs (NSP not accepted)"
      )
    ).toBe(false)
    expect(acceptsDlcs(AOC_LABEL)).toBe(true)
    expect(acceptsDlcs(CADENCE_LABEL)).toBe(false)
  })

  it('catálogo: entrada só-pasta com NSPs vira romSwitchBundle e casa o .nsp, não pasta', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          id: 'ageofcalamityrecomp',
          name: 'Age of Calamity Recomp',
          game: 'Hyrule Warriors: Age of Calamity',
          origin: 'switch',
          repo: 'dev/aoc',
          tag: 'v0.5.17',
          version: '0.5.17',
          systems: ['windows'],
          assets: { windows: 'aoc-*.zip' },
          launcher: {
            game: {
              kind: 'folder',
              label: AOC_LABEL,
              check: { ids: ['01002B00111A2000'] }
            },
            start: { program: ['python/pythonw.exe'] },
            prepare: {
              program: ['python/python.exe'],
              args: ['--prepare', '--game-dir', '{game}']
            }
          }
        }
      ]
    })
    const entry = entries[0]
    expect(entry.romSwitchBundle).toBe(true)
    expect(entry.romSwitchFs).toBeUndefined()
    expect(entry.romAcceptsFolder).toBe(false)
    expect([...acceptedExtensions(entry)]).toEqual(
      expect.arrayContaining(['nsp', 'xci', 'nsz', 'xcz'])
    )
  })

  describe('montagem da pasta', () => {
    let root: string
    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'ghost-switch-bundle-'))
    })
    afterEach(() => rmSync(root, { recursive: true, force: true }))

    function roms() {
      const dir = join(root, 'roms')
      mkdirSync(join(dir, 'switch'), { recursive: true })
      mkdirSync(join(dir, 'switch updates e dlcs', 'Cadence'), {
        recursive: true
      })
      const base = join(
        dir,
        'switch',
        'Cadence of Hyrule꞉ Crypt of the NecroDancer [01000B900D8B0000][v0].nsp'
      )
      writeFileSync(base, 'base')
      writeFileSync(
        join(
          dir,
          'switch updates e dlcs',
          'Cadence',
          'Cadence of Hyrule꞉ Crypt [01000B900D8B0800][v458752][1.5.0].nsp'
        ),
        'update'
      )
      writeFileSync(
        join(
          dir,
          'switch updates e dlcs',
          'Cadence',
          'Cadence - Melody Pack [01000B900D8B1001][v0].nsp'
        ),
        'dlc'
      )
      const keys = join(root, 'prod.keys')
      writeFileSync(keys, 'header_key = 00\n')
      return { dir, base, keys }
    }

    it('junta jogo, atualização e prod.keys; sem DLC quando o recomp não aceita', async () => {
      const { dir, base, keys } = roms()
      const target = join(root, 'install', 'recompdata', 'input')
      const result = await buildSwitchBundle({
        rom: base,
        romsDirectory: dir,
        keysFile: keys,
        target,
        label: CADENCE_LABEL
      })
      expect(result.folder).toBe(target)
      expect(result.update).toContain('[01000B900D8B0800]')
      expect(result.dlcs).toEqual([])
      expect(readFileSync(join(target, 'prod.keys'), 'utf8')).toContain(
        'header_key'
      )
      expect(
        existsSync(
          join(
            target,
            'Cadence of Hyrule꞉ Crypt of the NecroDancer [01000B900D8B0000][v0].nsp'
          )
        )
      ).toBe(true)
      // Mesmo disco: hard link, o original continua lá e intacto.
      expect(result.linked).toBe(true)
      expect(statSync(base).nlink).toBeGreaterThanOrEqual(2)
      expect(readFileSync(base, 'utf8')).toBe('base')
    })

    it('inclui as DLCs quando o recomp aceita', async () => {
      const { dir, base, keys } = roms()
      const result = await buildSwitchBundle({
        rom: base,
        romsDirectory: dir,
        keysFile: keys,
        target: join(root, 'input'),
        label: AOC_LABEL
      })
      expect(result.dlcs).toHaveLength(1)
    })

    it('sem a atualização pedida: bloqueia com o Title ID dela', async () => {
      const dir = join(root, 'roms')
      mkdirSync(join(dir, 'switch'), { recursive: true })
      const base = join(dir, 'switch', 'Cadence [01000B900D8B0000][v0].nsp')
      writeFileSync(base, 'base')
      writeFileSync(join(root, 'prod.keys'), 'header_key = 00\n')
      await expect(
        buildSwitchBundle({
          rom: base,
          romsDirectory: dir,
          keysFile: join(root, 'prod.keys'),
          target: join(root, 'input'),
          label: CADENCE_LABEL
        })
      ).rejects.toThrow(/1\.5\.0.*01000B900D8B0800/)
    })
  })
})

describe('Pokémon Scarlet × Violet (PokeV)', () => {
  const entry = {
    name: 'PokeV Recomp',
    romLabel:
      'Your Pokémon Scarlet or Violet 4.0.0 copy (.nup, or .xci/.nsp with keys, or extracted folder with exefs and romfs).',
    autoInputs: [
      {
        id: 'update',
        kind: 'switch-update',
        label:
          'Pokémon Violet 4.0.0 update (.nup, or .nsp/.xci with keys), if separate from the base game.'
      },
      {
        id: 'dlc1',
        kind: 'switch-dlc',
        label:
          'Pokémon Violet DLC (.nsp or .xci), e.g. The Hidden Treasure of Area Zero.'
      }
    ]
  } as unknown as Parameters<typeof preferredVariant>[0]
  const scarlet =
    'T:/roms/switch/Pokemon Scarlet [0100A3D008C5C000][v0][US].nsp'
  const violet = 'T:/roms/switch/Pokemon Violet [01008F6008C5E000][v0][US].nsp'

  it('entre Scarlet e Violet, escolhe o que o recomp cita (Violet)', () => {
    expect(preferredVariant(entry, [scarlet, violet])).toBe(violet)
    expect(preferredVariant(entry, [violet, scarlet])).toBe(violet)
  })

  it('sem citação que diferencie, fica com o primeiro (como antes)', () => {
    const plain = { ...entry, name: 'X', autoInputs: [] } as typeof entry
    expect(preferredVariant(plain, [scarlet, violet])).toBe(scarlet)
  })

  it('jogo base sem a atualização 4.0.0 que o rótulo pede: avisa com o Title ID', () => {
    const text = updateRequiredByLabel(entry.romLabel, ['4.0.0'], violet)
    expect(text).toMatch(/4\.0\.0/)
    expect(text).toMatch(/01008F6008C5E800/)
    expect(
      updateRequiredByLabel(entry.romLabel, ['4.0.0'], 'T:/x/game.nup')
    ).toBeUndefined()
    expect(
      updateRequiredByLabel('Your game (.nsp)', ['4.0.0'], violet)
    ).toBeUndefined()
  })
})
