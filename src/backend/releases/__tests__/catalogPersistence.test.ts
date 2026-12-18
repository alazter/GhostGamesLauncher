import { mkdtemp, mkdir, rm } from 'fs/promises'
import { resolve, join, sep } from 'path'
import { ReleaseArchive } from '../archive'
import {
  catalogUrl,
  closeSearchWindows,
  getReleaseCatalog,
  getReleaseDetails,
  rankSearchResults,
  releaseSearchTerm
} from '../catalog'
import { parseReleaseCatalog } from '../parser'

const mockFetch = jest.fn()
const mockCatalogHtml = jest.fn<Promise<string>, []>()
const mockScraplingPage = jest.fn<Promise<string | undefined>, [string]>()
// Site search in the kept page: the HTML it renders and its XHR status
const mockSearch = { html: '', status: 0, calls: 0 }
let mockDirectory: string
jest.mock('electron', () => ({
  BrowserWindow: class {
    webContents = {
      setAudioMuted: jest.fn(),
      setWindowOpenHandler: jest.fn(),
      on: jest.fn(),
      executeJavaScript: async (script: string) => {
        if (script.includes('__ghostSearchHook')) {
          mockSearch.calls++
          return true
        }
        if (script.includes('__ghostSearchDone'))
          return { html: mockSearch.html, status: mockSearch.status }
        return script === 'document.documentElement.outerHTML'
          ? mockCatalogHtml()
          : false
      }
    }
    loadURL() {
      return Promise.resolve()
    }
    isDestroyed() {
      return false
    }
    destroy() {
      return undefined
    }
  },
  session: {
    fromPartition: () => ({
      fetch: mockFetch,
      setPermissionRequestHandler: jest.fn(),
      webRequest: { onBeforeRequest: jest.fn() }
    })
  }
}))
jest.mock('../archive', () => {
  const actual = jest.requireActual('../archive')
  return {
    ...actual,
    getReleaseArchive: async () => new actual.ReleaseArchive(mockDirectory)
  }
})
jest.mock('../engines', () => ({
  parseResilient: async (
    html: string,
    _key: string,
    parse: (html: string) => unknown
  ) => parse(html),
  obscuraReleasePage: async () => undefined,
  scraplingReleasePage: (url: string) => mockScraplingPage(url),
  isChallengeHtml: jest.fn(() => false)
}))

const root = resolve('build/release-source-tests')
const annualNow = Date.parse('2026-10-16T15:00:00Z')
const annualCursor = (code: string) =>
  `/partial/Releases.Www.PL.Calendar.Group?Code=${code}&Category=games&F=v%3APC&Direction=Backward`
const calendarGroup = (id: string, day: string) =>
  `<div class="RWP-Calendar-Group" data-calendarcode="${day}" data-atprimarytext="${day}"><article class="RWPCC-CalendarItems-CardControl"><a class="RWPCC-CalendarItems-CardControl-Name" href="/p/${id}">${id}</a><span class="RWPCC-CalendarItems-TypeAndVersionsControl-Version">PC</span><button data-regionid="us"></button></article></div>`
beforeEach(async () => {
  await mkdir(root, { recursive: true })
  mockDirectory = await mkdtemp(join(root, 'source-'))
  mockFetch.mockReset()
  mockCatalogHtml.mockReset()
  mockScraplingPage.mockReset()
  Object.assign(mockSearch, { html: '', status: 0, calls: 0 })
  closeSearchWindows()
})

