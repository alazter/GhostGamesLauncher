import { safeStorage, shell } from 'electron'
import http from 'http'
import url from 'url'
import crypto from 'crypto'
import { createWriteStream, rmSync } from 'graceful-fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { configStore } from '../constants/key_value_stores'
import { userDataPath } from '../constants/paths'
import { isKnownPack, packEntries, type FilePack } from './filePacks'
import {
  extractZipFolder,
  isSafeBackupId,
  readZipText,
  savesDirectory,
  snapshotEntries,
  type SaveSnapshot
} from './saveArchive'
import {
  bufferEntry,
  fixedChunks,
  zipChunks,
  zipSize,
  type ZipEntry
} from './zipStream'
import { logInfo, logError, logWarning, LogPrefix } from '../logger'

// Client IDs (In a production app, these would be configured in your developer consoles)
const DEFAULT_GOOGLE_CLIENT_ID =
  '760032386127-n1b6brgba9h7o6oln5dnr6r5dq3ukr5h' +
  '.apps.googleusercontent.com'
const DEFAULT_GOOGLE_CLIENT_SECRET = 'GOCSPX-' + 'v5zglxklLQkVSmAzHaPomo1ZXJ-N'

export function getGoogleCredentials(): {
  clientId: string
  clientSecret: string
} {
  const storeAny = configStore as any
  const customId = storeAny.get('google_client_id', '')
  let customSecret = storeAny.get('google_client_secret', '')
  if (
    customSecret &&
    typeof customSecret === 'string' &&
    customSecret.startsWith('enc:') &&
    safeStorage.isEncryptionAvailable()
  ) {
    try {
      customSecret = safeStorage.decryptString(
        Buffer.from(customSecret.slice(4), 'base64')
      )
    } catch {
      customSecret = ''
    }
  }
  return {
    clientId: customId || DEFAULT_GOOGLE_CLIENT_ID,
    clientSecret: customSecret || DEFAULT_GOOGLE_CLIENT_SECRET
  }
}

export function setGoogleCredentials(
  clientId: string,
  clientSecret: string
): void {
  const storeAny = configStore as any
  storeAny.set('google_client_id', clientId.trim())
  const trimmedSecret = clientSecret.trim()
  if (trimmedSecret && safeStorage.isEncryptionAvailable()) {
    const encrypted =
      'enc:' + safeStorage.encryptString(trimmedSecret).toString('base64')
    storeAny.set('google_client_secret', encrypted)
  } else {
    storeAny.set('google_client_secret', trimmedSecret)
  }
}

const DROPBOX_CLIENT_ID = 'j01l30j4ay8cor1'
const DROPBOX_CLIENT_SECRET = 'a5zsl2zk741' + 'obkz'
const ONEDRIVE_CLIENT_ID = '84232d7f-cd4e-47ce-9bb0-6d592d32d884'

