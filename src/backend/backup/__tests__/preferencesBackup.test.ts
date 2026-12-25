import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const mockFlush = jest.fn()
let mockGlobalSettings: Record<string, unknown> = {}
let mockStoredSettings: Record<string, unknown> | undefined
const mockSet = jest.fn()

jest.mock('../../config', () => ({
  GlobalConfig: {
    get: () => ({
      getSettings: () => mockGlobalSettings,
      flush: mockFlush
    })
  }
}))
jest.mock('../../constants/paths', () => ({ userDataPath: 'unused' }))
jest.mock('../../constants/key_value_stores', () => ({
  configStore: {
    get_nodefault: () => mockStoredSettings,
    set: (key: string, value: Record<string, unknown>) => mockSet(key, value)
  }
}))
jest.mock('../../logger', () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
  LogPrefix: { Backend: 'Backend' }
}))

import { PreferencesBackupStore } from '../preferencesBackupStore'
import { migratePreferencesBackup } from '../preferencesBackup'

const logos = JSON.stringify([{ logo: 'a"\\'.repeat(200_000) }])
const background = 'data:image/png;base64,' + 'B'.repeat(300_000)
const full = {
  heroic_custom_stores: logos,
  heroic_custom_bg: background,
  heroic_sidebar_position: 'left',
  // JSON preserves lone surrogates; plain UTF-8 would not.
  heroic_odd: 'ação 🎮 \ud800'
}

describe('preferences backup', () => {
  let folder: string
  const blobs = () =>
    readdirSync(folder).filter((name) => name !== 'index.json')

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ghost-preferences-'))
    mockSet.mockImplementation((_key, value) => {
      mockStoredSettings = value
    })
    mockGlobalSettings = {}
    mockStoredSettings = undefined
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it('returns exactly what was saved, also after reopening', () => {
    new PreferencesBackupStore(folder).write(full)
    expect(new PreferencesBackupStore(folder).read()).toEqual(full)
  })

  it('returns undefined when nothing was saved yet', () => {
    expect(new PreferencesBackupStore(folder).read()).toBeUndefined()
  })

  it('writes nothing when nothing changed', () => {
    new PreferencesBackupStore(folder).write(full)
    const store = new PreferencesBackupStore(folder)
    expect(store.write({ ...full }).bytesWritten).toBe(0)
    expect(store.write({ ...full }).bytesWritten).toBe(0)
  })

  it('does not rewrite large values when a small one changes', () => {
    const store = new PreferencesBackupStore(folder)
    store.write(full)
    const before = blobs().map((name) => statSync(join(folder, name)).mtimeMs)
    const changed = { ...full, heroic_sidebar_position: 'right' }
    expect(store.write(changed).bytesWritten).toBeLessThan(2048)
    expect(blobs().map((name) => statSync(join(folder, name)).mtimeMs)).toEqual(
      before
    )
    expect(store.read()).toEqual(changed)
  })

  it('drops removed preferences and their files', () => {
    const store = new PreferencesBackupStore(folder)
    store.write(full)
    expect(blobs()).toHaveLength(2)
    const { heroic_custom_bg: _removed, ...rest } = full
    store.write(rest)
    expect(blobs()).toHaveLength(1)
    expect(store.read()).toEqual(rest)
    // The same value coming back must be written again.
    store.write(full)
    expect(store.read()).toEqual(full)
  })

  it('repairs a damaged file on the next save after reopening', () => {
    new PreferencesBackupStore(folder).write(full)
    const damaged = join(folder, blobs()[0])
    writeFileSync(damaged, '\0'.repeat(readFileSync(damaged).length))
    const onError = jest.fn()
    const store = new PreferencesBackupStore(folder, onError)
    expect(Object.keys(store.read() ?? {})).toHaveLength(3)
    expect(onError).toHaveBeenCalledTimes(1)
    store.write(full)
    expect(store.read()).toEqual(full)
  })

  it('moves the copy out of both settings files and keeps the settings', () => {
    mockGlobalSettings = { language: 'pt_BR', localStorageBackup: full }
    mockStoredSettings = { language: 'pt_BR', localStorageBackup: full }
    const store = new PreferencesBackupStore(folder)
    migratePreferencesBackup(store)
    expect(store.read()).toEqual(full)
    expect(mockGlobalSettings).toEqual({ language: 'pt_BR' })
    expect(mockStoredSettings).toEqual({ language: 'pt_BR' })
    expect(mockFlush).toHaveBeenCalledTimes(1)

    migratePreferencesBackup(store)
    expect(mockFlush).toHaveBeenCalledTimes(1)
    expect(mockSet).toHaveBeenCalledTimes(1)
    expect(store.read()).toEqual(full)
  })

  it('keeps the old copy when it could not be moved', () => {
    mockGlobalSettings = { localStorageBackup: full }
    mockStoredSettings = { localStorageBackup: full }
    const store = new PreferencesBackupStore(folder)
    jest.spyOn(store, 'write').mockImplementation(() => {
      throw new Error('ENOSPC')
    })
    migratePreferencesBackup(store)
    expect(mockGlobalSettings).toEqual({ localStorageBackup: full })
    expect(mockStoredSettings).toEqual({ localStorageBackup: full })
    expect(mockFlush).not.toHaveBeenCalled()
  })

  it('takes the copy again after an older Ghost version was used', () => {
    const store = new PreferencesBackupStore(folder)
    store.write(full)
    const newer = { ...full, heroic_sidebar_position: 'right' }
    mockGlobalSettings = { localStorageBackup: newer }
    mockStoredSettings = { localStorageBackup: newer }
    migratePreferencesBackup(store)
    expect(store.read()).toEqual(newer)
  })
})
