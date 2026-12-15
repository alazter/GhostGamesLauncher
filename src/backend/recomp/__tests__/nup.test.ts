import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { normalizeCatalog } from '../catalog'
import {
  friendlyPrepareError,
  inspectNup,
  validateNupForRecomp
} from '../nup'
import { acceptedExtensions, matchRom, scanRomFolder } from '../roms'
import {
  isSm3dlBuilt,
  SM3DL_GAME_EXE_NAME,
  SM3DL_PREPARE_MARKER,
  SM3DL_RECOMP_ID,
  SM3DL_REQUIRED_FILES,
  sm3dlGameDir
} from '../sm3dl'

interface SyntheticTitle {
  titleId: string
  version: number
  hasExefs: boolean
  hasRomfs: boolean
  mainBuildId?: string
}

/** Constrói um arquivo `.nup` sintético válido com cabeçalho NUP\x01, TOC\x01 e NSO0 raw. */
function buildSyntheticNup(
  titles: SyntheticTitle[],
  options?: { declaredSizeOverride?: number }
): Buffer {
  // Cada título com exefs cria 3 diretórios (root, exefs, romfs) e 1 arquivo (main).
  // Título sem exefs (ex.: DLC) cria 2 diretórios (root, romfs) e 0 arquivos.
  const dirRecords: Array<{
    name: string
    firstChild: number
    childCount: number
  }> = []
  const fileRecords: Array<{
    name: string
    data: Buffer
  }> = []
  const kids: number[] = []
  const titleMeta: Array<{
    titleId: bigint
    root: number
    exefs: number
    romfs: number
    version: number
  }> = []

  for (const t of titles) {
    const rootIdx = dirRecords.length
    dirRecords.push({ name: 'root', firstChild: 0, childCount: 0 })
    let exefsIdx = 0xffffffff
    let romfsIdx = 0xffffffff
    const rootKids: number[] = []

    if (t.hasExefs) {
      exefsIdx = dirRecords.length
      const fileIdx = fileRecords.length
      const nso = Buffer.alloc(0x80)
      nso.write('NSO0', 0, 'latin1')
      if (t.mainBuildId) {
        Buffer.from(t.mainBuildId.padEnd(64, '0'), 'hex').copy(nso, 0x40)
      }
      fileRecords.push({ name: 'main', data: nso })
      const firstChild = kids.length
      kids.push(fileIdx) // ajustado depois com +nd
      dirRecords.push({ name: 'exefs', firstChild, childCount: 1 })
      rootKids.push(exefsIdx)
    }

    if (t.hasRomfs) {
      romfsIdx = dirRecords.length
      dirRecords.push({ name: 'romfs', firstChild: kids.length, childCount: 0 })
      rootKids.push(romfsIdx)
    }

    dirRecords[rootIdx].firstChild = kids.length
    dirRecords[rootIdx].childCount = rootKids.length
    kids.push(...rootKids)

    titleMeta.push({
      titleId: BigInt(`0x${t.titleId}`),
      root: rootIdx,
      exefs: exefsIdx,
      romfs: romfsIdx,
      version: t.version
    })
  }

  const nt = titleMeta.length
  const nd = dirRecords.length
  const nf = fileRecords.length

  // Ajusta índices de arquivos em `kids` (somente filhos de `exefs` apontam para arquivos).
  const adjustedKids = [...kids]
  for (const dir of dirRecords) {
    if (dir.name === 'exefs' && dir.childCount === 1) {
      adjustedKids[dir.firstChild] = nd + adjustedKids[dir.firstChild]
    }
  }

  const stringChunks: Buffer[] = []
  let stringCursor = 0
  const intern = (value: string) => {
    const buf = Buffer.from(value, 'utf8')
    const off = stringCursor
    stringChunks.push(buf)
    stringCursor += buf.length
    return { off, len: buf.length }
  }

  const dirStrings = dirRecords.map((d) => intern(d.name))
  const fileStrings = fileRecords.map((f) => intern(f.name))
  const stringsBuf = Buffer.concat(stringChunks)

  const tocHeaderSize = 0x30
  const titlesSize = 0x40 * nt
  const dirsSize = 24 * nd
  const filesSize = 80 * nf
  const kidsSize = 4 * adjustedKids.length
  const stringsOff = tocHeaderSize + titlesSize + dirsSize + filesSize + kidsSize
  const tocSize = stringsOff + stringsBuf.length
  const blobOffset = Math.ceil((0x80 + tocSize) / 16) * 16

  let dataCursor = blobOffset
  const fileOffsets = fileRecords.map((f) => {
    const off = dataCursor
    dataCursor += Math.ceil(f.data.length / 16) * 16
    return off
  })
  const totalSize = dataCursor

  const out = Buffer.alloc(totalSize)
  // Header 0x000..0x07f
  out.write('NUP\x01', 0, 'latin1')
  out.writeBigUInt64LE(BigInt(0x80), 8)
  out.writeBigUInt64LE(BigInt(tocSize), 16)
  out.writeBigUInt64LE(BigInt(blobOffset), 0x38)
  out.writeBigUInt64LE(
    BigInt(options?.declaredSizeOverride ?? totalSize),
    0x40
  )

  // TOC 0x080..0x0af
  out.write('TOC\x01', 0x80, 'latin1')
  out.writeUInt32LE(nt, 0x84)
  out.writeBigUInt64LE(BigInt(nd), 0x88)
  out.writeBigUInt64LE(BigInt(nf), 0x90)
  out.writeBigUInt64LE(BigInt(stringsOff), 0x98)
  out.writeBigUInt64LE(BigInt(stringsBuf.length), 0xa0)

  // Titles 0x0b0..
  titleMeta.forEach((t, i) => {
    const o = 0xb0 + 0x40 * i
    out.writeBigUInt64LE(t.titleId, o)
    out.writeUInt32LE(t.root, o + 8)
    out.writeUInt32LE(t.exefs, o + 12)
    out.writeUInt32LE(t.romfs, o + 16)
    out.writeUInt32LE(t.version, o + 20)
  })

  // Dirs
  const dirsAt = 0xb0 + titlesSize
  dirRecords.forEach((d, i) => {
    const o = dirsAt + 24 * i
    out.writeUInt32LE(dirStrings[i].off, o)
    out.writeUInt32LE(dirStrings[i].len, o + 4)
    out.writeUInt32LE(d.firstChild, o + 8)
    out.writeUInt32LE(d.childCount, o + 12)
  })

  // Files
  const filesAt = dirsAt + dirsSize
  fileRecords.forEach((f, i) => {
    const o = filesAt + 80 * i
    out.writeUInt32LE(fileStrings[i].off, o)
    out.writeUInt32LE(fileStrings[i].len, o + 4)
    out.writeBigUInt64LE(BigInt(f.data.length), o + 8)
    out.writeBigUInt64LE(BigInt(fileOffsets[i]), o + 16)
    out.writeBigUInt64LE(BigInt(f.data.length), o + 24)
    out[o + 64] = 0 // raw
    f.data.copy(out, fileOffsets[i])
  })

  // Kids
  const kidsAt = filesAt + filesSize
  adjustedKids.forEach((k, i) => {
    out.writeUInt32LE(k, kidsAt + 4 * i)
  })

  // Strings
  stringsBuf.copy(out, 0x80 + stringsOff)

  return out
}