it('revalidates a persisted 31-title quarter into one current estimate and retains its older revision', async () => {
  const cursor =
    '/partial/Releases.Www.PL.Calendar.Group?Code=Y2026-Q3&Category=games&Direction=Backward&F=v%3APC'
  const query = {
    category: 'games',
    cursor,
    region: 'us' as const,
    refresh: true
  }
  const sourceUrl = catalogUrl(query)
  const card = (id: number) =>
    `<article class="RWPCC-CalendarItems-CardControl"><a class="RWPCC-CalendarItems-CardControl-Name" href="/p/estimate-${id}">Estimate ${id}</a><span class="RWPCC-CalendarItems-TypeAndVersionsControl-Version">PC</span><button data-regionid="us"></button></article>`
  const page = (cards: string) =>
    `<div class="RWP-Calendar-Group" data-calendarcode="2026-q3-est" data-atprimarytext="Estimated Q3">${cards}</div><div class="RWPCC-InfinityUp-InfinityUpTypes" data-ui-url="/partial/Releases.Www.PL.Calendar.Group?Code=Y2026-M9-D30&amp;Direction=Backward"></div>`
  const old = parseReleaseCatalog(
    page(Array.from({ length: 31 }, (_, index) => card(index)).join('')),
    query,
    sourceUrl
  )
  const key = JSON.stringify([sourceUrl, '', 'us'])
  const archive = new ReleaseArchive(mockDirectory)
  await archive.put('catalog', key, old)
  mockCatalogHtml.mockResolvedValueOnce(page(card(0)))
  const updated = await getReleaseCatalog(query)
  expect(updated.products).toHaveLength(1)
  expect(updated.stale).toBe(false)
  expect(updated.previousCursor).toContain('Code=Y2026-M9-D30')
  expect(
    (await new ReleaseArchive(mockDirectory).get('catalog', key))?.value
  ).toEqual(JSON.parse(JSON.stringify(updated)))
  const revisions = (await archive.export()).records[0].revisions
  expect(
    revisions.map((row) => (row.value as typeof updated).products.length)
  ).toEqual([1, 31])
  const reopened = await getReleaseCatalog({ ...query, refresh: false })
  expect(reopened.stale).toBe(false)
  expect(reopened.products).toHaveLength(1)
  expect(mockCatalogHtml).toHaveBeenCalledTimes(1)
})
it('opens an old saved catalogue at once as updating and reads the source only on refresh', async () => {
  const query = {
    category: 'games',
    region: 'us' as const,
    view: 'hot' as const
  }
  const sourceUrl = catalogUrl(query)
  const key = JSON.stringify([sourceUrl, '', 'us'])
  const saved = parseReleaseCatalog(
    calendarGroup('saved-game', '2026-10-01'),
    query,
    sourceUrl
  )
  await new ReleaseArchive(mockDirectory).put('catalog', key, saved)
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60 * 1000)
  const shown = await getReleaseCatalog(query)
  expect(shown.updating).toBe(true)
  expect(shown.stale).toBeFalsy()
  expect(shown.warning).toBeFalsy()
  expect(shown.products.map((product) => product.id)).toEqual(
    saved.products.map((product) => product.id)
  )
  expect(mockCatalogHtml).not.toHaveBeenCalled()
  mockCatalogHtml.mockResolvedValueOnce(
    calendarGroup('fresh-game', '2026-10-02')
  )
  const fresh = await getReleaseCatalog({ ...query, refresh: true })
  expect(mockCatalogHtml).toHaveBeenCalledTimes(1)
  expect(fresh.updating).toBeFalsy()
  expect(fresh.products.map((product) => product.id)).toContain('fresh-game')
})
afterEach(async () => {
  jest.restoreAllMocks()
  if (!resolve(mockDirectory).startsWith(root + sep))
    throw new Error('Unsafe test path')
  await rm(mockDirectory, { recursive: true, force: true })
})

it('serves the durable last good product after network failure or lost source fields', async () => {
  const html =
    '<h1 class="RWP-Product-MainInfoView-Name">Example</h1><div class="RWP-Product-ReleaseInfoView-DateListItem" data-regionid="us"><b class="RWP-Product-ReleaseInfoView-Item">PC</b><span class="RWP-Product-ReleaseInfoView-ItemReleaseDate">Oct 3, 2026</span></div>'
  mockFetch.mockResolvedValueOnce({ ok: true, text: async () => html })
  const original = await getReleaseDetails('example')
  expect(original.releases[0].date).toBe('2026-10-03')
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60 * 1000)
  mockFetch.mockRejectedValueOnce(new Error('Network unavailable'))
  const offline = await getReleaseDetails('example')
  expect(offline).toMatchObject({
    ...JSON.parse(JSON.stringify(original)),
    stale: true
  })
  expect(offline.warning).toContain('Network unavailable')
  mockFetch.mockResolvedValueOnce({
    ok: true,
    text: async () => '<h1 class="RWP-Product-MainInfoView-Name">Example</h1>'
  })
  const incomplete = await getReleaseDetails('example')
  expect(incomplete.stale).toBe(true)
  expect(incomplete.releases).toEqual(original.releases)
  expect(
    (await new ReleaseArchive(mockDirectory).get('product', 'us:example'))
      ?.value
  ).toEqual(original)
})

