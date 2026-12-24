import * as wrappedPackages from '../wrappedPackage'
import { existsSync } from 'fs'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'fs/promises'
import { resolveGameRootInstallDirectory } from 'common/gameInstallDirectory'
const fsPromises =
  jest.requireActual<typeof import('fs/promises')>('fs/promises')
import { tmpdir } from 'os'
import { join, dirname } from 'path'
import { dialog } from 'electron'
import { ExternalGames, findMatchingLibraryGame } from '../externalGames'
import * as installSpace from '../installSpace'
import * as archiveMetadata from '../archiveSize'
import * as externalFiles from '../externalFiles'
import * as ghostManifest from '../ghostManifest'
import { PluginPacker } from '../pluginPacker'
import { NetworkGuard } from '../networkGuard'
import {
  AnkerAccount,
  ANKER_SOURCE_ID,
  ANKER_TORRENT_ID,
  ANKER_DIRECT_ID,
  STEAMRIP_SOURCE_ID,
  STEAMRIP_DIRECT_ID
} from '../ankerAccount'
import {
  OnlineFixAccount,
  ONLINE_FIX_SOURCE_ID,
  ONLINE_FIX_TORRENT_ID
} from '../onlineFixAccount'
import { OnlineFixDirect } from '../onlineFixDirect'
import { ONLINE_FIX_DIRECT_ID } from '../onlineFixHosters'
import { TorboxClient } from '../torboxClient'
import { torrentInfoHash } from '../torrentMetadata'
import { libraryStore } from 'backend/storeManagers/sideload/electronStores'
import { backendEvents } from 'backend/backend_events'
import type {
  ExternalInstallation,
  GhostDownloadSource,
  GhostSearchResult,
  PluginManifest
} from 'common/types/plugins'

jest.mock('electron', () => {
  const os = jest.requireActual<typeof import('os')>('os')
  return {
    dialog: { showOpenDialog: jest.fn(), showMessageBox: jest.fn() },
    app: { getPath: () => os.homedir() },
    shell: { openExternal: jest.fn() }
  }
})
jest.mock('backend/constants/paths', () => {
  const fs = jest.requireActual<typeof import('fs')>('fs')
  const path = jest.requireActual<typeof import('path')>('path')
  const os = jest.requireActual<typeof import('os')>('os')
  return {
    userDataPath: fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-service-tests-'))
  }
})
jest.mock('backend/storeManagers/sideload/electronStores', () => ({
  libraryStore: { get: jest.fn(), set: jest.fn() }
}))
jest.mock('backend/game_overrides/electronStores', () => ({
  gameOverridesStore: { get: jest.fn(() => ({})), set: jest.fn() }
}))
jest.mock('backend/ipc', () => ({ sendFrontendMessage: jest.fn() }))

let root: string
let service: ExternalGames
let games: unknown[]
const game: GhostSearchResult = {
  id: 'game-a',
  title: 'Example',
  providerId: 'anker',
  providerName: 'Anker',
  platform: 'windows',
  version: '1.0'
}
const manifest = {
  id: 'anker',
  name: 'Anker',
  permissions: ['network', 'game-sources'],
  allowedDomains: ['example.com']
} as PluginManifest
const source = {
  id: 'website',
  name: 'Site',
  type: 'external' as const,
  url: 'https://example.com/game'
}

async function prepare(next = game, replacement?: string) {
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [root] })
  if (replacement) jest.mocked(dialog.showOpenDialog).mockReset()
  jest
    .mocked(dialog.showMessageBox)
    .mockResolvedValue({ response: 1, checkboxChecked: false })
  const result = await service.enqueue(next, source, manifest, replacement)
  const archive = join(root, `archive-${result.jobId}.zip`)
  await writeFile(
    archive,
    PluginPacker.createZipBuffer([
      { name: 'game.exe', content: Buffer.from(next.version || 'new') }
    ])
  )
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  expect(
    await service.action({ type: 'import-archive', jobId: result.jobId! })
  ).toEqual({ success: true })
  return result.jobId!
}

async function install() {
  const jobId = await prepare()
  expect(
    await service.action({ type: 'finish', jobId, executable: 'game.exe' })
  ).toEqual({ success: true })
  const installation = service.snapshot().installations[0]
  const saves = join(installation.directory, 'saves')
  await mkdir(saves)
  await writeFile(join(saves, 'slot.dat'), 'my progress')
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [saves] })
  await service.action({
    type: 'configure-saves',
    installationId: installation.id
  })
  return service.snapshot().installations[0]
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ghost-install-test-'))
  const { userDataPath } = await import('backend/constants/paths')
  await rm(join(userDataPath, 'external-games'), {
    recursive: true,
    force: true
  })
  backendEvents.removeAllListeners('gameStatusUpdate')
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  games = []
  jest.mocked(libraryStore.get).mockImplementation(() => games as never)
  jest.mocked(libraryStore.set).mockImplementation((_key, value) => {
    games = value as unknown[]
  })
  service = ExternalGames.getInstance()
})

