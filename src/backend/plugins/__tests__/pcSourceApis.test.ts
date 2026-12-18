import { NetworkGuard } from '../networkGuard'
import {
  findServerActionId,
  normalizeApiVersion,
  parseServerActionPayload,
  parseZeiTopics,
  resetAstralActionCache,
  zeiTopicUrl
} from '../pcSourceApis'
import { pcGameUrl } from '../pcSources'
import { websiteSource } from '../websiteSource'
import { builtinGameSources } from 'common/builtinGameSources'
import type { PluginManifest } from 'common/types/plugins'

const manifest = (id: string): PluginManifest => {
  const source = builtinGameSources.find((s) => s.id === id)!
  return {
    id,
    name: source.name,
    homepage: `https://${source.domain}`,
    permissions: ['network', 'game-sources'],
    allowedDomains: [source.domain]
  } as PluginManifest
}
const provider = (id: string) =>
  websiteSource(
    manifest(id),
    builtinGameSources.find((s) => s.id === id)!.config
  )
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })

afterEach(() => {
  jest.restoreAllMocks()
  resetAstralActionCache()
})

describe('ZeiGames (fórum Invision)', () => {
  // Trecho real da busca: cada comentário do tópico gera um link próprio.
  const searchHtml = `
    <a href="https://zeigames.com/topic/10692-how-to-download-game-from-zeigames/">Game Download Guide</a>
    <li><a class="ipsLinkPanel" href="https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/?do=findComment&amp;comment=27275">Minecraft Dungeons II Free Download (v1.1.1.0)</a>
    <a href="https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/">Minecraft Dungeons II Free Download (v1.1.1.0)</a>
    <a href="https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/?do=findComment&amp;comment=27275">September 29Sep 29</a></li>
    <li><a class="ipsLinkPanel" href="https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/?do=findComment&amp;comment=27596">Minecraft Dungeons II Free Download (v1.1.1.0)</a>
    <a href="https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/?do=findComment&amp;comment=27596">October 11Oct 11</a></li>
    <li><a href="https://zeigames.com/topic/12001-car-flipper-free-download-v021/page/2/#comments">Car Flipper Free Download (v0.2.1)</a></li>`

  it('agrupa todos os comentários de um tópico em um único jogo', () => {
    const games = parseZeiTopics(
      searchHtml,
      'https://zeigames.com',
      manifest('com.ghost.zeigames-source')
    )
    expect(games.map((g) => [g.pageUrl, g.title, g.version])).toEqual([
      [
        'https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/',
        'Minecraft Dungeons II',
        'v1.1.1.0'
      ],
      [
        'https://zeigames.com/topic/12001-car-flipper-free-download-v021/',
        'Car Flipper',
        'v0.2.1'
      ]
    ])
  })

  it('normaliza links de comentário/página para o tópico', () => {
    expect(
      zeiTopicUrl(
        '/topic/1-x/?do=findComment&comment=2',
        'https://zeigames.com'
      )
    ).toBe('https://zeigames.com/topic/1-x/')
    expect(
      pcGameUrl(
        'com.ghost.zeigames-source',
        'https://zeigames.com/topic/11994-minecraft/page/3/?do=findComment&comment=9'
      )
    ).toBe('https://zeigames.com/topic/11994-minecraft/')
  })

  it('encontra o tópico antigo (5443) que a busca OU deixava fora da 1ª página', async () => {
    const topic = (id: number, slug: string, title: string) =>
      `<li><a class="ipsLinkPanel" href="https://zeigames.com/topic/${id}-${slug}/?do=findComment&amp;comment=1">${title}</a><a href="https://zeigames.com/topic/${id}-${slug}/">${title}</a></li>`
    const requested: string[] = []
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        const href = decodeURIComponent(String(url))
        requested.push(href)
        // Busca OU real: 1ª página tomada por tópicos recentes com "dungeon".
        if (href.includes('search_and_or=or') && !href.includes('page=2'))
          return new Response(
            topic(
              11994,
              'minecraft-dungeons-ii-free-download-v1110',
              'Minecraft Dungeons II Free Download (v1.1.1.0)'
            ) +
              topic(
                12664,
                'life-is-a-dungeon',
                'Life is a Dungeon Free Download'
              ) +
              '<a href="/search/?q=x&amp;page=2">2</a>',
            { status: 200 }
          )
        if (
          href.includes('search_and_or=and') ||
          href.includes('"minecraft dungeons"')
        )
          return new Response(
            topic(
              11994,
              'minecraft-dungeons-ii-free-download-v1110',
              'Minecraft Dungeons II Free Download (v1.1.1.0)'
            ) +
              topic(
                5443,
                'minecraft-dungeons-free-download-v11700-all-dlc-online',
                'Minecraft Dungeons Free Download (v1.17.0.0 + ALL DLC + Online)'
              ),
            { status: 200 }
          )
        return new Response('', { status: 200 })
      })
    const games = await provider('com.ghost.zeigames-source').search(
      'Minecraft Dungeons'
    )
    expect(games.map((g) => [g.title, g.version, g.pageUrl])).toEqual([
      [
        'Minecraft Dungeons II',
        'v1.1.1.0',
        'https://zeigames.com/topic/11994-minecraft-dungeons-ii-free-download-v1110/'
      ],
      [
        'Minecraft Dungeons',
        'v1.17.0.0',
        'https://zeigames.com/topic/5443-minecraft-dungeons-free-download-v11700-all-dlc-online/'
      ]
    ])
    expect(requested[0]).toContain('search_in=titles&search_and_or=and')
  })

  it('segue a paginação da busca até o fim', async () => {
    const pages: string[] = []
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        const href = String(url)
        if (!href.includes('search_and_or=and'))
          return new Response('', { status: 200 })
        pages.push(href)
        const page = Number(/[?&]page=(\d+)/.exec(href)?.[1] || 1)
        return new Response(
          `<a href="https://zeigames.com/topic/${100 + page}-dungeon-game-${page}/">Dungeon Game ${page} Free Download</a>` +
            '<a href="https://zeigames.com/search/?q=dungeon&amp;page=3">3</a>',
          { status: 200 }
        )
      })
    const games = await provider('com.ghost.zeigames-source').search(
      'Dungeon Game'
    )
    expect(pages).toHaveLength(3)
    expect(games).toHaveLength(3)
  })

  it('busca pelo fórum e devolve um resultado por tópico', async () => {
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async () => new Response(searchHtml, { status: 200 }))
    const games = await provider('com.ghost.zeigames-source').search(
      'Minecraft Dungeons'
    )
    expect(games).toHaveLength(1)
    expect(games[0].title).toBe('Minecraft Dungeons II')
  })
})