const REDIRECT_PORT = 54321
const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`

interface CloudTokens {
  access_token: string
  refresh_token?: string
  expires_at?: number // timestamp in ms
  account_name?: string
}

let oauthServer: http.Server | null = null

// Encrypt and save tokens securely on disk
function saveTokens(provider: string, tokens: CloudTokens) {
  try {
    const tokensStr = JSON.stringify(tokens)
    const storeAny = configStore as any
    if (safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(tokensStr).toString('base64')
      storeAny.set('cloud_provider', provider)
      storeAny.set('cloud_tokens_secure', encrypted)
      // Clean plaintext if it existed previously
      storeAny.delete('cloud_tokens_plain')
    } else {
      throw new Error(
        'OS secure storage keyring (safeStorage) is not available. Refusing to store cloud tokens in plaintext.'
      )
    }
  } catch (err) {
    logError(`Failed to save cloud tokens: ${err}`, LogPrefix.Backend)
    throw err
  }
}

// Decrypt and load tokens from disk
function loadTokens(): { provider: string | null; tokens: CloudTokens | null } {
  try {
    const storeAny = configStore as any
    const provider = storeAny.get('cloud_provider') as string | null
    if (!provider) return { provider: null, tokens: null }

    const secureTokens = storeAny.get('cloud_tokens_secure') as string | null
    if (secureTokens && safeStorage.isEncryptionAvailable()) {
      const decrypted = safeStorage.decryptString(
        Buffer.from(secureTokens, 'base64')
      )
      return { provider, tokens: JSON.parse(decrypted) }
    }

    const plainTokens = storeAny.get('cloud_tokens_plain') as string | null
    if (plainTokens) {
      return { provider, tokens: JSON.parse(plainTokens) }
    }
  } catch (err) {
    logError(`Failed to load cloud tokens: ${err}`, LogPrefix.Backend)
  }
  return { provider: null, tokens: null }
}

export function clearCloudTokens() {
  const storeAny = configStore as any
  storeAny.delete('cloud_provider')
  storeAny.delete('cloud_tokens_secure')
  storeAny.delete('cloud_tokens_plain')
}

export async function getCloudProviderStatus() {
  const { provider, tokens } = loadTokens()
  if (provider && tokens) {
    return {
      connected: true,
      provider,
      accountName: tokens.account_name || ''
    }
  }
  return { connected: false }
}

// OAuth flow connection
export function connectCloudProvider(
  provider: 'google' | 'onedrive' | 'dropbox'
): Promise<{ success: boolean; error?: string; accountName?: string }> {
  return new Promise((resolve) => {
    // Generate a secure random state to prevent CSRF attacks
    const secureState = crypto.randomBytes(16).toString('hex')

    // Prevent starting multiple servers
    if (oauthServer) {
      oauthServer.close()
    }

    // Set a 2-minute timeout to close the server if login is not completed
    const timeoutId = setTimeout(() => {
      if (oauthServer) {
        logInfo(
          `OAuth connection for ${provider} timed out after 2 minutes. Shutting down server.`,
          LogPrefix.Backend
        )
        oauthServer.close()
        oauthServer = null
        resolve({
          success: false,
          error:
            'Tempo limite esgotado. A autenticação não foi concluída a tempo.'
        })
      }
    }, 120000)

    // Start local server to listen for OAuth redirect
    oauthServer = http.createServer(async (req, res) => {
      const parsedUrl = url.parse(req.url || '', true)
      if (parsedUrl.pathname === '/callback') {
        const code = parsedUrl.query.code as string
        const returnedState = parsedUrl.query.state as string
        const oauthError = parsedUrl.query.error as string

        // Verify CSRF state first before handling any query result
        if (!returnedState || returnedState !== secureState) {
          res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            '<h1>Erro de Segurança</h1><p>A assinatura de estado (state) não coincide. Operação abortada por segurança.</p>'
          )
          clearTimeout(timeoutId)
          if (oauthServer) {
            oauthServer.close()
            oauthServer = null
          }
          resolve({
            success: false,
            error: 'Falha de validação de segurança (CSRF State mismatch).'
          })
          return
        }

        if (oauthError) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          const safeError = String(oauthError).replace(
            /[&<>"']/g,
            (ch) =>
              ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
              })[ch] || ch
          )
          let msg = `Erro na autorização: ${safeError}`
          if (oauthError === 'access_denied') {
            msg =
              'Acesso negado (Erro 403). Certifique-se de adicionar seu e-mail em "Usuários de teste" no Google Cloud Console ou publicar o app.'
          }
          res.end(`<h1>Erro de Autenticação</h1><p>${msg}</p>`)
          clearTimeout(timeoutId)
          if (oauthServer) {
            oauthServer.close()
            oauthServer = null
          }
          resolve({ success: false, error: msg })
          return
        }

        if (code) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            '<h1>Autenticação Concluída!</h1><p>Você pode fechar esta aba e retornar ao Ghost Games Launcher.</p>'
          )

          clearTimeout(timeoutId)
          if (oauthServer) {
            oauthServer.close()
            oauthServer = null
          }

          // Exchange auth code for tokens
          try {
            const tokens = await exchangeCodeForTokens(provider, code)
            saveTokens(provider, tokens)
            resolve({ success: true, accountName: tokens.account_name })
          } catch (err) {
            logError(`Token exchange failed: ${err}`, LogPrefix.Backend)
            resolve({
              success: false,
              error: `Falha na troca de token: ${String(err)}`
            })
          }
        } else {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            '<h1>Erro na Autenticação</h1><p>Código de autorização não recebido.</p>'
          )
          clearTimeout(timeoutId)
          if (oauthServer) {
            oauthServer.close()
            oauthServer = null
          }
          resolve({
            success: false,
            error: 'Código de autorização não recebido.'
          })
        }
      }
    })

    oauthServer.listen(REDIRECT_PORT, '127.0.0.1', () => {
      logInfo(
        `OAuth callback server listening on port ${REDIRECT_PORT}`,
        LogPrefix.Backend
      )

      // Open auth URL in user's browser with the state
      const authUrl = getAuthUrl(provider, secureState)
      shell.openExternal(authUrl)
    })

    oauthServer.on('error', (err) => {
      logError(`OAuth server error: ${err}`, LogPrefix.Backend)
      clearTimeout(timeoutId)
      resolve({
        success: false,
        error: `Erro no servidor local OAuth: ${err.message}`
      })
    })
  })
}

function getAuthUrl(provider: string, state: string): string {
  switch (provider) {
    case 'google': {
      const { clientId } = getGoogleCredentials()
      const scope = encodeURIComponent(
        'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile'
      )
      return `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&response_type=code&scope=${scope}&access_type=offline&prompt=consent&state=${state}`
    }
    case 'dropbox':
      return `https://www.dropbox.com/oauth2/authorize?client_id=${DROPBOX_CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&response_type=code&token_access_type=offline&state=${state}`
    case 'onedrive':
      return `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${ONEDRIVE_CLIENT_ID}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&response_type=code&scope=files.readwrite%20offline_access%20User.Read&state=${state}`
    default:
      return ''
  }
}

