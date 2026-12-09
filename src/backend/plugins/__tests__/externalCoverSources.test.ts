jest.mock('electron', () => ({
  net: { fetch: jest.fn() }
}))
jest.mock('backend/storeManagers/sideload/steamgridHelper', () => ({
  getApiKey: jest.fn()
}))
jest.mock('backend/steamgrid/utils', () => ({
  searchGame: jest.fn(),
  getGrids: jest.fn()
}))

import { resolveExternalGameCover } from '../externalCoverSources'
import { getApiKey } from 'backend/storeManagers/sideload/steamgridHelper'
import * as SteamGridDB from 'backend/steamgrid/utils'
import { net } from 'electron'

// Covers are resolved over plain HTTP (no hidden BrowserWindow): Steam Store
// search first, then Google Images, then SteamGridDB.
let mockHtml = ''
const anker = jest.fn()
const fetchedUrls = () =>
  jest.mocked(net.fetch).mock.calls.map(([url]) => String(url))
const googleRequests = () =>
  fetchedUrls().filter((url) => url.startsWith('https://www.google.com/'))
beforeEach(() => {
  jest.mocked(net.fetch).mockImplementation((input) => {
    const url = String(input)
    if (url.startsWith('https://store.steampowered.com/')) {
      return Promise.resolve(Response.json({ total: 0, items: [] }))
    }
    return Promise.resolve(new Response(mockHtml, { status: 200 }))
  })
  anker.mockResolvedValue([])
  jest.mocked(getApiKey).mockReturnValue('test-only')
  jest.mocked(SteamGridDB.searchGame).mockResolvedValue([])
  jest.mocked(SteamGridDB.getGrids).mockResolvedValue([])
})

it('loads Google over HTTP after the Steam Store search finds nothing', async () => {
  mockHtml = '[["https://example.com/portrait.jpg",900,600]]'
  expect(
    await resolveExternalGameCover({ title: 'Google cover example' }, anker)
  ).toEqual({ provider: 'google', url: 'https://example.com/portrait.jpg' })
  expect(fetchedUrls()[0]).toMatch(
    /^https:\/\/store\.steampowered\.com\/api\/storesearch\//
  )
  expect(googleRequests()).toHaveLength(1)
  expect(SteamGridDB.searchGame).not.toHaveBeenCalled()
})

it('reuses lookup results when another component rejects a broken cover, trying the next tier', async () => {
  jest
    .mocked(SteamGridDB.searchGame)
    .mockResolvedValue([{ id: 12, name: 'Google cover example' }])
  jest
    .mocked(SteamGridDB.getGrids)
    .mockResolvedValue([
      { id: 1, url: 'https://cdn2.steamgriddb.com/grid/portrait.jpg' }
    ] as Awaited<ReturnType<typeof SteamGridDB.getGrids>>)
  expect(
    await resolveExternalGameCover(
      {
        title: 'Google cover example',
        excludedUrls: ['https://example.com/portrait.jpg']
      },
      anker
    )
  ).toMatchObject({ provider: 'steamgriddb' })
  expect(net.fetch).not.toHaveBeenCalled()
  expect(anker).not.toHaveBeenCalled()
  expect(SteamGridDB.getGrids).toHaveBeenCalledWith(
    'test-only',
    expect.objectContaining({ dimensions: ['600x900'], types: ['static'] })
  )
})

it('treats a challenge as unavailable and refuses a different sequel from SteamGridDB', async () => {
  mockHtml = 'unusual traffic /sorry/'
  jest
    .mocked(SteamGridDB.searchGame)
    .mockResolvedValue([{ id: 2, name: 'Sequel 2' }])
  expect(await resolveExternalGameCover({ title: 'Sequel' }, anker)).toBeNull()
  expect(googleRequests()).toHaveLength(1)
  expect(SteamGridDB.getGrids).not.toHaveBeenCalled()
})

it('skips blocked Google temporarily and does not request SteamGridDB without a saved key', async () => {
  jest.mocked(getApiKey).mockReturnValue('')
  expect(
    await resolveExternalGameCover({ title: 'No configured source' }, anker)
  ).toBeNull()
  expect(googleRequests()).toHaveLength(0)
  expect(SteamGridDB.searchGame).not.toHaveBeenCalled()
})
