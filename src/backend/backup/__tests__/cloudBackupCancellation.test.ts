import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { uploadBackupToCloud } from '../cloudBackup'
import { configStore } from '../../constants/key_value_stores'

jest.mock('../../logger', () => ({
  logInfo: jest.fn(),
  logError: jest.fn(),
  logWarning: jest.fn(),
  LogPrefix: { Backend: 'Backend' }
}))
jest.mock('../../constants/key_value_stores', () => ({
  configStore: { get: jest.fn(), set: jest.fn(), delete: jest.fn() }
}))
jest.mock('../../constants/paths', () => ({
  get userDataPath() {
    return process.env.GHOST_TEST_USERDATA
  }
}))
jest.mock('electron', () => ({
  app: {},
  shell: {},
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () =>
      JSON.stringify({
        access_token: 'test-access',
        expires_at: Date.now() + 3600000
      })
  }
}))

let userData: string
let state: Record<string, unknown>
/** Arquivos na nuvem falsa: nome -> tamanho. */
let cloud: Map<string, number>
const uploads: string[] = []
const removed: string[] = []

function useProvider(name: string) {
  jest
    .mocked(configStore.get)
    .mockImplementation((key: string) =>
      key === 'cloud_provider'
        ? name
        : key === 'cloud_tokens_secure'
          ? 'fixture'
          : key === 'backup'
            ? state
            : undefined
    )
}

/** Serviço falso que entende listagem, envio em partes e exclusão. */
async function fakeCloud(input: string | URL | Request, init?: RequestInit) {
  const target = String(input)
  const method = init?.method || 'GET'
  const headers = (init?.headers || {}) as Record<string, string>
  const json = (body: unknown, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { headers: extra })
  const files = () =>
    [...cloud].map(([name, size]) => ({
      id: name,
      name: name.split('/').pop(),
      size,
      path_lower: name,
      '.tag': 'file',
      file: {}
    }))
  const inArea = (saves: boolean) =>
    files().filter((f) => f.id.startsWith('saves/') === saves)

  // Google Drive
  if (target.includes('drive/v3/files?q=')) {
    const q = decodeURIComponent(target)
    if (q.includes("mimeType = 'application/vnd.google-apps.folder'"))
      return json({
        files: [{ id: q.includes("name = 'saves'") ? 'F-saves' : 'F-root' }]
      })
    if (q.includes("'F-saves' in parents")) return json({ files: inArea(true) })
    return json({ files: inArea(false) })
  }
  if (target.includes('uploadType=resumable')) {
    const meta = JSON.parse(String(init?.body))
    const name =
      meta.parents[0] === 'F-saves' ? `saves/${meta.name}` : meta.name
    return json({}, { location: `https://upload.test/${name}` })
  }
  if (target.startsWith('https://upload.test/')) {
    const name = target.slice('https://upload.test/'.length)
    const [, end, total] = /bytes \d+-(\d+)\/(\d+)/.exec(
      headers['Content-Range']
    )!
    if (Number(end) + 1 < Number(total))
      return new Response(null, { status: 308 })
    cloud.set(name, Number(total))
    uploads.push(name)
    return json({ id: name })
  }
  if (method === 'DELETE') {
    const id = decodeURIComponent(target.split('/').slice(-2).join('/'))
    const key = cloud.has(id) ? id : id.split('/').pop()!
    removed.push(key)
    cloud.delete(key)
    return new Response(null, { status: 204 })
  }

  // Dropbox
  if (target.endsWith('files/list_folder')) {
    const path = JSON.parse(String(init?.body)).path
    return json({ entries: inArea(path.endsWith('/saves')), has_more: false })
  }
  if (target.endsWith('upload_session/start')) return json({ session_id: 's' })
  if (target.endsWith('upload_session/append_v2')) return json({})
  if (target.endsWith('upload_session/finish')) {
    const arg = JSON.parse(headers['Dropbox-API-Arg'])
    const name = arg.commit.path.replace('/GhostBackups/', '')
    cloud.set(name, arg.cursor.offset)
    uploads.push(name)
    return json({ path_lower: name, name: name.split('/').pop(), size: 0 })
  }
  if (target.endsWith('files/delete_v2')) {
    const id = JSON.parse(String(init?.body)).path
    removed.push(id)
    cloud.delete(id)
    return json({})
  }

  // OneDrive
  if (target.includes(':/children'))
    return json({ value: inArea(target.includes('GhostBackups/saves')) })
  if (target.includes(':/createUploadSession')) {
    const name = /GhostBackups\/(.+):\/createUploadSession/.exec(target)![1]
    return json({ uploadUrl: `https://onedrive.test/${name}` })
  }
  if (target.startsWith('https://onedrive.test/')) {
    const name = target.slice('https://onedrive.test/'.length)
    const [, end, total] = /bytes \d+-(\d+)\/(\d+)/.exec(
      headers['Content-Range']
    )!
    if (Number(end) + 1 < Number(total))
      return new Response(null, { status: 202 })
    cloud.set(name, Number(total))
    uploads.push(name)
    return json({ id: name, name: name.split('/').pop(), size: total })
  }
  return new Response('unexpected ' + target, { status: 500 })
}