describe('GameBounty (API JSON)', () => {
  it('encontra o jogo pela API e monta a página canônica', async () => {
    const fetch = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        expect(String(url)).toContain('/api/v1/search?q=')
        return json({
          success: true,
          data: {
            total: 2,
            results: [
              {
                slug: 'minecraft-dungeons',
                title: 'Minecraft Dungeons',
                version: '(30.11.2022 | Build 10005697)',
                size_human: '10.6 GB',
                library_capsule:
                  'https://shared.steamstatic.com/a/library_600x900.jpg',
                genres: ['Dungeon Crawler'],
                developer: '‪Double Eleven'
              },
              {
                slug: 'minecraft-dungeons-ii',
                title: 'Minecraft Dungeons II',
                version: '(v1.1.1.0)',
                size_human: '9.8 GB'
              }
            ]
          }
        })
      })
    const games = await provider('com.ghost.gamebounty-source').search(
      'Minecraft Dungeons'
    )
    expect(fetch).toHaveBeenCalled()
    expect(games.map((g) => [g.pageUrl, g.version, g.size])).toEqual([
      [
        'https://gamebounty.st/minecraft-dungeons-free-pc-download',
        'Build 10005697',
        '10.6 GB'
      ],
      [
        'https://gamebounty.st/minecraft-dungeons-ii-free-pc-download',
        'v1.1.1.0',
        '9.8 GB'
      ]
    ])
    expect(games[0].developer).toBe('Double Eleven')
  })

  it('lê detalhes mesmo sem <h1> no HTML do servidor', async () => {
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockResolvedValue(
        new Response(
          '<title>Minecraft Dungeons Free Download (v30.11.2022) | GameBounty</title><meta property="og:image" content="https://shared.steamstatic.com/x.jpg">' +
            '<script type="application/ld+json">{"softwareVersion":"v30.11.2022"}</script><div>Version: Build 10005697</div>',
          { status: 200 }
        )
      )
    const details = await provider('com.ghost.gamebounty-source').getDetails!(
      'https://gamebounty.st/minecraft-dungeons-free-pc-download'
    )
    expect(details.title).toBe('Minecraft Dungeons')
    expect(details.version).toBe('Build 10005697')
  })
})