afterEach(async () => {
  jest.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

it('publishes the cleared update only after the replacement is installed', async () => {
  const installed = await install()
  const update = { ...game, version: '2.0' }
  service.recordUpdate(installed.id, update)
  const jobId = await prepare(update, installed.id)
  expect(service.snapshot().installations[0].availableUpdate?.version).toBe(
    '2.0'
  )

  expect(
    await service.action({ type: 'finish', jobId, executable: 'game.exe' })
  ).toEqual({ success: true })
  const next = service.snapshot().installations[0]
  expect(next.appName).toBe(installed.appName)
  expect(next.game.version).toBe('2.0')
  expect(next.availableUpdate).toBeUndefined()

  const { sendFrontendMessage } = await import('backend/ipc')
  expect(sendFrontendMessage).toHaveBeenCalledWith(
    'external-games-updated',
    expect.objectContaining({
      installations: expect.arrayContaining([
        expect.objectContaining({ appName: installed.appName, game: update })
      ])
    })
  )
})

it('accepts a newer source release date despite the installed version label', async () => {
  const installed = await install()
  service.setInstalledVersion(installed.appName, 'v0.107.7832')
  service.attachSourceDate(installed.id, '2026-10-13')
  for (const version of ['v0.107.7832', 'v0.107.7756']) {
    service.recordUpdate(
      installed.id,
      { ...game, version, sourceDate: '2026-10-14' },
      'Atualização disponível'
    )
    expect(
      service.snapshot(false).installations[0].availableUpdate?.version
    ).toBe(version)
  }
})

it('invalidates notices from the old comparison policy on restart without changing the installed release', async () => {
  const installed = await install()
  const { userDataPath } = await import('backend/constants/paths')
  const statePath = join(userDataPath, 'external-games', 'state.json')
  const state = JSON.parse(await readFile(statePath, 'utf8'))
  delete state.releaseCheckRevision
  state.installations[0].availableUpdate = { ...game, version: 'v99.0' }
  await writeFile(statePath, JSON.stringify(state))
  backendEvents.removeAllListeners('gameStatusUpdate')
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance().snapshot(false).installations[0]
  expect(restarted.availableUpdate).toBeUndefined()
  expect(restarted.game.version).toBe(installed.game.version)
  expect(restarted.directory).toBe(installed.directory)
  expect(
    JSON.parse(await readFile(statePath, 'utf8')).releaseCheckRevision
  ).toBe(2)
})

it('keeps progress snapshots free of installation healing and filesystem checks', async () => {
  await install()
  games = []
  const fs = jest.requireActual<typeof import('fs')>('fs')
  const exists = jest.spyOn(fs, 'existsSync')
  const stat = jest.spyOn(fs, 'statSync')
  expect(service.snapshot(false).installations).toHaveLength(1)
  expect(exists).not.toHaveBeenCalled()
  expect(stat).not.toHaveBeenCalled()
  // An explicit library refresh still notices the removed game.
  expect(service.snapshot().installations).toHaveLength(0)
})

it('persists the installed release pair without manufacturing version 1.0 when the source omits it', async () => {
  const jobId = await prepare({
    ...game,
    version: undefined,
    sourceDate: '2026-07-24'
  })
  expect(
    await service.action({ type: 'finish', jobId, executable: 'game.exe' })
  ).toEqual({ success: true })
  const installed = service.snapshot(false).installations[0]
  expect(installed.game.version).toBeUndefined()
  expect(installed.game.sourceDate).toBe('2026-07-24')
  const physical = JSON.parse(
    await readFile(join(installed.directory, '.ghost-manifest.json'), 'utf8')
  )
  expect(physical.version).toBeUndefined()
  expect(physical.sourceDate).toBe('2026-07-24')
})

it('does not block replacement when the configured save folder is empty', async () => {
  const installed = await install()
  await rm(join(installed.savePath!, 'slot.dat'))
  const jobId = await prepare({ ...game, version: '2.0' }, installed.id)
  const result = await service.action({
    type: 'finish',
    jobId,
    executable: 'game.exe'
  })
  expect(result.success).toBe(true)
  expect(await readFile(join(installed.directory, 'game.exe'), 'utf8')).toBe(
    '2.0'
  )
}, 15000)

async function waitForJob(predicate: () => boolean) {
  for (let i = 0; i < 500 && !predicate(); i++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  expect(predicate()).toBe(true)
}

it('drops the last removed library registration and allows a fresh installation', async () => {
  const old = await install()
  games = []
  expect(service.snapshot().installations).toHaveLength(0)
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    root
  )
  const job = service.snapshot().jobs.find((item) => item.id === result.jobId)!
  expect(job.operation).toBe('install')
  expect(job.installationId).not.toBe(old.id)
})

it('preserves installation, store, and saves when game files are deleted directly from disk', async () => {
  const old = await install()
  await rm(old.executable)
  expect(service.snapshot().installations).toHaveLength(1)
  expect(service.snapshot().installations[0].game.providerId).toBe('anker')
  expect(service.localCandidates()).toHaveLength(0)
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    root
  )
  const job = service.snapshot().jobs.find((item) => item.id === result.jobId)!
  expect(job.operation).toBe('update')
  expect(job.installationId).toBe(old.id)
  expect(await readFile(join(old.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
})

it('installs a package root without a UUID wrapper and retains the layout on update', async () => {
  async function nested(version: string, replaceId?: string) {
    jest
      .mocked(dialog.showMessageBox)
      .mockResolvedValue({ response: 1, checkboxChecked: false })
    const result = await service.enqueue(
      { ...game, version },
      source,
      manifest,
      replaceId,
      false,
      false,
      replaceId ? undefined : root
    )
    const archive = join(root, `nested-${version}.zip`)
    await writeFile(
      archive,
      PluginPacker.createZipBuffer([
        { name: 'Game-Root/Inner/game.exe', content: Buffer.from(version) }
      ])
    )
    jest
      .mocked(dialog.showOpenDialog)
      .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
    expect(
      await service.action({ type: 'import-archive', jobId: result.jobId! })
    ).toEqual({ success: true })
    expect(
      await service.action({
        type: 'finish',
        jobId: result.jobId!,
        executable: join('Inner', 'game.exe')
      })
    ).toEqual({ success: true })
    return service.snapshot().installations[0]
  }
  const first = await nested('1.0')
  expect(first.directory).toBe(join(root, 'Game-Root'))
  const saves = join(first.directory, 'saves')
  await mkdir(saves)
  await writeFile(join(saves, 'slot'), 'progress')
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [saves] })
  await service.action({ type: 'configure-saves', installationId: first.id })
  const second = await nested('2.0', first.id)
  expect(second.executable).toBe(join(root, 'Game-Root', 'Inner', 'game.exe'))
  expect(await readFile(second.executable, 'utf8')).toBe('2.0')
  expect(await readFile(join(saves, 'slot'), 'utf8')).toBe('progress')
})

function torboxFixture() {
  const torrent = Buffer.from('d4:infod6:lengthi1e4:name8:game.zipee')
  const client = {
    list: jest.fn(),
    create: jest.fn().mockResolvedValue(42),
    link: jest
      .fn()
      .mockResolvedValue('https://cdn.torbox.app/file.zip?ephemeral=token')
  }
  const remote = {
    id: 42,
    hash: torrentInfoHash(torrent),
    progress: 1,
    download_finished: true,
    download_present: true,
    download_state: 'cached',
    files: [{ id: 7, name: 'game.zip', size: 100 }]
  }
  jest
    .spyOn(TorboxClient, 'saved')
    .mockResolvedValue(client as unknown as TorboxClient)
  jest.spyOn(AnkerAccount, 'torrent').mockImplementation(async (_url, file) => {
    await mkdir(join(file, '..'), { recursive: true })
    await writeFile(file, torrent)
    return torrent
  })
  jest
    .spyOn(NetworkGuard, 'fetchResponse')
    .mockImplementation(
      async () =>
        new Response(
          new Uint8Array(
            PluginPacker.createZipBuffer([
              { name: 'game.exe', content: Buffer.from('downloaded') }
            ])
          )
        )
    )
  const enqueue = () =>
    service.enqueue(
      {
        ...game,
        id: 'https://ankergames.net/game/test',
        providerId: ANKER_SOURCE_ID
      },
      {
        id: ANKER_TORRENT_ID,
        name: 'Download',
        type: 'torbox',
        url: 'https://ankergames.net/game/test'
      },
      { ...manifest, id: ANKER_SOURCE_ID },
      undefined,
      false,
      false,
      root
    )
  return { client, remote, enqueue }
}

it('receives a browser-confirmed archive without requiring or calling TorBox', async () => {
  const torbox = jest
    .spyOn(TorboxClient, 'saved')
    .mockRejectedValue(new Error('No key'))
  const direct = jest
    .spyOn(AnkerAccount, 'direct')
    .mockImplementation(
      async (
        _page,
        directory,
        _signal,
        progress,
        _provider,
        _diagnostic,
        wait
      ) => {
        const state = {
          phase: 'automatic' as const,
          deadline: Date.now() + 45000,
          hoster: 'AnkerGames',
          attempt: 1,
          attempts: 1
        }
        wait?.(state)
        expect(service.snapshot().jobs[0].directWait).toEqual(state)
        wait?.({ ...state, phase: 'manual', deadline: Date.now() + 120000 })
        expect(service.snapshot().jobs[0].directWait?.phase).toBe('manual')
        wait?.(undefined)
        await mkdir(directory, { recursive: true })
        const file = join(directory, 'package.zip')
        const data = PluginPacker.createZipBuffer([
          { name: 'game.exe', content: Buffer.from('direct game') }
        ])
        await writeFile(file, data)
        progress(data.length, data.length, file)
        return file
      }
    )
  const result = await service.enqueue(
    {
      ...game,
      id: 'https://ankergames.net/game/test',
      providerId: ANKER_SOURCE_ID
    },
    {
      id: ANKER_DIRECT_ID,
      name: 'Download direto',
      type: 'external',
      url: 'https://ankergames.net/game/test'
    },
    { ...manifest, id: ANKER_SOURCE_ID },
    undefined,
    false,
    false,
    root
  )
  expect(result.success).toBe(true)
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(torbox).not.toHaveBeenCalled()
  expect(direct).toHaveBeenCalledTimes(1)
  expect(service.snapshot().jobs[0].transport).toBe('anker-direct')
  expect(service.snapshot().jobs[0].bytes).toBeGreaterThan(0)
  expect(service.snapshot().jobs[0].directWait).toBeUndefined()
})

it('receives a SteamRIP browser-confirmed archive via steamrip-direct transport', async () => {
  const torbox = jest
    .spyOn(TorboxClient, 'saved')
    .mockRejectedValue(new Error('No key'))
  const direct = jest
    .spyOn(AnkerAccount, 'direct')
    .mockImplementation(async (_page, directory, _signal, progress) => {
      await mkdir(directory, { recursive: true })
      const file = join(directory, 'package.zip')
      const data = PluginPacker.createZipBuffer([
        { name: 'game.exe', content: Buffer.from('steamrip direct game') }
      ])
      await writeFile(file, data)
      progress(data.length, data.length, file)
      return file
    })
  const steamripManifest = {
    ...manifest,
    id: STEAMRIP_SOURCE_ID,
    name: 'SteamRIP'
  }
  const result = await service.enqueue(
    {
      ...game,
      id: 'https://steamrip.com/test-game/',
      providerId: STEAMRIP_SOURCE_ID
    },
    {
      id: STEAMRIP_DIRECT_ID,
      name: 'SteamRIP — Download direto',
      type: 'external',
      url: 'https://steamrip.com/test-game/'
    },
    steamripManifest,
    undefined,
    false,
    false,
    root
  )
  expect(result.success).toBe(true)
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(torbox).not.toHaveBeenCalled()
  expect(direct).toHaveBeenCalledTimes(1)
  expect(direct).toHaveBeenCalledWith(
    'https://steamrip.com/test-game/',
    expect.any(String),
    expect.any(AbortSignal),
    expect.any(Function),
    'steamrip',
    expect.any(Function),
    expect.any(Function)
  )
  expect(service.snapshot().jobs[0].transport).toBe('steamrip-direct')
  expect(service.snapshot().jobs[0].bytes).toBeGreaterThan(0)
})

it('installs the Online-Fix game and applies the separate fix before registering the executable', async () => {
  const torbox = jest
    .spyOn(TorboxClient, 'saved')
    .mockRejectedValue(new Error('No key'))
  const extract = jest.spyOn(externalFiles, 'extractGame')
  const direct = jest
    .spyOn(OnlineFixDirect, 'download')
    .mockImplementation(
      async (_page, directory, _signal, progress, completed) => {
        await mkdir(directory, { recursive: true })
        const packages = []
        for (const role of ['game', 'fix'] as const) {
          const name = role === 'game' ? 'Example.zip' : 'Example_Fix.zip'
          const archive = join(directory, name)
          const data = PluginPacker.createZipBuffer(
            role === 'game'
              ? [
                  {
                    name: 'Example/game.exe',
                    content: Buffer.from('original game')
                  }
                ]
              : [
                  {
                    name: 'Fix Repair/game.exe',
                    content: Buffer.from('patched game')
                  },
                  {
                    name: 'Fix Repair/steam_api64.dll',
                    content: Buffer.from('fix library')
                  }
                ]
          )
          await writeFile(archive, data)
          packages.push({ name, role, archive, bytes: data.length })
          completed([...packages])
        }
        const bytes = packages.reduce((sum, file) => sum + file.bytes, 0)
        progress(bytes, bytes)
        return packages
      }
    )
  const result = await service.enqueue(
    {
      ...game,
      id: 'https://online-fix.me/games/test.html',
      providerId: ONLINE_FIX_SOURCE_ID,
      providerName: 'Online-Fix'
    },
    {
      id: ONLINE_FIX_DIRECT_ID,
      name: 'Jogo e fix',
      type: 'external',
      url: 'https://online-fix.me/games/test.html'
    },
    { ...manifest, id: ONLINE_FIX_SOURCE_ID },
    undefined,
    false,
    true,
    root
  )
  expect(result.success).toBe(true)
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'completed')
  expect(torbox).not.toHaveBeenCalled()
  expect(direct).toHaveBeenCalledTimes(1)
  expect(extract.mock.calls.map((call) => call[2])).toEqual([
    'online-fix.me',
    'online-fix.me'
  ])
  expect(service.snapshot().jobs[0].transport).toBe('online-fix-direct')
  const installed = service.snapshot().installations[0]
  expect(await readFile(installed.executable, 'utf8')).toBe('patched game')
  expect(
    await readFile(join(installed.directory, 'steam_api64.dll'), 'utf8')
  ).toBe('fix library')
})

it('retains the completed Online-Fix game when the fix fails and passes it back on resume', async () => {
  const direct = jest
    .spyOn(OnlineFixDirect, 'download')
    .mockImplementation(
      async (_page, directory, _signal, progress, completed, previous) => {
        await mkdir(directory, { recursive: true })
        const archive = join(directory, 'Example.zip')
        const data = PluginPacker.createZipBuffer([
          { name: 'game.exe', content: Buffer.from('original') }
        ])
        if (!previous?.length) {
          await writeFile(archive, data)
          completed([
            { name: 'Example.zip', role: 'game', archive, bytes: data.length }
          ])
          throw new Error('Fix temporarily unavailable')
        }
        expect(previous[0].archive).toBe(archive)
        const fixData = PluginPacker.createZipBuffer([
          { name: 'game.exe', content: Buffer.from('patched') }
        ])
        const fix = join(directory, 'Example_Fix.zip')
        await writeFile(fix, fixData)
        const files = [
          ...previous,
          {
            name: 'Example_Fix.zip',
            role: 'fix' as const,
            archive: fix,
            bytes: fixData.length
          }
        ]
        completed(files)
        progress(data.length + fixData.length, data.length + fixData.length)
        return files
      }
    )
  const result = await service.enqueue(
    {
      ...game,
      id: 'https://online-fix.me/games/test.html',
      providerId: ONLINE_FIX_SOURCE_ID,
      providerName: 'Online-Fix'
    },
    {
      id: ONLINE_FIX_DIRECT_ID,
      name: 'Jogo e fix',
      type: 'external',
      url: 'https://online-fix.me/games/test.html'
    },
    { ...manifest, id: ONLINE_FIX_SOURCE_ID },
    undefined,
    false,
    false,
    root
  )
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  expect(service.snapshot().installations).toHaveLength(0)
  expect(service.snapshot().jobs[0].canResume).toBe(true)
  expect(
    await service.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(direct).toHaveBeenCalledTimes(2)
})

it('retries an Online-Fix extraction failure from both local packages without another download', async () => {
  const actualExtract = externalFiles.extractGame
  let failed = false
  jest
    .spyOn(externalFiles, 'extractGame')
    .mockImplementation(async (file, destination, password, platform) => {
      if (file.endsWith('Example_Fix.zip') && !failed) {
        failed = true
        throw new Error('Temporary extraction failure')
      }
      return actualExtract(file, destination, password, platform)
    })
  const direct = jest
    .spyOn(OnlineFixDirect, 'download')
    .mockImplementation(
      async (_page, directory, _signal, progress, completed) => {
        await mkdir(directory, { recursive: true })
        const packages = []
        for (const role of ['game', 'fix'] as const) {
          const name = role === 'game' ? 'Example.zip' : 'Example_Fix.zip'
          const archive = join(directory, name)
          const data = PluginPacker.createZipBuffer([
            { name: 'game.exe', content: Buffer.from(role) }
          ])
          await writeFile(archive, data)
          packages.push({ name, role, archive, bytes: data.length })
        }
        completed(packages)
        const bytes = packages.reduce((sum, file) => sum + file.bytes, 0)
        progress(bytes, bytes)
        return packages
      }
    )
  const result = await service.enqueue(
    {
      ...game,
      id: 'https://online-fix.me/games/test.html',
      providerId: ONLINE_FIX_SOURCE_ID,
      providerName: 'Online-Fix'
    },
    {
      id: ONLINE_FIX_DIRECT_ID,
      name: 'Jogo e fix',
      type: 'external',
      url: 'https://online-fix.me/games/test.html'
    },
    { ...manifest, id: ONLINE_FIX_SOURCE_ID },
    undefined,
    false,
    false,
    root
  )
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  expect(service.snapshot().jobs[0].canResume).toBe(true)
  expect(
    await service.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(service.snapshot().jobs[0].status).toBe('ready')
  expect(direct).toHaveBeenCalledTimes(1)
})

it('reuses the matching TorBox torrent and downloads without persisting signed links', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([remote])
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(client.create).not.toHaveBeenCalled()
  expect(client.link).toHaveBeenCalledWith(42, expect.any(AbortSignal), 7)
  const { userDataPath } = await import('backend/constants/paths')
  const disk = await readFile(
    join(userDataPath, 'external-games', 'state.json'),
    'utf8'
  )
  expect(disk).not.toContain('ephemeral')
  expect(disk).toContain('torboxId')
  expect(service.snapshot().jobs[0].transferPhase).toBe('local')
  expect(result.success).toBe(true)
})

it('checks TorBox before contacting Anker again even after the earlier job is dismissed', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([remote])
  const first = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  await service.action({ type: 'cancel', jobId: first.jobId! })
  await service.action({ type: 'dismiss', jobId: first.jobId! })
  expect(service.snapshot().jobs).toHaveLength(0)
  jest.mocked(AnkerAccount.torrent).mockClear()
  client.list.mockClear()
  await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(AnkerAccount.torrent).not.toHaveBeenCalled()
  expect(client.create).not.toHaveBeenCalled()
  expect(client.list).toHaveBeenNthCalledWith(1, expect.any(AbortSignal), 42)
})

it('keeps a newly submitted torrent queued until its details appear and resumes without resubmitting', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([])
  const result = await enqueue()
  await waitForJob(
    () =>
      service
        .snapshot()
        .jobs[0]?.remoteStatus?.startsWith('Aguardando o TorBox') === true
  )
  expect(service.snapshot().jobs[0].status).toBe('downloading')
  expect(client.list).toHaveBeenLastCalledWith(expect.any(AbortSignal), 42)
  await service.action({ type: 'pause', jobId: result.jobId! })
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  client.list.mockResolvedValue([remote])
  await service.action({ type: 'resume', jobId: result.jobId! })
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(client.create).toHaveBeenCalledTimes(1)
  expect(client.link).toHaveBeenCalledWith(42, expect.any(AbortSignal), 7)
})