function payload(extra: Record<string, unknown> = {}) {
  return {
    version: '1',
    exportedAt: new Date().toISOString(),
    settings: { a: 1 },
    externalGames: {
      state: {},
      savesFormat: 'zip',
      saves: [
        {
          backupId: 'snap1',
          files: [{ relativePath: 'Saves/city.cok', bytes: 12 * 1024 * 1024 }]
        }
      ]
    },
    ...extra
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  userData = mkdtempSync(join(tmpdir(), 'ghost-cloud-'))
  process.env.GHOST_TEST_USERDATA = userData
  const save = join(userData, 'external-games', 'backups', 'snap1', 'Saves')
  mkdirSync(save, { recursive: true })
  writeFileSync(join(save, 'city.cok'), Buffer.alloc(12 * 1024 * 1024, 1))
  state = {}
  cloud = new Map([['saves/stale.zip', 10]])
  uploads.length = 0
  removed.length = 0
  jest
    .mocked(configStore.set)
    .mockImplementation((_key: string, value: unknown) => {
      state = value as Record<string, unknown>
    })
  jest.spyOn(global, 'fetch').mockImplementation(fakeCloud as typeof fetch)
})
afterEach(() => {
  jest.restoreAllMocks()
  rmSync(userData, { recursive: true, force: true })
})

it.each(['google', 'dropbox', 'onedrive'])(
  'sends each game save as a whole .zip plus the settings to %s',
  async (name) => {
    useProvider(name)
    const controller = new AbortController()
    expect(await uploadBackupToCloud(payload(), controller.signal)).toEqual({
      success: true
    })
    expect(uploads).toEqual(['saves/snap1.zip', 'ghost-config.zip'])
    // O save de 12 MB vai inteiro, em mais de uma parte (antes o teto era
    // 5 MB por arquivo e 10 MB por jogo).
    expect(cloud.get('saves/snap1.zip')).toBeGreaterThan(12 * 1024 * 1024)
    // Snapshot que não é mais o atual sai da nuvem.
    expect(removed).toContain('saves/stale.zip')
    for (const [, options] of jest.mocked(fetch).mock.calls)
      expect(options?.signal).toBe(controller.signal)
    expect(state).toEqual({
      lastSuccess: expect.any(Number),
      lastUploadFingerprint: expect.stringMatching(new RegExp(`^${name}:`))
    })
  }
)

it('only sends what changed on the next automatic run', async () => {
  useProvider('dropbox')
  await uploadBackupToCloud(payload())
  uploads.length = 0

  // Nada mudou: nenhum envio.
  expect(
    await uploadBackupToCloud(payload(), undefined, { skipIfUnchanged: true })
  ).toEqual({ success: true, skipped: true })
  expect(uploads).toEqual([])

  // Só a configuração mudou: o save do jogo não sobe de novo.
  await uploadBackupToCloud(payload({ settings: { a: 2 } }), undefined, {
    skipIfUnchanged: true
  })
  expect(uploads).toEqual(['ghost-config.zip'])
})

it('marks the backup pending without an error when shutdown interrupts it', async () => {
  useProvider('google')
  const controller = new AbortController()
  controller.abort()
  expect(
    (await uploadBackupToCloud(payload(), controller.signal)).success
  ).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  expect(state).toEqual({ pendingUpload: true })
})

it('records a real failure and keeps the backup pending', async () => {
  useProvider('dropbox')
  jest.mocked(fetch).mockResolvedValue(new Response('quota', { status: 507 }))
  expect((await uploadBackupToCloud(payload())).success).toBe(false)
  expect(state).toEqual({
    lastError: expect.stringContaining('quota'),
    pendingUpload: true
  })
})

it('keeps the cloud settings pointing at saves that already arrived', async () => {
  useProvider('google')
  const controller = new AbortController()
  jest.mocked(fetch).mockImplementation(async (input, init) => {
    // O encerramento chega no meio do envio do save.
    if (String(input).startsWith('https://upload.test/saves/'))
      controller.abort()
    return fakeCloud(input, init)
  })
  expect(
    (await uploadBackupToCloud(payload(), controller.signal)).success
  ).toBe(false)
  expect(uploads).not.toContain('ghost-config.zip')
  expect(removed).toEqual([])
  expect(state).toEqual({ pendingUpload: true })
})