describe('Kryoto (API JSON)', () => {
  it('usa /api/games/cards e a rota /game/<slug>', async () => {
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        expect(String(url)).toContain('/api/games/cards?q=')
        return json({
          cards: [
            {
              slug: 'minecraft-dungeons-ii',
              title: 'Minecraft Dungeons II',
              cover: 'https://s/h.jpg',
              download_size: '9.8 GB',
              uploader: 'SIN.K//',
              source: 'Netromancy',
              genres: ['Action RPG']
            }
          ],
          total: 1
        })
      })
    const games = await provider('com.ghost.kryo-source').search(
      'minecraft dungeons'
    )
    expect(games.map((g) => [g.pageUrl, g.uploader, g.cracker])).toEqual([
      ['https://kryo.to/game/minecraft-dungeons-ii', 'SIN.K//', 'Netromancy']
    ])
  })

  it('carrega o catálogo paginado via /api/games/cards com filtros de gênero e letra', async () => {
    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        const href = String(url)
        if (href.includes('offset=36')) {
          return json({
            cards: [
              {
                slug: 'hades-ii',
                title: 'Hades II',
                cover_vertical: 'https://s/hades2.jpg',
                download_size: '8.2 GB',
                genres: ['Action', 'Roguelike'],
                popular: true
              }
            ],
            total: 40
          })
        }
        if (href.includes('genre=Action')) {
          return json({
            cards: [
              {
                slug: 'hollow-knight-silksong',
                title: 'Hollow Knight: Silksong',
                cover_vertical: 'https://s/silksong.jpg',
                download_size: '2.6 GB',
                genres: ['Action', 'Adventure']
              }
            ],
            total: 1
          })
        }
        return json({
          cards: [
            {
              slug: 'armorsim',
              title: 'ArmorSim',
              cover_vertical: 'https://s/armorsim.jpg',
              download_size: '1.2 GB'
            },
            {
              slug: 'barony',
              title: 'Barony',
              cover_vertical: 'https://s/barony.jpg',
              download_size: '0.8 GB'
            }
          ],
          total: 2
        })
      })

    const kryo = provider('com.ghost.kryo-source')
    const page2 = await kryo.getCatalog!({ page: 2 })
    expect(page2.games.map((g) => g.title)).toEqual(['Hades II'])
    expect(page2.hasMore).toBe(true)
    expect(page2.totalEstimated).toBe(40)

    const action = await kryo.getCatalog!({ page: 1, theme: 'action' })
    expect(action.games.map((g) => g.title)).toEqual([
      'Hollow Knight: Silksong'
    ])
    expect(action.hasMore).toBe(false)

    const letterA = await kryo.getCatalog!({ page: 1, letter: 'A' })
    expect(letterA.games.map((g) => g.title)).toEqual(['ArmorSim'])
    expect(fetchSpy).toHaveBeenCalled()
  })
})

