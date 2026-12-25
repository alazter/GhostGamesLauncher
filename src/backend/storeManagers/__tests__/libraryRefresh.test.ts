import {
  checkAccountForNewGames,
  checkStoreForNewGames,
  refreshRunner,
  runExclusive
} from '../libraryRefresh'
import { libraryManagerMap } from '..'
import { libraryStore } from '../legendary/electronStores'
import { isOnline } from 'backend/online_monitor'
import { LegendaryUser } from '../legendary/user'
import {
  accountNeedsCheck,
  getAccountStatuses,
  syncAccount
} from '../connectedAccounts/service'
import { takeStoreVisitCheck } from '../storeVisitLimit'

jest.mock('backend/logger', () => ({
  logInfo: jest.fn(),
  logError: jest.fn(),
  LogPrefix: {}
}))
jest.mock('backend/online_monitor', () => ({ isOnline: jest.fn() }))
jest.mock('..', () => ({
  libraryManagerMap: {
    legendary: { refresh: jest.fn(), accountHasNewGames: jest.fn() }
  }
}))
jest.mock('../legendary/user', () => ({
  LegendaryUser: { isLoggedIn: jest.fn() }
}))
jest.mock('../gog/user', () => ({ GOGUser: {} }))
jest.mock('../nile/user', () => ({ NileUser: {} }))
jest.mock('../zoom/user', () => ({ ZoomUser: {} }))
jest.mock('../steam/user', () => ({ SteamUser: {} }))
jest.mock('../legendary/electronStores', () => ({
  libraryStore: { fileSignature: jest.fn() }
}))
jest.mock('../storeVisitLimit', () => ({ takeStoreVisitCheck: jest.fn() }))
jest.mock('../gog/electronStores', () => ({}))
jest.mock('../nile/electronStores', () => ({}))
jest.mock('../zoom/electronStores', () => ({}))
jest.mock('../steam/electronStores', () => ({}))
jest.mock('../connectedAccounts/service', () => ({
  accountNeedsCheck: jest.fn(),
  getAccountStatuses: jest.fn(),
  syncAccount: jest.fn()
}))

const refresh = jest.mocked(libraryManagerMap.legendary.refresh)
const signature = jest.mocked(libraryStore.fileSignature)

beforeEach(() => {
  jest.mocked(isOnline).mockReturnValue(true)
  jest.mocked(takeStoreVisitCheck).mockReturnValue(true)
  jest.mocked(LegendaryUser.isLoggedIn).mockReturnValue(true)
  refresh.mockResolvedValue(null)
  jest
    .mocked(libraryManagerMap.legendary.accountHasNewGames)
    .mockResolvedValue(true)
})

test('never runs two operations of the same store at once', async () => {
  const events: string[] = []
  refresh.mockImplementation(async () => {
    events.push('refresh start')
    await new Promise((resolve) => setTimeout(resolve, 5))
    events.push('refresh end')
    return null
  })
  const first = refreshRunner('legendary')
  const cleanup = runExclusive('legendary', async () => events.push('cleanup'))
  await Promise.all([first, cleanup])
  expect(events).toEqual(['refresh start', 'refresh end', 'cleanup'])
})

test('a request made during a refresh gets a new one, shared by later requests', async () => {
  let finishFirst = () => {}
  refresh.mockImplementationOnce(
    () => new Promise((resolve) => (finishFirst = () => resolve(null)))
  )
  const first = refreshRunner('legendary')
  await new Promise(setImmediate)
  const second = refreshRunner('legendary')
  expect(refreshRunner('legendary')).toBe(second)
  finishFirst()
  await Promise.all([first, second])
  expect(refresh).toHaveBeenCalledTimes(2)
})

test('a failed refresh does not block the next one', async () => {
  refresh.mockRejectedValueOnce(new Error('offline'))
  await expect(refreshRunner('legendary')).rejects.toThrow('offline')
  await expect(refreshRunner('legendary')).resolves.toBeUndefined()
})

test('reports a change only when the saved library changed', async () => {
  signature.mockReturnValue('same')
  await expect(checkStoreForNewGames('legendary')).resolves.toBe(false)
  signature.mockReturnValueOnce('before').mockReturnValueOnce('after')
  await expect(checkStoreForNewGames('legendary')).resolves.toBe(true)
})

test('does not start Legendary when Epic says there is nothing new', async () => {
  jest
    .mocked(libraryManagerMap.legendary.accountHasNewGames)
    .mockResolvedValue(false)
  await expect(checkStoreForNewGames('legendary')).resolves.toBe(false)
  expect(refresh).not.toHaveBeenCalled()
})

test('does nothing when offline or logged out', async () => {
  jest.mocked(isOnline).mockReturnValueOnce(false)
  await expect(checkStoreForNewGames('legendary')).resolves.toBe(false)
  jest.mocked(LegendaryUser.isLoggedIn).mockReturnValueOnce(false)
  await expect(checkStoreForNewGames('legendary')).resolves.toBe(false)
  expect(refresh).not.toHaveBeenCalled()
})

test('syncs an account only when it can have something new', async () => {
  jest.mocked(getAccountStatuses).mockReturnValue([
    { provider: 'battlenet', connected: true, gameCount: 1 },
    { provider: 'ubisoft', connected: true, gameCount: 1 }
  ])
  jest
    .mocked(accountNeedsCheck)
    .mockImplementation((status) => status.provider === 'ubisoft')
  await checkAccountForNewGames('battlenet')
  await checkAccountForNewGames('ea')
  expect(syncAccount).not.toHaveBeenCalled()
  await checkAccountForNewGames('ubisoft')
  expect(jest.mocked(syncAccount).mock.calls).toEqual([['ubisoft']])
})

test('does nothing once the store visit limit is reached', async () => {
  jest.mocked(takeStoreVisitCheck).mockReturnValue(false)
  jest
    .mocked(getAccountStatuses)
    .mockReturnValue([{ provider: 'ubisoft', connected: true, gameCount: 1 }])
  jest.mocked(accountNeedsCheck).mockReturnValue(true)
  await expect(checkStoreForNewGames('legendary')).resolves.toBe(false)
  await checkAccountForNewGames('ubisoft')
  expect(refresh).not.toHaveBeenCalled()
  expect(syncAccount).not.toHaveBeenCalled()
  // Opening Ghost and the refresh button are not limited
  await refreshRunner('legendary')
  expect(refresh).toHaveBeenCalledTimes(1)
})
