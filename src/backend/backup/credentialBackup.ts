import { createHash } from 'crypto'
import { existsSync, readFileSync, rmSync } from 'graceful-fs'
import { join } from 'path'
import type {
  BackupCredentialsAction,
  BackupCredentialsState
} from 'common/types/plugins'
import { AnkerAccount } from '../plugins/ankerAccount'
import { TorboxClient } from '../plugins/torboxClient'
import { savedAnkerLogin, validAnkerLogin } from '../security/ankerLogin'
import { savedTmdbToken, storeTmdbToken } from '../security/tmdbToken'
import {
  readVault,
  secureFolder,
  secureStorageReady,
  updateVault,
  writePrivateFile
} from '../security/credentialVault'
import {
  isSealedCredentials,
  openCredentials,
  sealCredentials,
  type SealedCredentials
} from '../security/sealedCredentials'

const PENDING = 'pending-backup-credentials.json'
const MIN_PASSWORD = 12

/** Pacote de um backup restaurado que ainda espera a senha. */
function readPending(): SealedCredentials | undefined {
  const path = join(secureFolder(), PENDING)
  if (!existsSync(path)) return undefined
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
    return isSealedCredentials(value) ? value : undefined
  } catch {
    return undefined
  }
}
function dropPending() {
  rmSync(join(secureFolder(), PENDING), { force: true })
}

export function backupCredentialsState(): BackupCredentialsState {
  return {
    available: secureStorageReady(),
    passwordSet: Boolean(readVault().backupPassword),
    locked: Boolean(readPending())
  }
}

/**
 * Contas para o backup, sempre criptografadas. Sem senha definida elas ficam
 * de fora: nunca vão em texto aberto.
 */
export async function collectProtectedCredentials(): Promise<
  SealedCredentials | undefined
> {
  // Ainda não desbloqueado: segue igual, para o próximo envio não apagar da
  // nuvem as contas que o usuário acabou de baixar.
  const pending = readPending()
  if (pending) return pending
  const { backupPassword, sealed } = readVault()
  if (!backupPassword) return undefined
  const torbox = await TorboxClient.savedKey()
  const anker = savedAnkerLogin()
  const tmdb = savedTmdbToken()
  if (!torbox && !tmdb && !anker.length) return undefined
  const content = { torbox, anker, tmdb }
  const hash = createHash('sha256')
    .update(JSON.stringify([content, backupPassword]))
    .digest('hex')
  if (sealed?.hash === hash && isSealedCredentials(sealed.value))
    return sealed.value
  const value = await sealCredentials(content, backupPassword)
  updateVault({ sealed: { hash, value } })
  return value
}

/** Conecta as contas do pacote. Uma conta já conectada neste PC é mantida. */
async function apply(content: unknown) {
  const { torbox, anker, tmdb } = (content || {}) as {
    torbox?: unknown
    tmdb?: unknown
    anker?: unknown
  }
  if (typeof torbox === 'string' && !(await TorboxClient.savedKey()))
    await TorboxClient.store(torbox)
  const login = validAnkerLogin(anker)
  if (login.length && !savedAnkerLogin().length) {
    updateVault({ anker: login })
    await AnkerAccount.restore()
  }
  if (typeof tmdb === 'string' && !savedTmdbToken()) {
    storeTmdbToken(tmdb)
    // O Alazterflix aberto precisa reler o arquivo antes de gravar de novo.
    const { PluginManager } = await import('../plugins/pluginManager')
    PluginManager.getInstance().reloadAllHostStorages()
  }
}

/** Devolve true quando falta a senha para reconectar as contas. */
export async function restoreProtectedCredentials(
  value: unknown
): Promise<boolean> {
  if (!isSealedCredentials(value)) return false
  writePrivateFile(PENDING, JSON.stringify(value))
  const { backupPassword } = readVault()
  if (!backupPassword) return true
  let content: unknown
  try {
    content = await openCredentials(value, backupPassword)
  } catch {
    return true
  }
  await apply(content)
  dropPending()
  return false
}

export async function backupCredentialsAction(action: BackupCredentialsAction) {
  switch (action.type) {
    case 'set-password': {
      if (readPending())
        throw new Error('Desbloqueie ou descarte primeiro as contas do backup.')
      if (
        typeof action.password !== 'string' ||
        action.password.length < MIN_PASSWORD ||
        action.password.length > 256
      )
        throw new Error(
          `Use uma senha com pelo menos ${MIN_PASSWORD} caracteres.`
        )
      updateVault({ backupPassword: action.password, sealed: undefined })
      break
    }
    case 'remove-password':
      updateVault({ backupPassword: undefined, sealed: undefined })
      break
    case 'unlock': {
      const pending = readPending()
      if (!pending) throw new Error('Não há contas aguardando a senha.')
      if (typeof action.password !== 'string' || action.password.length > 256)
        throw new Error('Informe a senha do backup.')
      await apply(await openCredentials(pending, action.password))
      if (!readVault().backupPassword)
        updateVault({ backupPassword: action.password })
      dropPending()
      break
    }
    case 'discard':
      dropPending()
      break
    default:
      throw new Error('Ação inválida.')
  }
}