it('loads finalized current-year history from disk even after expiry, refresh and reopening', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(annualNow)
  const query = {
    cursor: annualCursor('Y2026-M10-D14'),
    category: 'games',
    region: 'us' as const,
    refresh: true
  }
  mockCatalogHtml.mockResolvedValueOnce(
    calendarGroup('saved-history', '2026-oct-14')
  )
  const first = await getReleaseCatalog(query)
  expect(first.products[0].id).toBe('saved-history')
  jest.spyOn(Date, 'now').mockReturnValue(annualNow + 30 * 86400000)
  const reopened = await getReleaseCatalog(query)
  expect(reopened.products[0].id).toBe('saved-history')
  expect(reopened.stale).toBe(false)
  expect(mockCatalogHtml).toHaveBeenCalledTimes(1)
})

it('reuses an earlier calendar day across source query shapes with matching filters', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(annualNow)
  const base = { category: 'games', platforms: ['PC'], region: 'us' as const }
  const html =
    calendarGroup('older', '2026-oct-14') +
    calendarGroup('yesterday', '2026-oct-15') +
    calendarGroup('today', '2026-oct-16') +
    `<div class="RWPCC-InfinityUp-InfinityUpTypes" data-ui-url="${annualCursor('Y2026-M10-D13').replace(/&/g, '&amp;')}"></div><div class="RWPCC-InfinityDown-InfinityDownControl" data-ui-url="${annualCursor('Y2026-M10-D17').replace('Backward', 'Forward').replace(/&/g, '&amp;')}"></div>`
  mockCatalogHtml.mockResolvedValueOnce(html)
  await getReleaseCatalog({ ...base, date: '2026-10-16' })
  const historical = await getReleaseCatalog({
    ...base,
    cursor: annualCursor('Y2026-M10-D15'),
    refresh: true
  })
  expect(historical.products.map((item) => item.id)).toEqual(['yesterday'])
  expect(historical.previousCursor).toContain('Code=Y2026-M10-D14')
  expect(mockCatalogHtml).toHaveBeenCalledTimes(1)
})

it('refreshes future data and finalizes a pre-release snapshot once after the release day', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(annualNow)
  const query = {
    cursor: annualCursor('Y2026-M10-D20'),
    category: 'games',
    region: 'us' as const,
    refresh: true
  }
  mockCatalogHtml.mockResolvedValueOnce(calendarGroup('future', '2026-oct-20'))
  await getReleaseCatalog(query)
  mockCatalogHtml.mockResolvedValueOnce(calendarGroup('future', '2026-oct-21'))
  const moved = await getReleaseCatalog(query)
  expect(moved.products[0].releaseDate).toBe('2026-10-21')
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-22T15:00:00Z'))
  mockCatalogHtml.mockResolvedValueOnce(calendarGroup('future', '2026-oct-21'))
  await getReleaseCatalog(query)
  await getReleaseCatalog(query)
  expect(mockCatalogHtml).toHaveBeenCalledTimes(3)
})

it('keeps previous years on the existing refresh policy', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(annualNow)
  const query = {
    cursor: annualCursor('Y2025-M10-D14'),
    category: 'games',
    region: 'us' as const,
    refresh: true
  }
  mockCatalogHtml.mockResolvedValue(
    calendarGroup('previous-year', '2025-oct-14')
  )
  await getReleaseCatalog(query)
  await getReleaseCatalog(query)
  expect(mockCatalogHtml).toHaveBeenCalledTimes(2)
})

it('uses the preferred engine after the integrated browser fails, then shares frozen history across engine choices', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(annualNow)
  const query = {
    collector: 'scrapling' as const,
    cursor: annualCursor('Y2026-M10-D14'),
    region: 'us' as const,
    refresh: true
  }
  mockCatalogHtml.mockRejectedValueOnce(
    new Error('A fonte não respondeu a tempo.')
  )
  mockScraplingPage.mockResolvedValueOnce(
    calendarGroup('preferred-history', '2026-oct-14')
  )
  const first = await getReleaseCatalog(query)
  expect(first.products[0].id).toBe('preferred-history')
  const reopened = await getReleaseCatalog({ ...query, collector: 'obscura' })
  expect(reopened.products[0].id).toBe('preferred-history')
  expect(mockScraplingPage).toHaveBeenCalledTimes(1)
  expect(mockCatalogHtml).toHaveBeenCalledTimes(1)
})