describe('NUP inspection and pre-validation', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ghost-nup-test-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('rejects a Switch 1 .nup (+ Bellabel Park addon) for a Switch 2 recomp with a clear PT-BR message', async () => {
    const file = join(dir, 'wonder-sw1.nup')
    writeFileSync(
      file,
      buildSyntheticNup([
        {
          titleId: '010015100b514000',
          version: 0,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: 'cd6e42ae'
        },
        {
          titleId: '010015100b514000',
          version: 327680,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: 'ff773e90'
        },
        {
          titleId: '010015100b515001',
          version: 0,
          hasExefs: false,
          hasRomfs: true
        }
      ])
    )

    const result = await validateNupForRecomp(
      {
        origin: 'switch2',
        game: 'Super Mario Bros. Wonder',
        name: 'Wondershot (Super Mario Bros. Wonder Switch 2 Edition)',
        romNupBuildIds: ['ec47e6f8']
      },
      file
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toContain('Switch 1: 010015100B514000')
      expect(result.message).toContain('0400...')
      expect(result.message).toContain('ec47e6f8')
    }
  })

  it('accepts a valid Switch 2 .nup matching the required build ID', async () => {
    const file = join(dir, 'wonder-sw2.nup')
    writeFileSync(
      file,
      buildSyntheticNup([
        {
          titleId: '040015100b514000',
          version: 65536,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: 'ec47e6f812345678'
        },
        {
          titleId: '010015100b515001',
          version: 0,
          hasExefs: false,
          hasRomfs: true
        }
      ])
    )

    const result = await validateNupForRecomp(
      {
        origin: 'switch2',
        game: 'Super Mario Bros. Wonder',
        name: 'Wondershot',
        romNupBuildIds: ['ec47e6f8']
      },
      file
    )

    expect(result.ok).toBe(true)
  })

  it('rejects a Switch 2 .nup with a mismatched build ID', async () => {
    const file = join(dir, 'wonder-wrong-build.nup')
    writeFileSync(
      file,
      buildSyntheticNup([
        {
          titleId: '040015100b514000',
          version: 0,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: 'deadbeef00112233'
        }
      ])
    )

    const result = await validateNupForRecomp(
      {
        origin: 'switch2',
        game: 'Super Mario Bros. Wonder',
        name: 'Wondershot',
        romNupBuildIds: ['ec47e6f8']
      },
      file
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toContain('deadbeef')
      expect(result.message).toContain('ec47e6f8')
      // Mesmo jogo, só outro build: o Ghost avisa e deixa a preparação do recomp conferir.
      expect(result.buildMismatch).toBe(true)
    }
  })

  it('still blocks a .nup of a different game (title ID), not only a different build', async () => {
    const file = join(dir, 'other-game.nup')
    writeFileSync(
      file,
      buildSyntheticNup([
        {
          titleId: '0400a3a01ee4c000',
          version: 655360,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: '76a489f3bd3642fa'
        }
      ])
    )

    const result = await validateNupForRecomp(
      {
        origin: 'switch2',
        game: 'Super Mario Bros. Wonder',
        name: 'Wondershot',
        romIds: ['040015100B514000'],
        romNupBuildIds: ['ec47e6f8']
      },
      file
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.message).toContain('não corresponde ao jogo esperado')
      expect(result.buildMismatch).toBeUndefined()
    }
  })

  it('reports an incomplete .nup file clearly', async () => {
    const file = join(dir, 'incomplete.nup')
    writeFileSync(
      file,
      buildSyntheticNup(
        [
          {
            titleId: '040015100b514000',
            version: 0,
            hasExefs: true,
            hasRomfs: true
          }
        ],
        { declaredSizeOverride: 500 * 1024 * 1024 }
      )
    )

    const inspected = await inspectNup(file)
    expect(inspected.ok).toBe(false)
    if (!inspected.ok) {
      expect(inspected.reason).toBe('incomplete')
      expect(inspected.message).toContain('incompleto')
    }
  })

  it('translates common nup.py prepare failures into PT-BR first line while keeping details', () => {
    const formatted = friendlyPrepareError(
      1,
      [
        'title 0: 010015100b514000 v0',
        'this .nup has no Super Mario Bros. Wonder - Nintendo Switch 2 Edition title'
      ],
      {
        game: 'Super Mario Bros. Wonder',
        name: 'Wondershot',
        romNupBuildIds: ['ec47e6f8']
      }
    )
    const [firstLine] = formatted.split('\n')
    expect(firstLine).toContain('não contém o título exigido')
    expect(firstLine).toContain('ec47e6f8')
    expect(formatted).toContain('title 0: 010015100b514000')
  })

  it('explains in PT-BR when another setup of the recomp is still running', () => {
    const detail =
      'Another setup is already using N:\\Recomps\\DKB-Setup\\temp\\dkb-game-2c1de5d05db5. Wait for it to finish or cancel it first.'
    const formatted = friendlyPrepareError(1, [detail])
    const [firstLine] = formatted.split('\n')
    expect(firstLine).toContain('Já existe uma preparação deste recomp em andamento')
    expect(formatted).toContain(detail)
  })

  it('prefers the valid Switch 2 .nup ([Base].nup) over a Switch 1 duplicate with the same name', async () => {
    const sw2Dir = join(dir, 'switch2')
    mkdirSync(sw2Dir, { recursive: true })
    const invalidFile = join(
      sw2Dir,
      'Super Mario Bros Wonders Switch 2 Edition [010015100B514000].nup'
    )
    const validFile = join(
      sw2Dir,
      'Super Mario Bros Wonders Switch 2 Edition [010015100B514000][Base].nup'
    )
    writeFileSync(
      invalidFile,
      buildSyntheticNup([
        {
          titleId: '010015100b514000',
          version: 0,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: 'cd6e42ae'
        },
        {
          titleId: '010015100b515001',
          version: 0,
          hasExefs: false,
          hasRomfs: true
        }
      ])
    )
    writeFileSync(
      validFile,
      buildSyntheticNup([
        {
          titleId: '040015100b514001',
          version: 0,
          hasExefs: true,
          hasRomfs: true,
          mainBuildId: 'ec47e6f8846d2a7b'
        },
        {
          titleId: '010015100b515001',
          version: 0,
          hasExefs: false,
          hasRomfs: true
        }
      ])
    )

    const files = await scanRomFolder(dir)
    const match = await matchRom(
      {
        id: 'wondershot',
        name: 'Wondershot (Super Mario Bros. Wonder Switch 2 Edition)',
        game: 'Super Mario Bros. Wonder',
        origin: 'switch2',
        originName: 'Nintendo Switch 2',
        repo: 'Kendoismebutmaybenot/wondershot',
        tag: 'v0.1.1-alpha.83',
        version: '0.1.1-alpha.83',
        romHow: 'args',
        romExtensions: ['nup'],
        romAcceptsFolder: true,
        romTitles: ['Super Mario Bros. Wonder Switch 2 Edition'],
        romNupBuildIds: ['ec47e6f8'],
        programs: ['WondershotBuilder.exe'],
        args: [],
        env: {},
        extraInputs: [],
        supported: true
      },
      files
    )

    expect(match).toBeDefined()
    expect(match?.path).toBe(validFile)
    expect(match?.method).toBe('header')
    expect(match?.unverified).toBeUndefined()
    expect(match?.warning).toBeUndefined()
  })

  it('flags a region mismatch when a recomp strictly requires European ROM but only USA is found', async () => {
    const dir3ds = join(dir, '3ds')
    mkdirSync(dir3ds, { recursive: true })
    const usaRom = join(
      dir3ds,
      '3DS1669 - Super Mario 3D Land (USA) (En,Fr,Es) (Rev 1).3ds'
    )
    writeFileSync(usaRom, Buffer.alloc(64))

    const files = await scanRomFolder(dir)
    const eurMatch = await matchRom(
      {
        id: 'super-mario-3d-land-recompiled',
        name: 'Super Mario 3D Land Recompiled',
        game: 'Super Mario 3D Land',
        origin: '3ds',
        originName: 'Nintendo 3DS',
        repo: 'Okxmir/super-mario-3d-land-recompiled',
        tag: 'v1.1.11',
        version: '1.1.11',
        needs:
          'Your own decrypted European 3DS cartridge image (CTR-P-AREP) in .3ds, .cci or .cxi format.',
        romHow: 'self',
        romExtensions: ['3ds', 'cci', 'cia'],
        romAcceptsFolder: false,
        programs: [],
        args: [],
        env: {},
        extraInputs: [],
        supported: true
      },
      files
    )

    expect(eurMatch?.unverified).toBe(true)
    expect(eurMatch?.warning).toContain('Europeia (EUR)')
    expect(eurMatch?.warning).toContain('Americana (USA)')

    const usaMatch = await matchRom(
      {
        id: '3dnewland',
        name: '3DNewLand',
        game: 'Super Mario 3D Land',
        origin: '3ds',
        originName: 'Nintendo 3DS',
        repo: 'gminustwo/3DNewLand',
        tag: 'v0.1.5',
        version: '0.1.5',
        romLabel:
          'Your decrypted dump of Super Mario 3D Land, USA release, revision 1 (.3ds, .cci, .cxi or .zcci)',
        romHow: 'args',
        romExtensions: ['3ds', 'cci', 'cxi'],
        romAcceptsFolder: false,
        programs: ['3dnewland.exe'],
        args: [],
        env: {},
        extraInputs: [],
        supported: true
      },
      files
    )

    expect(usaMatch?.unverified).toBeUndefined()
    expect(usaMatch?.warning).toBeUndefined()
  })

  it('treats .cci and .3ds as equivalent and detects 3DS NCSD region from header', async () => {
    const dir3ds = join(dir, '3ds')
    mkdirSync(dir3ds, { recursive: true })
    const makeNcsd = (tidHex: string, productCode: string) => {
      const buf = Buffer.alloc(0x4200)
      buf.write('NCSD', 0x100, 'latin1')
      buf.writeBigUInt64LE(BigInt(`0x${tidHex}`), 0x108)
      buf.write('NCCH', 0x4100, 'latin1')
      buf.write(productCode, 0x4150, 'latin1')
      return buf
    }
    const eurCci = join(dir3ds, 'Super Mario 3D Land.cci')
    const usa3ds = join(dir3ds, 'Super Mario 3D Land (USA).3ds')
    writeFileSync(eurCci, makeNcsd('0004000000053f00', 'CTR-P-AREP'))
    writeFileSync(usa3ds, makeNcsd('0004000000054000', 'CTR-P-AREE'))

    const eurOnly3dsEntry = {
      id: 'sm3dl-test',
      name: 'Super Mario 3D Land Recompiled',
      game: 'Super Mario 3D Land',
      origin: '3ds',
      originName: 'Nintendo 3DS',
      repo: 'dev/sm3dl',
      tag: 'v1.0.0',
      version: '1.0.0',
      needs: 'Your own decrypted European 3DS cartridge image (.3ds).',
      romHow: 'args' as const,
      romExtensions: ['3ds'],
      romAcceptsFolder: false,
      programs: ['sm3dl.exe'],
      args: [],
      env: {},
      extraInputs: [],
      supported: true
    }

    // Manifesto só declarou ['3ds'], mas acceptedExtensions deve incluir 'cci' também.
    expect([...acceptedExtensions(eurOnly3dsEntry)]).toEqual(
      expect.arrayContaining(['3ds', 'cci'])
    )

    const files = await scanRomFolder(dir)
    const match = await matchRom(eurOnly3dsEntry, files)
    expect(match?.path).toBe(eurCci)
    expect(match?.unverified).toBeUndefined()
    expect(match?.warning).toBeUndefined()
  })
})

