import { normalizeCatalog, ORIGIN_EXTENSIONS } from '../catalog'
import { candidatesFor, ORIGIN_FOLDERS, type RomFile } from '../roms'
import {
  RECOMP_NON_CONSOLE_ORIGINS,
  RECOMP_ORIGIN_BY_ID,
  sortRecompOrigins
} from 'common/recompOrigins'
import { translateRecompLabel } from 'common/recompLabel'
import {
  RECOMP_ORIGIN_NAMES,
  resolveRecompOriginAccent,
  resolveRecompOriginHue,
  resolveRecompOriginName
} from 'frontend/screens/ExternalGames/Recomp/RecompPlatformLogo'
import {
  recompCanonicalTitleKey,
  recompEntryMatchesGameTitle,
  recompSearchScore
} from 'common/recompSearch'
import type { RecompEntry } from 'common/types/recomp'

const baseApp = {
  repo: 'owner/repo',
  tag: 'v1.0.0',
  version: '1.0.0',
  systems: ['windows'],
  assets: { windows: 'Game-*-windows.zip' },
  files: { windows: { name: 'Game-1.0.0-windows.zip', sha256: 'abc', scan: 'green' } }
}

describe('Recomp catalog inclusion & official game name search', () => {
  it('includes PC, Mobile, and Other origins and preserves about.name and raw.titles names', () => {
    const { entries } = normalizeCatalog({
      origins: [
        { id: 'pc', name: 'PC' },
        { id: 'mobile', name: 'Mobile' },
        { id: 'other', name: 'Other' },
        { id: 'x360', name: 'Xbox 360' },
        { id: 'ps2', name: 'PlayStation 2' }
      ],
      titles: [
        {
          id: 'sly-2-band-of-thieves',
          name: 'Sly 2: Band of Thieves',
          origin: 'ps2',
          pick: 'pc:safehouse',
          why: 'Most downloaded',
          pc: ['safehouse']
        },
        {
          id: 'age-of-empires-ii',
          name: 'Age of Empires II: The Age of Kings',
          origin: 'pc',
          pick: 'pc:openaok',
          why: 'Most downloaded',
          pc: ['openaok']
        }
      ],
      apps: [
        {
          ...baseApp,
          id: 'resettlered4',
          name: 'ReSettlered IV',
          game: 'The Settlers IV: Gold Edition',
          origin: 'pc',
          repo: 'fthomys/ReSettlered4',
          about: { name: 'The Settlers IV: Gold Edition' },
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label: 'The Settlers IV Gold: installed folder or GOG installer (.exe)',
                formats: [
                  { type: 'file', extensions: ['exe'] },
                  { type: 'folder' }
                ],
                dumps: [{ name: 'GOG offline installer', size: 662508360, crc32: 'a520753d' }]
              }
            ],
            start: { program: ['ReSettlered4.exe'], args: ['--game', '{data}/game'] },
            prepare: { program: ['ReSettlered4.exe'], args: ['--prepare', '{input:game}'] }
          }
        },
        {
          ...baseApp,
          id: 'bounce-re',
          name: 'Bounce RE',
          game: 'Bounce',
          origin: 'mobile'
        },
        {
          ...baseApp,
          id: 'dogs-of-war',
          name: 'Dogs of War Atari ST Recomp',
          game: 'Dogs of War',
          origin: 'other'
        },
        {
          ...baseApp,
          id: 'nocturnerecomp',
          name: 'NocturneRecomp',
          game: 'Symphony of the Night',
          origin: 'x360',
          about: { name: 'Castlevania: Symphony of the Night', series: 'Castlevania' }
        },
        {
          ...baseApp,
          id: 'safehouse',
          name: 'SafeHouse',
          game: 'The Sly Trilogy',
          title: 'sly-2-band-of-thieves',
          origin: 'ps2'
        },
        {
          ...baseApp,
          id: 'openaok',
          name: 'OpenAoK',
          game: 'Age of Empires II: The Age of Kings',
          title: 'age-of-empires-ii',
          origin: 'pc'
        }
      ]
    })

    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    expect(byId.get('resettlered4')).toMatchObject({
      name: 'ReSettlered IV',
      game: 'The Settlers IV: Gold Edition',
      origin: 'pc',
      originName: 'PC',
      romExtensions: ['exe'],
      romAcceptsFolder: true,
      supported: true
    })
    expect(byId.get('bounce-re')?.origin).toBe('mobile')
    expect(byId.get('dogs-of-war')?.origin).toBe('other')
    expect(byId.get('nocturnerecomp')?.about?.name).toBe(
      'Castlevania: Symphony of the Night'
    )
    expect(byId.get('nocturnerecomp')?.officialTitles).toContain(
      'Castlevania: Symphony of the Night'
    )
    expect(byId.get('safehouse')?.officialTitles).toContain(
      'Sly 2: Band of Thieves'
    )

    // Busca pelo nome oficial em todos os formatos (romano, arábico, IGDB, titles[].name).
    expect(recompSearchScore(byId.get('resettlered4')!, 'The Settlers IV')).toBeGreaterThanOrEqual(3)
    expect(recompSearchScore(byId.get('resettlered4')!, 'The Settlers 4')).toBeGreaterThanOrEqual(3)
    expect(recompSearchScore(byId.get('resettlered4')!, 'Settlers IV')).toBeGreaterThanOrEqual(3)
    expect(
      recompSearchScore(
        byId.get('nocturnerecomp')!,
        'Castlevania: Symphony of the Night'
      )
    ).toBe(4)
    expect(
      recompSearchScore(byId.get('safehouse')!, 'Sly 2: Band of Thieves')
    ).toBe(4)
    expect(
      recompSearchScore(byId.get('openaok')!, 'Age of Empires 2')
    ).toBeGreaterThanOrEqual(3)
  })

  it('matches Roman/Arabic numerals, ampersands, and optional leading articles without false positives', () => {
    const makeEntry = (overrides: Partial<RecompEntry>): RecompEntry => ({
      id: 'sample',
      name: 'Sample',
      game: 'Sample',
      origin: 'pc',
      originName: 'PC',
      repo: 'owner/sample',
      tag: 'v1',
      version: '1',
      romHow: 'self',
      romExtensions: [],
      romAcceptsFolder: false,
      programs: [],
      args: [],
      env: {},
      extraInputs: [],
      supported: true,
      ...overrides
    })

    const settlers3 = makeEntry({
      id: 'settlers-remake',
      name: 'JSettlers',
      game: 'The Settlers 3',
      repo: 'dos-ise/settlers-remake'
    })
    const settlers1Archive = makeEntry({
      id: 'freeserf-net',
      name: 'Freeserf.net',
      game: 'The Settlers',
      tags: ['Archive', 'Survival']
    })
    const gow3 = makeEntry({
      id: 'spartanport',
      name: 'SpartanPort',
      game: 'God of War III Remastered',
      origin: 'ps4',
      originName: 'PlayStation 4'
    })
    const ratchet = makeEntry({
      id: 'ratchet-recomp',
      name: 'Ratchet Recomp',
      game: 'Ratchet & Clank',
      origin: 'ps2',
      originName: 'PlayStation 2'
    })
    const dragoon = makeEntry({
      id: 'severed-chains',
      name: 'Severed Chains',
      game: 'Legend of Dragoon',
      origin: 'ps1',
      originName: 'PlayStation'
    })
    const gt4Stormy = makeEntry({
      id: 'gt-enhanced',
      name: 'GT Enhanced',
      game: 'Gran Turismo 4',
      author: 'stormy1701',
      repo: 'stormy1701/gt4'
    })
    const viceCity = makeEntry({
      id: 'revc',
      name: 'reVC',
      game: 'Grand Theft Auto: Vice City'
    })

    expect(recompSearchScore(settlers3, 'The Settlers III')).toBe(4)
    expect(recompSearchScore(settlers1Archive, 'The Settlers IV')).toBe(0)
    expect(recompSearchScore(gow3, 'God of War 3')).toBe(3)
    expect(recompSearchScore(ratchet, 'Ratchet and Clank')).toBe(4)
    expect(recompSearchScore(ratchet, 'Ratchet Clank')).toBe(3)
    expect(recompSearchScore(dragoon, 'The Legend of Dragoon')).toBe(4)
    expect(recompSearchScore(gt4Stormy, 'Gran Turismo 7')).toBe(0)
    expect(recompSearchScore(viceCity, 'Grand Theft Auto Vi')).toBe(3)
  })

  it('matches external store titles cleanly with Roman/Arabic normalization and sequel separation', () => {
    const settlers4 = {
      name: 'ReSettlered IV',
      game: 'The Settlers IV: Gold Edition'
    }
    expect(recompCanonicalTitleKey('The Settlers IV')).toBe('the settlers 4')
    expect(
      recompEntryMatchesGameTitle(settlers4, 'The Settlers 4: Gold Edition')
    ).toBe(true)
    expect(recompEntryMatchesGameTitle(settlers4, 'The Settlers IV')).toBe(true)
    expect(recompEntryMatchesGameTitle(settlers4, 'The Settlers')).toBe(false)
    expect(recompEntryMatchesGameTitle(settlers4, 'The Settlers 3')).toBe(false)
  })

  it('keeps PC/Mobile/Other origins safe from scanning or matching console ROMs', () => {
    const files: RomFile[] = [
      {
        path: 'T:\\roms\\switch\\The Settlers.nsp',
        name: 'The Settlers.nsp',
        ext: 'nsp',
        size: 1000,
        mtimeMs: 1,
        key: 'the settlers',
        tokens: ['the', 'settlers'],
        system: 'switch'
      },
      {
        path: 'T:\\roms\\n64\\Doom.z64',
        name: 'Doom.z64',
        ext: 'z64',
        size: 1000,
        mtimeMs: 1,
        key: 'doom',
        tokens: ['doom'],
        system: 'n64'
      },
      {
        path: 'T:\\roms\\pc\\setup_the_settlers_4_gold.exe',
        name: 'setup_the_settlers_4_gold.exe',
        ext: 'exe',
        size: 662508360,
        mtimeMs: 1,
        key: 'setup the settlers 4 gold',
        tokens: ['setup', 'the', 'settlers', '4', 'gold'],
        system: 'pc'
      }
    ]
    const pcNoExt: RecompEntry = {
      id: 'jsettlers',
      name: 'JSettlers',
      game: 'The Settlers 3',
      origin: 'pc',
      originName: 'PC',
      repo: 'dos-ise/settlers-remake',
      tag: 'v1',
      version: '1',
      romHow: 'self',
      romExtensions: [],
      romAcceptsFolder: false,
      programs: [],
      args: [],
      env: {},
      extraInputs: [],
      supported: true
    }
    const pcWithExe: RecompEntry = {
      ...pcNoExt,
      id: 'resettlered4',
      name: 'ReSettlered IV',
      game: 'The Settlers IV: Gold Edition',
      romExtensions: ['exe'],
      romAcceptsFolder: true
    }
    const otherNoExt: RecompEntry = {
      ...pcNoExt,
      id: 'burgerdoom',
      name: 'Burger Doom',
      game: 'Doom',
      origin: 'other',
      originName: 'Other'
    }

    expect(candidatesFor(pcNoExt, files)).toEqual([])
    expect(candidatesFor(otherNoExt, files)).toEqual([])
    expect(candidatesFor(pcWithExe, files).map((file) => file.name)).toEqual([
      'setup_the_settlers_4_gold.exe'
    ])
  })

  it('covers all 38 official RecompLauncher platforms across registry, extensions, folders, logos, labels, and A-Z sorting', () => {
    const official38 = [
      '3ds',
      'amiga',
      'arcade',
      'atari2600',
      'cdi',
      'dc',
      'ds',
      'gb',
      'gba',
      'gbc',
      'gc',
      'genesis',
      'gg',
      'mobile',
      'n64',
      'nes',
      'other',
      'pc',
      'pce',
      'ps1',
      'ps2',
      'ps3',
      'ps4',
      'ps5',
      'psp',
      's32x',
      'saturn',
      'snes',
      'switch',
      'switch2',
      'vb',
      'vita',
      'wii',
      'wiiu',
      'x360',
      'xbox',
      'xone',
      'xseries'
    ]

    for (const id of official38) {
      expect(RECOMP_ORIGIN_BY_ID[id]).toBeDefined()
      expect(RECOMP_ORIGIN_NAMES[id]).toBeTruthy()
      expect(resolveRecompOriginName(id)).toBeTruthy()
      expect(resolveRecompOriginAccent(id)).toMatch(/^#[0-9a-f]{6}$/i)
      expect(resolveRecompOriginHue(id)).toBeGreaterThanOrEqual(186)
      if (!RECOMP_NON_CONSOLE_ORIGINS.has(id)) {
        expect(ORIGIN_EXTENSIONS[id]?.length).toBeGreaterThan(0)
      }
      if (id !== 'other') {
        expect(ORIGIN_FOLDERS[id]?.length).toBeGreaterThan(0)
      }
    }

    // Ordenação A→Z traz 32X logo no início e mantém Other no final.
    const sorted = sortRecompOrigins(
      official38.map((id) => ({ id, name: RECOMP_ORIGIN_BY_ID[id].name }))
    )
    expect(sorted[0].id).toBe('s32x')
    expect(sorted[sorted.length - 1].id).toBe('other')
    expect(sorted.some((o) => o.id === 'pc')).toBe(true)

    // normalizeCatalog sintetiza origens presentes em apps mesmo se faltarem em raw.origins.
    const { origins } = normalizeCatalog({
      origins: [{ id: 'pc', name: 'PC' }],
      apps: [
        { ...baseApp, id: 'chaotix', name: 'Chaotix', game: 'Knuckles Chaotix', origin: 's32x' },
        { ...baseApp, id: 'settlers', name: 'ReSettlered IV', game: 'The Settlers IV', origin: 'pc' }
      ]
    })
    expect(origins.map((o) => o.id)).toEqual(['s32x', 'pc'])

    expect(
      translateRecompLabel("Your own ROM of Knuckles' Chaotix for Sega 32X")
    ).toContain('32X')
    expect(
      translateRecompLabel('A folder with your dump of The Settlers IV for PC')
    ).toContain('PC')
  })
})
