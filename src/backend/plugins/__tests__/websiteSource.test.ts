import { NetworkGuard } from '../networkGuard'
import * as sourceBrowserSession from '../sourceBrowserSession'
import {
  cleanGameTitle,
  extractGameMetadataFromHtml,
  extractVersionFromText,
  generateSearchQueryVariants,
  matchesQuery,
  normalizeAcronyms,
  parseWebsiteGames,
  isNonGameCard,
  websiteSource
} from '../websiteSource'
import type { PluginManifest, WebsiteSourceConfig } from 'common/types/plugins'

const manifest = {
  id: 'source',
  name: 'Source',
  homepage: 'https://example.com',
  permissions: ['network', 'game-sources'],
  allowedDomains: ['example.com']
} as PluginManifest
const config: WebsiteSourceConfig = {
  catalogPath: '/games',
  gamePathPrefix: '/game/',
  platform: 'windows'
}

it('extracts only game pages from the declared website', () => {
  const games = parseWebsiteGames(
    '<a href="/game/example">Example Game</a><a href="/account">Account</a><a href="https://foreign.test/game/other">Other</a>',
    manifest.homepage!,
    config,
    manifest
  )
  expect(games.map((game) => game.id)).toEqual([
    'https://example.com/game/example'
  ])
})

it('offers actual ZIP links only on declared download domains', async () => {
  const request = jest
    .spyOn(NetworkGuard, 'fetchResponse')
    .mockResolvedValue(
      new Response(
        '<a href="/files/game.zip">Download</a><a href="https://unknown.test/file.zip">Mirror</a>'
      )
    )
  try {
    const sources = await websiteSource(manifest, config).getSources(
      'https://example.com/game/example'
    )
    expect(
      sources
        .filter((source) => source.type === 'direct')
        .map((source) => source.url)
    ).toEqual(['https://example.com/files/game.zip'])
    expect(sources.some((source) => source.type === 'external')).toBe(true)
  } finally {
    request.mockRestore()
  }
})

it('uses an explicit interactive source when the website requires verification', async () => {
  const request = jest
    .spyOn(NetworkGuard, 'fetchResponse')
    .mockResolvedValue(new Response('Just a moment', { status: 403 }))
  try {
    const sources = await websiteSource(manifest, config).getSources(
      'https://example.com/game/example'
    )
    expect(sources).toHaveLength(1)
    expect(sources[0].type).toBe('external')
  } finally {
    request.mockRestore()
  }
})

