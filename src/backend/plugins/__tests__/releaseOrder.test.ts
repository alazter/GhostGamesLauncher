import {
  compareReleasesNewestFirst,
  releaseBuild,
  releaseSemver,
  sortReleasesNewestFirst
} from 'common/releaseOrder'
import { groupGamesByTitle } from 'common/externalGameGroups'
import { postedDate } from '../pcSourceApis'
import type { GhostSearchResult } from 'common/types/plugins'

const src = (
  providerId: string,
  version?: string,
  sourceDate?: string
): GhostSearchResult => ({
  id: `${providerId}-x`,
  title: 'iRacing Arcade',
  providerId,
  providerName: providerId,
  platform: 'windows',
  version,
  sourceDate
})

describe('ordem das fontes: build mais nova primeiro', () => {
  it('reproduz o print do iRacing Arcade', () => {
    // Ordem de chegada do print: Online-Fix, GameBounty, SteamRIP, SteamUnderground, ZeiGames.
    const sorted = sortReleasesNewestFirst([
      src('Online-Fix', undefined, '2026-03-04'),
      src('GameBounty', 'Build 25093757', '2026-11-29'),
      src('SteamRIP', 'Build 22200449'),
      src('SteamUnderground', 'Build 22200449'),
      src('ZeiGames', 'v1.1')
    ])
    expect(sorted.map((s) => s.providerId)).toEqual([
      'GameBounty',
      'SteamRIP',
      'SteamUnderground',
      'ZeiGames',
      'Online-Fix'
    ])
  })

  it('compara builds e versões numéricas, e usa a data entre esquemas diferentes', () => {
    expect(
      compareReleasesNewestFirst(
        src('a', 'B 22200449'),
        src('b', 'Build 25093757')
      )
    ).toBeGreaterThan(0)
    expect(
      compareReleasesNewestFirst(src('a', 'v1.2.0'), src('b', 'v1.10'))
    ).toBeGreaterThan(0)
    // Build × versão: decide a data de postagem.
    expect(
      compareReleasesNewestFirst(
        src('a', 'Build 1000000', '2026-01-01'),
        src('b', 'v2.0', '2026-11-01')
      )
    ).toBeGreaterThan(0)
    // Mesma build: a postagem mais recente vem antes.
    expect(
      compareReleasesNewestFirst(
        src('a', 'Build 5000000', '2026-01-01'),
        src('b', 'Build 5000000', '2026-02-01')
      )
    ).toBeGreaterThan(0)
    expect(releaseBuild('B 25093757')).toBe(25093757)
    expect(releaseSemver('v1.17.0.0')).toEqual([1, 17, 0, 0])
    expect(releaseSemver('Build 123456')).toBeUndefined()
  })

  it('a fonte principal do grupo é a mais recente', () => {
    const [group] = groupGamesByTitle([
      src('online-fix', undefined, '2026-03-04'),
      src('gamebounty', 'Build 25093757', '2026-11-29'),
      src('steamrip', 'Build 22200449')
    ])
    expect(group.allSources.map((s) => s.providerId)).toEqual([
      'gamebounty',
      'steamrip',
      'online-fix'
    ])
    expect(group.mainGame.providerId).toBe('gamebounty')
  })
})

it('converte as datas de postagem das APIs', () => {
  // GameBounty: updated_at (versão atual) tem prioridade sobre created_at.
  expect(postedDate(null, '2026-11-29T18:33:21.701Z')).toBe('2026-11-29')
  expect(
    postedDate('2026-09-08T03:35:27.014Z', '2026-07-07T13:59:08.382Z')
  ).toBe('2026-09-08')
  // Kryoto: timestamps em milissegundos.
  expect(postedDate(1793735088276)).toBe('2026-11-03')
  expect(postedDate(undefined, '')).toBeUndefined()
})

describe('data de postagem lida da página do jogo', () => {
  const { extractPostedDate, enrichPostedDates, resetPostedDateCache } =
    jest.requireActual('../pcSourceApis')
  const { NetworkGuard } = jest.requireActual('../networkGuard')
  afterEach(() => {
    jest.restoreAllMocks()
    resetPostedDateCache()
  })

  it('AstralGames: usa "updated" e, enquanto nulo, "created" (dados do Next.js)', () => {
    // Trecho real (escapado duas vezes dentro de self.__next_f).
    const created =
      '\\\\\\"author\\\\\\":\\\\\\"shelly\\\\\\",\\\\\\"created\\\\\\":\\\\\\"$D2025-10-07T08:02:19.292Z\\\\\\",\\\\\\"updated\\\\\\":null,'
    expect(extractPostedDate(created)).toBe('2025-10-07')
    const updated =
      '\\"created\\":\\"$D2025-10-07T08:02:19.292Z\\",\\"updated\\":\\"$D2026-11-20T10:00:00.000Z\\"'
    expect(extractPostedDate(updated)).toBe('2026-11-20')
  })

  it('ZeiGames: última edição do post (og:updated_time)', () => {
    expect(
      extractPostedDate(
        '<meta property="og:updated_time" content="2026-03-28T00:03:17Z"><script>{"datePublished":"2025-09-16T13:34:17-03:00"}</script>'
      )
    ).toBe('2026-03-28')
  })

  it('SteamUnderground: article:modified_time do WordPress', () => {
    expect(
      extractPostedDate(
        '<meta property="article:published_time" content="2026-03-04T11:43:18+00:00" /><meta property="article:modified_time" content="2026-03-13T17:42:52+00:00" />'
      )
    ).toBe('2026-03-13')
  })

  it('completa a data dos resultados, usa cache e não passa do limite de tempo', async () => {
    const manifest = {
      id: 'com.ghost.steamunderground-source',
      name: 'SteamUnderground',
      permissions: ['network', 'game-sources'],
      allowedDomains: ['steamunderground.net']
    }
    let calls = 0
    jest
      .spyOn(NetworkGuard, 'fetchResponse')
      .mockImplementation(async (...args: unknown[]) => {
        const [url, , signal] = args as [string, unknown, AbortSignal]
        calls++
        if (String(url).includes('lento'))
          await new Promise((_, reject) =>
            signal.addEventListener('abort', () =>
              reject(signal.reason as Error)
            )
          )
        return new Response(
          '<meta property="article:modified_time" content="2026-03-13T17:42:52+00:00" />',
          { status: 200 }
        )
      })
    const games = [
      {
        id: 'https://steamunderground.net/iracing-arcade/',
        pageUrl: 'https://steamunderground.net/iracing-arcade/',
        title: 'iRacing Arcade',
        providerId: manifest.id,
        providerName: 'SteamUnderground'
      },
      {
        id: 'https://steamunderground.net/lento/',
        pageUrl: 'https://steamunderground.net/lento/',
        title: 'Lento',
        providerId: manifest.id,
        providerName: 'SteamUnderground'
      }
    ]
    const started = Date.now()
    const enriched = await enrichPostedDates(
      manifest,
      'https://steamunderground.net',
      games,
      new AbortController().signal,
      300
    )
    expect(Date.now() - started).toBeLessThan(2000)
    expect(enriched[0].sourceDate).toBe('2026-03-13')
    expect(enriched[1].sourceDate).toBeUndefined()
    const before = calls
    const again = await enrichPostedDates(
      manifest,
      'https://steamunderground.net',
      [games[0]],
      new AbortController().signal,
      300
    )
    expect(again[0].sourceDate).toBe('2026-03-13')
    expect(calls).toBe(before) // veio do cache
  })
})
