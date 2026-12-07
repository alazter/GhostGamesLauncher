jest.mock('electron', () => {
  const { EventEmitter } = jest.requireActual<typeof import('events')>('events')
  class Window extends EventEmitter {
    dead = false
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: jest.fn(),
      executeJavaScript: jest.fn(() => Promise.resolve(mockHtml))
    })
    loadURL = jest.fn(() => {
      queueMicrotask(() => this.webContents.emit('did-finish-load'))
      return Promise.resolve()
    })
    constructor(options: unknown) {
      super()
      mockWindows.push(this)
      mockOptions.push(options)
    }
    isDestroyed() {
      return this.dead
    }
    destroy() {
      this.dead = true
      this.emit('closed')
    }
  }
  return {
    BrowserWindow: Window,
    // Covers are fetched over plain HTTP; beforeEach sets the responses
    net: { fetch: jest.fn() },
    session: {
      fromPartition: jest.fn(() => ({
        setPermissionRequestHandler: jest.fn(),
        webRequest: { onBeforeRequest: jest.fn() }
      }))
    }
  }
})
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
import { net, session } from 'electron'

let mockHtml = ''
const mockWindows: Array<{ dead: boolean }> = []
const mockOptions: Array<unknown> = []
const anker = jest.fn()
beforeEach(() => {
  // Steam store search finds nothing, so the lookup falls through to Google
  jest.mocked(net.fetch).mockImplementation((url) =>
    Promise.resolve(
      (String(url).startsWith('https://store.steampowered.com/')
        ? { ok: true, status: 200, json: () => Promise.resolve({}) }
        : {
            ok: true,
            status: 200,
            text: () => Promise.resolve(mockHtml)
          }) as unknown as Response
    )
  )
  jest.mocked(session.fromPartition).mockReturnValue({
    setPermissionRequestHandler: jest.fn(),
    webRequest: { onBeforeRequest: jest.fn() }
  } as unknown as ReturnType<typeof session.fromPartition>)
  anker.mockResolvedValue([])
  jest.mocked(getApiKey).mockReturnValue('test-only')
  jest.mocked(SteamGridDB.searchGame).mockResolvedValue([])
  jest.mocked(SteamGridDB.getGrids).mockResolvedValue([])
})

it('loads Google covers over plain HTTP without opening any browser window', async () => {
  mockHtml = '[["https://example.com/portrait.jpg",900,600]]'
  expect(
    await resolveExternalGameCover({ title: 'Google cover example' }, anker)
  ).toEqual({ provider: 'google', url: 'https://example.com/portrait.jpg' })
  expect(jest.mocked(net.fetch).mock.calls.map(([url]) => String(url))).toEqual(
    [
      expect.stringContaining('https://store.steampowered.com/api/storesearch/'),
      expect.stringContaining('https://www.google.com/search')
    ]
  )
  expect(mockWindows).toHaveLength(0)
  expect(mockOptions).toHaveLength(0)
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
  const count = jest.mocked(net.fetch).mock.calls.length
  expect(
    await resolveExternalGameCover(
      {
        title: 'Google cover example',
        excludedUrls: ['https://example.com/portrait.jpg']
      },
      anker
    )
  ).toMatchObject({ provider: 'steamgriddb' })
  // The earlier Google lookup is reused instead of searching again
  expect(jest.mocked(net.fetch).mock.calls).toHaveLength(count)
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
  expect(SteamGridDB.getGrids).not.toHaveBeenCalled()
  expect(mockWindows).toHaveLength(0)
})

it('skips blocked Google temporarily and does not request SteamGridDB without a saved key', async () => {
  const count = jest.mocked(net.fetch).mock.calls.length
  jest.mocked(getApiKey).mockReturnValue('')
  expect(
    await resolveExternalGameCover({ title: 'No configured source' }, anker)
  ).toBeNull()
  // Only the Steam store search runs while Google is marked unavailable
  expect(
    jest
      .mocked(net.fetch)
      .mock.calls.slice(count)
      .map(([url]) => String(url))
  ).toEqual([
    expect.stringContaining('https://store.steampowered.com/api/storesearch/')
  ])
  expect(SteamGridDB.searchGame).not.toHaveBeenCalled()
})