describe('cleanGameTitle and matchesQuery', () => {
  it('accepts a repeated final letter without confusing unrelated games or sequel numbers', () => {
    expect(generateSearchQueryVariants('Ball x Pitt')).toEqual([
      'Ball x Pitt',
      'Ball x Pit'
    ])
    expect(matchesQuery('BALL x PIT (v1.2)', 'Ball x Pitt')).toBe(true)
    expect(matchesQuery('HELLCARD Free Download', 'hellcard')).toBe(true)
    expect(matchesQuery('HELL CARD', 'hellcard')).toBe(true)
    expect(matchesQuery('Ball', 'Ball x Pitt')).toBe(false)
    expect(matchesQuery('Pit People', 'Ball x Pitt')).toBe(false)
    expect(matchesQuery('Transport Fever 2', 'Transport Fever 3')).toBe(false)
  })
  it('requires the requested sequel instead of matching another game in the franchise', () => {
    for (const title of [
      'Transport Fever',
      'Transport Fever 2',
      'Transport Fever 30',
      'Transport Fever (v3.0)'
    ]) {
      expect(matchesQuery(title, 'Transport Fever 3')).toBe(false)
    }
    expect(
      matchesQuery('Transport Fever 3 (Build 40408)', 'Transport Fever 3')
    ).toBe(true)
    expect(matchesQuery('Transport Fever 2', 'Transport Fever')).toBe(true)
  })
  it('cleans cyrillic boilerplate and free download tags', () => {
    expect(cleanGameTitle('MARVEL Tokon Fighting Souls по сети')).toBe(
      'MARVEL Tokon Fighting Souls'
    )
    expect(cleanGameTitle('PAYDAY 3 скачать торрент')).toBe('PAYDAY 3')
    expect(cleanGameTitle('Super Game Free Download')).toBe('Super Game')
    expect(cleanGameTitle('Title with \uFFFD replacement chars')).toBe(
      'Title with replacement chars'
    )
  })

  it('matches accented characters and rejects completely unrelated games', () => {
    expect(matchesQuery('MARVEL Tōkon: Fighting Souls', 'tokon')).toBe(true)
    expect(matchesQuery('MARVEL Tokon Fighting Souls по сети', 'tokon')).toBe(
      true
    )
    expect(matchesQuery('inZOI', 'inzoi')).toBe(true)
    expect(matchesQuery('PAYDAY 3', 'tokon')).toBe(false)
    expect(matchesQuery('Bodycam', 'tokon')).toBe(false)
    expect(matchesQuery('Palworld', 'tokon')).toBe(false)
    expect(matchesQuery('\uFFFD\uFFFD\uFFFD', 'tokon')).toBe(false)
    expect(matchesQuery('', 'tokon')).toBe(false)
  })

  it('matches titles with dotted acronyms like S.T.A.L.K.E.R. when searching without dots', () => {
    expect(
      matchesQuery('S.T.A.L.K.E.R. 2: Heart of Chornobyl', 'stalker 2')
    ).toBe(true)
    expect(
      matchesQuery('S.T.A.L.K.E.R 2 Heart of Chornobyl', 'stalker 2')
    ).toBe(true)
    expect(matchesQuery('S.T.A.L.K.E.R.: Shadow of Chernobyl', 'stalker')).toBe(
      true
    )
    expect(matchesQuery('stalker 2', 's.t.a.l.k.e.r. 2')).toBe(true)
    expect(matchesQuery('F.E.A.R. 3', 'fear 3')).toBe(true)
    expect(matchesQuery('H.A.W.X. 2', 'hawx 2')).toBe(true)
  })

  it('normalizes acronyms and expands search query variants', () => {
    expect(normalizeAcronyms('S.T.A.L.K.E.R. 2')).toBe('STALKER 2')
    expect(normalizeAcronyms('s.t.a.l.k.e.r. 2')).toBe('stalker 2')
    expect(normalizeAcronyms('F.E.A.R. 3')).toBe('FEAR 3')

    const stalkerVariants = generateSearchQueryVariants('stalker 2')
    expect(stalkerVariants).toContain('s.t.a.l.k.e.r. 2')
    expect(stalkerVariants).toContain('stalker 2')

    const reverseVariants = generateSearchQueryVariants('s.t.a.l.k.e.r. 2')
    expect(reverseVariants).toContain('stalker 2')

    const fearVariants = generateSearchQueryVariants('fear 3')
    expect(fearVariants).toContain('f.e.a.r. 3')
  })
})