it('does not submit again after an uncertain TorBox create request', async () => {
  const { client, enqueue } = torboxFixture()
  client.list.mockResolvedValue([])
  client.create.mockRejectedValue(new Error('Connection lost'))
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  await service.action({ type: 'resume', jobId: result.jobId! })
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  expect(client.create).toHaveBeenCalledTimes(1)
  expect(service.snapshot().jobs[0].error).toContain('evitar duplicar')
})

it('pauses remote monitoring without deleting a torrent from the account', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([
    { ...remote, download_finished: false, progress: 0.3 }
  ])
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.remoteProgress === 0.3)
  expect(
    (await service.action({ type: 'pause', jobId: result.jobId! })).success
  ).toBe(true)
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  expect(service.snapshot().jobs[0].status).toBe('paused')
  expect(client.link).not.toHaveBeenCalled()
})

it('rejects a reused remote id belonging to another torrent', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list
    .mockResolvedValueOnce([remote])
    .mockResolvedValue([{ ...remote, hash: 'different-game' }])
  await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  expect(service.snapshot().jobs[0].error).toContain('não corresponde')
  expect(client.link).not.toHaveBeenCalled()
  expect(NetworkGuard.fetchResponse).not.toHaveBeenCalled()
})

it('reconciles an uncertain submission by hash on retry', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([])
  client.create.mockRejectedValue(new Error('Connection lost'))
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  client.list.mockResolvedValue([remote])
  await service.action({ type: 'resume', jobId: result.jobId! })
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(client.create).toHaveBeenCalledTimes(1)
  expect(AnkerAccount.torrent).toHaveBeenCalledTimes(1)
})

it('waits for cached files even when the cloud reports a completed torrent', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([{ ...remote, download_present: false }])
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.remoteProgress === 1)
  expect(client.link).not.toHaveBeenCalled()
  await service.action({ type: 'pause', jobId: result.jobId! })
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
})