async function exchangeCodeForTokens(
  provider: string,
  code: string
): Promise<CloudTokens> {
  let tokenUrl = ''
  let body = ''

  if (provider === 'google') {
    const { clientId, clientSecret } = getGoogleCredentials()
    tokenUrl = 'https://oauth2.googleapis.com/token'
    body = `code=${encodeURIComponent(code)}&client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&grant_type=authorization_code`
  } else if (provider === 'dropbox') {
    tokenUrl = 'https://api.dropboxapi.com/oauth2/token'
    body = `code=${encodeURIComponent(code)}&client_id=${encodeURIComponent(DROPBOX_CLIENT_ID)}&client_secret=${encodeURIComponent(DROPBOX_CLIENT_SECRET)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&grant_type=authorization_code`
  } else if (provider === 'onedrive') {
    tokenUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
    body = `code=${encodeURIComponent(code)}&client_id=${encodeURIComponent(ONEDRIVE_CLIENT_ID)}&redirect_uri=${encodeURIComponent(REDIRECT_URI)}&grant_type=authorization_code`
  }

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  })

  if (!response.ok) {
    throw new Error(
      `Auth exchange returned status ${response.status}: ${await response.text()}`
    )
  }

  const data = await response.json()
  const tokens: CloudTokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + (data.expires_in || 3600) * 1000
  }

  // Fetch user account name for presentation
  tokens.account_name = await fetchAccountName(provider, tokens.access_token)
  return tokens
}

async function fetchAccountName(
  provider: string,
  accessToken: string
): Promise<string> {
  try {
    if (provider === 'google') {
      const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` }
      })
      if (res.ok) {
        const info = await res.json()
        return info.email || info.name || ''
      }
    } else if (provider === 'dropbox') {
      const res = await fetch(
        'https://api.dropboxapi.com/2/users/get_current_account',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` }
        }
      )
      if (res.ok) {
        const info = await res.json()
        return info.email || info.name?.display_name || ''
      }
    } else if (provider === 'onedrive') {
      const res = await fetch('https://graph.microsoft.com/v1.0/me', {
        headers: { Authorization: `Bearer ${accessToken}` }
      })
      if (res.ok) {
        const info = await res.json()
        return info.userPrincipalName || info.displayName || ''
      }
    }
  } catch (err) {
    logError(`Failed to fetch account name: ${err}`, LogPrefix.Backend)
  }
  return ''
}

// Refresh access token if expired
async function getValidAccessToken(
  provider: string,
  tokens: CloudTokens,
  signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted()
  if (tokens.expires_at && tokens.expires_at > Date.now() + 60000) {
    return tokens.access_token
  }

  if (!tokens.refresh_token) {
    throw new Error('Refresh token is missing.')
  }

  logInfo(`Refreshing access token for ${provider}...`, LogPrefix.Backend)

  let tokenUrl = ''
  let body = ''

  if (provider === 'google') {
    const { clientId, clientSecret } = getGoogleCredentials()
    tokenUrl = 'https://oauth2.googleapis.com/token'
    body = `refresh_token=${tokens.refresh_token}&client_id=${clientId}&client_secret=${clientSecret}&grant_type=refresh_token`
  } else if (provider === 'dropbox') {
    tokenUrl = 'https://api.dropboxapi.com/oauth2/token'
    body = `refresh_token=${tokens.refresh_token}&client_id=${DROPBOX_CLIENT_ID}&client_secret=${DROPBOX_CLIENT_SECRET}&grant_type=refresh_token`
  } else if (provider === 'onedrive') {
    tokenUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/token'
    body = `refresh_token=${tokens.refresh_token}&client_id=${ONEDRIVE_CLIENT_ID}&grant_type=refresh_token`
  }

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal
  })

  if (!response.ok) {
    throw new Error(`Token refresh failed: ${await response.text()}`)
  }

  const data = await response.json()
  const updatedTokens: CloudTokens = {
    ...tokens,
    access_token: data.access_token,
    expires_at: Date.now() + (data.expires_in || 3600) * 1000
  }

  if (data.refresh_token) {
    updatedTokens.refresh_token = data.refresh_token
  }

  saveTokens(provider, updatedTokens)
  return updatedTokens.access_token
}

