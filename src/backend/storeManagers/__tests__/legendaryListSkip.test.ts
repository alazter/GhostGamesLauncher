import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { libraryManagerMap } from '..'
import { axiosClient } from 'backend/utils'

const mockDir = mkdtempSync(join(tmpdir(), 'ghost-legendary-'))
jest.mock('../legendary/constants', () => {
  const inDir = (name: string) => `${mockDir}/${name}`
  return {
    get legendaryConfigPath() {
      return mockDir
    },
    get legendaryMetadata() {
      return inDir('metadata')
    },
    get legendaryUserInfo() {
      return inDir('user.json')
    },
    get legendaryInstalled() {
      return inDir('installed.json')
    },
    get thirdPartyInstalled() {
      return inDir('third-party-installed.json')
    }
  }
})
jest.mock('../legendary/user', () => ({
  LegendaryUser: { isLoggedIn: () => true }
}))
jest.mock('backend/online_monitor', () => ({
  isOnline: () => true,
  runOnceWhenOnline: jest.fn(),
  onConnectivityChange: jest.fn()
}))

const manager = libraryManagerMap.legendary
let list: jest.SpyInstance
/** What Epic answers: owned items, and the version of each game */
let owned: string[]
let versions: Record<string, string>

const save = (name: string, content: unknown) =>
  writeFileSync(join(mockDir, name), JSON.stringify(content))
const saveSession = (expiresInMs: number) =>
  save('user.json', {
    access_token: 'token',
    expires_at: new Date(Date.now() + expiresInMs).toISOString()
  })
const saveGame = (appName: string) =>
  save(`metadata/${appName}.json`, {
    metadata: {
      namespace: 'ns',
      title: appName,
      categories: [],
      releaseInfo: [{ platform: ['Windows'] }]
    }
  })

beforeEach(() => {
  rmSync(join(mockDir, 'metadata'), { recursive: true, force: true })
  mkdirSync(join(mockDir, 'metadata'))
  saveSession(60 * 60 * 1000)
  saveGame('Old')
  save('assets.json', { Windows: [{ app_name: 'Old', build_version: '1' }] })
  owned = ['Old']
  versions = { Old: '1' }
  list = jest
    .spyOn(manager, 'runRunnerCommand')
    .mockResolvedValue({ stdout: '', stderr: '' })
  jest.spyOn(axiosClient, 'get').mockImplementation(async (url) => {
    if (url.includes('status.epicgames.com'))
      return { data: { components: [{ name: 'Epic Games Store' }] } }
    if (url.includes('library-service'))
      return { data: { records: owned.map((appName) => ({ appName })) } }
    return {
      data: Object.entries(versions).map(([appName, buildVersion]) => ({
        appName,
        buildVersion
      }))
    }
  })
})
afterAll(() => rmSync(mockDir, { recursive: true, force: true }))

test('Legendary is not started when Epic has no changes', async () => {
  await manager.refresh()
  await expect(manager.accountHasNewGames()).resolves.toBe(false)
  expect(list).not.toHaveBeenCalled()
  expect(manager.getListOfGames().map((game) => game.app_name)).toEqual(['Old'])
})

test('a new game is listed and shows up in the library', async () => {
  owned.push('SeaOfStars')
  list.mockImplementation(async () => {
    saveGame('SeaOfStars')
    return { stdout: '', stderr: '' }
  })
  await expect(manager.accountHasNewGames()).resolves.toBe(true)
  await manager.refresh()
  expect(list).toHaveBeenCalledTimes(1)
  expect(manager.getListOfGames().map((game) => game.app_name)).toContain(
    'SeaOfStars'
  )
})

test('an item Legendary never lists does not start it every time', async () => {
  owned.push('Unlisted')
  await manager.refresh()
  await manager.refresh()
  expect(list).toHaveBeenCalledTimes(1)
})

test('a new version, an expired session or an Epic error use Legendary', async () => {
  versions.Old = '2'
  await manager.refresh()
  expect(list).toHaveBeenCalledTimes(1)
  versions.Old = '1'
  saveSession(-1000)
  await manager.refresh()
  expect(list).toHaveBeenCalledTimes(2)
  saveSession(60 * 60 * 1000)
  jest.spyOn(axiosClient, 'get').mockRejectedValue(new Error('403'))
  await manager.refresh()
  expect(list).toHaveBeenCalledTimes(3)
})
