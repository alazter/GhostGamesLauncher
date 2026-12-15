import { normalizeCatalog } from '../catalog'
import { parseSignature } from '../dlss'
import {
  communityModsFromReadme,
  compatibleVersion,
  looseModFile,
  isDlssInput,
  isNvidiaRtx,
  modFolderName,
  modsFoldersOf,
  nvidiaPrepareOptions,
  ownModManagerHint,
  programsIn
} from '../recompExtras'

describe('NVIDIA DLSS nos recomps', () => {
  it('reconhece a entrada do DLSS (runtime compartilhado ou nvngx_dlss.dll)', () => {
    expect(
      isDlssInput({
        id: 'dlss',
        role: 'runtime',
        shared: 'nvidia.dlss',
        destination: 'nvngx_dlss.dll'
      })
    ).toBe(true)
    expect(
      isDlssInput({
        id: 'dlss',
        label: 'NVIDIA DLSS library (nvngx_dlss.dll, optional)',
        formats: [{ type: 'file', extensions: ['dll'] }]
      })
    ).toBe(true)
    expect(
      isDlssInput({ id: 'firmware', label: 'Your Switch firmware folder' })
    ).toBe(false)
    expect(
      isDlssInput({
        id: 'x',
        label: 'DLSS presets folder',
        formats: [{ type: 'folder' }]
      })
    ).toBe(false)
  })

  it('opções da preparação: só as da NVIDIA com licença no GitHub da NVIDIA', () => {
    const options = nvidiaPrepareOptions({
      options: [
        {
          id: 'dlss_files',
          label: 'NVIDIA DLSS',
          gpu: 'nvidia',
          os: ['windows', 'linux'],
          args: ['--accept-licenses', 'nvidia'],
          license: {
            url: 'https://github.com/NVIDIA/DLSS/blob/abc/LICENSE.txt'
          }
        },
        {
          id: 'fsr4_files',
          gpu: 'amd',
          os: ['windows'],
          args: ['--accept-licenses', 'amd'],
          license: { url: 'https://github.com/GPUOpen/x/license.md' }
        },
        {
          id: 'evil',
          gpu: 'nvidia',
          args: ['--fetch'],
          license: { url: 'https://example.com/LICENSE' }
        },
        {
          id: 'linux-only',
          gpu: 'nvidia',
          os: ['linux'],
          args: ['--x'],
          license: { url: 'https://github.com/NVIDIA/DLSS/LICENSE' }
        }
      ]
    })
    expect(options.map((option) => option.id)).toEqual(['dlss_files'])
    expect(options[0].args).toEqual(['--accept-licenses', 'nvidia'])
  })

  it('placa RTX pelo nome', () => {
    expect(isNvidiaRtx([{ name: 'NVIDIA GeForce RTX 5070 Ti' }])).toBe(true)
    expect(isNvidiaRtx([{ name: 'NVIDIA GeForce GTX 1060' }])).toBe(false)
    expect(isNvidiaRtx([{ name: 'AMD Radeon RX 7800 XT' }])).toBe(false)
    expect(
      isNvidiaRtx([
        { vendorId: '10de', deviceString: 'GB203 [GeForce RTX 5070 Ti]' }
      ])
    ).toBe(true)
  })

  it('aceita o arquivo só com a assinatura válida da NVIDIA', () => {
    expect(
      parseSignature(
        'Valid|CN=NVIDIA Corporation, O=NVIDIA Corporation, L=Santa Clara, S=California, C=US|310.4.0.0'
      )
    ).toMatchObject({ valid: true, version: '310.4.0.0' })
    expect(parseSignature('NotSigned||').valid).toBe(false)
    expect(
      parseSignature('Valid|CN=Someone Else, O=Someone Else|1.0').valid
    ).toBe(false)
    expect(
      parseSignature(
        'HashMismatch|CN=NVIDIA Corporation, O=NVIDIA Corporation|1'
      ).valid
    ).toBe(false)
  })

  it('catálogo: o DLSS vira entrada automática e sai da lista do que falta', () => {
    const { entries } = normalizeCatalog({
      apps: [
        {
          id: 'mtf-recompiled',
          name: 'MTF Recomp',
          origin: 'switch',
          repo: 'dev/mtf',
          tag: 'v1.0.2',
          version: '1.0.2',
          systems: ['windows'],
          assets: { windows: 'mtf-*.zip' },
          launcher: {
            inputs: [
              {
                id: 'game',
                role: 'game',
                label: 'Your game (.nsp)',
                formats: [{ type: 'file', extensions: ['nsp'] }]
              },
              {
                id: 'dlss',
                label: 'NVIDIA DLSS',
                role: 'runtime',
                shared: 'nvidia.dlss',
                optional: true,
                destination: 'nvngx_dlss.dll'
              }
            ],
            start: { program: ['mtf.exe'] },
            prepare: { program: ['setup.exe'], args: ['--game={input:game}'] }
          }
        }
      ]
    })
    const dlss = entries[0].autoInputs?.find((input) => input.id === 'dlss')
    expect(dlss).toMatchObject({
      kind: 'nvidia-dlss',
      destination: 'nvngx_dlss.dll',
      optional: true
    })
    expect(
      (entries[0].contentNeeds || []).some((need) => need.id === 'dlss')
    ).toBe(false)
  })
})