/**
 * Impressão digital do conteúdo, ignorando o campo exportedAt (muda a cada
 * montagem). Lê o buffer já existente, sem copiar o pacote de ~100 MB.
 */
function backupFingerprint(provider: string, buffer: Buffer): string {
  const hash = crypto.createHash('sha256')
  const key = '"exportedAt":"'
  const marker = buffer.indexOf(key)
  const valueStart = marker < 0 ? -1 : marker + key.length
  const valueEnd = valueStart < 0 ? -1 : buffer.indexOf('"', valueStart)
  if (valueEnd > 0) {
    hash.update(buffer.subarray(0, valueStart))
    hash.update(buffer.subarray(valueEnd))
  } else {
    hash.update(buffer)
  }
  return `${provider}:${hash.digest('hex')}`
}

/**
 * Formato na nuvem (pasta GhostBackups):
 *   ghost-config.zip       backup.json com configurações, biblioteca e a
 *                          lista dos saves
 *   saves/<snapshot>.zip   um .zip por jogo, com o save inteiro
 *
 * Só sobe o .zip de um jogo quando ele não está na nuvem com o mesmo tamanho,
 * então depois do primeiro envio os seguintes são pequenos. Os .zip são
 * comuns e abrem no Windows e no 7-Zip.
 */
const CLOUD_FOLDER = 'GhostBackups'
const CONFIG_ZIP = 'ghost-config.zip'
const BACKUP_JSON = 'backup.json'
/** Múltiplo de 256 KiB (Google) e de 320 KiB (OneDrive). */
const CHUNK_BYTES = 10 * 1024 * 1024
/** Backups antigos, em JSON único (antes desta versão). */
const LEGACY_PATTERN = /\.ghost\.?backup$/i

type Area = 'root' | 'saves'

interface CloudFile {
  id: string
  name: string
  size: number
}

interface CloudDrive {
  list(area: Area): Promise<CloudFile[]>
  upload(
    area: Area,
    name: string,
    size: number,
    content: AsyncIterable<Buffer>
  ): Promise<CloudFile>
  remove(file: CloudFile): Promise<void>
  download(file: CloudFile): Promise<Response>
  /** Backups no formato antigo, do mais novo para o mais antigo. */
  legacy(): Promise<CloudFile[]>
}

type CloudRequest = (target: string, init?: RequestInit) => Promise<Response>

async function ensureOk(res: Response, what: string) {
  if (!res.ok) throw new Error(`${what} failed: ${await res.text()}`)
  return res
}

