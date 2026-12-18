import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { normalizeCatalog } from '../catalog'
import { acceptedExtensions } from '../roms'
import {
  baseTitleId,
  packageFiles,
  packageTitleKeys,
  titleIdOf,
  versionsInLabel
} from '../switchGame'

const switchApp = (game: Record<string, unknown>) => ({
  id: 'sw',
  name: 'Switch Recomp',
  origin: 'switch',
  repo: 'dev/sw',
  tag: 'v1.0.0',
  version: '1.0.0',
  systems: ['windows'],
  assets: { windows: 'Sw-*-windows.zip' },
  launcher: {
    game,
    start: { program: ['sw.exe'] },
    prepare: { program: ['sw.exe'], args: ['--prepare', '--game', '{game}'] }
  }
})

describe('recomps que pedem o jogo de Switch extraído', () => {
  it('marca só os que aceitam apenas a pasta exefs/romfs', () => {
    const { entries } = normalizeCatalog({
      apps: [
        switchApp({
          kind: 'folder',
          label:
            'Your extracted copy, version 1.9.0: the folder with exefs and romfs.',
          check: { file: 'exefs/main' }
        }),
        {
          ...switchApp({
            kind: 'folder',
            label: 'Version 1.0.0 without updates.',
            check: { nup_build_id: '3CA12DFAAF9C82DA' }
          }),
          id: 'odyssey'
        },
        {
          ...switchApp({
            kind: 'iso_or_folder',
            label: 'A folder with exefs and romfs, or the .nsp'
          }),
          id: 'nsp-ok'
        },
        {
          ...switchApp({
            kind: 'folder',
            label:
              'Your folder with the base game NSP, the update NSP and prod.keys.'
          }),
          id: 'raw-folder'
        }
      ]
    })
    const byId = Object.fromEntries(entries.map((entry) => [entry.id, entry]))
    expect(byId.sw.romSwitchFs).toEqual({ buildIds: [] })
    expect(byId.odyssey.romSwitchFs).toEqual({
      buildIds: ['3ca12dfaaf9c82da']
    })
    // Aceita o .nsp direto: o Ghost não extrai.
    expect(byId['nsp-ok'].romSwitchFs).toBeUndefined()
    // Quer a pasta com os pacotes, não o jogo extraído.
    expect(byId['raw-folder'].romSwitchFs).toBeUndefined()
  })

  it('".nup ou a pasta exefs + romfs" (bros35) também monta a pasta a partir do .nsp', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...switchApp({}),
          id: 'bros35',
          launcher: {
            inputs: [
              {
                id: 'base',
                role: 'game',
                label:
                  'Super Mario Bros. 35 v1.0.2 (with its 1.0.2 update): its .nup package, or the extracted exefs + romfs',
                formats: [
                  { type: 'file', extensions: ['nup'] },
                  { type: 'folder' }
                ],
                check: { nup_build_id: 'ef1e5ea4171b94b0' }
              }
            ],
            start: { program: ['bros35.exe'] },
            prepare: {
              program: ['bros35.exe'],
              args: ['--prepare', '--game={input:base}']
            }
          }
        },
        {
          ...switchApp({}),
          id: 'nup-or-nsp',
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label: 'The .nup or the .nsp',
                formats: [
                  { type: 'file', extensions: ['nup', 'nsp'] },
                  { type: 'folder' }
                ],
                check: { nup_build_id: 'ef1e5ea4171b94b0' }
              }
            ],
            start: { program: ['x.exe'] },
            prepare: { program: ['x.exe'], args: ['--game={input:game}'] }
          }
        }
      ]
    })
    const byId = Object.fromEntries(entries.map((entry) => [entry.id, entry]))
    expect(byId.bros35.romSwitchFs).toEqual({ buildIds: ['ef1e5ea4171b94b0'] })
    expect(byId.bros35.prepare?.args).toContain('--game={input:game}')
    expect([...acceptedExtensions(byId.bros35)]).toEqual(
      expect.arrayContaining(['nup', 'nsp', 'xci'])
    )
    // Aceita o .nsp direto: o Ghost não extrai.
    expect(byId['nup-or-nsp'].romSwitchFs).toBeUndefined()
  })

  it('lê as versões pedidas no texto do recomp', () => {
    expect(
      versionsInLabel(
        'Your own extracted copy of Kirby Star Allies, version 1.0.0 or 4.0.0 (update merged in)'
      )
    ).toEqual(['1.0.0', '4.0.0'])
    expect(versionsInLabel('the folder with exefs and romfs')).toEqual([])
    expect(
      versionsInLabel(
        "error: ExeFS has unsupported main Build ID 891687F016A18F17 (supported Super Mario 3D World + Bowser's Fury versions: 1.0.0 and 1.2.2)"
      )
    ).toEqual(['1.0.0', '1.2.2'])
    expect(versionsInLabel(undefined)).toEqual([])
    // SuperNova1: versão com "v" colado.
    expect(
      versionsInLabel(
        'Super Mario Galaxy v1.2.0: a folder with its extracted exefs + romfs'
      )
    ).toEqual(['1.2.0'])
    expect(
      versionsInLabel('Super Mario Galaxy v1.2.0 or v1.3.1: a folder')
    ).toEqual(['1.2.0', '1.3.1'])
  })

  it('acha o ID do jogo base a partir do update ou da DLC', () => {
    expect(baseTitleId('01007ef00011e800')).toBe('01007ef00011e000')
    expect(baseTitleId('01007ef00011f001')).toBe('01007ef00011f000')
  })
})