describe('AstralGames (server action do Next.js)', () => {
  it('localiza o identificador da action nos dois formatos do Next.js', () => {
    const id = '602df744916efa21adc18a657f93057bc489bb7f6e'
    expect(
      findServerActionId(
        `let s=(0,r.createServerReference)("${id}",r.callServer,void 0,r.findSourceMapURL,"searchGames")`,
        'searchGames'
      )
    ).toBe(id)
    expect(
      findServerActionId(
        `n("40c5c5a13098dccb14dc202068c919026f06769619",a.b,void 0,a.c,"searchCollections");n("${id}",a.b,void 0,a.c,"searchGames")`,
        'searchGames'
      )
    ).toBe(id)
    expect(findServerActionId('nada aqui', 'searchGames')).toBeUndefined()
  })

  it('lê a resposta RSC real da busca', () => {
    const payload = parseServerActionPayload(
      '0:{"a":"$@1","f":"","q":"","i":false,"b":"x"}\n1:{"games":[{"name":"Minecraft Dungeons","slug":"minecraft-dungeons","image":"https://s/h.jpg","tags":["Action"],"nsfw":false,"file_size":null,"build_id":10005697}],"hasMore":false,"total":1}\n'
    )
    expect(payload.games[0].slug).toBe('minecraft-dungeons')
  })

  it('descobre a action, consulta a busca e redescobre após um deploy', async () => {
    const id = '602df744916efa21adc18a657f93057bc489bb7f6e'
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        const href = String(url)
        if (href.includes('/search?q=game'))
          return new Response(
            '<script src="/_next/static/chunks/abc.js" async></script>',
            { status: 200 }
          )
        if (href.endsWith('/_next/static/chunks/abc.js'))
          return new Response(
            `(0,r.createServerReference)("${id}",r.callServer,void 0,r.findSourceMapURL,"searchGames")`,
            { status: 200 }
          )
        return new Response('', { status: 404 })
      })
    let calls = 0
    const post = jest
      .spyOn(NetworkGuard, 'safeFetch')
      .mockImplementation(async (_url, options) => {
        calls++
        expect(options?.method).toBe('POST')
        expect(options?.headers?.['Next-Action']).toBe(id)
        expect(JSON.parse(options!.body!)).toEqual([
          'Minecraft Dungeons',
          { page: 1, limit: 60, sortBy: 'relevance' }
        ])
        const data =
          calls === 1
            ? 'Server action not found'
            : '0:{"a":"$@1"}\n1:{"games":[{"name":"Minecraft Dungeons","slug":"minecraft-dungeons","build_id":10005697,"nsfw":false},{"name":"FAIRY TAIL: DUNGEONS","slug":"fairy-tail-dungeons","build_id":21291365}],"total":2}'
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          data,
          json: () => JSON.parse(data)
        }
      })
    const games = await provider('com.ghost.astralgames-source').search(
      'Minecraft Dungeons'
    )
    expect(post).toHaveBeenCalledTimes(2)
    expect(games.map((g) => [g.pageUrl, g.version])).toEqual([
      ['https://astralgames.net/game/minecraft-dungeons', 'Build 10005697']
    ])
  })

  it('retorna vazio imediatamente sem cair no fallback HTML/Obscura quando a API responde 0 resultados', async () => {
    const id = '602df744916efa21adc18a657f93057bc489bb7f6e'
    const requestedUrls: string[] = []
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (url) => {
        const href = String(url)
        requestedUrls.push(href)
        if (href.includes('/search?q=game'))
          return new Response(
            '<script src="/_next/static/chunks/c1.js"></script><script src="/_next/static/chunks/c2.js"></script>',
            { status: 200 }
          )
        if (href.endsWith('/_next/static/chunks/c1.js'))
          return new Response(
            `(0,r.createServerReference)("${id}",r.callServer,void 0,r.findSourceMapURL,"searchGames")`,
            { status: 200 }
          )
        return new Response('/* other chunk */', { status: 200 })
      })
    jest.spyOn(NetworkGuard, 'safeFetch').mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      data: '0:{"a":"$@1"}\n1:{"games":[],"hasMore":false,"total":0}\n',
      json: () => ({})
    })
    const games = await provider('com.ghost.astralgames-source').search(
      'Super Mario Bros Wonder'
    )
    expect(games).toEqual([])
    expect(requestedUrls.some((u) => u.includes('/all-games'))).toBe(false)
    expect(requestedUrls.some((u) => u.includes('/?search='))).toBe(false)
    expect(
      requestedUrls.some((u) => u.includes('/search?q=Super'))
    ).toBe(false)
  })
})

it('normaliza versões das APIs', () => {
  expect(normalizeApiVersion('(30.11.2022 | Build 10005697)')).toBe(
    'Build 10005697'
  )
  expect(normalizeApiVersion(17459173)).toBe('Build 17459173')
  expect(normalizeApiVersion('(v1.1.1.0)')).toBe('v1.1.1.0')
  expect(normalizeApiVersion(null)).toBeUndefined()
})
