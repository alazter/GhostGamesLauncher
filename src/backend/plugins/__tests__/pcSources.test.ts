import { NetworkGuard } from '../networkGuard'
import {
  PC_SOURCES,
  PC_DIRECT_ID,
  pcGameUrl,
  pcManifest,
  pcSource,
  pcSourceByAlias
} from '../pcSources'
import { parseWebsiteGames, websiteSource } from '../websiteSource'
import { builtinGameSources } from 'common/builtinGameSources'
import { validateSourceRules } from '../sourceRules'
import type { PluginManifest } from 'common/types/plugins'
import rules from '../../../../scripts/engines/source-rules.json'

const manifestFor = (id: string): PluginManifest => {
  const source = pcSource(id)!
  return {
    id,
    name: source.name,
    homepage: `https://${source.domain}`,
    permissions: ['network', 'game-sources'],
    allowedDomains: [source.domain]
  } as PluginManifest
}

describe('fontes Windows genéricas', () => {
  it('registra as cinco novas fontes como Windows no catálogo integrado', () => {
    expect(PC_SOURCES.map((s) => s.domain)).toEqual([
      'gamebounty.st',
      'zeigames.com',
      'kryo.to',
      'astralgames.net',
      'steamunderground.net'
    ])
    for (const source of PC_SOURCES) {
      const builtin = builtinGameSources.find((item) => item.id === source.id)
      expect(builtin?.domain).toBe(source.domain)
      expect(builtin?.config.platform).toBe('windows')
    }
    expect(() => validateSourceRules(rules)).not.toThrow()
    expect(PC_DIRECT_ID).toBe('pc-browser-direct')
  })

  it('valida páginas de jogos apenas no domínio da própria fonte', () => {
    expect(
      pcGameUrl(
        'com.ghost.gamebounty-source',
        'https://gamebounty.st/homefront-free-pc-download#downloads'
      )
    ).toBe('https://gamebounty.st/homefront-free-pc-download')
    expect(
      pcGameUrl(
        'com.ghost.astralgames-source',
        'https://astralgames.net/game/balatro'
      )
    ).toBe('https://astralgames.net/game/balatro')
    expect(() =>
      pcGameUrl(
        'com.ghost.gamebounty-source',
        'https://astralgames.net/game/balatro'
      )
    ).toThrow()
    expect(() =>
      pcGameUrl('com.ghost.kryo-source', 'https://kryo.to/')
    ).toThrow()
    expect(() =>
      pcGameUrl('com.ghost.zeigames-source', 'http://zeigames.com/topic/1-x/')
    ).toThrow()
  })

  it('resolve apelidos enviados pela interface', () => {
    expect(pcSourceByAlias('gamebounty')?.id).toBe(
      'com.ghost.gamebounty-source'
    )
    expect(pcSourceByAlias('SteamUnderground')?.id).toBe(
      'com.ghost.steamunderground-source'
    )
    expect(pcSourceByAlias('steamrip')).toBeUndefined()
  })

  it('permite hospedagens conhecidas e o redirecionador de cada site no download', () => {
    const gb = pcManifest('com.ghost.gamebounty-source')
    expect(
      NetworkGuard.validateUrl('https://gamebounty.st/api/dl/homefront/abc', gb)
        .allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl('https://filesyard.com/f/eh8jU57YRE', gb).allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl('https://vikingfile.com/f/PPNBeLoWkv', gb)
        .allowed
    ).toBe(true)
    const zei = pcManifest('com.ghost.zeigames-source')
    expect(
      NetworkGuard.validateUrl('https://zeilink.net/c/rrb5u3qc', zei).allowed
    ).toBe(true)
    // O agregador ZeiLink fica restrito à sessão ZeiGames.
    expect(
      NetworkGuard.validateUrl('https://zeilink.net/c/rrb5u3qc', gb).allowed
    ).toBe(false)
    const astral = pcManifest('com.ghost.astralgames-source')
    expect(
      NetworkGuard.validateUrl(
        'https://stor11.zeppla.online/abc/C%20B26753169~AG.zip?token=x',
        astral
      ).allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl(
        'https://pearcrypt.lol/container/ca886b85-4930-402a-96ca-dce8b6b22e50',
        astral
      ).allowed
    ).toBe(true)
    // Os servidores diretos do AstralGames ficam restritos à sessão AstralGames.
    expect(
      NetworkGuard.validateUrl(
        'https://stor11.zeppla.online/abc/C%20B26753169~AG.zip',
        gb
      ).allowed
    ).toBe(false)
    // DataNodes no SteamUnderground redireciona para o relay observado tunnel5.dlproxy.uk.
    const su = pcManifest('com.ghost.steamunderground-source')
    expect(
      NetworkGuard.validateUrl(
        'https://tunnel5.dlproxy.uk/d/Quadrillion-Carrots.rar',
        su
      ).allowed
    ).toBe(true)
    expect(
      NetworkGuard.validateUrl(
        'https://unobserved.dlproxy.uk/d/Quadrillion-Carrots.rar',
        su
      ).allowed
    ).toBe(false)
  })

  it('extrai jogos dos catálogos de GameBounty, ZeiGames e AstralGames', () => {
    const gb = builtinGameSources.find(
      (s) => s.id === 'com.ghost.gamebounty-source'
    )!
    const games = parseWebsiteGames(
      '<a href="/homefront-free-pc-download"><h3>Homefront</h3><span>Action</span><span>12.0GB</span></a><a href="/requests">Requests</a>',
      'https://gamebounty.st',
      gb.config,
      manifestFor(gb.id)
    )
    expect(games.map((g) => g.pageUrl)).toEqual([
      'https://gamebounty.st/homefront-free-pc-download'
    ])

    const zei = builtinGameSources.find(
      (s) => s.id === 'com.ghost.zeigames-source'
    )!
    const topics = parseWebsiteGames(
      '<a href="https://zeigames.com/topic/12713-robinson-the-journey-free-download-build-2108907/" title="Robinson: The Journey Free Download (Build 2108907)">Robinson</a><a href="https://zeigames.com/profile/1-admin/">admin</a>',
      'https://zeigames.com',
      zei.config,
      manifestFor(zei.id)
    )
    expect(topics).toHaveLength(1)
    expect(topics[0].title).toMatch(/Robinson/)

    const astral = builtinGameSources.find(
      (s) => s.id === 'com.ghost.astralgames-source'
    )!
    const cards = parseWebsiteGames(
      '<a href="/game/balatro"><img alt="Balatro"/></a><a href="/genre/action">Action</a>',
      'https://astralgames.net',
      astral.config,
      manifestFor(astral.id)
    )
    expect(cards.map((g) => g.pageUrl)).toEqual([
      'https://astralgames.net/game/balatro'
    ])
  })

  it('lê a versão rotulada nas páginas de detalhes', async () => {
    const cases: Array<[string, string, string]> = [
      [
        'com.ghost.gamebounty-source',
        'https://gamebounty.st/homefront-free-pc-download',
        '<h1>Homefront Free Download</h1><ul><li>Version: Build 71086</li></ul><h2>System Requirements</h2><p>Version: 11</p>'
      ],
      [
        'com.ghost.astralgames-source',
        'https://astralgames.net/game/balatro',
        '<h1>Balatro</h1><div><span>Current Build</span> <a>17459173</a></div>'
      ],
      [
        'com.ghost.zeigames-source',
        'https://zeigames.com/topic/12713-robinson/',
        '<title>Robinson: The Journey Free Download (Build 2108907) - VR - ZeiGames</title><h1>Robinson: The Journey</h1>'
      ]
    ]
    for (const [id, url, html] of cases) {
      const spy = jest
        .spyOn(NetworkGuard, 'fetchResponse')
        .mockResolvedValue(new Response(html, { status: 200 }))
      const source = websiteSource(
        { ...manifestFor(id), allowedDomains: [new URL(url).hostname] },
        builtinGameSources.find((s) => s.id === id)!.config
      )
      const details = await source.getDetails!(url)
      expect(details.version).toMatch(/^Build \d+$/)
      spy.mockRestore()
    }
  })
})