describe('recomp catalog misnamed cover reconciliation & romNupBuildIds', () => {
  const baseApp = {
    repo: 'dev/game',
    tag: 'v1.0.0',
    version: '1.0.0',
    systems: ['windows'],
    assets: { windows: 'Game-*-Windows.zip' },
    files: {
      windows: { name: 'Game-v1.0.0-Windows.zip', sha256: 'abc', scan: 'green' }
    }
  }

  it('preserves romNupBuildIds even when formats include .nup files, and fixes homonymous project covers like Wondershot', () => {
    const { entries } = normalizeCatalog({
      origins: [
        { id: 'switch', name: 'Nintendo Switch' },
        { id: 'switch2', name: 'Nintendo Switch 2' }
      ],
      apps: [
        {
          ...baseApp,
          id: 'superwonders',
          name: 'SuperWonders',
          game: 'Super Mario Bros. Wonder',
          origin: 'switch',
          cover: 'https://recompstore.com/media/pc-superwonders-cover-e7714410.jpg',
          hero: 'https://recompstore.com/media/pc-superwonders-hero_web-64a17435.jpg',
          icon: 'https://recompstore.com/media/pc-superwonders-icon-7ab0eba9.png'
        },
        {
          ...baseApp,
          id: 'wondershot',
          name: 'Wondershot (Super Mario Bros. Wonder Switch 2 Edition)',
          game: 'Wondershot',
          origin: 'switch2',
          cover: 'https://recompstore.com/media/pc-wondershot-cover-cceaaa50.jpg',
          hero: 'https://recompstore.com/media/pc-wondershot-hero_web-581a4acd.jpg',
          icon: 'https://recompstore.com/media/pc-wondershot-icon-6528c7c3.png',
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label:
                  'Your copy of Super Mario Bros. Wonder – Nintendo Switch 2 Edition, as a .nup or an extracted folder containing exefs and romfs (build ec47e6f8).',
                formats: [
                  { type: 'file', extensions: ['nup'] },
                  { type: 'folder' }
                ],
                check: { nup_build_id: 'ec47e6f8' }
              }
            ],
            start: { program: ['WondershotBuilder.exe'], args: ['--play'] }
          }
        }
      ]
    })

    const wondershot = entries.find((e) => e.id === 'wondershot')!
    expect(wondershot.romNupBuildIds).toEqual(['ec47e6f8'])
    expect(wondershot.game).toBe('Super Mario Bros. Wonder')
    expect(wondershot.cover).toBe(
      'https://recompstore.com/media/pc-superwonders-cover-e7714410.jpg'
    )
    expect(wondershot.hero).toBe(
      'https://recompstore.com/media/pc-superwonders-hero_web-64a17435.jpg'
    )
    expect(wondershot.icon).toBe(
      'https://recompstore.com/media/pc-superwonders-icon-7ab0eba9.png'
    )
  })

  it('attaches automatic prepare and direct launch recipe to Super Mario 3D Land Recompiled', () => {
    const { entries } = normalizeCatalog({
      origins: [{ id: '3ds', name: 'Nintendo 3DS' }],
      apps: [
        {
          ...baseApp,
          id: SM3DL_RECOMP_ID,
          name: 'Super Mario 3D Land Recompiled',
          game: 'Super Mario 3D Land',
          origin: '3ds',
          needs:
            'Your own decrypted European 3DS cartridge image (CTR-P-AREP) in .3ds, .cci or .cxi format.'
        }
      ]
    })

    const sm3dl = entries[0]
    expect(sm3dl.romHow).toBe('args')
    expect(sm3dl.romExtensions).toEqual(['3ds', 'cci', 'cxi'])
    expect(sm3dl.prepare?.args).toEqual([SM3DL_PREPARE_MARKER, '{input:game}'])
    expect(sm3dl.programs[0]).toBe(`LauncherData/Game/${SM3DL_GAME_EXE_NAME}`)
    expect(sm3dl.env.SM3DL_SAVE_DIR).toBe('{install}/LauncherData/Game/userdata')

    const tempInstall = mkdtempSync(join(tmpdir(), 'ghost-sm3dl-built-'))
    try {
      expect(isSm3dlBuilt(tempInstall)).toBe(false)
      const gameDir = sm3dlGameDir(tempInstall)
      mkdirSync(gameDir, { recursive: true })
      for (const file of SM3DL_REQUIRED_FILES) {
        writeFileSync(join(gameDir, file), 'ok')
      }
      expect(isSm3dlBuilt(tempInstall)).toBe(true)
    } finally {
      rmSync(tempInstall, { recursive: true, force: true })
    }
  })
})
