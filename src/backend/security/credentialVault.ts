import { safeStorage } from 'electron'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'graceful-fs'
import { join } from 'path'
import { userDataPath } from 'backend/constants/paths'
import type { SealedCredentials } from './sealedCredentials'

export interface AnkerLoginCookie {
  name: string
  value: string
  host: string
  hostOnly: boolean
  /** Segundos desde 1970, como no Electron. */
  expires: number
}

interface VaultData {
  /** Senha do backup, lembrada só neste PC. Nunca entra no backup. */
  backupPassword?: string
  anker?: AnkerLoginCookie[]
  /** Último pacote gerado, para não reenviar à nuvem quando nada mudou. */
  sealed?: { hash: string; value: SealedCredentials }
}

export const secureFolder = () => join(userDataPath, 'secure')
const vaultPath = () => join(secureFolder(), 'credentials.vault')

/** No Linux, "basic_text" é só texto embaralhado: não serve como proteção. */
export function secureStorageReady(): boolean {
  try {
    return (
      safeStorage.isEncryptionAvailable() &&
      !(
        process.platform === 'linux' &&
        safeStorage.getSelectedStorageBackend() === 'basic_text'
      )
    )
  } catch {
    return false
  }
}

export function writePrivateFile(name: string, content: Buffer | string) {
  mkdirSync(secureFolder(), { recursive: true, mode: 0o700 })
  const target = join(secureFolder(), name)
  writeFileSync(`${target}.tmp`, content, { mode: 0o600 })
  renameSync(`${target}.tmp`, target)
}

/**
 * Cofre local, criptografado pelo sistema (DPAPI no Windows). Um cofre de
 * outro PC ou usuário não abre: é tratado como vazio.
 */
export function readVault(): VaultData {
  if (!secureStorageReady() || !existsSync(vaultPath())) return {}
  try {
    const data: unknown = JSON.parse(
      safeStorage.decryptString(readFileSync(vaultPath()))
    )
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

export function updateVault(change: Partial<VaultData>): void {
  if (!secureStorageReady())
    throw new Error('O armazenamento seguro do sistema está indisponível.')
  writePrivateFile(
    'credentials.vault',
    safeStorage.encryptString(JSON.stringify({ ...readVault(), ...change }))
  )
}