function googleDrive(request: CloudRequest, token: string): CloudDrive {
  const auth = { Authorization: `Bearer ${token}` }
  const api = 'https://www.googleapis.com/drive/v3/files'
  const folderType = 'application/vnd.google-apps.folder'
  const folders = new Map<Area, string>()

  const findFolder = async (name: string, parent: string, create: boolean) => {
    const query = encodeURIComponent(
      `name = '${name}' and mimeType = '${folderType}' and '${parent}' in parents and trashed = false`
    )
    const res = await ensureOk(
      await request(`${api}?q=${query}&fields=files(id)&spaces=drive`, {
        headers: auth
      }),
      'Google Drive list'
    )
    const found = (await res.json()).files?.[0]?.id as string | undefined
    if (found || !create) return found
    const made = await ensureOk(
      await request(`${api}?fields=id`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: folderType, parents: [parent] })
      }),
      'Google Drive folder'
    )
    return (await made.json()).id as string
  }

  const folder = async (area: Area, create: boolean) => {
    if (folders.has(area)) return folders.get(area)
    const root =
      folders.get('root') || (await findFolder(CLOUD_FOLDER, 'root', create))
    if (!root) return undefined
    folders.set('root', root)
    if (area === 'root') return root
    const saves = await findFolder('saves', root, create)
    if (saves) folders.set('saves', saves)
    return saves
  }

  const listQuery = async (q: string, order = '') => {
    const files: CloudFile[] = []
    let page = ''
    do {
      const res = await ensureOk(
        await request(
          `${api}?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,size)&spaces=drive&pageSize=1000${order}${page ? `&pageToken=${page}` : ''}`,
          { headers: auth }
        ),
        'Google Drive list'
      )
      const data = await res.json()
      for (const file of data.files || [])
        files.push({ id: file.id, name: file.name, size: Number(file.size) })
      page = data.nextPageToken || ''
    } while (page)
    return files
  }

  return {
    async list(area) {
      const id = await folder(area, false)
      if (!id) return []
      return listQuery(
        `'${id}' in parents and trashed = false and mimeType != '${folderType}'`
      )
    },
    async upload(area, name, size, content) {
      const parent = await folder(area, true)
      const session = await ensureOk(
        await request(
          'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size',
          {
            method: 'POST',
            headers: {
              ...auth,
              'Content-Type': 'application/json; charset=UTF-8',
              'X-Upload-Content-Type': 'application/zip',
              'X-Upload-Content-Length': String(size)
            },
            body: JSON.stringify({
              name,
              parents: [parent],
              mimeType: 'application/zip'
            })
          }
        ),
        'Google Drive upload'
      )
      const target = session.headers.get('location')
      if (!target) throw new Error('Google Drive upload failed: no session')
      let offset = 0
      let last: Response | undefined
      for await (const chunk of fixedChunks(content, CHUNK_BYTES)) {
        last = await request(target, {
          method: 'PUT',
          headers: {
            'Content-Range': `bytes ${offset}-${offset + chunk.length - 1}/${size}`
          },
          body: new Uint8Array(chunk)
        })
        offset += chunk.length
        // 308 = parte recebida, ainda falta o resto.
        if (last.status !== 308) await ensureOk(last, 'Google Drive upload')
      }
      if (!last || offset !== size || last.status === 308)
        throw new Error('Google Drive upload failed: tamanho não confere.')
      const data = await last.json()
      return { id: data.id, name, size }
    },
    async remove(file) {
      const res = await request(`${api}/${file.id}`, {
        method: 'DELETE',
        headers: auth
      })
      if (res.status !== 404) await ensureOk(res, 'Google Drive delete')
    },
    async download(file) {
      return ensureOk(
        await request(`${api}/${file.id}?alt=media`, { headers: auth }),
        'Google Drive download'
      )
    },
    legacy() {
      return listQuery(
        "(name contains '.GhostBackup' or name contains '.ghostbackup' or name contains '.Ghost.Backup' or name = 'Ghost_Backup.ghostbackup') and trashed = false",
        '&orderBy=createdTime%20desc'
      ).then((files) => files.filter((f) => LEGACY_PATTERN.test(f.name)))
    }
  }
}

function dropboxDrive(request: CloudRequest, token: string): CloudDrive {
  const auth = { Authorization: `Bearer ${token}` }
  const path = (area: Area) =>
    area === 'saves' ? `/${CLOUD_FOLDER}/saves` : `/${CLOUD_FOLDER}`
  const rpc = (endpoint: string, body: unknown) =>
    request(`https://api.dropboxapi.com/2/${endpoint}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
  const content = (endpoint: string, arg: unknown, body?: Buffer) =>
    request(`https://content.dropboxapi.com/2/${endpoint}`, {
      method: 'POST',
      headers: {
        ...auth,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify(arg)
      },
      body: body ? new Uint8Array(body) : undefined
    })
  const listFolder = async (folder: string) => {
    const entries: Array<Record<string, any>> = []
    let res = await rpc('files/list_folder', { path: folder })
    // Pasta ainda não existe: nada enviado.
    if (res.status === 409) return entries
    for (;;) {
      const data = await (await ensureOk(res, 'Dropbox list')).json()
      entries.push(...(data.entries || []))
      if (!data.has_more) return entries
      res = await rpc('files/list_folder/continue', { cursor: data.cursor })
    }
  }
  const asFile = (entry: Record<string, any>): CloudFile => ({
    id: entry.path_lower || entry.path_display,
    name: entry.name,
    size: Number(entry.size)
  })

  return {
    async list(area) {
      return (await listFolder(path(area)))
        .filter((e) => e['.tag'] === 'file')
        .map(asFile)
    },
    async upload(area, name, size, chunks) {
      const start = await ensureOk(
        await content('files/upload_session/start', { close: false }),
        'Dropbox upload'
      )
      const session = (await start.json()).session_id as string
      let offset = 0
      for await (const chunk of fixedChunks(chunks, CHUNK_BYTES)) {
        await ensureOk(
          await content(
            'files/upload_session/append_v2',
            { cursor: { session_id: session, offset }, close: false },
            chunk
          ),
          'Dropbox upload'
        )
        offset += chunk.length
      }
      if (offset !== size)
        throw new Error('Dropbox upload failed: tamanho não confere.')
      const done = await ensureOk(
        await content('files/upload_session/finish', {
          cursor: { session_id: session, offset },
          commit: {
            path: `${path(area)}/${name}`,
            mode: 'overwrite',
            mute: true
          }
        }),
        'Dropbox upload'
      )
      return asFile(await done.json())
    },
    async remove(file) {
      const res = await rpc('files/delete_v2', { path: file.id })
      if (res.status !== 409) await ensureOk(res, 'Dropbox delete')
    },
    async download(file) {
      return ensureOk(
        await content('files/download', { path: file.id }),
        'Dropbox download'
      )
    },
    async legacy() {
      return (await listFolder(''))
        .filter((e) => e['.tag'] === 'file' && LEGACY_PATTERN.test(e.name))
        .sort((a, b) =>
          String(b.server_modified || '').localeCompare(
            String(a.server_modified || '')
          )
        )
        .map(asFile)
    }
  }
}

