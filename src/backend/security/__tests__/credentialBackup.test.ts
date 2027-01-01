import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// Cada "PC" tem a própria pasta e a própria chave do sistema.
const mockPc = { root: '', key: 'A', ready: true }
jest.mock('backend/constants/paths', () => ({
  get userDataPath() {
    return mockPc.root
  },
  directDownloadLearningPreloadPath: ''
}))
jest.mock('backend/images_cache', () => ({}))
const mockReload = jest.fn()
jest.mock('backend/plugins/pluginManager', () => ({
  PluginManager: {
    getInstance: () => ({ reloadAllHostStorages: mockReload })
  }
}))
jest.mock('backend/logger', () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
  logWarning: jest.fn(),
  LogPrefix: {}
}))

type Changed = (e: unknown, c: any, cause: string, removed: boolean) => void
class MockCookies {
  jar = new Map<string, any>()
  listeners: Changed[] = []
  on(_name: string, listener: Changed) {
    this.listeners.push(listener)
  }
  emit(cookie: any, cause: string, removed: boolean) {
    for (const listener of this.listeners) listener({}, cookie, cause, removed)
  }
  async get(filter: { name?: string }) {
    return [...this.jar.values()].filter(
      (c) => !filter.name || c.name === filter.name
    )
  }
  async set(details: any) {
    const cookie = {
      ...details,
      domain: details.domain || new URL(details.url).hostname,
      hostOnly: !details.domain
    }
    this.jar.set(details.name, cookie)
    this.emit(cookie, 'explicit', false)
  }
  async remove(_url: string, name: string) {
    this.jar.delete(name)
  }
  async flushStore() {
    return undefined
  }
}
let mockSession: { cookies: MockCookies; clearStorageData: () => Promise<void> }
const newSession = () => {
  const cookies = new MockCookies()
  return {
    cookies,
    clearStorageData: async () => cookies.jar.clear(),
    setPermissionRequestHandler: () => undefined,
    setPermissionCheckHandler: () => undefined,
    webRequest: { onBeforeRequest: () => undefined }
  }
}
jest.mock('electron', () => ({
  session: { fromPartition: () => mockSession },
  safeStorage: {
    isEncryptionAvailable: () => mockPc.ready,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (text: string) =>
      Buffer.from(mockPc.key + Buffer.from(text).toString('base64')),
    decryptString: (data: Buffer) => {
      const text = data.toString()
      if (text[0] !== mockPc.key) throw new Error('outra máquina')
      return Buffer.from(text.slice(1), 'base64').toString()
    }
  }
}))

import {
  backupCredentialsAction,
  backupCredentialsState,
  collectProtectedCredentials,
  restoreProtectedCredentials
} from 'backend/backup/credentialBackup'
import { AnkerAccount } from 'backend/plugins/ankerAccount'
import { TorboxClient } from 'backend/plugins/torboxClient'
import { captureAnkerLogin, savedAnkerLogin } from '../ankerLogin'
import { openCredentials } from '../sealedCredentials'
import { PluginHost } from 'backend/plugins/pluginHost'
import {
  restoredPluginData,
  savedTmdbToken,
  withoutTmdbToken
} from '../tmdbToken'