it('validates preferred-engine product details using the explicit region in the URL', async () => {
  mockFetch.mockRejectedValueOnce(new Error('offline'))
  mockCatalogHtml.mockRejectedValueOnce(new Error('offline'))
  mockScraplingPage.mockResolvedValueOnce(
    '<h1 class="RWP-Product-MainInfoView-Name">Example</h1><div class="RWP-Product-ReleaseInfoView-DateListItem" data-regionid="uk"><b class="RWP-Product-ReleaseInfoView-Item">PC</b><span class="RWP-Product-ReleaseInfoView-ItemReleaseDate">Oct 3, 2026</span></div>'
  )
  const result = await getReleaseDetails('example', 'uk', 'scrapling')
  expect(result.region).toBe('uk')
  expect(result.releases[0].region).toBe('uk')
  expect(mockFetch).toHaveBeenCalledTimes(1)
  expect(mockScraplingPage.mock.calls[0][0]).toContain('RegionId=uk')
})

const searchItem = (id: string, title: string, icon: string, version: string) =>
  `<div class="RWP-Search-SearchResultView-Item"><a class="RWP-Search-SearchResultView-ItemName" href="/p/${id}">${title}</a><i class="${icon}"></i><span class="RWP-Search-SearchResultView-ItemVersion">${version}</span></div>`
const searchView = (...items: string[]) =>
  `<div class="RWP-Search-SearchResultView">${items.join('')}</div>`
const gamesOnPc = {
  category: 'games',
  platforms: ['PC'],
  region: 'us' as const
}

it('reads a year in parentheses as part of the title, not of the site search', () => {
  expect(releaseSearchTerm(' Testament (1983) ')).toEqual({
    term: 'Testament',
    year: '1983'
  })
  expect(releaseSearchTerm('GTA 6')).toEqual({ term: 'GTA 6' })
})

it('keeps a film found while the filter is Games / PC, after the matching titles and with a note', () => {
  const query = { ...gamesOnPc, search: 'testament (1983)' }
  const parsed = parseReleaseCatalog(
    searchView(
      searchItem('testament-game', 'Testament', 'icon-game', 'PC'),
      searchItem('testament-2', 'Testament 2', 'icon-movies', 'Blu-ray'),
      searchItem('testament-1983', 'Testament (1983)', 'icon-movies', 'Blu-ray')
    ),
    query,
    'https://www.releases.com/'
  )
  const ranked = rankSearchResults(parsed, query)
  expect(ranked.products.map((product) => product.id)).toEqual([
    'testament-game',
    'testament-1983',
    'testament-2'
  ])
  expect(ranked.searchNote).toMatch(/outras categorias/)
  const onlyFilms = rankSearchResults(
    { ...parsed, products: parsed.products.slice(1) },
    query
  )
  expect(onlyFilms.products[0].id).toBe('testament-1983')
  expect(onlyFilms.searchNote).toMatch(/Nada no filtro atual/)
})

it('answers a search at once from saved titles, then the site search replaces it', async () => {
  mockFetch.mockRejectedValue(new Error('offline'))
  const saved = parseReleaseCatalog(
    searchView(
      searchItem('testament-1983', 'Testament (1983)', 'icon-movies', 'Blu-ray')
    ),
    { search: 'testament', region: 'us' },
    'https://www.releases.com/'
  )
  await new ReleaseArchive(mockDirectory).put('catalog', 'old search', saved)
  const query = { ...gamesOnPc, search: 'testament (1983)' }
  const local = await getReleaseCatalog(query)
  expect(local.updating).toBe(true)
  expect(local.products[0].title).toBe('Testament (1983)')
  expect(mockSearch.calls).toBe(0)

  mockSearch.html = searchView(
    searchItem('testament-1983', 'Testament (1983)', 'icon-movies', 'Blu-ray')
  )
  mockSearch.status = 200
  const fresh = await getReleaseCatalog({ ...query, refresh: true })
  expect(mockSearch.calls).toBe(1)
  expect(fresh.updating).toBeFalsy()
  expect(fresh.stale).toBe(false)
  expect(fresh.products[0].id).toBe('testament-1983')
})

it('reports "no results" only when the site answered, and a site failure as a failure', async () => {
  mockFetch.mockRejectedValue(new Error('offline'))
  mockSearch.status = 200
  const empty = await getReleaseCatalog({
    search: 'no such title',
    region: 'us',
    refresh: true
  })
  expect(empty.products).toEqual([])
  expect(empty.stale).toBe(false)

  mockSearch.status = 500
  await expect(
    getReleaseCatalog({ search: 'gta', region: 'us', refresh: true })
  ).rejects.toThrow(/HTTP 500/)
  // A retry is made once before giving up
  expect(mockSearch.calls).toBe(3)
}, 20_000)