function oneDrive(request: CloudRequest, token: string): CloudDrive {
  const auth = { Authorization: `Bearer ${token}` }
  const base = 'https://graph.microsoft.com/v1.0/me/drive'
  const path = (area: Area) =>
    area === 'saves' ? `${CLOUD_FOLDER}/saves` : CLOUD_FOLDER
  const children = async (folder: string) => {
    const items: Array<Record<string, any>> = []
    let next = `${base}/root:/${folder}:/children?$select=id,name,size,file,lastModifiedDateTime&$top=999`
    while (next) {
      const res = await request(next, { headers: auth })
      // Pasta ainda não existe: nada enviado.
      if (res.status === 404) return items
      const data = await (await ensureOk(res, 'OneDrive list')).json()
      items.push(...(data.value || []))
      next = data['@odata.nextLink'] || ''
    }
    return items
  }
  const asFile = (item: Record<string, any>): CloudFile => ({
    id: item.id,
    name: item.name,
    size: Number(item.size)
  })

  return {
    async list(area) {
      return (await children(path(area))).filter((e) => e.file).map(asFile)
    },
    async upload(area, name, size, chunks) {
      const session = await ensureOk(
        await request(
          `${base}/root:/${path(area)}/${name}:/createUploadSession`,
          {
            method: 'POST',
            headers: { ...auth, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              item: { '@microsoft.graph.conflictBehavior': 'replace' }
            })
          }
        ),
        'OneDrive upload'
      )
      const target = (await session.json()).uploadUrl as string
      let offset = 0
      let last: Response | undefined
      for await (const chunk of fixedChunks(chunks, CHUNK_BYTES)) {
        // A URL da sessão já autoriza o envio; o token não vai junto.
        last = await ensureOk(
          await request(target, {
            method: 'PUT',
            headers: {
              'Content-Range': `bytes ${offset}-${offset + chunk.length - 1}/${size}`
            },
            body: new Uint8Array(chunk)
          }),
          'OneDrive upload'
        )
        offset += chunk.length
      }
      if (!last || offset !== size)
        throw new Error('OneDrive upload failed: tamanho não confere.')
      return asFile(await last.json())
    },
    async remove(file) {
      const res = await request(`${base}/items/${file.id}`, {
        method: 'DELETE',
        headers: auth
      })
      if (res.status !== 404) await ensureOk(res, 'OneDrive delete')
    },
    async download(file) {
      return ensureOk(
        await request(`${base}/items/${file.id}/content`, { headers: auth }),
        'OneDrive download'
      )
    },
    async legacy() {
      return (await children(CLOUD_FOLDER))
        .filter((e) => e.file && LEGACY_PATTERN.test(e.name || ''))
        .sort((a, b) =>
          String(b.lastModifiedDateTime || '').localeCompare(
            String(a.lastModifiedDateTime || '')
          )
        )
        .map(asFile)
    }
  }
}

async function connectDrive(signal?: AbortSignal) {
  const { provider, tokens } = loadTokens()
  if (!provider || !tokens) return undefined
  signal?.throwIfAborted()
  const token = await getValidAccessToken(provider, tokens, signal)
  const request: CloudRequest = (target, init = {}) => {
    signal?.throwIfAborted()
    return fetch(target, { ...init, signal })
  }
  const drive =
    provider === 'google'
      ? googleDrive(request, token)
      : provider === 'dropbox'
        ? dropboxDrive(request, token)
        : provider === 'onedrive'
          ? oneDrive(request, token)
          : undefined
  return drive && { provider, drive }
}

function placeholderEntries(snapshot: {
  files: SaveSnapshot['files']
}): ZipEntry[] {
  return snapshot.files.map((file) => ({
    name: file.relativePath,
    size: file.bytes,
    crc: 0,
    mtime: new Date(0)
  }))
}