describe('leitura de .nsp (PFS0) e tickets', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ghost-nsp-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** PFS0 mínimo com os arquivos dados. */
  function nsp(files: Array<{ name: string; data: Buffer }>) {
    const names = Buffer.concat(
      files.map((file) => Buffer.from(`${file.name}\0`, 'utf8'))
    )
    const strings = Buffer.concat([
      names,
      Buffer.alloc((4 - (names.length % 4)) % 4)
    ])
    const header = Buffer.alloc(0x10 + files.length * 0x18)
    header.write('PFS0', 0, 'latin1')
    header.writeUInt32LE(files.length, 4)
    header.writeUInt32LE(strings.length, 8)
    let offset = 0
    let nameOffset = 0
    files.forEach((file, index) => {
      const entry = 0x10 + index * 0x18
      header.writeBigUInt64LE(BigInt(offset), entry)
      header.writeBigUInt64LE(BigInt(file.data.length), entry + 8)
      header.writeUInt32LE(nameOffset, entry + 16)
      offset += file.data.length
      nameOffset += Buffer.byteLength(file.name) + 1
    })
    return Buffer.concat([header, strings, ...files.map((file) => file.data)])
  }

  /** Ticket RSA-2048 comum com title key e rights ID. */
  function ticket(rightsId: string, key: string, personal = false) {
    const data = Buffer.alloc(0x2c0)
    data.writeUInt32LE(0x10004, 0)
    Buffer.from(key, 'hex').copy(data, 0x180)
    data[0x281] = personal ? 1 : 0
    Buffer.from(rightsId, 'hex').copy(data, 0x2a0)
    return data
  }

  it('lista os arquivos com a posição real e tira a title key do ticket', async () => {
    const rights = '01007ef00011e0000000000000000000'
    const file = join(dir, 'Game [01007EF00011E000][v0].nsp')
    writeFileSync(
      file,
      nsp([
        {
          name: `${rights}.tik`,
          data: ticket(rights, '17f3acad0780b72844fc13d363ee66ae')
        },
        { name: 'abc.nca', data: Buffer.from('NCA-DATA') }
      ])
    )
    const files = await packageFiles(file)
    expect(files.map((item) => item.name)).toEqual([`${rights}.tik`, 'abc.nca'])
    const keys = await packageTitleKeys(file, files)
    expect(keys).toEqual([
      { rightsId: rights, key: '17f3acad0780b72844fc13d363ee66ae' }
    ])
    expect(titleIdOf(file, keys)).toBe('01007ef00011e000')
  })

  it('recusa ticket pessoal com uma explicação', async () => {
    const rights = '0100000000010000000000000000000a'
    const file = join(dir, 'Personal.nsp')
    writeFileSync(
      file,
      nsp([
        { name: `${rights}.tik`, data: ticket(rights, '00'.repeat(16), true) }
      ])
    )
    await expect(
      packageTitleKeys(file, await packageFiles(file))
    ).rejects.toThrow(/ticket .* pessoal/)
  })

  it('recusa arquivo que não é pacote de Switch', async () => {
    const file = join(dir, 'fake.nsp')
    writeFileSync(file, Buffer.from('not a package at all'))
    await expect(packageFiles(file)).rejects.toThrow(/desconhecido/)
  })
})

describe('recomp de Switch que pede a atualização e o prod.keys', () => {
  it('o Ghost preenche as duas entradas e o recomp fica instalável', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          ...switchApp({}),
          id: 'totk',
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label: 'Base game (version 1.0.0): XCI or NSP',
                formats: [{ type: 'file', extensions: ['xci', 'nsp'] }]
              },
              {
                id: 'update',
                role: 'update',
                label: 'Its update 1.4.3, 1.2.1 or 1.1.0 as NSP or NSZ',
                formats: [{ type: 'file', extensions: ['nsp', 'nsz'] }]
              },
              {
                id: 'keys',
                role: 'key',
                label: "Your console's prod.keys",
                shared: 'switch.prod-keys'
              },
              {
                id: 'firmware',
                role: 'other',
                optional: true,
                formats: [{ type: 'folder' }]
              }
            ],
            start: { program: ['totk.exe'] },
            prepare: {
              program: ['setup.exe'],
              args: [
                '--base={input:game}',
                '--update={input:update}',
                '--keys={input:keys}',
                '--firmware={input:firmware}'
              ]
            }
          }
        }
      ]
    })
    const entry = entries.find((item) => item.id === 'totk')!
    expect(entry.supported).toBe(true)
    expect(entry.extraInputs).toEqual([])
    expect(entry.autoInputs).toEqual([
      expect.objectContaining({
        id: 'update',
        kind: 'switch-update',
        versions: ['1.4.3', '1.2.1', '1.1.0']
      }),
      expect.objectContaining({ id: 'keys', kind: 'switch-keys' })
    ])
  })
})
