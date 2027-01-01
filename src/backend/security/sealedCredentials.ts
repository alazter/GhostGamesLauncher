import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  type ScryptOptions
} from 'crypto'

/** Credenciais dentro do backup: só abrem com a senha do backup. */
export interface SealedCredentials {
  version: 1
  salt: string
  iv: string
  tag: string
  data: string
}

// Fixos por versão: um backup adulterado não consegue enfraquecer a derivação
// nem pedir memória sem limite.
const KDF: ScryptOptions = {
  N: 2 ** 17,
  r: 8,
  p: 1,
  maxmem: 256 * 1024 * 1024
}
const CONTEXT = Buffer.from('ghost-backup-credentials-v1')
const MAX_BYTES = 256 * 1024

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, KDF, (error, key) =>
      error ? reject(error) : resolve(key)
    )
  )
}

function decode(value: unknown, bytes?: number): Buffer | undefined {
  if (typeof value !== 'string' || value.length > MAX_BYTES * 2)
    return undefined
  const buffer = Buffer.from(value, 'base64')
  return bytes === undefined || buffer.length === bytes ? buffer : undefined
}

export function isSealedCredentials(
  value: unknown
): value is SealedCredentials {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return Boolean(
    item.version === 1 &&
    decode(item.salt, 16) &&
    decode(item.iv, 12) &&
    decode(item.tag, 16) &&
    decode(item.data)?.length
  )
}

export async function sealCredentials(
  value: unknown,
  password: string
): Promise<SealedCredentials> {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv(
    'aes-256-gcm',
    await deriveKey(password, salt),
    iv
  )
  cipher.setAAD(CONTEXT)
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), 'utf8'),
    cipher.final()
  ])
  return {
    version: 1,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64')
  }
}

/** Lança erro se a senha estiver errada ou o conteúdo tiver sido alterado. */
export async function openCredentials(
  sealed: SealedCredentials,
  password: string
): Promise<unknown> {
  const key = await deriveKey(password, Buffer.from(sealed.salt, 'base64'))
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(sealed.iv, 'base64'),
      { authTagLength: 16 }
    )
    decipher.setAAD(CONTEXT)
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'))
    return JSON.parse(
      Buffer.concat([
        decipher.update(Buffer.from(sealed.data, 'base64')),
        decipher.final()
      ]).toString('utf8')
    )
  } catch {
    throw new Error('Senha incorreta ou backup das contas danificado.')
  }
}