const PASSWORD = 'uma senha bem longa'
const REMEMBER = `remember_web_${'a'.repeat(40)}`
const roots: string[] = []
function usePc(key: string) {
  mockPc.root = mkdtempSync(join(tmpdir(), 'ghost-vault-'))
  mockPc.key = key
  mockPc.ready = true
  roots.push(mockPc.root)
  mockSession = newSession()
}
async function login(value = 'login-anker') {
  const expirationDate = Date.now() / 1000 + 86400
  const url = 'https://ankergames.net/'
  await mockSession.cookies.set({ url, name: REMEMBER, value, expirationDate })
  await mockSession.cookies.set({
    url,
    name: 'ankergames_session',
    value: 'sessao',
    expirationDate
  })
  await captureAnkerLogin(mockSession as never)
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

beforeEach(async () => {
  usePc('A')
  await AnkerAccount.restore()
})
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

it('keeps accounts out of the backup until a password exists', async () => {
  await TorboxClient.store('chave-torbox')
  expect(await collectProtectedCredentials()).toBeUndefined()
  await expect(
    backupCredentialsAction({ type: 'set-password', password: 'curta' })
  ).rejects.toThrow('12')
})

it('restores both accounts on a clean PC with the password', async () => {
  await TorboxClient.store('chave-torbox')
  await login()
  await backupCredentialsAction({ type: 'set-password', password: PASSWORD })
  const sealed = await collectProtectedCredentials()
  const text = JSON.stringify(sealed)
  for (const secret of ['chave-torbox', 'login-anker', PASSWORD])
    expect(text).not.toContain(secret)
  // Sem mudança, o pacote é o mesmo e a nuvem não recebe outro envio.
  expect(await collectProtectedCredentials()).toEqual(sealed)

  usePc('B')
  expect(await restoreProtectedCredentials(sealed)).toBe(true)
  // Um backup automático antes da senha não apaga as contas da nuvem.
  expect(await collectProtectedCredentials()).toEqual(sealed)
  await expect(
    backupCredentialsAction({ type: 'unlock', password: 'senha errada!!' })
  ).rejects.toThrow('Senha incorreta')
  expect(backupCredentialsState().locked).toBe(true)

  await backupCredentialsAction({ type: 'unlock', password: PASSWORD })
  expect(await TorboxClient.savedKey()).toBe('chave-torbox')
  expect(AnkerAccount.status()).toBe(true)
  expect(mockSession.cookies.jar.get(REMEMBER).value).toBe('login-anker')
  expect(backupCredentialsState()).toEqual({
    available: true,
    passwordSet: true,
    locked: false
  })
})

it('reconnects without asking when this PC remembers the password', async () => {
  await TorboxClient.store('chave-torbox')
  await backupCredentialsAction({ type: 'set-password', password: PASSWORD })
  const sealed = await collectProtectedCredentials()
  await TorboxClient.disconnect()
  expect(await restoreProtectedCredentials(sealed)).toBe(false)
  expect(await TorboxClient.savedKey()).toBe('chave-torbox')
  // Uma chave mais nova deste PC não é trocada pela do backup.
  await TorboxClient.store('chave-nova')
  await restoreProtectedCredentials(sealed)
  expect(await TorboxClient.savedKey()).toBe('chave-nova')
})

it('survives restarts with the login encrypted and off the browser disk', async () => {
  await login()
  await settle()
  for (const cookie of mockSession.cookies.jar.values())
    expect(cookie.expirationDate).toBeUndefined()
  expect(
    readFileSync(join(mockPc.root, 'secure', 'credentials.vault'), 'utf8')
  ).not.toContain('login-anker')
  mockSession = newSession()
  await AnkerAccount.restore()
  expect(AnkerAccount.status()).toBe(true)
  expect(mockSession.cookies.jar.get(REMEMBER).value).toBe('login-anker')
})

it('forgets the login on disconnect and on site logout', async () => {
  await login()
  await AnkerAccount.disconnect()
  expect(AnkerAccount.status()).toBe(false)
  await login()
  mockSession.cookies.emit(
    mockSession.cookies.jar.get(REMEMBER),
    'expired-overwrite',
    true
  )
  expect(savedAnkerLogin()).toEqual([])
})

it('rejects altered packages and ignores unreadable vaults', async () => {
  await TorboxClient.store('chave-torbox')
  await backupCredentialsAction({ type: 'set-password', password: PASSWORD })
  const sealed = (await collectProtectedCredentials())!
  const data = Buffer.from(sealed.data, 'base64')
  data[0] ^= 1
  await expect(
    openCredentials({ ...sealed, data: data.toString('base64') }, PASSWORD)
  ).rejects.toThrow('danificado')
  expect(await restoreProtectedCredentials({ version: 1 })).toBe(false)
  writeFileSync(join(mockPc.root, 'secure', 'credentials.vault'), 'lixo')
  expect(backupCredentialsState().passwordSet).toBe(false)
  mockPc.ready = false
  await expect(
    backupCredentialsAction({ type: 'set-password', password: PASSWORD })
  ).rejects.toThrow('indisponível')
})

const ALAZTERFLIX = 'com.ghost.alazterflix'
const TOKEN = 'eyJ.token.tmdb'
const pluginFile = () =>
  join(mockPc.root, 'plugins_data', `${ALAZTERFLIX}.json`)
function openPlugin() {
  const host = new PluginHost(
    { id: ALAZTERFLIX, permissions: [] } as never,
    mockPc.root,
    join(mockPc.root, 'plugins_data')
  )
  return host as unknown as {
    loadStorage: () => any
    saveStorage: (data: unknown) => void
  }
}
function plainPluginFile() {
  mkdirSync(join(mockPc.root, 'plugins_data'), { recursive: true })
  const data = {
    metadata_settings: { language: 'pt-BR', tmdbToken: TOKEN },
    filmes: [1]
  }
  writeFileSync(pluginFile(), JSON.stringify(data))
  return data
}

it('encrypts the TMDB token on disk while the plugin keeps using it', () => {
  const data = plainPluginFile()
  const plugin = openPlugin()
  expect(plugin.loadStorage()).toEqual(data)
  const first = readFileSync(pluginFile(), 'utf8')
  expect(first).not.toContain(TOKEN)
  plugin.saveStorage({ ...data, filmes: [1, 2] })
  expect(readFileSync(pluginFile(), 'utf8')).not.toContain(TOKEN)
  expect(openPlugin().loadStorage()).toEqual({ ...data, filmes: [1, 2] })
})

it('moves the TMDB token only inside the password-protected package', async () => {
  const data = plainPluginFile()
  openPlugin().loadStorage()
  await backupCredentialsAction({ type: 'set-password', password: PASSWORD })
  const sealed = await collectProtectedCredentials()
  const payload = withoutTmdbToken(
    ALAZTERFLIX,
    JSON.parse(readFileSync(pluginFile(), 'utf8'))
  )
  expect(payload).toEqual({ ...data, metadata_settings: { language: 'pt-BR' } })
  expect(JSON.stringify(sealed)).not.toContain(TOKEN)
  // Restaurar neste PC não perde o token que já está aqui.
  expect(
    restoredPluginData(ALAZTERFLIX, payload).metadata_settings.tmdbToken
  ).toMatch(/^enc:/)

  usePc('B')
  mkdirSync(join(mockPc.root, 'plugins_data'))
  writeFileSync(
    pluginFile(),
    JSON.stringify(restoredPluginData(ALAZTERFLIX, payload))
  )
  expect(await restoreProtectedCredentials(sealed)).toBe(true)
  expect(savedTmdbToken()).toBeUndefined()
  await backupCredentialsAction({ type: 'unlock', password: PASSWORD })
  expect(mockReload).toHaveBeenCalled()
  expect(openPlugin().loadStorage()).toEqual(data)
  expect(readFileSync(pluginFile(), 'utf8')).not.toContain(TOKEN)
})

it('encrypts the token of an old backup that carried it in plain text', () => {
  const restored = restoredPluginData(ALAZTERFLIX, {
    metadata_settings: { tmdbToken: TOKEN }
  })
  expect(JSON.stringify(restored)).not.toContain(TOKEN)
})