describe('source search fallbacks', () => {
  const anker = {
    ...manifest,
    homepage: 'https://ankergames.net',
    allowedDomains: ['ankergames.net']
  }
  it.each(['HELLCARD', 'BALL x PIT'])(
    'finds %s on a SteamRIP page mixing article cards and ordinary search links',
    async (title) => {
      const steamrip = {
        ...manifest,
        homepage: 'https://steamrip.com',
        allowedDomains: ['steamrip.com']
      }
      const request = jest
        .spyOn(NetworkGuard, 'fetchResponse')
        .mockImplementation(
          async () =>
            new Response(
              '<article><h2><a href="/other-free-download/">Other Game</a></h2></article>' +
                `<div class="search-result"><a href="/target-free-download/">${title} Free Download</a></div>`
            )
        )
      try {
        const games = await websiteSource(steamrip, {
          catalogPath: '/',
          platform: 'windows'
        }).search(title.toLowerCase())
        expect(games.map((game) => game.title)).toEqual([title])
        expect(games[0].id).toBe('https://steamrip.com/target-free-download/')
      } finally {
        request.mockRestore()
      }
    }
  )
  it('preserves article metadata when also scanning ordinary links', () => {
    const games = parseWebsiteGames(
      '<article><h2>HELLCARD</h2><a href="/game/hellcard">Wrong link label</a></article>' +
        '<a href="/game/ball-x-pit">BALL x PIT</a>',
      manifest.homepage!,
      config,
      manifest
    )
    expect(games.map((game) => game.title)).toEqual(['HELLCARD', 'BALL x PIT'])
  })
  it('consults the next search route when the first page contains only unrelated games', async () => {
    const request = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(
        async (url) =>
          new Response(
            String(url).includes('/games-list?')
              ? '<a href="/game/hellcard">HELLCARD</a>'
              : '<a href="/game/unrelated">Unrelated Game</a>'
          )
      )
    try {
      const games = await websiteSource(anker, config).search('hellcard')
      expect(games.map((game) => game.title)).toEqual(['HELLCARD'])
      expect(request.mock.calls.map((call) => call[0])).toEqual([
        'https://ankergames.net/search/hellcard',
        'https://ankergames.net/games-list?q=hellcard'
      ])
    } finally {
      request.mockRestore()
    }
  })
  it('queries the spelling variant and returns only game URLs actually present on the page', async () => {
    const request = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(
        async (url) =>
          new Response(
            decodeURIComponent(String(url)).includes('Ball x Pit') &&
              !String(url).includes('Pitt')
              ? '<a href="/game/ball-x-pit">BALL x PIT</a>'
              : '<p>No results</p>'
          )
      )
    try {
      const games = await websiteSource(anker, config).search('Ball x Pitt')
      expect(games.map((game) => game.id)).toEqual([
        'https://ankergames.net/game/ball-x-pit'
      ])
    } finally {
      request.mockRestore()
    }
  })
  it('returns an empty list for a readable search with no matches', async () => {
    const request = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async () => new Response('<p>No results</p>'))
    try {
      await expect(
        websiteSource(anker, config).search('hellcard')
      ).resolves.toEqual([])
    } finally {
      request.mockRestore()
    }
  })
  it('keeps matching results when the search deadline expires before another variant', async () => {
    const controller = new AbortController()
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal)
    const timeout = jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) =>
        ms === 22000 ? controller.signal : originalTimeout(ms)
      )
    const request = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async () => {
        controller.abort(new Error('Search timed out'))
        return new Response('<a href="/game/ball-x-pit">BALL x PIT</a>')
      })
    try {
      const games = await websiteSource(anker, config).search('Ball x Pitt')
      expect(games.map((game) => game.title)).toEqual(['BALL x PIT'])
      expect(request).toHaveBeenCalledTimes(1)
    } finally {
      request.mockRestore()
      timeout.mockRestore()
    }
  })
})

describe('extractVersionFromText', () => {
  it.each([
    ['Graveyard Keeper 2', 'v1.009.1', 'v1.010'],
    ['Dimraeth', 'v0.107.7832', 'v0.107.7756']
  ])(
    'uses the visible current version of %s ahead of conflicting structured metadata',
    async (title, actual, structured) => {
      const site = {
        ...manifest,
        id: 'com.ghost.ankergames-source',
        homepage: 'https://ankergames.net',
        allowedDomains: ['ankergames.net']
      }
      const html = `<head><title>${title} Free Download (${structured}) | AnkerGames</title>
      <script type="application/ld+json">{"softwareVersion":"${structured}","dateModified":"2026-10-14"}</script></head>
      <h1>${title}</h1><section><h4>Version Status</h4><span>Current Version</span><span>${actual}</span></section>
      <h3>Recommended For You</h3><article><span class="animate-glow">V 1.407</span></article>`
      const fetch = jest
        .spyOn(NetworkGuard, 'fetchResponse')
        .mockImplementation(async () => new Response(html))
      try {
        const details = await websiteSource(site, config).getDetails!(
          'https://ankergames.net/game/test'
        )
        expect(details?.title).toBe(title)
        expect(details?.version).toBe(actual)
      } finally {
        fetch.mockRestore()
      }
    }
  )

  it('uses the game document title before conflicting JSON-LD when no visible version status is present', async () => {
    const site = {
      ...manifest,
      id: 'com.ghost.ankergames-source',
      homepage: 'https://ankergames.net',
      allowedDomains: ['ankergames.net']
    }
    const fetch = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(
        async () =>
          new Response(
            '<title>Graveyard Keeper 2 Free Download (v1.009.1) | AnkerGames</title><h1>Graveyard Keeper 2</h1>' +
              '<script type="application/ld+json">{"softwareVersion":"v1.010"}</script>'
          )
      )
    try {
      expect(
        (
          await websiteSource(site, config).getDetails!(
            'https://ankergames.net/game/test'
          )
        )?.version
      ).toBe('v1.009.1')
    } finally {
      fetch.mockRestore()
    }
  })
  it('extracts version from SteamRIP card and detail page', () => {
    expect(
      extractVersionFromText('<span class="tagmetafield">Build 24832302</span>')
    ).toBe('Build 24832302')
    expect(
      extractVersionFromText(
        '<li><strong>Version</strong>: v1.2.3 | Build 24832302</li>'
      )
    ).toBe('v1.2.3 (Build 24832302)')
  })

  it('extracts version from Online-Fix card and detail page in cyrillic', () => {
    expect(
      extractVersionFromText(
        '<div class="edit">Игра обновлена до версии 1.3.0. Обновлён фикс.</div>'
      )
    ).toBe('v1.3.0')
    expect(extractVersionFromText('<b>Версия игры: 1.3.0</b>')).toBe('v1.3.0')
  })

  it('extracts version from AnkerGames and Switch update patterns', () => {
    expect(extractVersionFromText('<span title="V 1.3.0">V 1.3.0</span>')).toBe(
      'v1.3.0'
    )
    expect(extractVersionFromText('Mario [01007E3006DDA800][v131072]')).toBe(
      'v131072'
    )
    expect(extractVersionFromText('Game (v1.0.4)')).toBe('v1.0.4')
  })
})

