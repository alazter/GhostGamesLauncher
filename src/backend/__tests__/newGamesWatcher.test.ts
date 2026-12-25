import {
  notifyStoreClosed,
  watchForNewGames
} from 'frontend/helpers/newGamesWatcher'

const api = {
  checkStoreForNewGames: jest.fn(),
  checkAccountForNewGames: jest.fn(),
  logError: jest.fn()
}
const MINUTE = 60 * 1000
const flush = () => new Promise(setImmediate)
const leave = async (url: string, visitMs = MINUTE) => {
  notifyStoreClosed({ url, openedAt: Date.now() - visitMs })
  await flush()
}

let stop: () => void
const onStoreChanged = jest.fn()

beforeEach(() => {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: Object.assign(new EventTarget(), { api })
  })
  api.checkStoreForNewGames.mockResolvedValue(false)
  api.checkAccountForNewGames.mockResolvedValue(undefined)
  stop = watchForNewGames(onStoreChanged)
})
afterEach(() => stop())

test('leaving the Epic page checks only Epic and reloads it if a game was added', async () => {
  api.checkStoreForNewGames.mockResolvedValue(true)
  await leave('https://store.epicgames.com/p/sea-of-stars')
  expect(api.checkStoreForNewGames.mock.calls).toEqual([['legendary']])
  expect(onStoreChanged.mock.calls).toEqual([['legendary']])
})

test('leaving a store without new games does not reload the library', async () => {
  await leave('https://www.gog.com/en/games')
  expect(api.checkStoreForNewGames.mock.calls).toEqual([['gog']])
  expect(onStoreChanged).not.toHaveBeenCalled()
})

test('connected account stores are checked, other pages are ignored', async () => {
  await leave('https://eu.shop.battle.net/pt-br')
  await leave('https://github.com/alazter/HeroicGamesLauncher/wiki')
  await leave('https://notgog.com/')
  expect(api.checkAccountForNewGames.mock.calls).toEqual([['battlenet']])
  expect(api.checkStoreForNewGames).not.toHaveBeenCalled()
})

test('nothing runs on window focus, over time, or after a quick visit', async () => {
  jest.useFakeTimers()
  window.dispatchEvent(new Event('focus'))
  await jest.advanceTimersByTimeAsync(60 * MINUTE)
  jest.useRealTimers()
  await leave('https://store.epicgames.com/', 3000)
  expect(api.checkStoreForNewGames).not.toHaveBeenCalled()
  expect(api.checkAccountForNewGames).not.toHaveBeenCalled()
})
