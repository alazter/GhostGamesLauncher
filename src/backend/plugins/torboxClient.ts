import { secureFetch } from './secureDns'
import { safeStorage } from 'electron'
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { userDataPath } from 'backend/constants/paths'
import { TORBOX_DOWNLOAD_DOMAINS } from './torboxDomains'

interface TorboxTorrent {
  id: number
  hash: string
  progress: number
  download_state: string
  download_finished: boolean
  download_present: boolean
  files: Array<{ id: number; name: string; size: number }>
}
/** Web Download (debrid): o TorBox baixa direto de uma hospedagem (Gofile, DataNodes…). */
interface TorboxWebDownload {
  id: number
  hash?: string
  name?: string
  original_url?: string
  progress: number
  download_state: string
  download_finished: boolean
  download_present: boolean
  files: Array<{ id: number; name: string; size: number }>
}
const apiBase = 'https://api.torbox.app/v1/api/'
const keyPath = () => join(userDataPath, 'external-games', 'torbox.key')

export class TorboxRejectedError extends Error {}

export class TorboxClient {
  constructor(private readonly key: string) {}

  static async configured(): Promise<boolean> {
    return readFile(keyPath()).then(
      () => true,
      () => false
    )
  }
  static async saved(): Promise<TorboxClient> {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('O armazenamento seguro do sistema está indisponível.')
    try {
      return new TorboxClient(
        safeStorage.decryptString(await readFile(keyPath()))
      )
    } catch {
      throw new Error(
        'Conecte o TorBox em Configurações → Integrações de downloads.'
      )
    }
  }
  static async save(key: string): Promise<void> {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Não é possível salvar a chave sem armazenamento seguro.')
    if (!key.trim() || key.length > 1024 || /[\r\n]/.test(key))
      throw new Error('Informe uma chave válida do TorBox.')
    await new TorboxClient(key.trim()).test()
    await this.store(key)
  }
  /** Chave salva neste PC, ou undefined se não houver ou não puder ser aberta. */
  static async savedKey(): Promise<string | undefined> {
    return this.saved().then(
      (client) => client.key,
      () => undefined
    )
  }
  /** Grava sem consultar o TorBox (restauração do backup, talvez offline). */
  static async store(key: string): Promise<void> {
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Não é possível salvar a chave sem armazenamento seguro.')
    if (!key.trim() || key.length > 1024 || /[\r\n]/.test(key))
      throw new Error('Informe uma chave válida do TorBox.')
    await mkdir(join(userDataPath, 'external-games'), { recursive: true })
    await writeFile(`${keyPath()}.tmp`, safeStorage.encryptString(key.trim()), {
      mode: 0o600
    })
    await rename(`${keyPath()}.tmp`, keyPath())
  }
  static async disconnect(): Promise<void> {
    await rm(keyPath(), { force: true })
  }