describe('windows-1251 decoding in websiteSource', () => {
  it('decodes windows-1251 content correctly into cyrillic without replacement chars', async () => {
    const _cyrillicText = 'MARVEL Tokon Fighting Souls по сети'
    // Encode cyrillicText into windows-1251 buffer
    const buf = Buffer.from([
      0x4d, 0x41, 0x52, 0x56, 0x45, 0x4c, 0x20, 0x54, 0x6f, 0x6b, 0x6f, 0x6e,
      0x20, 0x46, 0x69, 0x67, 0x68, 0x74, 0x69, 0x6e, 0x67, 0x20, 0x53, 0x6f,
      0x75, 0x6c, 0x73, 0x20, 0xef, 0xee, 0x20, 0xf1, 0xe5, 0xf2, 0xe8
    ])
    const _htmlWithCyrillic = `<html><head><meta charset="windows-1251"></head><body><div class="article clr"><a href="https://online-fix.me/game/18201.html"><h2>${new TextDecoder('windows-1251').decode(buf)}</h2></a><div class="edit">Игра обновлена до версии 1.3.0</div></div></body></html>`
    const encBuf = Buffer.concat([
      Buffer.from(
        '<html><head><meta charset="windows-1251"></head><body><div class="article clr"><a href="https://online-fix.me/game/18201.html"><h2>MARVEL Tokon Fighting Souls '
      ),
      Buffer.from([0xef, 0xee, 0x20, 0xf1, 0xe5, 0xf2, 0xe8]),
      Buffer.from('</h2></a><div class="edit">'),
      Buffer.from([
        0xc8, 0xe3, 0xf0, 0xe0, 0x20, 0xee, 0xe1, 0xed, 0xee, 0xe2, 0xeb, 0xe5,
        0xed, 0xe0, 0x20, 0xe4, 0xee, 0x20, 0xe2, 0xe5, 0xf0, 0xf1, 0xe8, 0xe8,
        0x20, 0x31, 0x2e, 0x33, 0x2e, 0x30
      ]),
      Buffer.from('</div></div></body></html>')
    ])

    const ofManifest = {
      ...manifest,
      id: 'com.ghost.onlinefix',
      name: 'Online-Fix',
      homepage: 'https://online-fix.me',
      allowedDomains: ['online-fix.me']
    } as PluginManifest

    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockResolvedValue(
        new Response(encBuf, {
          headers: { 'content-type': 'text/html; charset=windows-1251' }
        })
      )

    try {
      const source = websiteSource(ofManifest, { ...config, catalogPath: '/' })
      const results = await source.search('tokon')
      expect(results.length).toBe(1)
      expect(results[0].title).toBe('MARVEL Tokon Fighting Souls')
      expect(results[0].version).toBe('v1.3.0')
      expect(results[0].title).not.toContain('\uFFFD')
    } finally {
      fetchSpy.mockRestore()
    }
  })
})

