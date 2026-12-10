import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { openLocalBackup, writeLocalBackup } from '../backupFile'

jest.mock('../../constants/paths', () => ({
  get userDataPath() {
    return process.env.GHOST_TEST_USERDATA
  }
}))

// Gera e lê um .zip de 20 MB: folga para máquinas ocupadas.
jest.setTimeout(30000)

let userData: string
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'ghost-file-'))
  process.env.GHOST_TEST_USERDATA = userData
})
afterEach(() => rmSync(userData, { recursive: true, force: true }))

it('exports one .zip with every save and restores it byte for byte', async () => {
  const save = join(userData, 'external-games', 'backups', 'snap1', 'Saves')
  mkdirSync(save, { recursive: true })
  const big = Buffer.alloc(20 * 1024 * 1024 + 3, 9)
  writeFileSync(join(save, 'world.sav'), big)
  const data = {
    settings: { theme: 'x' },
    externalGames: {
      state: {},
      savesFormat: 'zip',
      saves: [
        {
          backupId: 'snap1',
          files: [{ relativePath: 'Saves/world.sav', bytes: big.length }]
        }
      ]
    }
  }
  const file = join(userData, 'out.GhostBackup.zip')
  await writeLocalBackup(file, data)
  expect(existsSync(`${file}.part`)).toBe(false)

  const opened = await openLocalBackup(file)
  expect(opened.backupData).toEqual(data)
  const target = join(userData, 'restored')
  expect(await opened.restoreSave!('snap1', target)).toBe(1)
  expect(readFileSync(join(target, 'Saves', 'world.sav')).equals(big)).toBe(
    true
  )
})

it('still opens the previous JSON backups', async () => {
  const file = join(userData, 'old.GhostBackup')
  writeFileSync(file, '﻿{"settings":{"a":1}}')
  const opened = await openLocalBackup(file)
  expect(opened.backupData).toEqual({ settings: { a: 1 } })
  expect(opened.restoreSave).toBeUndefined()
})