it('installs, switches providers only after success, removes old files and preserves saves', async () => {
  const installed = await install()
  await writeFile(join(installed.directory, 'old-mod.txt'), 'remove me')
  const next = {
    ...game,
    id: 'other-id',
    providerId: 'steamrip',
    providerName: 'SteamRIP',
    version: '2.0'
  }
  const jobId = await prepare(next, installed.id)
  expect(service.snapshot().installations[0].game.providerId).toBe('anker')
  expect(
    await service.action({ type: 'finish', jobId, executable: 'game.exe' })
  ).toEqual({ success: true })
  expect(service.snapshot().installations[0].game.providerId).toBe('steamrip')
  expect(await readFile(join(installed.directory, 'game.exe'), 'utf8')).toBe(
    '2.0'
  )
  expect(await readFile(join(installed.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
  await expect(
    readFile(join(installed.directory, 'old-mod.txt'))
  ).rejects.toThrow()
  expect(service.snapshot().backups).toHaveLength(1)
  expect(service.snapshot().installations[0].history[0].game.providerId).toBe(
    'anker'
  )
})

it('proceeds with update when saves are missing on disk without blocking', async () => {
  const installed = await install()
  const jobId = await prepare({ ...game, version: '2.0' }, installed.id)
  await rm(installed.savePath!, { recursive: true })
  expect(
    (await service.action({ type: 'finish', jobId, executable: 'game.exe' }))
      .success
  ).toBe(true)
  expect(await readFile(join(installed.directory, 'game.exe'), 'utf8')).toBe(
    '2.0'
  )
  expect(service.snapshot().installations[0].game.version).toBe('2.0')
})

it('keeps the old installation when real backup fails', async () => {
  const installed = await install()
  const jobId = await prepare({ ...game, version: '2.0' }, installed.id)
  jest
    .spyOn(service as any, 'backup')
    .mockRejectedValueOnce(new Error('Disk failure'))
  expect(
    (await service.action({ type: 'finish', jobId, executable: 'game.exe' }))
      .success
  ).toBe(false)
  expect(await readFile(join(installed.directory, 'game.exe'), 'utf8')).toBe(
    '1.0'
  )
  expect(service.snapshot().installations[0].game.version).toBe('1.0')
})

it('rolls back files and provenance if library registration fails', async () => {
  const installed = await install()
  const jobId = await prepare(
    { ...game, providerId: 'steamrip', version: '2.0' },
    installed.id
  )
  jest.mocked(libraryStore.set).mockImplementationOnce(() => {
    throw new Error('Disk failure')
  })
  expect(
    (await service.action({ type: 'finish', jobId, executable: 'game.exe' }))
      .success
  ).toBe(false)
  expect(service.snapshot().installations[0].game.providerId).toBe('anker')
  expect(await readFile(join(installed.directory, 'game.exe'), 'utf8')).toBe(
    '1.0'
  )
})

it('rejects replacements while the game is running or the library points to an official game', async () => {
  const installed = await install()
  backendEvents.emit('gameStatusUpdate', {
    appName: installed.appName,
    runner: 'sideload',
    status: 'playing'
  })
  await expect(
    service.enqueue(game, source, manifest, installed.id)
  ).rejects.toThrow('Feche o jogo')
  backendEvents.emit('gameStatusUpdate', {
    appName: installed.appName,
    runner: 'sideload',
    status: 'done'
  })
  games = [{ ...(games[0] as object), runner: 'steam' }]
  await expect(
    service.enqueue(game, source, manifest, installed.id)
  ).rejects.toThrow('vínculo')
})

it('rejects executable selection outside the extracted package', async () => {
  const jobId = await prepare()
  expect(
    (
      await service.action({
        type: 'finish',
        jobId,
        executable: '../outside.exe'
      })
    ).success
  ).toBe(false)
  expect(service.snapshot().installations).toHaveLength(0)
})

it('restores a backup after live saves were removed', async () => {
  const installed = await install()
  await service.action({ type: 'backup', installationId: installed.id })
  const backupId = service.snapshot().backups[0].id
  await rm(installed.savePath!, { recursive: true })
  expect(
    await service.action({
      type: 'restore',
      installationId: installed.id,
      backupId
    })
  ).toEqual({ success: true })
  expect(await readFile(join(installed.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
})

it('applies restored saves to installed games, backing up the live save first', async () => {
  const installed = await install()
  await service.action({ type: 'backup', installationId: installed.id })
  const backupId = service.snapshot().backups[0].id
  // Igual ao backup: nada é gravado nem vira backup novo.
  expect(await service.applyRestoredSaves([backupId])).toEqual({
    applied: [],
    pending: [],
    failed: [],
    declined: []
  })
  expect(service.snapshot().backups).toHaveLength(1)

  await writeFile(join(installed.savePath!, 'slot.dat'), 'other machine')
  const ask = jest.fn(async () => false)
  expect(await service.applyRestoredSaves([backupId], ask)).toEqual({
    applied: [],
    pending: [],
    failed: [],
    declined: ['Example']
  })
  expect(ask).toHaveBeenCalledWith(['Example'])
  expect(await readFile(join(installed.savePath!, 'slot.dat'), 'utf8')).toBe(
    'other machine'
  )
  expect(service.snapshot().backups).toHaveLength(1)

  expect(await service.applyRestoredSaves([backupId])).toEqual({
    applied: ['Example'],
    pending: [],
    failed: [],
    declined: []
  })
  expect(await readFile(join(installed.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
  expect(service.snapshot().backups).toHaveLength(2)
})

it('applies a restored save without asking when the save folder is empty', async () => {
  const installed = await install()
  await service.action({ type: 'backup', installationId: installed.id })
  const backupId = service.snapshot().backups[0].id
  await rm(installed.savePath!, { recursive: true })
  const ask = jest.fn(async () => false)
  expect(await service.applyRestoredSaves([backupId], ask)).toEqual({
    applied: ['Example'],
    pending: [],
    failed: [],
    declined: []
  })
  expect(ask).not.toHaveBeenCalled()
  expect(await readFile(join(installed.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
})

it('keeps restored saves in GhostShield while the game is not installed', async () => {
  const installed = await install()
  await service.action({ type: 'backup', installationId: installed.id })
  const backupId = service.snapshot().backups[0].id
  await rm(join(installed.directory, 'game.exe'))
  await writeFile(join(installed.savePath!, 'slot.dat'), 'untouched')
  expect(await service.applyRestoredSaves([backupId])).toEqual({
    applied: [],
    pending: ['Example'],
    failed: [],
    declined: []
  })
  expect(await readFile(join(installed.savePath!, 'slot.dat'), 'utf8')).toBe(
    'untouched'
  )
})

it('rejects a Switch package before touching a Windows installation', async () => {
  const installed: ExternalInstallation = await install()
  await expect(
    service.enqueue(
      { ...game, platform: 'switch' },
      source,
      manifest,
      installed.id
    )
  ).rejects.toThrow('plataforma')
})

it('links an existing external game without modifying its executable', async () => {
  const executable = join(root, 'existing.exe')
  await writeFile(executable, 'existing game')
  games = [
    {
      app_name: 'local-game',
      title: 'Existing game',
      runner: 'sideload',
      is_installed: true,
      install: { executable, platform: 'Windows' }
    }
  ]
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [root] })
  jest
    .mocked(dialog.showMessageBox)
    .mockResolvedValueOnce({ response: 1, checkboxChecked: false })
  expect(await service.linkExisting('local-game', game)).toEqual({
    success: true
  })
  expect(service.snapshot().installations[0].linkedExisting).toBe(true)
  expect(service.localCandidates()).toEqual([])
  expect(await readFile(executable, 'utf8')).toBe('existing game')
})

it('does not offer official games as candidates', async () => {
  games = [
    {
      app_name: 'steam-game',
      title: 'Official',
      runner: 'steam',
      is_installed: true,
      install: { executable: join(root, 'game.exe'), platform: 'Windows' }
    }
  ]
  expect(service.localCandidates()).toEqual([])
  expect((await service.linkExisting('steam-game', game)).success).toBe(false)
})

async function eventually(condition: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 500; i++) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(
    `Operation did not reach the expected state: ${JSON.stringify(service.snapshot().jobs)}`
  )
}

it('downloads a ZIP and resumes from the confirmed byte offset', async () => {
  const zip = PluginPacker.createZipBuffer([
    { name: 'game.exe', content: Buffer.from('downloaded game') }
  ])
  const split = Math.floor(zip.length / 2)
  const firstBody = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(zip.subarray(0, split)))
    }
  })
  const network = jest
    .spyOn(NetworkGuard, 'fetchResponse')
    .mockResolvedValueOnce(
      new Response(firstBody, {
        headers: {
          'content-type': 'application/zip',
          'content-length': String(zip.length),
          etag: '"version-1"'
        }
      })
    )
    .mockResolvedValueOnce(
      new Response(new Uint8Array(zip.subarray(split)), {
        status: 206,
        headers: {
          'content-type': 'application/zip',
          'content-range': `bytes ${split}-${zip.length - 1}/${zip.length}`,
          etag: '"version-1"'
        }
      })
    )
  try {
    jest
      .mocked(dialog.showOpenDialog)
      .mockResolvedValueOnce({ canceled: false, filePaths: [root] })
    const result = await service.enqueue(
      game,
      { ...source, type: 'direct', archive: 'zip' },
      manifest
    )
    await eventually(() => service.snapshot().jobs[0].bytes === split)
    const { userDataPath } = await import('backend/constants/paths')
    await eventually(
      async () =>
        (
          await readFile(
            join(
              userDataPath,
              'external-games',
              'downloads',
              result.jobId!,
              'package.zip'
            )
          ).catch(() => Buffer.alloc(0))
        ).length === split
    )
    expect(
      await service.action({ type: 'pause', jobId: result.jobId! })
    ).toEqual({ success: true })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(
      await service.action({ type: 'resume', jobId: result.jobId! })
    ).toEqual({ success: true })
    await eventually(() => service.snapshot().jobs[0].status === 'ready')
    expect(network.mock.calls[1][3]).toMatchObject({
      Range: `bytes=${split}-`,
      'If-Range': '"version-1"'
    })
    expect(
      await service.action({
        type: 'finish',
        jobId: result.jobId!,
        executable: 'game.exe'
      })
    ).toEqual({ success: true })
    expect(
      await readFile(service.snapshot().installations[0].executable, 'utf8')
    ).toBe('downloaded game')
  } finally {
    network.mockRestore()
  }
})

it('imports a valid archive after failed extraction without deleting the selected package or another installation', async () => {
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [root] })
  const result = await service.enqueue(game, source, manifest)
  const live = (
    service as unknown as {
      state: { jobs: Array<{ id: string; stage: string; status: string }> }
    }
  ).state.jobs.find((item) => item.id === result.jobId)!
  await mkdir(live.stage, { recursive: true })
  await writeFile(join(live.stage, 'incomplete.bin'), 'partial')
  live.status = 'error'
  const archive = join(root, 'retry.zip')
  await writeFile(
    archive,
    PluginPacker.createZipBuffer([
      { name: 'game.exe', content: Buffer.from('recovered') }
    ])
  )
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  expect(
    await service.action({ type: 'import-archive', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(service.snapshot().jobs[0].status).toBe('ready')
  await expect(readFile(join(live.stage, 'incomplete.bin'))).rejects.toThrow()
  expect((await readFile(archive)).length).toBeGreaterThan(0)
})

it('preserves a selected archive inside the failed stage instead of deleting the user selection', async () => {
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [root] })
  const result = await service.enqueue(game, source, manifest)
  const live = (
    service as unknown as {
      state: { jobs: Array<{ id: string; stage: string; status: string }> }
    }
  ).state.jobs.find((item) => item.id === result.jobId)!
  await mkdir(live.stage, { recursive: true })
  const archive = join(live.stage, 'only-copy.zip')
  const bytes = PluginPacker.createZipBuffer([
    { name: 'game.exe', content: Buffer.from('keep') }
  ])
  await writeFile(archive, bytes)
  live.status = 'error'
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  expect(
    await service.action({ type: 'import-archive', jobId: result.jobId! })
  ).toMatchObject({
    success: false,
    error: expect.stringContaining('fora dela')
  })
  expect(await readFile(archive)).toEqual(bytes)
})

it('does not treat an HTML page as a completed game download', async () => {
  const network = jest.spyOn(NetworkGuard, 'fetchResponse').mockResolvedValue(
    new Response('<html>Login required</html>', {
      headers: { 'content-type': 'text/html' }
    })
  )
  try {
    jest
      .mocked(dialog.showOpenDialog)
      .mockResolvedValueOnce({ canceled: false, filePaths: [root] })
    await service.enqueue(
      game,
      { ...source, type: 'direct', archive: 'zip' },
      manifest
    )
    await eventually(() => service.snapshot().jobs[0].status === 'error')
    expect(service.snapshot().installations).toEqual([])
    expect(service.snapshot().jobs[0].error).toContain('página')
  } finally {
    network.mockRestore()
  }
})

it('supports getOrCreateInstallation and manages GhostShield save backups', async () => {
  const gameDir = join(root, 'mock-pirate-game')
  const saveDir = join(root, 'mock-saves')
  await mkdir(gameDir, { recursive: true })
  await mkdir(saveDir, { recursive: true })
  await writeFile(join(gameDir, 'game.exe'), 'exe content')
  await writeFile(join(saveDir, 'save.dat'), 'player save 100%')

  const fakeGame: any = {
    app_name: 'test-pirate-1',
    title: 'Pirate Game Test',
    runner: 'sideload',
    install: {
      executable: join(gameDir, 'game.exe'),
      install_path: gameDir
    }
  }
  games = [fakeGame]

  const inst = await service.getOrCreateInstallation('test-pirate-1', fakeGame)
  expect(inst).toBeDefined()
  expect(inst?.appName).toBe('test-pirate-1')

  // Set save path
  await service.action({
    type: 'set-save-path',
    installationId: inst.id,
    path: saveDir
  })

  // Create backup snapshot
  const backupRes = await service.action({
    type: 'backup',
    installationId: inst.id
  })
  expect(backupRes.success).toBe(true)
  expect(service.snapshot().backups.length).toBe(1)
  const backupId = service.snapshot().backups[0].id

  // Modify original save
  await writeFile(join(saveDir, 'save.dat'), 'corrupted save')

  // Restore snapshot (creates safety backup before overwriting)
  const restoreRes = await service.action({
    type: 'restore',
    installationId: inst.id,
    backupId
  })
  expect(restoreRes.success).toBe(true)
  expect(await readFile(join(saveDir, 'save.dat'), 'utf8')).toBe(
    'player save 100%'
  )
  expect(service.snapshot().backups.length).toBe(2)

  // Delete original backup
  const deleteRes = await service.action({
    type: 'delete-backup',
    installationId: inst.id,
    backupId
  })
  expect(deleteRes.success).toBe(true)
  expect(service.snapshot().backups.length).toBe(1)
})

test('deve executar syncPiratasSaves em lote e mapear múltiplos jogos', async () => {
  const gameDir1 = await mkdtemp(join(root, 'game-pirata-1-'))
  const saveDir1 = await mkdtemp(join(root, 'save-pirata-1-'))
  await writeFile(join(saveDir1, 'save.sav'), 'progress 1')

  const gameDir2 = await mkdtemp(join(root, 'game-pirata-2-'))
  const saveDir2 = await mkdtemp(join(root, 'save-pirata-2-'))
  await writeFile(join(saveDir2, 'save.sav'), 'progress 2')

  const piratasMockGames = [
    {
      app_name: 'Cuphead',
      title: 'Cuphead',
      runner: 'sideload',
      install: {
        executable: join(gameDir1, 'Cuphead.exe'),
        install_path: gameDir1
      }
    },
    {
      app_name: 'Phasmophobia',
      title: 'Phasmophobia',
      runner: 'sideload',
      install: {
        executable: join(gameDir2, 'Phasmophobia.exe'),
        install_path: gameDir2
      }
    },
    {
      app_name: 'jPNyjhQ7EuR46Wk5XkCyfx', // ID real do Clone Hero no EXCLUDED_PIRATAS_APP_NAMES
      title: 'Clone Hero',
      runner: 'sideload',
      install: { executable: join(gameDir1, 'CloneHero.exe') }
    }
  ]
  games = piratasMockGames

  const syncResult = await service.syncPiratasSaves({ autoBackup: false })
  expect(syncResult.total).toBe(2) // 3 menos o excluído Clone Hero
  expect(syncResult.mapped).toBeGreaterThanOrEqual(1)
  expect(syncResult.results.length).toBe(2)

  // Testar chamada via action({ type: 'sync-piratas-saves' })
  const actionRes = await service.action({
    type: 'sync-piratas-saves',
    autoBackup: false
  })
  expect(actionRes.success).toBe(true)
  expect(actionRes.piratasSyncResult).toBeDefined()
})

it('backs up before confirmed removal and restores saves after a clean replacement', async () => {
  const old = await install()
  const result = await service.enqueue(
    { ...game, version: '2.0' },
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  const job = service.snapshot().jobs.find((item) => item.id === result.jobId)!
  expect(job.oldRemoved).toBe(true)
  expect(service.canLaunch(old.appName)).toBe(false)
  await expect(readFile(old.executable)).rejects.toThrow()
  expect(service.snapshot().backups).toHaveLength(1)
  const archive = join(root, 'replacement.zip')
  await writeFile(
    archive,
    PluginPacker.createZipBuffer([
      { name: 'game.exe', content: Buffer.from('2.0') }
    ])
  )
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  expect(
    await service.action({ type: 'import-archive', jobId: job.id })
  ).toEqual({ success: true })
  expect(
    await service.action({
      type: 'finish',
      jobId: job.id,
      executable: 'game.exe'
    })
  ).toEqual({ success: true })
  expect(await readFile(old.executable, 'utf8')).toBe('2.0')
  expect(await readFile(join(old.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
  expect(service.canLaunch(old.appName)).toBe(true)
  await expect(
    readFile(join(root, `.ghost-download-${job.id}`, '.ghost-download.json'))
  ).rejects.toThrow()
})

it('does not block a confirmed replacement when saves cannot be backed up', async () => {
  const old = await install()
  await rm(join(old.savePath!, 'slot.dat'))
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('awaiting-file')
})

it('cancels replacement when saves cannot be found and user denies consent', async () => {
  const old = await install()
  await rm(join(old.savePath!, 'slot.dat'))
  old.savePath = undefined
  jest
    .mocked(dialog.showMessageBox)
    .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    false
  )
  expect(result.success).toBe(false)
  expect(await readFile(old.executable, 'utf8')).toBe('1.0')
})

it('preserves the verified backup when cancelled after deletion', async () => {
  const old = await install()
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  expect(
    await service.action({ type: 'cancel', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(service.snapshot().backups).toHaveLength(1)
  expect(service.canLaunch(old.appName)).toBe(false)
  await expect(readFile(old.executable)).rejects.toThrow()
  const { userDataPath } = await import('backend/constants/paths')
  expect(
    await readFile(
      join(
        userDataPath,
        'external-games',
        'backups',
        service.snapshot().backups[0].id,
        'slot.dat'
      ),
      'utf8'
    )
  ).toBe('my progress')
})

it('keeps the removed state and backup across a launcher restart', async () => {
  const old = await install()
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance()
  expect(
    restarted.snapshot().jobs.find((item) => item.id === result.jobId)
      ?.oldRemoved
  ).toBe(true)
  expect(restarted.canLaunch(old.appName)).toBe(false)
  expect(restarted.snapshot().backups).toHaveLength(1)
})

it('waits for consent before using an alternative temporary directory', async () => {
  const old = await install()
  const alternative = await mkdtemp(join(root, 'other-disk-'))
  const spy = jest
    .spyOn(installSpace, 'planInstallSpace')
    .mockImplementation(async (destination, id) => ({
      destination,
      temporaryDirectory: join(alternative, `.ghost-download-${id}`),
      packageBytes: 100,
      installedBytes: 100,
      requiredOriginal: 512 * 1024 ** 2 + 200,
      missingOriginal: 100,
      missingDestination: 0,
      estimated: false
    }))
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  const job = service.snapshot().jobs.find((item) => item.id === result.jobId)!
  expect(job.status).toBe('paused')
  expect(job.spacePlan?.missingOriginal).toBe(100)
  await expect(
    readFile(join(job.spacePlan!.temporaryDirectory!, '.ghost-download.json'))
  ).rejects.toThrow()
  expect(
    await service.action({ type: 'space-proceed', jobId: job.id })
  ).toEqual({ success: true })
  expect(
    service.snapshot().jobs.find((item) => item.id === job.id)?.spacePlan
  ).toBeUndefined()
  expect(
    await readFile(
      join(alternative, `.ghost-download-${job.id}`, '.ghost-download.json'),
      'utf8'
    )
  ).toContain(job.id)
  spy.mockRestore()
  await service.action({ type: 'cancel', jobId: job.id })
})

it('rechecks disk space without permitting an undersized installation destination', async () => {
  const old = await install()
  const spy = jest
    .spyOn(installSpace, 'planInstallSpace')
    .mockImplementation(async (destination) => ({
      destination,
      packageBytes: 100,
      installedBytes: 200,
      requiredOriginal: 300,
      missingOriginal: 200,
      missingDestination: 100,
      estimated: false
    }))
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  await service.action({ type: 'space-proceed', jobId: result.jobId! })
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('paused')
  spy.mockRestore()
  await service.action({ type: 'space-recheck', jobId: result.jobId! })
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('awaiting-file')
  await service.action({ type: 'cancel', jobId: result.jobId! })
})

it('blocks deletion when the saved snapshot fails checksum verification', async () => {
  const old = await install()
  jest.spyOn(externalFiles, 'hashFile').mockResolvedValue('invalid-checksum')
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('error')
  expect(await readFile(old.executable, 'utf8')).toBe('1.0')
})

it('recovers an interrupted removal without repeating or losing the backup', async () => {
  const old = await install()
  const realRm = fsPromises.rm
  const failure = jest
    .spyOn(fsPromises, 'rm')
    .mockImplementation(async (path, options) => {
      if (String(path).includes('.ghost-remove-'))
        throw new Error('Disk temporarily unavailable')
      return realRm(path, options)
    })
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('error')
  expect(service.canLaunch(old.appName)).toBe(false)
  failure.mockRestore()
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance()
  expect(
    await restarted.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  for (
    let i = 0;
    i < 100 &&
    restarted.snapshot().jobs.find((item) => item.id === result.jobId)
      ?.status !== 'awaiting-file';
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 10))
  expect(
    restarted.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('awaiting-file')
  expect(restarted.snapshot().backups).toHaveLength(1)
  expect(restarted.canLaunch(old.appName)).toBe(false)
  await restarted.action({ type: 'cancel', jobId: result.jobId! })
})

it('keeps the downloaded package when its extracted size requires more disk space', async () => {
  const old = await install()
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  const archive = join(root, 'retained.zip')
  await writeFile(
    archive,
    PluginPacker.createZipBuffer([
      { name: 'game.exe', content: Buffer.from('2.0') }
    ])
  )
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  const metadata = jest
    .spyOn(archiveMetadata, 'archiveSize')
    .mockResolvedValue(Number.MAX_SAFE_INTEGER)
  await service.action({ type: 'import-archive', jobId: result.jobId! })
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.spacePlan
      ?.packageReady
  ).toBe(true)
  expect((await readFile(archive)).length).toBeGreaterThan(0)
  metadata.mockRestore()
  await service.action({ type: 'space-recheck', jobId: result.jobId! })
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('ready')
  await service.action({
    type: 'finish',
    jobId: result.jobId!,
    executable: 'game.exe'
  })
  expect(await readFile(join(old.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
})

it('can resume a cancelled replacement using its preserved save backup', async () => {
  const old = await install()
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  await service.action({ type: 'cancel', jobId: result.jobId! })
  expect(
    await service.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  for (
    let i = 0;
    i < 100 &&
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status !==
      'awaiting-file';
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 10))
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('awaiting-file')
  expect(service.snapshot().backups).toHaveLength(1)
  const archive = join(root, 'after-cancel.zip')
  await writeFile(
    archive,
    PluginPacker.createZipBuffer([
      { name: 'game.exe', content: Buffer.from('2.0') }
    ])
  )
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  await service.action({ type: 'import-archive', jobId: result.jobId! })
  expect(
    await service.action({
      type: 'finish',
      jobId: result.jobId!,
      executable: 'game.exe'
    })
  ).toEqual({ success: true })
  expect(await readFile(join(old.savePath!, 'slot.dat'), 'utf8')).toBe(
    'my progress'
  )
})

it('keeps manual version corrections in the same record used for update checks', async () => {
  const installed = await install()
  service.recordUpdate(installed.id, { ...game, version: '2.0' }, 'update')
  service.setInstalledVersion(installed.appName, 'v0.10.4')
  const current = service
    .snapshot()
    .installations.find((item) => item.id === installed.id)!
  expect(current.game.version).toBe('v0.10.4')
  expect(current.availableUpdate).toBeUndefined()
  expect(
    libraryStore
      .get('games', [])
      .find((item) => item.app_name === installed.appName)?.version
  ).toBe('v0.10.4')
})

it('uses a corrected release date for checks and preserves the installed version after restart', async () => {
  const installed = await install()
  service.attachSourceDate(installed.id, '2026-07-24', '24/07/26')
  const remote = { ...game, sourceDate: '2026-10-16' }
  service.recordUpdate(installed.id, remote, 'update')
  expect(service.snapshot(false).installations[0].availableUpdate).toBeDefined()

  service.setInstalledReleaseDate(installed.id, '2026-10-16')
  const corrected = service.snapshot().installations[0]
  expect(corrected.game).toMatchObject({
    version: '1.0',
    sourceDate: '2026-10-16',
    uploadDate: '2026-10-16'
  })
  expect(corrected.installedAt).toBe(installed.installedAt)
  expect(corrected.savePath).toBe(installed.savePath)
  expect(corrected.availableUpdate).toBeUndefined()
  expect(corrected.updateMessage).toBeUndefined()
  expect(ghostManifest.readGhostManifest(installed.directory)).toMatchObject({
    version: '1.0',
    sourceDate: '2026-10-16',
    installedAt: installed.installedAt
  })
  service.recordUpdate(installed.id, remote)
  expect(
    service.snapshot(false).installations[0].availableUpdate
  ).toBeUndefined()

  backendEvents.removeAllListeners('gameStatusUpdate')
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  service = ExternalGames.getInstance()
  expect(service.snapshot().installations[0].game.sourceDate).toBe('2026-10-16')
  service.recordUpdate(installed.id, { ...remote, sourceDate: '2026-10-17' })
  expect(
    service.snapshot(false).installations[0].availableUpdate?.sourceDate
  ).toBe('2026-10-17')
})

it.each([
  '2026-02-29',
  '2026-02-31',
  '2026-13-01',
  '0000-01-01',
  '',
  '16/10/26',
  '2026-10-16T00:00:00Z'
])(
  'rejects invalid manual release date %s without changing state or manifest',
  async (value) => {
    const installed = await install()
    const before = await readFile(
      join(installed.directory, '.ghost-manifest.json'),
      'utf8'
    )
    expect(() => service.setInstalledReleaseDate(installed.id, value)).toThrow(
      /data válida/
    )
    expect(
      service.snapshot(false).installations[0].game.sourceDate
    ).toBeUndefined()
    expect(
      await readFile(join(installed.directory, '.ghost-manifest.json'), 'utf8')
    ).toBe(before)
  }
)

it('blocks date edits while a replacement is pending', async () => {
  const installed = await install()
  await prepare({ ...game, version: '2.0' }, installed.id)
  expect(() =>
    service.setInstalledReleaseDate(installed.id, '2026-10-16')
  ).toThrow(/Aguarde/)
  expect(
    service.snapshot(false).installations[0].game.sourceDate
  ).toBeUndefined()
})

it('reports a manifest write failure without recording the correction', async () => {
  const installed = await install()
  jest.spyOn(ghostManifest, 'writeGhostManifest').mockReturnValueOnce(false)
  expect(() =>
    service.setInstalledReleaseDate(installed.id, '2026-10-16')
  ).toThrow(/manifesto/)
  expect(
    service.snapshot(false).installations[0].game.sourceDate
  ).toBeUndefined()
  expect(
    ghostManifest.readGhostManifest(installed.directory)?.sourceDate
  ).toBeUndefined()
})

it('rolls back the manifest and metadata if saving the corrected state fails', async () => {
  const installed = await install()
  service.attachSourceDate(installed.id, '2026-07-24')
  jest
    .spyOn(service as unknown as { saveStateOnly: () => void }, 'saveStateOnly')
    .mockImplementationOnce(() => {
      throw new Error('Disk full')
    })
  expect(() =>
    service.setInstalledReleaseDate(installed.id, '2026-10-16')
  ).toThrow('Disk full')
  expect(service.snapshot(false).installations[0].game.sourceDate).toBe(
    '2026-07-24'
  )
  expect(ghostManifest.readGhostManifest(installed.directory)?.sourceDate).toBe(
    '2026-07-24'
  )
})

it('corrects the metadata even when the game disk is offline', async () => {
  const installed = await install()
  await rm(installed.directory, { recursive: true, force: true })
  service.setInstalledReleaseDate(installed.id, '2024-02-29')
  expect(service.snapshot(false).installations[0].game).toMatchObject({
    version: '1.0',
    sourceDate: '2024-02-29'
  })
})

it('submits an Online-Fix torrent and waits for TorBox completion before local transfer', async () => {
  const { client, remote } = torboxFixture()
  client.list.mockResolvedValue([])
  jest
    .spyOn(OnlineFixAccount, 'torrent')
    .mockResolvedValue(Buffer.from('d4:infod6:lengthi1e4:name8:game.zipee'))
  const result = await service.enqueue(
    {
      ...game,
      providerId: ONLINE_FIX_SOURCE_ID,
      id: 'https://online-fix.me/games/strategy/18267-uno-online.html'
    },
    {
      id: ONLINE_FIX_TORRENT_ID,
      name: 'Torrent',
      type: 'torbox',
      url: 'https://online-fix.me/games/strategy/18267-uno-online.html'
    },
    { ...manifest, id: ONLINE_FIX_SOURCE_ID },
    undefined,
    false,
    false,
    root
  )
  await waitForJob(
    () =>
      service
        .snapshot()
        .jobs[0]?.remoteStatus?.startsWith('Aguardando o TorBox') === true
  )
  expect(client.create).toHaveBeenCalledTimes(1)
  expect(client.link).not.toHaveBeenCalled()
  expect(NetworkGuard.fetchResponse).not.toHaveBeenCalled()
  await service.action({ type: 'pause', jobId: result.jobId! })
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  client.list.mockResolvedValue([
    {
      ...remote,
      download_finished: false,
      download_present: false,
      progress: 0.4,
      download_state: 'downloading'
    }
  ])
  await service.action({ type: 'resume', jobId: result.jobId! })
  await waitForJob(() => service.snapshot().jobs[0]?.remoteProgress === 0.4)
  expect(client.link).not.toHaveBeenCalled()
  await service.action({ type: 'pause', jobId: result.jobId! })
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  client.list.mockResolvedValue([remote])
  await service.action({ type: 'resume', jobId: result.jobId! })
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(client.create).toHaveBeenCalledTimes(1)
  expect(OnlineFixAccount.torrent).toHaveBeenCalledTimes(1)
  expect(client.link).toHaveBeenCalledWith(42, expect.any(AbortSignal), 7)
})

it('captures Online-Fix torrents using its own session and reuses them after cancellation', async () => {
  const { client, remote } = torboxFixture()
  client.list.mockResolvedValue([remote])
  const capture = jest
    .spyOn(OnlineFixAccount, 'torrent')
    .mockResolvedValue(Buffer.from('d4:infod6:lengthi1e4:name8:game.zipee'))
  const enqueue = () =>
    service.enqueue(
      {
        ...game,
        providerId: ONLINE_FIX_SOURCE_ID,
        id: 'https://online-fix.me/games/test/123-test.html'
      },
      {
        id: ONLINE_FIX_TORRENT_ID,
        name: 'Torrent',
        type: 'torbox',
        url: 'https://online-fix.me/games/test/123-test.html'
      },
      { ...manifest, id: ONLINE_FIX_SOURCE_ID },
      undefined,
      false,
      false,
      root
    )
  const first = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(capture).toHaveBeenCalledTimes(1)
  expect(AnkerAccount.torrent).not.toHaveBeenCalled()
  await service.action({ type: 'cancel', jobId: first.jobId! })
  await enqueue()
  await waitForJob(() => service.snapshot().jobs[1]?.status === 'ready')
  expect(capture).toHaveBeenCalledTimes(1)
  expect(client.create).not.toHaveBeenCalled()
})

it('restores a failed TorBox job after restarting without requesting or uploading the torrent again', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([remote])
  jest
    .mocked(NetworkGuard.fetchResponse)
    .mockRejectedValue(new Error('local transfer unavailable'))
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  expect(service.snapshot().jobs[0].canResume).toBe(true)
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance()
  jest
    .mocked(NetworkGuard.fetchResponse)
    .mockResolvedValue(
      new Response(
        new Uint8Array(
          PluginPacker.createZipBuffer([
            { name: 'game.exe', content: Buffer.from('resumed') }
          ])
        )
      )
    )
  await restarted.action({ type: 'resume', jobId: result.jobId! })
  await waitForJob(() => restarted.snapshot().jobs[0]?.status === 'ready')
  expect(AnkerAccount.torrent).toHaveBeenCalledTimes(1)
  expect(client.create).not.toHaveBeenCalled()
  expect(client.link).toHaveBeenCalledTimes(2)
})

it('resumes TorBox after restart from its committed prefix rather than the size of a sparse partial file', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([remote])
  jest
    .mocked(NetworkGuard.fetchResponse)
    .mockRejectedValue(new Error('disconnected'))
  const result = await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  const zip = PluginPacker.createZipBuffer([
    { name: 'game.exe', content: Buffer.from('resumed safely') }
  ])
  const split = Math.floor(zip.length / 2)
  const internal = service as unknown as {
    state: {
      jobs: Array<{
        archive: string
        etag: string
        total: number
        bytes: number
        rangeCheckpointRequired: boolean
      }>
    }
    save: () => void
  }
  const job = internal.state.jobs[0]
  job.etag = '"same-torbox-file"'
  job.total = zip.length
  job.bytes = zip.length // A crash can persist optimistic/out-of-order progress.
  job.rangeCheckpointRequired = true
  await writeFile(
    job.archive,
    Buffer.concat([zip.subarray(0, split), Buffer.alloc(zip.length - split)])
  )
  await writeFile(
    job.archive + '.resume.json',
    JSON.stringify({
      revision: 1,
      total: zip.length,
      etag: job.etag,
      offset: split
    })
  )
  internal.save()
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance()
  jest.mocked(NetworkGuard.fetchResponse).mockResolvedValue(
    new Response(new Uint8Array(zip.subarray(split)), {
      status: 206,
      headers: {
        'content-type': 'application/zip',
        'content-range': `bytes ${split}-${zip.length - 1}/${zip.length}`,
        etag: job.etag
      }
    })
  )
  expect(
    await restarted.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  await waitForJob(() => restarted.snapshot().jobs[0]?.status === 'ready')
  expect(
    jest.mocked(NetworkGuard.fetchResponse).mock.calls.at(-1)?.[3]
  ).toMatchObject({ Range: `bytes=${split}-`, 'If-Range': job.etag })
  expect(await readFile(job.archive)).toEqual(zip)
  expect(AnkerAccount.torrent).toHaveBeenCalledTimes(1)
  expect(client.create).not.toHaveBeenCalled()
})

it('refreshes the TorBox file link after a temporary network failure without resubmitting', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([remote])
  jest
    .mocked(NetworkGuard.fetchResponse)
    .mockRejectedValueOnce(new TypeError('fetch failed'))
  await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'ready')
  expect(client.link).toHaveBeenCalledTimes(2)
  expect(client.create).not.toHaveBeenCalled()
  expect(AnkerAccount.torrent).toHaveBeenCalledTimes(1)
})

it('asks for the destination even when a default folder is saved and cancels before queueing', async () => {
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: true, filePaths: [] })
  const result = await service.enqueue(
    game,
    source,
    manifest,
    undefined,
    false,
    false,
    root,
    false,
    true
  )
  expect(result.success).toBe(false)
  expect(service.snapshot().jobs).toHaveLength(0)
  expect(dialog.showOpenDialog).toHaveBeenCalledWith(
    expect.objectContaining({
      defaultPath: root,
      title: 'Onde deseja baixar e instalar o jogo?'
    })
  )
})

it('reports persistent TorBox file connection failures safely and keeps Resume available', async () => {
  const { client, remote, enqueue } = torboxFixture()
  client.list.mockResolvedValue([remote])
  jest.mocked(NetworkGuard.fetchResponse).mockRejectedValue(
    Object.assign(new TypeError('fetch failed'), {
      cause: {
        code: 'ECONNRESET',
        message: 'https://cdn.torbox.app/?token=secret'
      }
    })
  )
  await enqueue()
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  const failed = service.snapshot().jobs[0]
  expect(failed.canResume).toBe(true)
  expect(failed.error).toContain('ECONNRESET')
  expect(failed.error).toContain('Retomar')
  expect(failed.error).not.toContain('secret')
  expect(client.link).toHaveBeenCalledTimes(3)
  expect(AnkerAccount.torrent).toHaveBeenCalledTimes(1)
  expect(client.create).not.toHaveBeenCalled()
}, 15000)

it('uses the newly selected destination instead of the saved default', async () => {
  const destination = join(root, 'chosen')
  await mkdir(destination)
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [destination] })
  const result = await service.enqueue(
    game,
    source,
    manifest,
    undefined,
    false,
    false,
    root,
    false,
    true
  )
  const { userDataPath } = await import('backend/constants/paths')
  const persisted = JSON.parse(
    await readFile(join(userDataPath, 'external-games', 'state.json'), 'utf8')
  )
  expect(
    persisted.jobs.find((item: { id: string }) => item.id === result.jobId)
      .directory
  ).toBe(join(destination, 'Example'))
})

it('dismisses already cancelled job when cancel or dismiss is called, expunging it from state.jobs', async () => {
  const old = await install()
  const result = await service.enqueue(
    game,
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  // Primeiro cancel: cancela e marca como 'cancelled' mantendo backup
  expect(
    await service.action({ type: 'cancel', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)?.status
  ).toBe('cancelled')
  // Segundo cancel (ou clique no X em job já cancelado): remove completamente da lista de jobs
  expect(
    await service.action({ type: 'cancel', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(
    service.snapshot().jobs.find((item) => item.id === result.jobId)
  ).toBeUndefined()
})

it('retries an existing Online-Fix wrapper with a repair archive using the local download after restart', async () => {
  const { client, remote } = torboxFixture()
  client.list.mockResolvedValue([
    {
      ...remote,
      files: [
        { id: 7, name: 'Game.rar', size: 100 },
        { id: 8, name: 'Fix Repair/repair.rar', size: 10 }
      ]
    }
  ])
  const capture = jest
    .spyOn(OnlineFixAccount, 'torrent')
    .mockResolvedValue(Buffer.from('d4:infod6:lengthi1e4:name8:game.zipee'))
  const main = PluginPacker.createZipBuffer([
    { name: 'Stonewards/game.exe', content: Buffer.from('game') }
  ])
  const repair = PluginPacker.createZipBuffer([
    { name: 'patch.txt', content: Buffer.from('optional repair') }
  ])
  const wrapper = PluginPacker.createZipBuffer([
    { name: 'Stonewards/Stonewards.v0.1.5-OFME.zip', content: main },
    { name: 'Stonewards/Fix Repair/Stonewards_Fix_Repair.zip', content: repair }
  ])
  jest.mocked(NetworkGuard.fetchResponse).mockResolvedValue(
    new Response(new Uint8Array(wrapper), {
      headers: { 'content-length': String(wrapper.length) }
    })
  )
  const rejectLegacy = jest
    .spyOn(wrappedPackages, 'selectWrappedPackage')
    .mockImplementationOnce(() => {
      throw new Error('Legacy multiple archives error')
    })
  const result = await service.enqueue(
    {
      ...game,
      providerId: ONLINE_FIX_SOURCE_ID,
      id: 'https://online-fix.me/games/test/123-test.html'
    },
    {
      id: ONLINE_FIX_TORRENT_ID,
      name: 'Torrent',
      type: 'torbox',
      url: 'https://online-fix.me/games/test/123-test.html'
    },
    { ...manifest, id: ONLINE_FIX_SOURCE_ID },
    undefined,
    false,
    false,
    root
  )
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  rejectLegacy.mockRestore()
  const { userDataPath } = await import('backend/constants/paths')
  const statePath = join(userDataPath, 'external-games', 'state.json')
  const persisted = JSON.parse(await readFile(statePath, 'utf8'))
  delete persisted.jobs[0].packageDownloaded
  await writeFile(statePath, JSON.stringify(persisted))
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance()
  expect(restarted.snapshot().jobs[0].canResume).toBe(true)
  expect(
    await restarted.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(restarted.snapshot().jobs[0].status).toBe('ready')
  expect(restarted.snapshot().jobs[0].candidates).toContain('game.exe')
  expect(NetworkGuard.fetchResponse).toHaveBeenCalledTimes(1)
  expect(capture).toHaveBeenCalledTimes(1)
  expect(client.link).toHaveBeenCalledTimes(1)
  expect(client.create).not.toHaveBeenCalled()
})

it('allows browsing and selecting a custom executable via action browse-executable', async () => {
  const result = await service.enqueue(
    game,
    source,
    manifest,
    undefined,
    false,
    false,
    root,
    true
  )
  const job = (
    service as unknown as {
      state: {
        jobs: Array<{
          id: string
          status: string
          stage: string
          candidates: string[]
        }>
      }
    }
  ).state.jobs.find((j) => j.id === result.jobId)!
  job.status = 'ready'
  job.candidates = ['auto_detected.exe']
  await mkdir(job.stage, { recursive: true })
  const customExe = join(job.stage, 'SubFolder', 'CustomGame.exe')
  await mkdir(dirname(customExe), { recursive: true })
  await writeFile(customExe, 'dummy binary content')

  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [customExe] })

  const actionRes = await service.action({
    type: 'browse-executable',
    jobId: result.jobId!
  })
  expect(actionRes.success).toBe(true)
  expect(actionRes.selectedExecutable).toBe(join('SubFolder', 'CustomGame.exe'))
  expect(actionRes.candidates).toContain(join('SubFolder', 'CustomGame.exe'))
})

it('switches download source and resets transfer state via action switch-source', async () => {
  const ankerGame = {
    ...game,
    id: 'https://ankergames.net/game/test',
    providerId: ANKER_SOURCE_ID
  }
  const ankerManifest = { ...manifest, id: ANKER_SOURCE_ID }
  const result = await service.enqueue(
    ankerGame,
    {
      id: ANKER_DIRECT_ID,
      name: 'Download direto',
      type: 'external',
      url: 'https://ankergames.net/game/test'
    },
    ankerManifest,
    undefined,
    false,
    false,
    root,
    true
  )
  const job = (
    service as unknown as {
      state: {
        jobs: Array<{
          id: string
          transport?: string
          status: string
          bytes: number
        }>
      }
    }
  ).state.jobs.find((j) => j.id === result.jobId)!
  job.transport = 'anker-direct'
  job.bytes = 1000

  const directSource: GhostDownloadSource = {
    id: 'direct-opt-1',
    name: 'Download Direto',
    type: 'direct',
    url: 'https://example.com/game.zip',
    archive: 'zip'
  }

  const switchRes = await service.action({
    type: 'switch-source',
    jobId: result.jobId!,
    source: directSource
  })
  expect(switchRes.success).toBe(true)
  expect(job.transport).toBeUndefined()
  expect(job.bytes).toBe(0)
  expect(job.status).toBe('queued')
})

it('recovers a missing save path before updating and backs up the discovered saves', async () => {
  const old = await install()
  const jobId = await prepare({ ...game, version: '2.0' }, old.id)
  const recovered = join(root, 'actual-saves')
  await mkdir(recovered)
  await writeFile(join(recovered, 'slot.dat'), 'real progress')
  await rm(old.savePath!, { recursive: true, force: true })
  jest.spyOn(service, 'discoverSavePathEnhanced').mockResolvedValue({
    path: recovered,
    detectionType: 'unreal',
    details: 'Corrected path',
    existsOnDisk: true,
    hasFiles: true,
    fileCount: 1,
    totalBytes: 13
  })
  expect(
    await service.action({ type: 'finish', jobId, executable: 'game.exe' })
  ).toEqual({ success: true })
  expect(service.snapshot().installations[0].savePath).toBe(recovered)
  expect(service.snapshot().backups.length).toBeGreaterThan(0)
  expect(await readFile(join(recovered, 'slot.dat'), 'utf8')).toBe(
    'real progress'
  )
  expect(await readFile(old.executable, 'utf8')).toBe('2.0')
})

it('proceeds with installation when missing saves cannot be found without blocking update', async () => {
  const old = await install()
  const jobId = await prepare({ ...game, version: '2.0' }, old.id)
  await rm(old.savePath!, { recursive: true, force: true })
  jest.spyOn(service, 'discoverSavePathEnhanced').mockResolvedValue({
    path: old.savePath!,
    detectionType: 'user_profile',
    details: 'Not found',
    existsOnDisk: false,
    hasFiles: false,
    fileCount: 0,
    totalBytes: 0
  })
  const result = await service.action({
    type: 'finish',
    jobId,
    executable: 'game.exe'
  })
  expect(result.success).toBe(true)
  expect(await readFile(old.executable, 'utf8')).toBe('2.0')
})

it('permits store migration (switch-source) even when the game was never played and has no saves on disk', async () => {
  const old = await install()
  await rm(old.savePath!, { recursive: true, force: true })
  const otherStoreGame: GhostSearchResult = {
    ...game,
    providerId: 'steamrip',
    providerName: 'SteamRIP',
    version: '2.0'
  }
  const jobId = await prepare(otherStoreGame, old.id)
  jest.spyOn(service, 'discoverSavePathEnhanced').mockResolvedValue({
    path: old.savePath!,
    detectionType: 'user_profile',
    details: 'Not found',
    existsOnDisk: false,
    hasFiles: false,
    fileCount: 0,
    totalBytes: 0
  })
  const result = await service.action({
    type: 'finish',
    jobId,
    executable: 'game.exe'
  })
  expect(result.success).toBe(true)
  expect(await readFile(old.executable, 'utf8')).toBe('2.0')
  const inst = service.snapshot().installations[0]
  expect(inst.game.providerId).toBe('steamrip')
})

it('preserves installation, directory, and provider store when files are deleted from disk', async () => {
  const old = await install()
  expect(service.snapshot().installations[0].game.providerId).toBe('anker')
  const origDir = old.directory

  // "Deletar do Computador" (deleteFiles = true)
  const delRes = await service.deleteInstallationAndFiles(old.appName, true)
  expect(delRes.success).toBe(true)

  // O registro e a loja devem permanecer intactos no snapshot
  const snapAfterDelete = service.snapshot()
  expect(snapAfterDelete.installations).toHaveLength(1)
  expect(snapAfterDelete.installations[0].appName).toBe(old.appName)
  expect(snapAfterDelete.installations[0].game.providerId).toBe('anker')
  expect(snapAfterDelete.installations[0].directory).toBe(origDir)

  // Reinstalação / Update da mesma loja deve herdar replaceId e pasta sem perder a loja
  const jobId = await prepare({ ...game, version: '1.5' }, old.id)
  const finishRes = await service.action({
    type: 'finish',
    jobId,
    executable: 'game.exe'
  })
  expect(finishRes.success).toBe(true)

  const updatedSnap = service.snapshot()
  expect(updatedSnap.installations).toHaveLength(1)
  expect(updatedSnap.installations[0].game.providerId).toBe('anker')
  expect(updatedSnap.installations[0].game.version).toBe('1.5')
  expect(updatedSnap.installations[0].directory).toBe(origDir)
})

it('preserves existing configured cover, title, and appName in libraryStore without creating duplicate cards on update', async () => {
  const old = await install()
  const customCover = 'https://custom.art/cover.png'
  const customSquare = 'https://custom.art/square.png'

  // Simula o card na biblioteca com capa personalizada configurada pelo usuário
  games = [
    {
      app_name: old.appName,
      title: 'Silent Hill 2 (Configurado)',
      runner: 'sideload',
      art_cover: customCover,
      art_square: customSquare,
      install: {
        executable: old.executable,
        install_path: old.directory,
        platform: 'Windows',
        is_dlc: false
      },
      folder_name: old.directory,
      is_installed: true,
      canRunOffline: true,
      version: '1.0'
    }
  ]

  // Update com nova versão e nova capa remota da loja
  const remoteCover = 'https://store.remote/default_cover.png'
  const jobId = await prepare(
    {
      ...game,
      title: 'Silent Hill 2 Remake - Build 12345',
      version: '2.0',
      coverUrl: remoteCover
    },
    old.id
  )
  const finishRes = await service.action({
    type: 'finish',
    jobId,
    executable: 'game.exe'
  })
  expect(finishRes.success).toBe(true)

  // Deve haver rigorosamente apenas 1 jogo na biblioteca (sem criar capa nova/duplicada)
  expect(games).toHaveLength(1)
  const libraryGame = games[0] as any
  expect(libraryGame.app_name).toBe(old.appName)
  expect(libraryGame.title).toBe('Silent Hill 2 (Configurado)')
  expect(libraryGame.art_cover).toBe(customCover)
  expect(libraryGame.art_square).toBe(customSquare)
  expect(libraryGame.version).toBe('2.0')
  expect(libraryGame.is_installed).toBe(true)
  expect(libraryGame.install.executable).toBe(old.executable)
})

it('findMatchingLibraryGame matches by app_name, directory, exact title, and normalized title', () => {
  const sampleLibrary = [
    {
      app_name: 'game-1',
      title: "Marvel's Spider-Man Remastered",
      runner: 'sideload',
      folder_name: join(root, 'SpiderMan'),
      install: {
        executable: join(root, 'SpiderMan', 'SpiderMan.exe'),
        install_path: join(root, 'SpiderMan'),
        platform: 'Windows',
        is_dlc: false
      },
      is_installed: true
    },
    {
      app_name: 'game-2',
      title: 'Resident Evil 4',
      runner: 'sideload',
      folder_name: join(root, 'RE4'),
      install: {
        executable: join(root, 'RE4', 're4.exe'),
        install_path: join(root, 'RE4'),
        platform: 'Windows',
        is_dlc: false
      },
      is_installed: false
    }
  ] as any[]

  // Match por app_name
  expect(
    findMatchingLibraryGame(sampleLibrary, { appName: 'game-1' })?.app_name
  ).toBe('game-1')

  // Match por diretório
  expect(
    findMatchingLibraryGame(sampleLibrary, { directory: join(root, 'RE4') })
      ?.app_name
  ).toBe('game-2')

  // Match por título limpo (removendo tags de cena / repack / build)
  expect(
    findMatchingLibraryGame(sampleLibrary, {
      title: 'Resident Evil 4 (Remake) - Deluxe Edition [FitGirl Repack]'
    })?.app_name
  ).toBe('game-2')

  // Match com pontuação diferente
  expect(
    findMatchingLibraryGame(sampleLibrary, { title: 'Marvels Spider Man' })
      ?.app_name
  ).toBe('game-1')
})

it('retries extraction of a completed direct package after restart without a second download', async () => {
  const direct = jest
    .spyOn(AnkerAccount, 'direct')
    .mockImplementation(async (_page, directory, _signal, progress) => {
      await mkdir(directory, { recursive: true })
      const file = join(directory, 'package.zip')
      const data = PluginPacker.createZipBuffer([
        { name: 'game.exe', content: Buffer.from('complete direct package') }
      ])
      await writeFile(file, data)
      progress(data.length, data.length, file)
      return file
    })
  const extraction = jest
    .spyOn(externalFiles, 'extractGame')
    .mockRejectedValueOnce(new Error('temporary extraction failure'))
  const result = await service.enqueue(
    {
      ...game,
      id: 'https://ankergames.net/game/test',
      providerId: ANKER_SOURCE_ID
    },
    {
      id: ANKER_DIRECT_ID,
      name: 'Download direto',
      type: 'external',
      url: 'https://ankergames.net/game/test'
    },
    { ...manifest, id: ANKER_SOURCE_ID },
    undefined,
    false,
    false,
    root
  )
  await waitForJob(() => service.snapshot().jobs[0]?.status === 'error')
  await waitForJob(() => !(service as unknown as { active: boolean }).active)
  extraction.mockRestore()
  ;(ExternalGames as unknown as { instance?: ExternalGames }).instance =
    undefined
  const restarted = ExternalGames.getInstance()
  expect(restarted.snapshot().jobs[0].canResume).toBe(true)
  expect(
    await restarted.action({ type: 'resume', jobId: result.jobId! })
  ).toEqual({ success: true })
  expect(restarted.snapshot().jobs[0].status).toBe('ready')
  expect(direct).toHaveBeenCalledTimes(1)
})

it('deletes the full root game folder even when directory has stray quotes or executable lives inside nested launcher/bin subfolders', async () => {
  const containerDir = join(root, 'Alazter Games')
  const gameRootDir = join(containerDir, 'Gran Turismo 7')
  const launcherDir = join(gameRootDir, 'Launcher')
  const exePath = join(launcherDir, 'RyGT7.exe')
  const dataFile = join(gameRootDir, 'game_data.pak')

  await mkdir(launcherDir, { recursive: true })
  await writeFile(exePath, 'gt7-binary')
  await writeFile(dataFile, 'gt7-assets')

  games = [
    {
      app_name: 'gt7-sideload',
      title: 'Gran Turismo 7',
      runner: 'sideload',
      folder_name: `"${launcherDir}`,
      install: {
        executable: exePath,
        install_path: `"${launcherDir}"`,
        platform: 'Windows',
        is_dlc: false
      },
      is_installed: true
    }
  ] as any[]
  ;(service as any).state.installations.push({
    id: 'inst-gt7',
    appName: 'gt7-sideload',
    directory: `"${launcherDir}`,
    executable: exePath,
    installedAt: new Date().toISOString(),
    availableUpdate: {
      id: 'gt7-update',
      title: 'Gran Turismo 7',
      providerId: 'anker',
      version: 'v2.0'
    },
    updateMessage: 'Atualização disponível',
    game: {
      id: 'gt7-sideload',
      title: 'Gran Turismo 7',
      providerId: 'anker'
    }
  })

  expect(
    resolveGameRootInstallDirectory(`"${launcherDir}`, 'Gran Turismo 7')
  ).toBe(gameRootDir)

  const res = await service.deleteInstallationAndFiles('gt7-sideload', true)
  expect(res.success).toBe(true)

  // A pasta raiz do jogo ("Gran Turismo 7") e todos os arquivos devem ter sido deletados do disco,
  // mas a pasta-mãe protegida ("Alazter Games") deve permanecer intacta!
  expect(existsSync(gameRootDir)).toBe(false)
  expect(existsSync(containerDir)).toBe(true)

  // O card permanece na biblioteca com executable vazio ("Arquivos indisponíveis"), pasta raiz limpa
  // e SEM atualização pendente (removido automaticamente da lista de atualizações pendentes)
  expect(games).toHaveLength(1)
  expect((games[0] as any).is_installed).toBe(true)
  expect((games[0] as any).install.executable).toBe('')
  expect((games[0] as any).folder_name).toBe(gameRootDir)
  const instAfterDelete = service
    .snapshot()
    .installations.find((i) => i.appName === 'gt7-sideload')
  expect(instAfterDelete).toBeDefined()
  expect(instAfterDelete?.availableUpdate).toBeUndefined()
  expect(instAfterDelete?.updateMessage).toBeUndefined()

  // E ao chamar deleteInstallationAndFiles com deleteFiles = false ("Remover da Biblioteca"), remove de ambos
  const removeRes = await service.deleteInstallationAndFiles(
    'gt7-sideload',
    false
  )
  expect(removeRes.success).toBe(true)
  expect(games).toHaveLength(0)
  expect(
    service.snapshot().installations.find((i) => i.appName === 'gt7-sideload')
  ).toBeUndefined()
})

it('heals synthetic external game.id and missing pageUrl from .ghost-manifest.json so same-store updates succeed', async () => {
  const gameDir = join(root, 'Graveyard Keeper 2')
  const innerDir = join(gameDir, 'Graveyard Keeper 2')
  const exePath = join(innerDir, 'GraveyardKeeper2.exe')
  await mkdir(innerDir, { recursive: true })
  await writeFile(exePath, 'exe')
  await writeFile(
    join(gameDir, '.ghost-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      ghostSignature: 'GHOST-VERIFIED-V1',
      storeId: 'com.ghost.ankergames-source',
      storeName: 'AnkerGames',
      ghostAppId: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
      title: 'Graveyard Keeper 2',
      version: 'v1.010',
      sourceDate: '2026-10-14',
      storePageUrl: 'https://ankergames.net/game/graveyard-keeper-2',
      executableRelPath: 'Graveyard Keeper 2\\GraveyardKeeper2.exe',
      installedAt: '2026-10-15T05:34:06.654Z'
    })
  )

  games = [
    {
      app_name: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
      title: 'Graveyard Keeper 2',
      runner: 'sideload',
      install: {
        executable: exePath,
        install_path: gameDir,
        platform: 'Windows',
        is_dlc: false
      },
      is_installed: true,
      version: 'v1.010'
    }
  ] as any[]
  ;(service as any).state.installations.push({
    id: '06398321-6a50-4e20-9059-97dff3336e0e',
    appName: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
    game: {
      id: 'external-06398321-6a50-4e20-9059-97dff3336e0e',
      title: 'Graveyard Keeper 2',
      providerId: 'com.ghost.ankergames-source',
      providerName: 'AnkerGames',
      platform: 'windows',
      version: 'v1.010'
    },
    directory: gameDir,
    executable: exePath,
    installedAt: '2026-11-08T20:06:46.637Z',
    autoBackup: true,
    autoUpdate: true,
    history: []
  })

  ;(service as any).lastHealTime = 0
  const healed = service
    .snapshot()
    .installations.find(
      (i) => i.id === '06398321-6a50-4e20-9059-97dff3336e0e'
    )
  expect(healed?.game.pageUrl).toBe(
    'https://ankergames.net/game/graveyard-keeper-2'
  )
  expect(healed?.game.id).toBe(
    'https://ankergames.net/game/graveyard-keeper-2'
  )
})

it('never replaces the save folder chosen by the user when syncing all saves', async () => {
  const installed = await install()
  const chosen = installed.savePath!
  expect(service.snapshot().installations[0].saveDetectionType).toBe('manual')
  games = [{ ...(games[0] as object), runner: 'sideload' }]
  const other = join(root, 'other-saves')
  await mkdir(other)
  await writeFile(join(other, 'slot.dat'), 'another game')
  jest.spyOn(service, 'discoverSavePathEnhanced').mockResolvedValue({
    path: other,
    detectionType: 'user_profile',
    details: 'other',
    existsOnDisk: true,
    hasFiles: true,
    fileCount: 1,
    totalBytes: 12
  })
  const result = await service.syncPiratasSaves()
  expect(service.snapshot().installations[0].savePath).toBe(chosen)
  expect(result.results[0]).toMatchObject({
    savePath: chosen,
    hasFiles: true,
    backupCreated: true
  })
})

it('looks for the saves again when the game closes and the mapped folder does not exist', async () => {
  const installed = await install()
  const found = join(root, 'vodka-saves')
  await mkdir(found)
  await writeFile(join(found, '0'), 'first save')
  const state = (
    service as unknown as { state: { installations: ExternalInstallation[] } }
  ).state
  const live = state.installations.find((item) => item.id === installed.id)!
  live.savePath = join(root, 'guess-that-does-not-exist')
  live.saveDetectionType = 'user_profile'
  live.autoBackup = true
  live.backupError = 'old error'
  jest.spyOn(service, 'discoverSavePathEnhanced').mockResolvedValue({
    path: found,
    detectionType: 'vodka',
    details: 'VODKA',
    existsOnDisk: true,
    hasFiles: true,
    fileCount: 1,
    totalBytes: 10
  })
  const before = service.snapshot().backups.length
  for (const status of ['playing', 'done'] as const)
    backendEvents.emit('gameStatusUpdate', {
      appName: installed.appName,
      runner: 'sideload',
      status
    })
  for (let i = 0; i < 200 && live.backupError; i++)
    await new Promise((done) => setTimeout(done, 10))
  expect(live.savePath).toBe(found)
  expect(live.backupError).toBeUndefined()
  expect(service.snapshot().backups).toHaveLength(before + 1)
})

it('syncs an orphaned .ghost-install.json marker during confirmed same-store updates', async () => {
  const gameDir = join(root, 'Car Park Capital')
  const innerDir = join(gameDir, 'Car Park Capital')
  const exePath = join(innerDir, 'carparkcapital.exe')
  await mkdir(innerDir, { recursive: true })
  await writeFile(exePath, '1.0')
  await writeFile(
    join(gameDir, '.ghost-install.json'),
    JSON.stringify({ id: '30b60520-4965-4485-8aa0-e76dfca62d8f' })
  )
  await writeFile(
    join(gameDir, '.ghost-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      ghostSignature: 'GHOST-VERIFIED-V1',
      storeId: manifest.id,
      storeName: manifest.name,
      ghostAppId: 'bsj22SMgPEP2PLjj4hWXa2',
      title: 'Car Park Capital',
      version: 'v1.0.1',
      sourceDate: '2026-10-19',
      storePageUrl: 'https://example.invalid/car-park-capital',
      executableRelPath: 'Car Park Capital\\carparkcapital.exe',
      installedAt: '2026-10-20T10:35:52.208Z'
    })
  )

  games = [
    {
      app_name: 'bsj22SMgPEP2PLjj4hWXa2',
      title: 'Car Park Capital',
      runner: 'sideload',
      install: {
        executable: exePath,
        install_path: gameDir,
        platform: 'Windows',
        is_dlc: false
      },
      folder_name: gameDir,
      is_installed: true,
      version: 'v1.0.1'
    }
  ] as any[]

  const currentGame: GhostSearchResult = {
    id: 'https://example.invalid/car-park-capital',
    pageUrl: 'https://example.invalid/car-park-capital',
    title: 'Car Park Capital',
    version: 'v1.0.1',
    sourceDate: '2026-10-19',
    providerId: manifest.id,
    providerName: manifest.name,
    platform: 'windows'
  }
  const updatedGame: GhostSearchResult = {
    ...currentGame,
    version: 'v1.0.2',
    sourceDate: '2026-11-14'
  }
  ;(service as any).state.installations.push({
    id: 'bsj22SMgPEP2PLjj4hWXa2',
    appName: 'bsj22SMgPEP2PLjj4hWXa2',
    game: currentGame,
    directory: gameDir,
    executable: exePath,
    installedAt: '2026-10-20T10:35:52.208Z',
    autoBackup: true,
    autoUpdate: true,
    history: [],
    availableUpdate: updatedGame
  })

  const result = await service.enqueue(
    updatedGame,
    source,
    manifest,
    'bsj22SMgPEP2PLjj4hWXa2',
    false,
    false,
    undefined,
    true
  )
  expect(result.success).toBe(true)
  const job = service.snapshot().jobs.find((item) => item.id === result.jobId)!
  expect(job.status).toBe('awaiting-file')
  expect(job.error).toBeUndefined()
  expect(job.oldRemoved).toBe(true)

  const archive = join(root, 'car-park-update.zip')
  await writeFile(
    archive,
    PluginPacker.createZipBuffer([
      { name: 'carparkcapital.exe', content: Buffer.from('2.0') }
    ])
  )
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [archive] })
  expect(
    await service.action({ type: 'import-archive', jobId: job.id })
  ).toEqual({ success: true })
  expect(
    await service.action({
      type: 'finish',
      jobId: job.id,
      executable: 'carparkcapital.exe'
    })
  ).toEqual({ success: true })

  const finalMarker = JSON.parse(
    await readFile(join(gameDir, '.ghost-install.json'), 'utf8')
  ) as { id: string }
  expect(finalMarker.id).toBe('bsj22SMgPEP2PLjj4hWXa2')
  expect(await readFile(join(gameDir, 'carparkcapital.exe'), 'utf8')).toBe(
    '2.0'
  )
})

it('restores a missing or corrupt .ghost-install.json marker during confirmed updates', async () => {
  const old = await install()
  await writeFile(join(old.directory, '.ghost-install.json'), '{corrupt')

  const result = await service.enqueue(
    { ...game, version: '2.0' },
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  expect(result.success).toBe(true)
  const job = service.snapshot().jobs.find((item) => item.id === result.jobId)!
  expect(job.status).toBe('awaiting-file')
  expect(job.error).toBeUndefined()
  expect(job.oldRemoved).toBe(true)
})

it('retroactively heals orphaned .ghost-install.json markers during snapshot heal when confirmed by manifest', async () => {
  const gameDir = join(root, 'Outbound')
  const exePath = join(gameDir, 'Outbound.exe')
  await mkdir(gameDir, { recursive: true })
  await writeFile(exePath, '1.0')
  await writeFile(
    join(gameDir, '.ghost-install.json'),
    JSON.stringify({ id: '44e2c40b-323f-4423-a89e-1c718ee75268' })
  )
  await writeFile(
    join(gameDir, '.ghost-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      ghostSignature: 'GHOST-VERIFIED-V1',
      storeId: manifest.id,
      storeName: manifest.name,
      ghostAppId: '5Ez7e8XFujeBZujTGpnYCE',
      title: 'Outbound',
      version: '1.0',
      storePageUrl: 'https://example.invalid/outbound',
      executableRelPath: 'Outbound.exe',
      installedAt: '2026-10-20T10:35:52.208Z'
    })
  )

  games = [
    {
      app_name: '5Ez7e8XFujeBZujTGpnYCE',
      title: 'Outbound',
      runner: 'sideload',
      install: {
        executable: exePath,
        install_path: gameDir,
        platform: 'Windows',
        is_dlc: false
      },
      folder_name: gameDir,
      is_installed: true,
      version: '1.0'
    }
  ] as any[]
  ;(service as any).state.installations.push({
    id: '5Ez7e8XFujeBZujTGpnYCE',
    appName: '5Ez7e8XFujeBZujTGpnYCE',
    game: {
      id: 'https://example.invalid/outbound',
      pageUrl: 'https://example.invalid/outbound',
      title: 'Outbound',
      providerId: manifest.id,
      providerName: manifest.name,
      platform: 'windows',
      version: '1.0'
    },
    directory: gameDir,
    executable: exePath,
    installedAt: '2026-10-20T10:35:52.208Z',
    autoBackup: true,
    autoUpdate: true,
    history: []
  })
  ;(service as any).lastHealTime = 0
  service.snapshot(true)

  const healedMarker = JSON.parse(
    await readFile(join(gameDir, '.ghost-install.json'), 'utf8')
  ) as { id: string }
  expect(healedMarker.id).toBe('5Ez7e8XFujeBZujTGpnYCE')
})

it('refuses to overwrite .ghost-install.json when the marker belongs to another active installation', async () => {
  const first = await install()
  const otherDir = join(root, 'OtherGame')
  const otherExe = join(otherDir, 'other.exe')
  await mkdir(otherDir, { recursive: true })
  await writeFile(otherExe, 'other-1.0')
  const otherId = 'other-active-installation-id'
  await writeFile(
    join(otherDir, '.ghost-install.json'),
    JSON.stringify({ id: otherId })
  )
  ;(service as any).state.installations.push({
    id: otherId,
    appName: `external-${otherId}`,
    game: { ...game, id: 'other-game', title: 'Other Game' },
    directory: otherDir,
    executable: otherExe,
    installedAt: new Date().toISOString(),
    autoBackup: true,
    autoUpdate: true,
    history: []
  })

  // Aponta o marcador da primeira pasta para a outra instalação ativa
  await writeFile(
    join(first.directory, '.ghost-install.json'),
    JSON.stringify({ id: otherId })
  )

  await expect(
    service.enqueue(
      { ...game, version: '2.0' },
      source,
      manifest,
      first.id,
      false,
      false,
      undefined,
      true
    )
  ).rejects.toThrow('Pasta não pertence a esta instalação do Ghost.')

  const untouchedMarker = JSON.parse(
    await readFile(join(first.directory, '.ghost-install.json'), 'utf8')
  ) as { id: string }
  expect(untouchedMarker.id).toBe(otherId)
  expect(await readFile(first.executable, 'utf8')).toBe('1.0')
})

it('refuses to sync marker when .ghost-manifest.json belongs to another library game', async () => {
  const first = await install()
  const otherDir = join(root, 'SeparateOther')
  await mkdir(otherDir, { recursive: true })
  games.push({
    app_name: 'another-game-app',
    title: 'Another Game',
    runner: 'sideload',
    install: {
      executable: join(otherDir, 'another.exe'),
      install_path: otherDir,
      platform: 'Windows',
      is_dlc: false
    },
    is_installed: true
  })
  await writeFile(
    join(first.directory, '.ghost-install.json'),
    JSON.stringify({ id: 'orphan-id-should-not-override' })
  )
  await writeFile(
    join(first.directory, '.ghost-manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      ghostSignature: 'GHOST-VERIFIED-V1',
      storeId: manifest.id,
      storeName: manifest.name,
      ghostAppId: 'another-game-app',
      title: 'Another Game',
      installedAt: new Date().toISOString()
    })
  )

  await expect(
    service.enqueue(
      { ...game, version: '2.0' },
      source,
      manifest,
      first.id,
      false,
      false,
      undefined,
      true
    )
  ).rejects.toThrow('Pasta não pertence a esta instalação do Ghost.')
  expect(await readFile(first.executable, 'utf8')).toBe('1.0')
})

it('finishes and prepares updates when the save folder only contains non-save logs like Player.log', async () => {
  const old = await install()
  // Usa uma pasta de saves externa (como AppData\LocalLow\SadCatStudios\Replaced em jogos Unity)
  // contendo apenas Player.log (arquivo descartado por isNotSaveFile).
  const unitySaveDir = join(root, 'unity-replaced-saves')
  await mkdir(unitySaveDir, { recursive: true })
  await writeFile(join(unitySaveDir, 'Player.log'), 'Unity Player.log only')
  jest
    .mocked(dialog.showOpenDialog)
    .mockResolvedValueOnce({ canceled: false, filePaths: [unitySaveDir] })
  expect(
    await service.action({
      type: 'configure-saves',
      installationId: old.id
    })
  ).toEqual({ success: true })

  const beforeBackups = service.snapshot().backups.length

  // Fluxo 1: finish / commitInstallation (igual ao botão "Concluir Instalação")
  const jobId = await prepare({ ...game, version: '2.0' }, old.id)
  expect(
    await service.action({ type: 'finish', jobId, executable: 'game.exe' })
  ).toEqual({ success: true })
  expect(await readFile(old.executable, 'utf8')).toBe('2.0')
  expect(service.snapshot().backups).toHaveLength(beforeBackups)
  expect(await readFile(join(unitySaveDir, 'Player.log'), 'utf8')).toBe(
    'Unity Player.log only'
  )

  // Fluxo 2: enqueue confirmado (prepareReplacement) com pasta contendo só Player.log
  const queued = await service.enqueue(
    { ...game, version: '3.0' },
    source,
    manifest,
    old.id,
    false,
    false,
    undefined,
    true
  )
  expect(queued.success).toBe(true)
  const confirmedJob = service
    .snapshot()
    .jobs.find((item) => item.id === queued.jobId)
  expect(confirmedJob?.status).not.toBe('error')
  expect(confirmedJob?.error).toBeUndefined()
  expect(service.snapshot().backups).toHaveLength(beforeBackups)
})
