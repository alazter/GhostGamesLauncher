import { resolveInlineExternalStoreBrand } from 'frontend/screens/Library/components/InlineGameSettings/inlineExternalStoreBrand'

describe('resolveInlineExternalStoreBrand', () => {
  it('prioritizes bundled PNG logos over broken remote favicons for PC stores', () => {
    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.zeigames-source',
        'ZeiGames',
        'https://zeigames.com/favicon.ico'
      )
    ).toEqual({ kind: 'asset', asset: 'zeigames', alt: 'ZeiGames' })

    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.kryo-source',
        'Kryoto',
        'https://kryo.to/favicon.ico'
      )
    ).toEqual({ kind: 'asset', asset: 'kryoto', alt: 'Kryoto' })

    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.ankergames-source',
        'AnkerGames'
      )
    ).toEqual({ kind: 'asset', asset: 'anker', alt: 'AnkerGames' })

    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.astralgames-source',
        'AstralGames'
      )
    ).toEqual({ kind: 'asset', asset: 'astralgames', alt: 'AstralGames' })

    expect(
      resolveInlineExternalStoreBrand('com.ghost.steamrip-source', 'SteamRIP')
    ).toEqual({
      kind: 'asset',
      asset: 'steamrip',
      alt: 'SteamRIP',
      rounded: true
    })

    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.online-fix-source',
        'Online-Fix'
      )
    ).toEqual({ kind: 'asset', asset: 'onlinefix', alt: 'Online-Fix' })

    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.steamunderground-source',
        'SteamUnderground'
      )
    ).toEqual({
      kind: 'asset',
      asset: 'steamunderground',
      alt: 'SteamUnderground',
      wide: true
    })
  })

  it('resolves Recomp, GameBounty, and all console ROM sources to their matching icons', () => {
    expect(resolveInlineExternalStoreBrand('recomp', 'Recomps')).toEqual({
      kind: 'recomp'
    })
    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.gamebounty-source',
        'GameBounty'
      )
    ).toEqual({ kind: 'gamebounty' })
    expect(
      resolveInlineExternalStoreBrand('com.ghost.nxbrew-source', 'NXBrew')
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#e52521' })
    expect(
      resolveInlineExternalStoreBrand('com.ghost.nswgf-source', 'NSWGF')
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#e52521' })
    expect(
      resolveInlineExternalStoreBrand('com.ghost.romslab-source', 'RomsLab')
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#ffb300' })
    expect(
      resolveInlineExternalStoreBrand('com.ghost.dlpsgame-source', 'DLPSGame')
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#0070d1' })
    expect(
      resolveInlineExternalStoreBrand('com.ghost.ziperto-source', 'Ziperto')
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#a855f7' })
    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.orbispatches-source',
        'ORBISPatches'
      )
    ).toEqual({ kind: 'glyph', glyph: 'shield', color: '#38bdf8' })
    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.wiiudownloader-source',
        'WiiUDownloader'
      )
    ).toEqual({ kind: 'glyph', glyph: 'download', color: '#009ac7' })
    expect(
      resolveInlineExternalStoreBrand(
        'com.ghost.retrovault-source',
        'RetroVault'
      )
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#818cf8' })
    expect(
      resolveInlineExternalStoreBrand('com.ghost.vimm-source', "Vimm's Lair")
    ).toEqual({ kind: 'glyph', glyph: 'gamepad', color: '#22c55e' })
  })

  it('uses remote icon only for unknown sources and falls back safely', () => {
    expect(
      resolveInlineExternalStoreBrand(
        'custom-source',
        'Custom',
        'https://example.com/icon.png'
      )
    ).toEqual({ kind: 'remote', src: 'https://example.com/icon.png' })
    expect(
      resolveInlineExternalStoreBrand('sideload', 'Sideload / Piratas')
    ).toEqual({ kind: 'fallback' })
  })
})
