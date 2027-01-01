import { safeStorage } from 'electron'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'graceful-fs'
import { dirname, join } from 'path'
import { userDataPath } from 'backend/constants/paths'
import { secureStorageReady } from './credentialVault'

type PluginData = Record<string, any>

const PREFIX = 'enc:'
const MAX_TOKEN = 4096
const OWNERS = ['com.ghost.alazterflix', 'com.ghost.cinema']
const dataPath = () =>
  join(userDataPath, 'plugins_data', 'com.ghost.alazterflix.json')

function tokenOf(id: string, data: PluginData | undefined): string {
  const token: unknown = OWNERS.includes(id)
    ? data?.metadata_settings?.tmdbToken
    : undefined
  return typeof token === 'string' ? token : ''
}
function withToken(data: PluginData, token: string | undefined): PluginData {
  const { tmdbToken: _old, ...settings } = data.metadata_settings || {}
  return {
    ...data,
    metadata_settings: token ? { ...settings, tmdbToken: token } : settings
  }
}

/** Dados do plugin como vão para o disco: o token do TMDB sai criptografado. */
export function protectPluginData(id: string, data: PluginData): PluginData {
  const token = tokenOf(id, data)
  if (!token || token.startsWith(PREFIX) || !secureStorageReady()) return data
  return withToken(
    data,
    PREFIX + safeStorage.encryptString(token).toString('base64')
  )
}

/** Dados do plugin como ele os usa. Um token de outro PC não abre e sai. */
export function openPluginData(id: string, data: PluginData): PluginData {
  const token = tokenOf(id, data)
  if (!token.startsWith(PREFIX)) return data
  try {
    return withToken(
      data,
      safeStorage.decryptString(
        Buffer.from(token.slice(PREFIX.length), 'base64')
      )
    )
  } catch {
    return withToken(data, undefined)
  }
}

export function hasPlainTmdbToken(id: string, data: PluginData): boolean {
  const token = tokenOf(id, data)
  return Boolean(token) && !token.startsWith(PREFIX)
}

/** Para o backup: o token só vai no pacote protegido por senha. */
export function withoutTmdbToken(id: string, data: PluginData): PluginData {
  return tokenOf(id, data) ? withToken(data, undefined) : data
}

function readData(): PluginData {
  if (!existsSync(dataPath())) return {}
  return JSON.parse(
    readFileSync(dataPath(), 'utf8').replace(/^\uFEFF/, '')
  ) as PluginData
}

export function savedTmdbToken(): string | undefined {
  try {
    return (
      tokenOf(OWNERS[0], openPluginData(OWNERS[0], readData())) || undefined
    )
  } catch {
    return undefined
  }
}

export function storeTmdbToken(token: string): void {
  if (!secureStorageReady())
    throw new Error('O armazenamento seguro do sistema está indisponível.')
  if (!token.trim() || token.length > MAX_TOKEN || /\s/.test(token.trim()))
    throw new Error('Token do TMDB inválido.')
  const content = protectPluginData(
    OWNERS[0],
    withToken(readData(), token.trim())
  )
  mkdirSync(dirname(dataPath()), { recursive: true })
  writeFileSync(`${dataPath()}.tmp`, JSON.stringify(content, null, 2), 'utf8')
  renameSync(`${dataPath()}.tmp`, dataPath())
}

/**
 * Dados vindos de um backup. O token deste PC é mantido; o de um backup
 * antigo, em texto aberto, é aproveitado e criptografado.
 */
export function restoredPluginData(id: string, data: PluginData): PluginData {
  if (!OWNERS.includes(id)) return data
  const token =
    (id === OWNERS[0] && savedTmdbToken()) ||
    tokenOf(id, openPluginData(id, data))
  return token ? protectPluginData(id, withToken(data, token)) : data
}
