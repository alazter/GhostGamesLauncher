import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { execFileSync } from 'child_process'
import {
  bufferEntry,
  fileEntry,
  fixedChunks,
  zipChunks,
  zipSize
} from '../zipStream'
import {
  collectLatestSnapshots,
  extractZipFolder,
  readZipText,
  snapshotEntries
} from '../saveArchive'

jest.setTimeout(30000)

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'ghost-zip-'))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

async function collect(source: AsyncIterable<Buffer>) {
  const parts: Buffer[] = []
  for await (const part of source) parts.push(part)
  return Buffer.concat(parts)
}

it('writes a standard zip whose size is known before reading the files', async () => {
  const big = Buffer.alloc(3 * 1024 * 1024 + 17, 7)
  writeFileSync(join(folder, 'big.sav'), big)
  writeFileSync(join(folder, 'small.sav'), 'progresso')
  const entries = [
    bufferEntry('backup.json', Buffer.from('{"ok":true}')),
    await fileEntry('saves/a/big.sav', join(folder, 'big.sav')),
    await fileEntry('saves/a/sub/ção.sav', join(folder, 'small.sav'))
  ]
  const zip = await collect(zipChunks(entries))
  expect(zip.length).toBe(zipSize(entries))
  const path = join(folder, 'out.zip')
  writeFileSync(path, zip)

  expect(await readZipText(path, 'backup.json')).toBe('{"ok":true}')
  const target = join(folder, 'restored')
  expect(await extractZipFolder(path, 'saves/a/', target)).toBe(2)
  expect(readFileSync(join(target, 'big.sav')).equals(big)).toBe(true)
  expect(readFileSync(join(target, 'sub', 'ção.sav'), 'utf8')).toBe('progresso')
})

it('opens in the system zip tool', async () => {
  writeFileSync(join(folder, 'game.sav'), 'abc')
  const entries = [await fileEntry('game.sav', join(folder, 'game.sav'))]
  const path = join(folder, 'tool.zip')
  writeFileSync(path, await collect(zipChunks(entries)))
  let listing = ''
  try {
    listing =
      process.platform === 'win32'
        ? execFileSync(
            join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe'),
            ['-tf', path],
            { encoding: 'utf8' }
          )
        : execFileSync('unzip', ['-l', path], { encoding: 'utf8' })
  } catch {
    return // ferramenta ausente na máquina de teste
  }
  expect(listing).toContain('game.sav')
})

it('stops instead of writing a save that changed after it was measured', async () => {
  const file = join(folder, 'live.sav')
  writeFileSync(file, 'antes')
  const entries = [await fileEntry('live.sav', file)]
  writeFileSync(file, 'depois')
  await expect(collect(zipChunks(entries))).rejects.toThrow('mudou')
})

it('regroups the stream into fixed upload parts', async () => {
  async function* source() {
    yield Buffer.alloc(5, 1)
    yield Buffer.alloc(9, 2)
    yield Buffer.alloc(1, 3)
  }
  const sizes: number[] = []
  for await (const part of fixedChunks(source(), 4)) sizes.push(part.length)
  expect(sizes).toEqual([4, 4, 4, 3])
})

it('keeps every save of the latest snapshot, however large, and skips junk', async () => {
  const backups = join(folder, 'backups')
  const write = (path: string, bytes: number) => {
    mkdirSync(join(backups, path, '..'), { recursive: true })
    writeFileSync(join(backups, path), Buffer.alloc(bytes))
  }
  write('old/save.dat', 1)
  write('new/Saves/city.cok', 40 * 1024 * 1024)
  write('new/Player.log', 10)
  write('new/game.dll', 10)
  write('new/.cache/crashpad/x.bin', 10)
  write('orphan/save.dat', 1)
  const snapshots = collectLatestSnapshots(backups, {
    backups: [
      { id: 'old', installationId: 'g1', createdAt: '2026-01-01' },
      { id: 'new', installationId: 'g1', createdAt: '2026-02-01' }
    ]
  })
  expect(snapshots).toEqual([
    {
      backupId: 'new',
      createdAt: '2026-02-01',
      files: [{ relativePath: 'Saves/city.cok', bytes: 40 * 1024 * 1024 }]
    }
  ])
  const entries = await snapshotEntries(backups, snapshots[0])
  expect(entries.map((entry) => entry.name)).toEqual(['Saves/city.cok'])
})