  private async request<T>(
    path: string,
    signal?: AbortSignal,
    body?: FormData
  ): Promise<T> {
    let response: Response
    try {
      response = await secureFetch(`${apiBase}${path}`, {
        method: body ? 'POST' : 'GET',
        body,
        redirect: 'error',
        headers: { Authorization: `Bearer ${this.key}` },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
          : AbortSignal.timeout(30000)
      })
    } catch {
      signal?.throwIfAborted()
      throw new Error('Não foi possível conectar ao TorBox. Tente novamente.')
    }
    if (response.status === 401 || response.status === 403)
      throw new TorboxRejectedError(
        'TorBox: chave inválida ou conta sem acesso a este recurso.'
      )
    if (response.status === 429)
      throw new TorboxRejectedError(
        'Limite de consultas do TorBox atingido. Aguarde antes de continuar.'
      )
    if (!response.ok)
      throw new Error(`TorBox indisponível (HTTP ${response.status}).`)
    let result: { success?: boolean; data: T }
    try {
      const parsed: unknown = await response.json()
      if (!parsed || typeof parsed !== 'object' || !('success' in parsed))
        throw new Error('Invalid response')
      result = parsed as { success?: boolean; data: T }
    } catch {
      throw new Error('O TorBox retornou uma resposta inválida.')
    }
    // Never propagate the server's free-form detail or URL: it may contain a token.
    if (result.success !== true)
      throw new TorboxRejectedError(
        'O TorBox recusou a operação. Confira os limites e o estado da conta.'
      )
    return result.data
  }
  async test(): Promise<void> {
    await this.request('user/me')
  }
  async list(signal?: AbortSignal, id?: number): Promise<TorboxTorrent[]> {
    return this.rows<TorboxTorrent>('torrents', signal, id)
  }
  /** Lista de Web Downloads (mesmo formato da lista de torrents). */
  async listWeb(
    signal?: AbortSignal,
    id?: number
  ): Promise<TorboxWebDownload[]> {
    return this.rows<TorboxWebDownload>('webdl', signal, id)
  }
  private async rows<
    T extends {
      id: number
      files: Array<{ id: number; name: string; size: number }>
    }
  >(
    kind: 'torrents' | 'webdl',
    signal?: AbortSignal,
    id?: number
  ): Promise<T[]> {
    const data = await this.request<T[] | T | null>(
      `${kind}/mylist?bypass_cache=true${id === undefined ? '' : `&id=${id}`}`,
      signal
    )
    const rows = Array.isArray(data)
      ? data
      : id !== undefined
        ? data
          ? [data]
          : []
        : undefined
    if (!rows) throw new Error('Lista de downloads do TorBox inválida.')
    return rows.map((row) => {
      if (
        !row ||
        !/^\d+$/.test(String(row.id)) ||
        !Number.isSafeInteger(Number(row.id))
      )
        throw new Error(
          'Identificador de download inválido na resposta do TorBox.'
        )
      return {
        ...row,
        id: Number(row.id),
        files: row.files?.map((file) => ({
          ...file,
          id: /^\d+$/.test(String(file.id)) ? Number(file.id) : NaN
        }))
      }
    })
  }
  async create(torrent: Buffer, signal: AbortSignal): Promise<number> {
    const form = new FormData()
    form.append(
      'file',
      new Blob([new Uint8Array(torrent)], { type: 'application/x-bittorrent' }),
      'game.torrent'
    )
    form.append('allow_zip', 'true')
    const data = await this.request<{ torrent_id: number }>(
      'torrents/createtorrent',
      signal,
      form
    )
    if (
      !data ||
      !/^\d+$/.test(String(data.torrent_id)) ||
      !Number.isSafeInteger(Number(data.torrent_id))
    )
      throw new Error('TorBox não confirmou o identificador do torrent.')
    return Number(data.torrent_id)
  }
  async link(
    id: number,
    signal: AbortSignal,
    fileId?: number
  ): Promise<string> {
    const query = new URLSearchParams({
      token: this.key,
      torrent_id: String(id),
      redirect: 'false'
    })
    if (fileId === undefined) query.set('zip_link', 'true')
    else query.set('file_id', String(fileId))
    return this.validatedLink(
      await this.request<string>(`torrents/requestdl?${query}`, signal)
    )
  }
  /**
   * Envia o link de uma hospedagem ao TorBox. A API responde
   * `data.webdownload_id` (string) — não `id`/`webdl_id`.
   */
  async createWeb(
    link: string,
    signal: AbortSignal
  ): Promise<{ id: number; hash?: string }> {
    const form = new FormData()
    form.append('link', link)
    const data = await this.request<{
      webdownload_id?: string | number
      id?: string | number
      hash?: string
    }>('webdl/createwebdownload', signal, form)
    const id = data?.webdownload_id ?? data?.id
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)))
      throw new Error('TorBox não confirmou o identificador do download.')
    return {
      id: Number(id),
      hash: typeof data.hash === 'string' ? data.hash : undefined
    }
  }
  /** Link de download de um Web Download (arquivo único ou ZIP do conjunto). */
  async webLink(
    id: number,
    signal: AbortSignal,
    fileId?: number
  ): Promise<string> {
    const query = new URLSearchParams({
      token: this.key,
      web_id: String(id),
      redirect: 'false'
    })
    if (fileId === undefined) query.set('zip_link', 'true')
    else query.set('file_id', String(fileId))
    return this.validatedLink(
      await this.request<string>(`webdl/requestdl?${query}`, signal)
    )
  }
  /** Domínios de hospedagens aceitas pelo Web Download da conta (lista oficial). */
  async webHosters(signal?: AbortSignal): Promise<string[]> {
    const data = await this.request<unknown>('webdl/hosters', signal)
    const rows = Array.isArray(data) ? data : []
    const domains = new Set<string>()
    for (const row of rows as Array<Record<string, unknown>>) {
      if (!row || row.status === false || row.status === 'down') continue
      const values = [
        ...(Array.isArray(row.domains) ? row.domains : []),
        ...(Array.isArray(row.domain) ? row.domain : [row.domain]),
        row.url
      ]
      for (const value of values) {
        if (typeof value !== 'string') continue
        const host = value
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, '')
          .replace(/^www\./, '')
          .split(/[/?#]/)[0]
        if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) domains.add(host)
      }
    }
    return [...domains]
  }
  private validatedLink(link: string): string {
    let url: URL
    try {
      url = new URL(link)
    } catch {
      throw new Error('TorBox retornou um link inválido.')
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !TORBOX_DOWNLOAD_DOMAINS.some(
        (domain) =>
          url.hostname === domain || url.hostname.endsWith(`.${domain}`)
      )
    )
      throw new Error(
        'O TorBox retornou um servidor de download não reconhecido.'
      )
    return url.href
  }
}