describe('extractGameMetadataFromHtml', () => {
  it('reads the explicit package LAST UPDATE before a generic page-modification date', () => {
    const html =
      '<script type="application/ld+json">{"dateModified":"2026-10-17"}</script>' +
      '<div><span>LAST UPDATE</span><span>24/07/26</span></div>'
    const metadata = extractGameMetadataFromHtml(
      html,
      'com.ghost.ankergames-source'
    )
    expect(metadata.sourceDate).toBe('2026-07-24')
  })
  it('does not interpret a specification number as a review score', () => {
    expect(
      extractGameMetadataFromHtml('<p>1600/5</p>', 'source').rating
    ).toBeUndefined()
    expect(extractGameMetadataFromHtml('<p>4.8/5</p>', 'source').rating).toBe(
      '4.8/5'
    )
  })
  it('extracts metadata from SteamRIP game page', () => {
    const steamRipHtml = `
      <span class="date meta-item tie-icon"><span class="fa fa-clock-o"></span>March 29, 2025</span>
      <li><strong>Released By:</strong> RUNE</li>
      <li><strong>Game Size:</strong> 35.1 GB</li>
      <div class="entry-content"><p>Online multiplayer mode available with co-op.</p></div>
    `
    const meta = extractGameMetadataFromHtml(
      steamRipHtml,
      'com.ghost.steamrip-source'
    )
    expect(meta.uploadDate).toBe('March 29, 2025')
    expect(meta.sourceDate).toBe('2025-03-29')
    expect(meta.cracker).toBe('RUNE')
    expect(meta.uploader).toBe('SteamRIP')
    expect(meta.size).toBe('35.1 GB')
    expect(meta.mode).toBe('Multiplayer / Co-op')
  })

  it('extracts metadata from AnkerGames game page', () => {
    const ankerHtml = `
      <div>Content Update Summary Updated by Carzed (Sep 11, 2026 at 07:39 AM)</div>
      <span title="Release Group: Own CSF">Own CSF</span>
      <span class="truncate">76.10 GB</span>
      <p>Singleplayer and multiplayer co-op</p>
    `
    const meta = extractGameMetadataFromHtml(
      ankerHtml,
      'com.ghost.ankergames-source'
    )
    expect(meta.uploadDate).toBe('Sep 11, 2026')
    expect(meta.sourceDate).toBe('2026-09-11')
    expect(meta.uploader).toBe('Carzed')
    expect(meta.cracker).toBe('Own CSF')
    expect(meta.size).toBe('76.10 GB')
    expect(meta.mode).toBe('Multiplayer / Co-op')
  })

  it('identifies Online-Fix cracker, uploader, and mode by default', () => {
    const ofHtml = `
      <div class="svchk__date">26-08-2025, 14:48</div>
      <div>Играть по сети</div>
    `
    const meta = extractGameMetadataFromHtml(ofHtml, 'com.ghost.onlinefix')
    expect(meta.uploadDate).toBe('26-08-2025')
    expect(meta.sourceDate).toBe('2025-08-26')
    expect(meta.cracker).toBe('Online-Fix')
    expect(meta.uploader).toBe('Online-Fix')
    expect(meta.mode).toBe('Multiplayer / Co-op')
  })

  it('getCatalog fetches and returns games with pagination and letter filtering', async () => {
    const html = `
      <article>
        <h2 class="post-title"><a href="/game/elden-ring">Elden Ring</a></h2>
        <span title="V 1.10">V 1.10</span>
        <img src="/covers/elden.jpg" />
      </article>
      <article>
        <h2 class="post-title"><a href="/game/cyberpunk">Cyberpunk 2077</a></h2>
        <span title="V 2.1">V 2.1</span>
        <img src="/covers/cp.jpg" />
      </article>
    `
    const request = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(() => Promise.resolve(new Response(html)))

    try {
      const provider = websiteSource(
        {
          id: 'com.ghost.ankergames-source',
          name: 'AnkerGames',
          homepage: 'https://ankergames.net',
          permissions: ['network', 'game-sources'],
          allowedDomains: ['ankergames.net']
        } as PluginManifest,
        {
          catalogPath: '/games-list',
          gamePathPrefix: '/game/',
          platform: 'windows'
        }
      )

      expect(provider.getCatalog).toBeDefined()
      const resultAll = await provider.getCatalog!({ letter: 'All', page: 1 })
      expect(resultAll.games.length).toBe(2)
      expect(resultAll.games[0].title).toBe('Elden Ring')
      expect(resultAll.games[0].version).toBe('V 1.10')

      const resultE = await provider.getCatalog!({ letter: 'E', page: 1 })
      expect(resultE.games.length).toBe(1)
      expect(resultE.games[0].title).toBe('Elden Ring')
    } finally {
      request.mockRestore()
    }
  })

  it('rejects non-game cards (Top Games, Recent Updates, All Games Games Collection, How to Run Games) and accepts real games', () => {
    expect(
      isNonGameCard('Top Games', 'https://steamrip.com/category/top-games/')
    ).toBe(true)
    expect(
      isNonGameCard('Recent Updates', 'https://steamrip.com/recent-updates/')
    ).toBe(true)
    expect(
      isNonGameCard(
        'All Games Games Collection',
        'https://steamrip.com/all-games-collection/'
      )
    ).toBe(true)
    expect(
      isNonGameCard(
        'All Games Collection',
        'https://steamrip.com/all-games-collection/'
      )
    ).toBe(true)
    expect(
      isNonGameCard(
        'How to Run Games',
        'https://steamrip.com/how-to-run-games/'
      )
    ).toBe(true)
    expect(
      isNonGameCard('Request Games', 'https://steamrip.com/request-games/')
    ).toBe(true)
    expect(
      isNonGameCard('How to Download', 'https://steamrip.com/how-to-download/')
    ).toBe(true)
    expect(isNonGameCard('FAQ', 'https://steamrip.com/faq/')).toBe(true)

    // Jogos legítimos NUNCA devem ser rejeitados
    expect(
      isNonGameCard(
        'Half-Life 3',
        'https://steamrip.com/half-life-3-free-download/'
      )
    ).toBe(false)
    expect(
      isNonGameCard(
        'Dune: Awakening',
        'https://steamrip.com/dune-awakening-free-download/'
      )
    ).toBe(false)
    expect(
      isNonGameCard('How to Fish', 'https://ankergames.net/game/how-to-fish')
    ).toBe(false)
    expect(
      isNonGameCard(
        'Top Gun: Maverick',
        'https://steamrip.com/top-gun-free-download/'
      )
    ).toBe(false)
  })

  it('purges non-game cards from SteamRIP HTML and extracts games from Recently Added section', () => {
    const steamripHomepageHtml = `
      <header>
        <nav><a href="/">Home</a></nav>
      </header>
      <div class="featured-boxes">
        <a href="https://steamrip.com/top-games/">Top Games</a>
        <a href="https://steamrip.com/recent-updates/">Recent Updates</a>
        <a href="https://steamrip.com/all-games-collection/">All Games Games Collection</a>
        <a href="https://steamrip.com/how-to-run-games/">How to Run Games</a>
      </div>
      <section class="recently-added">
        <h2>Recently Added</h2>
        <article>
          <h2 class="post-title"><a href="https://steamrip.com/dune-awakening-free-download/">Dune: Awakening</a></h2>
          <span class="tagmetafield">v1.5.3</span>
          <img src="https://steamrip.com/covers/dune.jpg" />
        </article>
        <article>
          <h2 class="post-title"><a href="https://steamrip.com/kayak-vr-mirage-free-download/">Kayak VR: Mirage</a></h2>
          <span class="tagmetafield">Build 19061694</span>
          <img src="https://steamrip.com/covers/kayak.jpg" />
        </article>
        <article>
          <h2 class="post-title"><a href="https://steamrip.com/island-market-simulator-free-download/">Island Market Simulator</a></h2>
          <span class="tagmetafield">Build 25230567</span>
          <img src="https://steamrip.com/covers/island.jpg" />
        </article>
      </section>
      <footer>
        <p>SteamRIP 2026</p>
      </footer>
    `

    const srManifest = {
      id: 'com.ghost.steamrip-source',
      name: 'SteamRIP',
      homepage: 'https://steamrip.com',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['steamrip.com']
    } as PluginManifest

    const games = parseWebsiteGames(
      steamripHomepageHtml,
      'https://steamrip.com',
      { catalogPath: '/', platform: 'windows' },
      srManifest
    )

    // Os 4 cards de navegação/guias foram completamente expurgados:
    expect(games.some((g) => g.title.toLowerCase().includes('top games'))).toBe(
      false
    )
    expect(
      games.some((g) => g.title.toLowerCase().includes('recent updates'))
    ).toBe(false)
    expect(
      games.some((g) => g.title.toLowerCase().includes('games collection'))
    ).toBe(false)
    expect(
      games.some((g) => g.title.toLowerCase().includes('how to run games'))
    ).toBe(false)

    // Apenas os jogos reais da seção Recently Added foram preservados:
    expect(games.length).toBe(3)
    expect(games[0].title).toBe('Dune: Awakening')
    expect(games[1].title).toBe('Kayak VR: Mirage')
    expect(games[2].title).toBe('Island Market Simulator')
  })

  it('NSWGF getCatalog falls back to persistent Electron session when fetch gets Cloudflare 403 and supports pagination', async () => {
    const nswgfHtmlPage1 = `
      <main>
        <article>
          <h2 class="entry-title"><a href="https://nswgf.com/super-mario-bros-wonder-switch-nsp/">Super Mario Bros. Wonder</a></h2>
          <img src="https://nswgf.com/wp-content/uploads/wonder.jpg" />
        </article>
        <article>
          <h2 class="entry-title"><a href="https://nswgf.com/zelda-echoes-of-wisdom-switch-nsp/">Zelda: Echoes of Wisdom</a></h2>
          <img src="https://nswgf.com/wp-content/uploads/zelda.jpg" />
        </article>
      </main>
    `
    const nswgfHtmlPage2 = `
      <main>
        <article>
          <h2 class="entry-title"><a href="https://nswgf.com/metroid-prime-remastered-switch-nsp/">Metroid Prime Remastered</a></h2>
          <img src="https://nswgf.com/wp-content/uploads/metroid.jpg" />
        </article>
      </main>
    `
    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockResolvedValue(
        new Response('<html><title>Just a moment...</title></html>', {
          status: 403
        })
      )
    const sessionSpy = jest
      .spyOn(sourceBrowserSession, 'readSourcePageInSession')
      .mockImplementation(async (_sourceId, url) => ({
        html: url.includes('/page/2/') ? nswgfHtmlPage2 : nswgfHtmlPage1
      }))

    try {
      const provider = websiteSource(
        {
          id: 'com.ghost.nswgf-source',
          name: 'NSWGF',
          homepage: 'https://nswgf.com',
          permissions: ['network', 'game-sources'],
          allowedDomains: ['nswgf.com']
        } as PluginManifest,
        { catalogPath: '/', platform: 'switch' }
      )

      const page1 = await provider.getCatalog!({ letter: 'All', page: 1 })
      expect(page1.verificationRequired).toBeUndefined()
      expect(page1.games.map((g) => g.title)).toEqual([
        'Super Mario Bros. Wonder',
        'Zelda: Echoes of Wisdom'
      ])

      const page2 = await provider.getCatalog!({ letter: 'All', page: 2 })
      expect(page2.games.map((g) => g.title)).toEqual([
        'Metroid Prime Remastered'
      ])
      expect(sessionSpy).toHaveBeenCalledWith(
        'com.ghost.nswgf-source',
        'https://nswgf.com/page/2/',
        expect.anything()
      )
    } finally {
      fetchSpy.mockRestore()
      sessionSpy.mockRestore()
    }
  })

  it('NSWGF getCatalog reports verificationRequired when Cloudflare challenge persists in session', async () => {
    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockResolvedValue(
        new Response('<html><title>Just a moment...</title></html>', {
          status: 403
        })
      )
    const sessionSpy = jest
      .spyOn(sourceBrowserSession, 'readSourcePageInSession')
      .mockResolvedValue({ verificationRequired: true })

    try {
      const provider = websiteSource(
        {
          id: 'com.ghost.nswgf-source',
          name: 'NSWGF',
          homepage: 'https://nswgf.com',
          permissions: ['network', 'game-sources'],
          allowedDomains: ['nswgf.com']
        } as PluginManifest,
        { catalogPath: '/', platform: 'switch' }
      )

      const result = await provider.getCatalog!({ letter: 'All', page: 1 })
      expect(result.games).toEqual([])
      expect(result.verificationRequired).toBe(true)
      expect(result.error).toMatch(/NSWGF/i)
    } finally {
      fetchSpy.mockRestore()
      sessionSpy.mockRestore()
    }
  })

  it('detects Cloudflare challenge HTML without false positives on real pages and maps NSWGF partition', () => {
    expect(
      sourceBrowserSession.isCloudflareChallengeHtml(
        '<html><head><title>Just a moment...</title></head><body>cf-chl-</body></html>'
      )
    ).toBe(true)
    expect(
      sourceBrowserSession.isCloudflareChallengeHtml(
        '<html><head><title>NSWGF</title></head><body><script src="/cdn-cgi/challenge-platform/x"></script><article><h2><a href="/game-nsp/">Game</a></h2></article></body></html>'
      )
    ).toBe(false)
    expect(
      sourceBrowserSession.sourceSessionPartition('com.ghost.nswgf-source')
    ).toBe('persist:ghost-com.ghost.nswgf-source')
    const cleanUa = sourceBrowserSession.cleanBrowserUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) GhostGamesLauncher/0.5.1-beta Electron/33.0.0 Safari/537.36',
      '131.0.6778.264'
    )
    expect(cleanUa).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.264 Safari/537.36'
    )
    expect(cleanUa).not.toMatch(/Ghost|Electron/i)

    // Garante que applyCleanSourceUserAgent atua exclusivamente no DLPSGame
    const setUa = jest.fn()
    const fakeSession = {
      getUserAgent: () =>
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 GhostGamesLauncher/0.5.1 Electron/33.0.0 Safari/537.36',
      setUserAgent: setUa
    } as unknown as Electron.Session
    sourceBrowserSession.applyCleanSourceUserAgent(
      fakeSession,
      'com.ghost.nswgf-source'
    )
    expect(setUa).not.toHaveBeenCalled()
    sourceBrowserSession.applyCleanSourceUserAgent(
      fakeSession,
      'com.ghost.dlpsgame-source'
    )
    expect(setUa).toHaveBeenCalledTimes(1)
  })

  it('RomsLab search uses fast WordPress wp-json path and avoids homepage fallback on empty results', async () => {
    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation((url) => {
        if (url.includes('/wp-json/wp/v2/posts?search=mario')) {
          return Promise.resolve(
            new Response(
              JSON.stringify([
                {
                  link: 'https://romslab.com/super-mario-odyssey-switch-nsp/',
                  date: '2026-10-01T10:00:00',
                  title: { rendered: 'Super Mario Odyssey Switch NSP' },
                  yoast_head_json: {
                    og_image: [
                      { url: 'https://romslab.com/wp-content/uploads/mario.jpg' }
                    ]
                  }
                }
              ]),
              { headers: { 'Content-Type': 'application/json' } }
            )
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            headers: { 'Content-Type': 'application/json' }
          })
        )
      })

    try {
      const provider = websiteSource(
        {
          id: 'com.ghost.romslab-source',
          name: 'RomsLab',
          homepage: 'https://romslab.com',
          permissions: ['network', 'game-sources'],
          allowedDomains: ['romslab.com']
        } as PluginManifest,
        { catalogPath: '/', platform: 'switch' }
      )

      const found = await provider.search('mario')
      expect(found).toHaveLength(1)
      expect(found[0].title).toBe('Super Mario Odyssey Switch NSP')
      expect(found[0].coverUrl).toBe(
        'https://romslab.com/wp-content/uploads/mario.jpg'
      )
      expect(fetchSpy).toHaveBeenCalledTimes(1)

      fetchSpy.mockClear()
      const empty = await provider.search('nonexistentpcgame123')
      expect(empty).toEqual([])
      // Nunca deve baixar a homepage "/" quando a API dedicada de busca já respondeu
      expect(
        fetchSpy.mock.calls.some(([calledUrl]) => calledUrl === 'https://romslab.com/')
      ).toBe(false)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('DLPSGame search short-circuits immediately when Cloudflare verification is required', async () => {
    const fetchSpy = jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockResolvedValue(
        new Response('<html><title>Just a moment...</title></html>', {
          status: 403,
          headers: { 'cf-mitigated': 'challenge' }
        })
      )
    const sessionSpy = jest
      .spyOn(sourceBrowserSession, 'readSourcePageInSession')
      .mockResolvedValue({ verificationRequired: true })

    try {
      const provider = websiteSource(
        {
          id: 'com.ghost.dlpsgame-source',
          name: 'DLPSGame',
          homepage: 'https://dlpsgame.com',
          permissions: ['network', 'game-sources'],
          allowedDomains: ['dlpsgame.com']
        } as PluginManifest,
        { catalogPath: '/', platform: 'ps4' }
      )

      await expect(provider.search('stalker 2')).rejects.toThrow(
        /verifica[cç][aã]o/i
      )
      // Deve parar imediatamente na primeira variante, sem tentar outras variantes nem fallback "/"
      expect(sessionSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      fetchSpy.mockRestore()
      sessionSpy.mockRestore()
    }
  })
})