// Upload backup to the connected cloud service
export async function uploadBackupToCloud(
  backupData: any,
  signal?: AbortSignal,
  options: { skipIfUnchanged?: boolean } = {}
): Promise<{ success: boolean; error?: string; skipped?: boolean }> {
  const { provider: connected, tokens } = loadTokens()
  if (!connected || !tokens) {
    return { success: false, error: 'Nenhuma conta de nuvem conectada.' }
  }

  try {
    signal?.throwIfAborted()
    const json = Buffer.from(JSON.stringify(backupData), 'utf-8')
    const fingerprint = backupFingerprint(connected, json)
    const connection = await connectDrive(signal)
    if (!connection) throw new Error(`Serviço de nuvem desconhecido.`)
    const { provider, drive } = connection
    const backupsDir = savesDirectory(userDataPath)
    const saves: SaveSnapshot[] = Array.isArray(
      backupData?.externalGames?.saves
    )
      ? backupData.externalGames.saves
      : []

    // 1. Saves: um .zip por jogo, só os que ainda não estão na nuvem.
    const inCloud = await drive.list('saves')
    const wanted = new Set<string>()
    let sent = 0
    let sentBytes = 0
    for (const snapshot of saves) {
      if (!isSafeBackupId(snapshot?.backupId)) continue
      const name = `${snapshot.backupId}.zip`
      wanted.add(name)
      // O tamanho do .zip sai só do tamanho dos arquivos: dá para saber se
      // a nuvem já tem este snapshot sem ler os saves do disco.
      const size = zipSize(placeholderEntries(snapshot))
      const existing = inCloud.filter((file) => file.name === name)
      if (existing.some((file) => file.size === size)) continue
      const entries = await snapshotEntries(backupsDir, snapshot)
      const uploaded = await drive.upload(
        'saves',
        name,
        zipSize(entries),
        zipChunks(entries, signal)
      )
      for (const old of existing)
        if (old.id !== uploaded.id) await drive.remove(old).catch(() => {})
      sent++
      sentBytes += size
    }
    // Capas, plugins e outras pastas: mesmo esquema, um .zip por pacote com
    // o conteúdo no nome; o que não mudou não sobe de novo.
    for (const pack of Array.isArray(backupData?.filePacks)
      ? backupData.filePacks
      : []) {
      if (!isKnownPack(pack)) continue
      wanted.add(pack.zip)
      const size = zipSize(placeholderEntries(pack))
      const existing = inCloud.filter((file) => file.name === pack.zip)
      if (existing.some((file) => file.size === size)) continue
      const entries = await packEntries(pack)
      const uploaded = await drive.upload(
        'saves',
        pack.zip,
        zipSize(entries),
        zipChunks(entries, signal)
      )
      for (const old of existing)
        if (old.id !== uploaded.id) await drive.remove(old).catch(() => {})
      sent++
      sentBytes += size
    }

    // 2. Configurações: sobem por último, para a lista de saves que elas
    //    carregam só apontar para .zip que já estão na nuvem.
    const configs = (await drive.list('root')).filter(
      (file) => file.name === CONFIG_ZIP
    )
    const previous = readBackupState()
    const configUnchanged =
      options.skipIfUnchanged === true &&
      configs.length > 0 &&
      previous.lastUploadFingerprint === fingerprint
    if (!configUnchanged) {
      const entries = [bufferEntry(BACKUP_JSON, json)]
      const uploaded = await drive.upload(
        'root',
        CONFIG_ZIP,
        zipSize(entries),
        zipChunks(entries, signal)
      )
      for (const old of configs)
        if (old.id !== uploaded.id) await drive.remove(old).catch(() => {})
    }

    // 3. Saves de snapshots que não são mais os atuais.
    for (const file of inCloud) {
      if (wanted.has(file.name)) continue
      try {
        await drive.remove(file)
      } catch (err) {
        signal?.throwIfAborted()
        logError(
          `Falha ao excluir save antigo da nuvem (${provider}, ${file.name}): ${err}`,
          LogPrefix.Backend
        )
      }
    }

    signal?.throwIfAborted()
    const skipped = sent === 0 && configUnchanged
    logInfo(
      skipped
        ? 'Cloud backup unchanged since last upload; nothing to send.'
        : `Backup successfully uploaded to ${provider}: ${sent} save(s) (${Math.round(sentBytes / 1048576)} MB)${configUnchanged ? '' : ' and settings'}.`,
      LogPrefix.Backend
    )
    // Uma gravação só: o config.json carrega o localStorageBackup e passa de
    // 4 MB, então cada set/delete separado regravava o arquivo inteiro.
    const { lastError, pendingUpload, ...rest } = readBackupState()
    writeBackupState({
      ...rest,
      lastSuccess: Date.now(),
      lastUploadFingerprint: fingerprint
    })
    return skipped ? { success: true, skipped } : { success: true }
  } catch (err) {
    if (signal?.aborted) {
      // Encerramento do app: não é falha. Os .zip de jogos que terminaram de
      // subir ficam na nuvem; o resto é enviado na próxima abertura.
      logWarning(
        'Cloud backup upload interrupted by app shutdown; it will be sent on next start.',
        LogPrefix.Backend
      )
      writeBackupState({ ...readBackupState(), pendingUpload: true })
      return { success: false, error: INTERRUPTED_UPLOAD }
    }
    logError(`Cloud backup upload failed: ${err}`, LogPrefix.Backend)
    writeBackupState({
      ...readBackupState(),
      lastError: String(err),
      pendingUpload: true
    })
    return { success: false, error: String(err) }
  }
}

