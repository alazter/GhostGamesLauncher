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

beforeEach(() => {
  jest.clearAllMocks()
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(
      new Response(JSON.stringify({ files: [], id: 'new-backup' }))
    )
})
afterEach(() => jest.restoreAllMocks())
function provider(name: string) {
  jest
    .mocked(configStore.get)
    .mockImplementation((key: string) =>
      key === 'cloud_provider'
        ? name
        : key === 'cloud_tokens_secure'
          ? 'fixture'
          : undefined
    )
}

/** Respostas falsas dos três serviços, com um backup antigo em cada um. */
function cloudFetch(input: string | URL | Request, init?: RequestInit) {
  const target = String(input)
  const method = init?.method || 'GET'
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { headers })
  if (target.includes('uploadType=resumable'))
    return json({}, { location: 'https://upload.test/session' })
  if (target === 'https://upload.test/session') return json({ id: 'new' })
  if (target.includes('drive/v3/files?q='))
    return json({ files: [{ id: 'old', name: '01-01-2026.GhostBackup' }] })
  if (target.includes('files/list_folder'))
    return json({
      entries: [
        { '.tag': 'file', name: '01-01-2026.GhostBackup', path_lower: '/old' },
        { '.tag': 'file', name: 'notes.txt', path_lower: '/notes.txt' }
      ]
    })
  if (target.includes('GhostBackups:/children'))
    return json({
      value: [
        { id: 'old', name: '01-01-2026.GhostBackup', file: {} },
        { id: 'new', name: 'today.GhostBackup', file: {} }
      ]
    })
  if (method === 'DELETE') return new Response(null, { status: 204 })
  return json({ id: 'new' })
}

function calls() {
  return jest
    .mocked(fetch)
    .mock.calls.map(([target, init]) => `${init?.method || 'GET'} ${target}`)
}

it.each(['google', 'dropbox', 'onedrive'])(
  'passes the shutdown signal through the %s upload and keeps only the new backup',
  async (name) => {
    provider(name)
    jest.mocked(fetch).mockImplementation(async (i, o) => cloudFetch(i, o))
    const controller = new AbortController()
    expect(
      await uploadBackupToCloud({ fixture: true }, controller.signal)
    ).toEqual({ success: true })
    for (const [, options] of jest.mocked(fetch).mock.calls)
      expect(options?.signal).toBe(controller.signal)
    const deletes = calls().filter(
      (c) => c.startsWith('DELETE') || c.includes('delete_v2')
    )
    expect(deletes).toHaveLength(1)
    expect(deletes[0]).not.toContain('new')
  }
)

it('uploads large Google Drive backups through a resumable session', async () => {
  provider('google')
  jest.mocked(fetch).mockImplementation(async (i, o) => cloudFetch(i, o))
  expect((await uploadBackupToCloud({ big: 'x' })).success).toBe(true)
  expect(calls().some((c) => c.includes('multipart'))).toBe(false)
  expect(calls()).toContain('PUT https://upload.test/session')
})

it('skips an automatic upload when nothing changed since the last one', async () => {
  let state: Record<string, unknown> = {}
  jest
    .mocked(configStore.get)
    .mockImplementation((key: string) =>
      key === 'cloud_provider'
        ? 'dropbox'
        : key === 'cloud_tokens_secure'
          ? 'fixture'
          : key === 'backup'
            ? state
            : undefined
    )
  jest
    .mocked(configStore.set)
    .mockImplementation((_key: string, value: unknown) => {
      state = value as Record<string, unknown>
    })
  jest.mocked(fetch).mockImplementation(async (i, o) => cloudFetch(i, o))
  const payload = (exportedAt: string) => ({ version: '1', exportedAt, a: 1 })

  await uploadBackupToCloud(payload('2026-01-01T00:00:00.000Z'))
  const uploads = () => calls().filter((c) => c.includes('files/upload')).length
  expect(uploads()).toBe(1)

  // Só o horário mudou: o envio automático não manda de novo.
  expect(
    await uploadBackupToCloud(payload('2026-01-02T00:00:00.000Z'), undefined, {
      skipIfUnchanged: true
    })
  ).toEqual({ success: true, skipped: true })
  expect(uploads()).toBe(1)

  // O botão manual sempre envia.
  await uploadBackupToCloud(payload('2026-01-03T00:00:00.000Z'))
  expect(uploads()).toBe(2)

  // Conteúdo diferente: o automático envia.
  await uploadBackupToCloud(
    { ...payload('2026-01-04T00:00:00.000Z'), a: 2 },
    undefined,
    { skipIfUnchanged: true }
  )
  expect(uploads()).toBe(3)
})

it('does not start an upload after the shutdown deadline', async () => {
  provider('google')
  const controller = new AbortController()
  controller.abort()
  expect((await uploadBackupToCloud({}, controller.signal)).success).toBe(false)
  expect(fetch).not.toHaveBeenCalled()
  // Interrompido pelo encerramento: pendente, sem virar erro no ícone.
  expect(configStore.set).toHaveBeenCalledWith('backup', {
    pendingUpload: true
  })
})

it('records a real failure and keeps the backup pending', async () => {
  provider('dropbox')
  jest.mocked(fetch).mockResolvedValue(new Response('quota', { status: 507 }))
  expect((await uploadBackupToCloud({})).success).toBe(false)
  expect(configStore.set).toHaveBeenCalledWith('backup', {
    lastError: expect.stringContaining('quota'),
    pendingUpload: true
  })
})

it('clears error and pending state in one write after success', async () => {
  provider('dropbox')
  jest
    .mocked(configStore.get)
    .mockImplementation((key: string) =>
      key === 'cloud_provider'
        ? 'dropbox'
        : key === 'cloud_tokens_secure'
          ? 'fixture'
          : key === 'backup'
            ? { lastModified: 5, lastError: 'x', pendingUpload: true }
            : undefined
    )
  expect((await uploadBackupToCloud({})).success).toBe(true)
  expect(configStore.set).toHaveBeenCalledTimes(1)
  expect(configStore.set).toHaveBeenCalledWith('backup', {
    lastModified: 5,
    lastSuccess: expect.any(Number),
    lastUploadFingerprint: expect.stringMatching(/^dropbox:/)
  })
  expect(configStore.delete).not.toHaveBeenCalled()
})

it('does not upload or delete previous backups after cancellation during listing', async () => {
  provider('google')
  const controller = new AbortController()
  jest.mocked(fetch).mockImplementation(async () => {
    controller.abort()
    throw new Error('aborted')
  })
  expect((await uploadBackupToCloud({}, controller.signal)).success).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(configStore.set).not.toHaveBeenCalledWith(
    'backup',
    expect.objectContaining({ lastSuccess: expect.any(Number) })
  )
})

it('does not mark a late upload response as a successful shutdown backup', async () => {
  provider('dropbox')
  const controller = new AbortController()
  jest.mocked(fetch).mockImplementation(async () => {
    controller.abort()
    return new Response(null, { status: 200 })
  })
  expect((await uploadBackupToCloud({}, controller.signal)).success).toBe(false)
  expect(configStore.set).not.toHaveBeenCalledWith(
    'backup',
    expect.objectContaining({ lastSuccess: expect.any(Number) })
  )
})
