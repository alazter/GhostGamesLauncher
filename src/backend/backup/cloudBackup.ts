import { safeStorage, shell } from 'electron'
import http from 'http'
import url from 'url'
import crypto from 'crypto'
import { configStore } from '../constants/key_value_stores'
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

const BACKUP_NAME_PATTERN = /\.ghost\.?backup$/i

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

// Upload backup to the connected cloud service
export async function uploadBackupToCloud(
  backupData: any,
  signal?: AbortSignal,
  options: { skipIfUnchanged?: boolean } = {}
): Promise<{ success: boolean; error?: string; skipped?: boolean }> {
  const { provider, tokens } = loadTokens()
  if (!provider || !tokens) {
    return { success: false, error: 'Nenhuma conta de nuvem conectada.' }
  }

  try {
    signal?.throwIfAborted()
    const backupBuffer = Buffer.from(JSON.stringify(backupData), 'utf-8')
    const fingerprint = backupFingerprint(provider, backupBuffer)

    // Envio automático (ao sair ou diário) com o mesmo conteúdo do último
    // envio bem-sucedido: não manda de novo ~100 MB que já estão na nuvem.
    // O botão manual sempre envia, para recriar um arquivo apagado na nuvem.
    const previousState = readBackupState()
    if (
      options.skipIfUnchanged &&
      previousState.lastUploadFingerprint === fingerprint
    ) {
      logInfo(
        'Cloud backup unchanged since last upload; nothing to send.',
        LogPrefix.Backend
      )
      const { lastError, pendingUpload, ...rest } = previousState
      writeBackupState({ ...rest, lastSuccess: Date.now() })
      return { success: true, skipped: true }
    }

    const accessToken = await getValidAccessToken(provider, tokens, signal)
    const request = (target: string, init: RequestInit) => {
      signal?.throwIfAborted()
      return fetch(target, { ...init, signal })
    }
    const authHeader = { Authorization: `Bearer ${accessToken}` }
    const now = new Date()
    const dd = String(now.getDate()).padStart(2, '0')
    const mm = String(now.getMonth() + 1).padStart(2, '0')
    const yyyy = now.getFullYear()
    const fileName = `${dd}-${mm}-${yyyy}.GhostBackup`

    // Backups antigos do Ghost, apagados só depois que o novo foi confirmado.
    let previousFiles: Array<{ id: string; name: string }> = []

    if (provider === 'google') {
      try {
        const query = encodeURIComponent(
          "(name contains '.GhostBackup' or name contains '.ghostbackup' or name contains '.Ghost.Backup' or name = 'Ghost_Backup.ghostbackup') and trashed = false"
        )
        const listRes = await request(
          `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&spaces=drive&pageSize=100`,
          { headers: authHeader }
        )
        if (listRes.ok) {
          const listData = await listRes.json()
          previousFiles = listData.files || []
        }
      } catch (err) {
        signal?.throwIfAborted()
        logError(
          `Erro ao listar backups anteriores no Google Drive: ${err}`,
          LogPrefix.Backend
        )
      }

      // Upload "resumable": o "multipart" é indicado pelo Google só para
      // arquivos de até 5 MB, e o backup passa de 100 MB. Também evita a
      // cópia extra do pacote que o corpo multipart montava em memória.
      const sessionRes = await request(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',
        {
          method: 'POST',
          headers: {
            ...authHeader,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': 'application/octet-stream',
            'X-Upload-Content-Length': String(backupBuffer.length)
          },
          body: JSON.stringify({
            name: fileName,
            mimeType: 'application/octet-stream'
          })
        }
      )
      const sessionUrl = sessionRes.headers.get('location')
      if (!sessionRes.ok || !sessionUrl)
        throw new Error(
          `Google Drive upload failed: ${await sessionRes.text()}`
        )
      const uploadRes = await request(sessionUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: backupBuffer
      })
      if (!uploadRes.ok)
        throw new Error(`Google Drive upload failed: ${await uploadRes.text()}`)
      const uploadedData = await uploadRes.json()
      const newFileId = uploadedData.id
      previousFiles = previousFiles.filter((f) => f.id && f.id !== newFileId)
    } else if (provider === 'dropbox') {
      const res = await request(
        'https://content.dropboxapi.com/2/files/upload',
        {
          method: 'POST',
          headers: {
            ...authHeader,
            'Content-Type': 'application/octet-stream',
            'Dropbox-API-Arg': JSON.stringify({
              path: `/${fileName}`,
              mode: 'overwrite',
              mute: true
            })
          },
          body: backupBuffer
        }
      )
      if (!res.ok) throw new Error(`Dropbox upload failed: ${await res.text()}`)
      try {
        const listRes = await request(
          'https://api.dropboxapi.com/2/files/list_folder',
          {
            method: 'POST',
            headers: { ...authHeader, 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: '' })
          }
        )
        if (listRes.ok) {
          const listData = await listRes.json()
          previousFiles = (listData.entries || [])
            .filter(
              (e: any) =>
                e['.tag'] === 'file' &&
                BACKUP_NAME_PATTERN.test(e.name || '') &&
                e.name.toLowerCase() !== fileName.toLowerCase()
            )
            .map((e: any) => ({
              id: e.path_lower || `/${e.name}`,
              name: e.name
            }))
        }
      } catch (err) {
        signal?.throwIfAborted()
        logError(
          `Erro ao listar backups anteriores no Dropbox: ${err}`,
          LogPrefix.Backend
        )
      }
    } else if (provider === 'onedrive') {
      const res = await request(
        `https://graph.microsoft.com/v1.0/me/drive/root:/GhostBackups/${fileName}:/content`,
        {
          method: 'PUT',
          headers: {
            ...authHeader,
            'Content-Type': 'application/json'
          },
          body: backupBuffer
        }
      )
      if (!res.ok)
        throw new Error(`OneDrive upload failed: ${await res.text()}`)
      const uploaded = await res.json().catch(() => ({}))
      try {
        const listRes = await request(
          'https://graph.microsoft.com/v1.0/me/drive/root:/GhostBackups:/children?$select=id,name,file',
          { headers: authHeader }
        )
        if (listRes.ok) {
          const listData = await listRes.json()
          previousFiles = (listData.value || [])
            .filter(
              (e: any) =>
                e.file &&
                BACKUP_NAME_PATTERN.test(e.name || '') &&
                e.id !== uploaded?.id &&
                e.name.toLowerCase() !== fileName.toLowerCase()
            )
            .map((e: any) => ({ id: e.id, name: e.name }))
        }
      } catch (err) {
        signal?.throwIfAborted()
        logError(
          `Erro ao listar backups anteriores no OneDrive: ${err}`,
          LogPrefix.Backend
        )
      }
    }

    // O novo backup já está na nuvem: mantém só ele. Antes, Dropbox e
    // OneDrive acumulavam um arquivo de ~100 MB por dia.
    for (const prev of previousFiles) {
      try {
        const res =
          provider === 'google'
            ? await request(
                `https://www.googleapis.com/drive/v3/files/${prev.id}`,
                { method: 'DELETE', headers: authHeader }
              )
            : provider === 'dropbox'
              ? await request('https://api.dropboxapi.com/2/files/delete_v2', {
                  method: 'POST',
                  headers: {
                    ...authHeader,
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({ path: prev.id })
                })
              : await request(
                  `https://graph.microsoft.com/v1.0/me/drive/items/${prev.id}`,
                  { method: 'DELETE', headers: authHeader }
                )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        logInfo(
          `Backup anterior excluído da nuvem (${provider}): ${prev.name}`,
          LogPrefix.Backend
        )
      } catch (delErr) {
        signal?.throwIfAborted()
        logError(
          `Falha ao excluir backup anterior da nuvem (${provider}, ${prev.name}): ${delErr}`,
          LogPrefix.Backend
        )
      }
    }

    signal?.throwIfAborted()
    logInfo(
      `Backup successfully uploaded to ${provider} as ${fileName}`,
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
    return { success: true }
  } catch (err) {
    if (signal?.aborted) {
      // Encerramento do app: não é falha. Fica pendente e é enviado na
      // próxima abertura, sem marcar o ícone da nuvem como erro.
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

// Download backup from the connected cloud service
export async function downloadBackupFromCloud(): Promise<{
  success: boolean
  data?: any
  error?: string
}> {
  const { provider, tokens } = loadTokens()
  if (!provider || !tokens) {
    return { success: false, error: 'Nenhuma conta de nuvem conectada.' }
  }

  try {
    const accessToken = await getValidAccessToken(provider, tokens)
    let content = ''

    if (provider === 'google') {
      // 1. Buscar o backup mais recente ordenado por createdTime decrescente
      const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=(name contains '.GhostBackup' or name contains '.ghostbackup' or name contains '.Ghost.Backup' or name = 'Ghost_Backup.ghostbackup') and trashed = false&orderBy=createdTime desc&fields=files(id, name, createdTime)&spaces=drive`,
        {
          headers: { Authorization: `Bearer ${accessToken}` }
        }
      )
      const searchData = await searchRes.json()
      const existingFile = searchData.files?.[0]

      if (!existingFile) {
        return {
          success: false,
          error: 'Arquivo de backup não encontrado no Google Drive.'
        }
      }

      // 2. Download do conteúdo do arquivo mais recente
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${existingFile.id}?alt=media`,
        {
          headers: { Authorization: `Bearer ${accessToken}` }
        }
      )
      if (!res.ok)
        throw new Error(`Google Drive download failed: ${await res.text()}`)
      content = await res.text()
    } else if (provider === 'dropbox') {
      // Tenta listar arquivos na pasta raiz e encontrar o .GhostBackup mais recente
      let path = '/Ghost_Backup.ghostbackup'
      try {
        const listRes = await fetch(
          'https://api.dropboxapi.com/2/files/list_folder',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ path: '' })
          }
        )
        if (listRes.ok) {
          const listData = await listRes.json()
          const ghostFiles = (listData.entries || [])
            .filter(
              (e: any) =>
                e['.tag'] === 'file' &&
                (e.name.includes('.GhostBackup') ||
                  e.name.includes('.ghostbackup') ||
                  e.name.includes('.Ghost.Backup'))
            )
            .sort((a: any, b: any) =>
              (b.server_modified || '').localeCompare(a.server_modified || '')
            )
          if (ghostFiles.length > 0) {
            path = ghostFiles[0].path_display || `/${ghostFiles[0].name}`
          }
        }
      } catch {}

      const res = await fetch(
        'https://content.dropboxapi.com/2/files/download',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Dropbox-API-Arg': JSON.stringify({ path })
          }
        }
      )
      if (!res.ok)
        throw new Error(`Dropbox download failed: ${await res.text()}`)
      content = await res.text()
    } else if (provider === 'onedrive') {
      let path = '/GhostBackups/Ghost_Backup.ghostbackup'
      try {
        const listRes = await fetch(
          'https://graph.microsoft.com/v1.0/me/drive/root:/GhostBackups:/children',
          {
            headers: { Authorization: `Bearer ${accessToken}` }
          }
        )
        if (listRes.ok) {
          const listData = await listRes.json()
          const ghostFiles = (listData.value || [])
            .filter(
              (e: any) =>
                e.file &&
                (e.name.includes('.GhostBackup') ||
                  e.name.includes('.ghostbackup') ||
                  e.name.includes('.Ghost.Backup'))
            )
            .sort((a: any, b: any) =>
              (b.lastModifiedDateTime || '').localeCompare(
                a.lastModifiedDateTime || ''
              )
            )
          if (ghostFiles.length > 0) {
            path = `/GhostBackups/${ghostFiles[0].name}`
          }
        }
      } catch {}

      const res = await fetch(
        `https://graph.microsoft.com/v1.0/me/drive/root:${path}:/content`,
        {
          headers: { Authorization: `Bearer ${accessToken}` }
        }
      )
      if (!res.ok)
        throw new Error(`OneDrive download failed: ${await res.text()}`)
      content = await res.text()
    }

    const backupData = JSON.parse(content.replace(/^\uFEFF/, '').trim())
    return { success: true, data: backupData }
  } catch (err) {
    logError(`Cloud backup download failed: ${err}`, LogPrefix.Backend)
    return { success: false, error: String(err) }
  }
}
