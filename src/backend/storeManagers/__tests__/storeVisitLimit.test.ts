import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const mockAppFolder = mkdtempSync(join(tmpdir(), 'ghost-visit-limit-'))
const file = join(mockAppFolder, 'store-visit-checks.json')
jest.mock('backend/constants/paths', () => ({
  get appFolder() {
    return mockAppFolder
  }
}))

/** Loads the module again, as when Ghost is reopened */
function open(): () => boolean {
  let take!: () => boolean
  jest.isolateModules(() => {
    take =
      jest.requireActual<typeof import('../storeVisitLimit')>(
        '../storeVisitLimit'
      ).takeStoreVisitCheck
  })
  return take
}

const MINUTE = 60 * 1000
let now: number
const pass = (ms: number) => (now += ms)

beforeEach(() => {
  rmSync(file, { force: true })
  now = new Date(2026, 11, 24, 10, 0).getTime()
  jest.spyOn(Date, 'now').mockImplementation(() => now)
})
afterEach(() => jest.restoreAllMocks())
afterAll(() => rmSync(mockAppFolder, { recursive: true, force: true }))

test('needs 3 minutes between searches', () => {
  const take = open()
  expect(take()).toBe(true)
  pass(3 * MINUTE - 1)
  expect(take()).toBe(false)
  pass(1)
  expect(take()).toBe(true)
})

test('allows 5 per day, even if Ghost is reopened, and resets at midnight', () => {
  for (let i = 0; i < 5; i++) {
    expect(open()()).toBe(true)
    pass(3 * MINUTE)
  }
  expect(open()()).toBe(false)
  now = new Date(2026, 11, 24, 23, 59, 59).getTime()
  expect(open()()).toBe(false)
  now = new Date(2026, 11, 25, 0, 0, 0).getTime()
  expect(open()()).toBe(true)
})

test('refused searches write nothing', () => {
  const take = open()
  take()
  expect(statSync(file).size).toBeLessThan(100)
  rmSync(file)
  expect(take()).toBe(false)
  expect(existsSync(file)).toBe(false)
})

test('survives a damaged file and a clock set back', () => {
  writeFileSync(file, '{')
  const take = open()
  expect(take()).toBe(true)
  pass(-60 * MINUTE)
  expect(take()).toBe(true)
})