describe('mods da comunidade citados no README', () => {
  it('ignora os créditos ("re-implemented; none of their files are used")', () => {
    const readme = [
      '## Thanks',
      '',
      '**Community mods** - some options re-implement ideas from these mods (none of their files are used):',
      '- **360 Controls** by Someone - free movement',
      '  (https://gamebanana.com/mods/111111)',
      '- **Xbox UI** by Other - button prompts (https://gamebanana.com/mods/222222)'
    ].join('\n')
    expect(communityModsFromReadme(readme)).toEqual([])
  })

  it('lista o mod com nome, autor e site; ignora bibliotecas', () => {
    const readme = [
      '## Mods',
      '',
      '- **[Hero Skin](https://gamebanana.com/mods/333333)** by Natalie: a new model for the hero.',
      '- Texture pack: [4K Pack](https://www.nexusmods.com/game/mods/1) by Henri',
      '- Built with [SDL](https://github.com/libsdl-org/SDL/releases/tag/release-3.4.18).',
      '- Port of mods: [MODPLUS](https://github.com/dev/MODPLUS) ports mods to 1.9.0'
    ].join('\n')
    const mods = communityModsFromReadme(readme)
    expect(mods.map((mod) => mod.site)).toEqual([
      'GameBanana',
      'NexusMods',
      'GitHub'
    ])
    expect(mods[0]).toMatchObject({
      name: 'Hero Skin',
      author: 'Natalie',
      url: 'https://gamebanana.com/mods/333333'
    })
    expect(mods[1].name).toBe('4K Pack')
  })

  it('reconhece gerenciador de mods próprio', () => {
    expect(
      ownModManagerHint('Linkle mod. The Mods page installs it in one click.')
    ).toBeTruthy()
    expect(
      ownModManagerHint('- Mods: a mod loader with load order and conflicts')
    ).toBeTruthy()
    expect(ownModManagerHint('Just play the game.')).toBeUndefined()
  })
})

describe('instalação de mods', () => {
  it('pasta de mods do manifesto, com os curingas trocados', () => {
    expect(
      modsFoldersOf({ folders: { mods: [{ path: '{data}/mods' }] } }, (value) =>
        value.replace('{data}', 'N:/R/recompdata')
      )
    ).toEqual(['N:/R/recompdata/mods'])
    expect(modsFoldersOf({}, (value) => value)).toEqual([])
  })

  it('nome da pasta do mod e aviso de programas no pacote', () => {
    expect(modFolderName('C:/Downloads/Linkle of the Sky v1.2.zip')).toBe(
      'Linkle of the Sky v1.2'
    )
    expect(modFolderName('C:/x/bad:name?.7z')).toBe('bad name')
    expect(
      programsIn(['mod/romfs/a.bfres', 'mod/install.bat', 'mod/tool.exe'])
    ).toEqual(['mod/install.bat', 'mod/tool.exe'])
  })
})

describe('Thunderstore e versão compatível', () => {
  it('reconhece a comunidade do Thunderstore e a versão citada', () => {
    const mods = communityModsFromReadme(
      [
        '## Mods',
        '',
        'Mods for this recomp are on Thunderstore: https://thunderstore.io/c/banjo-recompiled/',
        '- **[Widescreen HUD](https://thunderstore.io/c/banjo-recompiled/p/dev/WidescreenHUD/)** by dev: requires v1.2.0'
      ].join('\n')
    )
    expect(mods[0]).toMatchObject({
      site: 'Thunderstore',
      name: 'Mods da comunidade banjo-recompiled no Thunderstore'
    })
    expect(mods[1]).toMatchObject({
      name: 'Widescreen HUD',
      author: 'dev',
      compatible: '1.2.0'
    })
  })

  it('versão compatível em formatos comuns; .nrm vai solto na pasta de mods', () => {
    expect(compatibleVersion('Texture pack for v1.4.1')).toBe('1.4.1')
    expect(compatibleVersion('Works with 2.0+ only')).toBe('2.0+')
    expect(compatibleVersion('HD pack (v0.9)')).toBe('0.9')
    expect(compatibleVersion('A nice skin')).toBeUndefined()
    expect(looseModFile('mods/widescreen.nrm')).toBe(true)
    expect(looseModFile('mods/readme.txt')).toBe(false)
  })
})

describe('tabelas de licença no README', () => {
  it('não viram mod', () => {
    expect(
      communityModsFromReadme(
        '| SMAA (shader and lookup textures) | 2013 | MIT | https://github.com/iryoku/smaa |\n- Driver: [Turnip](https://github.com/x/Adreno-Tools-Drivers/releases/tag/v37) patch'
      )
    ).toEqual([])
  })
})
