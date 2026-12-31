import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { backendEvents } from 'backend/backend_events'
import type { PluginManifest } from 'common/types/plugins'
import { PluginHost } from '../pluginHost'

const getInstalledLibrary = jest.fn()
jest.mock('backend/tray_icon/trayMenuData', () => ({
  getInstalledLibrary: () => getInstalledLibrary()
}))
jest.mock('backend/logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
  LogPrefix: { Backend: 'backend' }
}))
jest.mock('../networkGuard', () => ({ NetworkGuard: {} }))
jest.mock('../websiteSource', () => ({ websiteSource: jest.fn() }))
jest.mock('../mediaStreamServer', () => ({ MediaStreamServer: {} }))
jest.mock('../mediaArtwork', () => ({}))

const HOUR = 60 * 60 * 1000
const pluginDir = join(__dirname, '../../../../plugins/fluxdeck')
const manifest = JSON.parse(
  readFileSync(join(pluginDir, 'plugin.json'), 'utf8')
) as PluginManifest
const game = (id: string) => ({
  id: `sideload:${id}`,
  title: id,
  runner: 'sideload',
  installPath: `D:\\Jogos\\${id}`,
  executable: `D:\\Jogos\\${id}\\${id}.exe`
})

let data: string
let host: PluginHost
const file = () => join(data, 'com.ghost.fluxdeck.json')
const saved = () => JSON.parse(readFileSync(file(), 'utf8'))
const status = (appName: string, value: 'playing' | 'done') =>
  backendEvents.emit('gameStatusUpdate', {
    appName,
    runner: 'sideload',
    status: value
  })

beforeEach(() => {
  jest.useFakeTimers()
  data = mkdtempSync(join(tmpdir(), 'ghost-fluxdeck-'))
  getInstalledLibrary.mockReset().mockReturnValue([game('um')])
})
afterEach(() => {
  host.dispose()
  jest.useRealTimers()
  rmSync(data, { recursive: true, force: true })
})

describe('Fluxdeck plugin', () => {
  beforeEach(async () => {
    host = new PluginHost(manifest, pluginDir, data)
    await host.start()
    await jest.advanceTimersByTimeAsync(15000)
  })

  it('delivers the installed games after Ghost opens', () => {
    expect(saved()).toEqual({ format: 1, games: [game('um')] })
  })

  it('checks once a day, whatever happens in the library', async () => {
    getInstalledLibrary.mockClear().mockReturnValue([game('um'), game('dois')])
    for (let i = 0; i < 20; i++) backendEvents.emit('libraryChanged')
    status('um', 'playing')
    status('um', 'done')
    await jest.advanceTimersByTimeAsync(23 * HOUR)
    expect(getInstalledLibrary).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(HOUR)
    expect(getInstalledLibrary).toHaveBeenCalledTimes(1)
    expect(saved().games).toHaveLength(2)
  })

  it('does not write to disk when the list is the same', async () => {
    const old = new Date(2020, 0, 1)
    utimesSync(file(), old, old)
    await jest.advanceTimersByTimeAsync(72 * HOUR)
    expect(getInstalledLibrary).toHaveBeenCalledTimes(4)
    expect(statSync(file()).mtimeMs).toBe(old.getTime())
  })
})

describe('Library and game events for plugins', () => {
  const start = async (permissions: PluginManifest['permissions']) => {
    const dir = join(data, 'plugin')
    mkdirSync(dir)
    writeFileSync(
      join(dir, 'index.js'),
      `const seen = []
       const add = (text) => { seen.push(text); return ghost.storage.set('seen', seen) }
       ghost.library.onChanged(() => add('changed'))
       ghost.events.onGameLaunched(({ id }) => add('open ' + id))
       ghost.events.onGameExited(({ id }) => add('close ' + id))`
    )
    host = new PluginHost({ ...manifest, permissions }, dir, data)
    await host.start()
  }

  it('joins many library warnings into one', async () => {
    await start(['library:read', 'game-lifecycle', 'storage'])
    for (let i = 0; i < 20; i++) backendEvents.emit('libraryChanged')
    await jest.advanceTimersByTimeAsync(3000)
    expect(saved().seen).toEqual(['changed'])
  })

  it('tells once when a game opens and closes', async () => {
    await start(['library:read', 'game-lifecycle', 'storage'])
    status('um', 'playing')
    status('um', 'playing')
    status('um', 'done')
    await jest.advanceTimersByTimeAsync(0)
    expect(saved().seen).toEqual(['open sideload:um', 'close sideload:um'])
  })

  it('stops listening when the plugin is turned off', async () => {
    await start(['library:read', 'game-lifecycle', 'storage'])
    const listeners = backendEvents.listenerCount('libraryChanged')
    host.dispose()
    expect(backendEvents.listenerCount('libraryChanged')).toBe(listeners - 1)
  })

  it('refuses a plugin without the permission', async () => {
    await expect(start(['storage'])).rejects.toThrow('library:read')
  })
})