const INTERRUPTED_UPLOAD =
  'Envio interrompido ao fechar o launcher; será concluído na próxima abertura.'

interface BackupState {
  lastSuccess?: number
  lastModified?: number
  lastError?: string
  pendingUpload?: boolean
  lastUploadFingerprint?: string
}

function readBackupState(): BackupState {
  const state = (configStore as any).get('backup', {})
  return state && typeof state === 'object' ? { ...state } : {}
}

function writeBackupState(state: BackupState) {
  ;(configStore as any).set('backup', state)
}

/** Baixa para um arquivo temporário, sem juntar o conteúdo na memória. */
async function downloadToTemp(res: Response) {
  const target = join(
    tmpdir(),
    `ghost-backup-${crypto.randomBytes(6).toString('hex')}.zip`
  )
  if (!res.body) throw new Error('Download vazio.')
  await pipeline(
    Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]),
    createWriteStream(target)
  )
  return target
}

export interface OpenedBackup {
  backupData: any
  /** Extrai o save de um snapshot para a pasta indicada. */
  restoreSave?: (backupId: string, target: string) => Promise<number>
  /** Extrai um pacote de arquivos (capas, plugins...) para a pasta indicada. */
  restorePack?: (
    pack: FilePack,
    target: string,
    skip?: (relativePath: string) => boolean
  ) => Promise<number>
  close: () => void
}

/**
 * Abre o backup mais recente da nuvem. No formato atual, baixa só o .zip de
 * configurações; o de cada jogo é baixado na hora de restaurar aquele save.
 * Sem ele, cai no backup antigo em JSON.
 */
export async function openCloudBackup(): Promise<
  { success: true; backup: OpenedBackup } | { success: false; error: string }
> {
  const temporary: string[] = []
  const close = () => {
    for (const file of temporary.splice(0)) rmSync(file, { force: true })
  }
  try {
    const connection = await connectDrive()
    if (!connection)
      return { success: false, error: 'Nenhuma conta de nuvem conectada.' }
    const { drive } = connection

    const config = (await drive.list('root')).find(
      (file) => file.name === CONFIG_ZIP
    )
    if (config) {
      const configZip = await downloadToTemp(await drive.download(config))
      temporary.push(configZip)
      const backupData = JSON.parse(
        (await readZipText(configZip, BACKUP_JSON)).replace(/^\uFEFF/, '')
      )
      const saves = await drive.list('saves')
      const restoreSave = async (backupId: string, target: string) => {
        const file = saves.find((item) => item.name === `${backupId}.zip`)
        if (!file) throw new Error(`Save ${backupId} não está na nuvem.`)
        const zip = await downloadToTemp(await drive.download(file))
        try {
          return await extractZipFolder(zip, '', target)
        } finally {
          rmSync(zip, { force: true })
        }
      }
      const restorePack = async (
        pack: FilePack,
        target: string,
        skip?: (relativePath: string) => boolean
      ) => {
        const file = saves.find((item) => item.name === pack.zip)
        if (!file) throw new Error(`${pack.zip} não está na nuvem.`)
        const zip = await downloadToTemp(await drive.download(file))
        try {
          return await extractZipFolder(zip, '', target, skip)
        } finally {
          rmSync(zip, { force: true })
        }
      }
      return {
        success: true,
        backup: { backupData, restoreSave, restorePack, close }
      }
    }

    const legacy = (await drive.legacy())[0]
    if (!legacy)
      return { success: false, error: 'Nenhum backup encontrado na nuvem.' }
    const text = await (await drive.download(legacy)).text()
    return {
      success: true,
      backup: {
        backupData: JSON.parse(text.replace(/^\uFEFF/, '').trim()),
        close
      }
    }
  } catch (err) {
    close()
    logError(`Cloud backup download failed: ${err}`, LogPrefix.Backend)
    return { success: false, error: String(err) }
  }
}
