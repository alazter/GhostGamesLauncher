import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'fs'
import { createHash, randomBytes } from 'crypto'
import { tmpdir, totalmem } from 'os'
import { join } from 'path'
import { app, utilityProcess, type UtilityProcess } from 'electron'
import type { TorrentStreamRequest } from 'common/types/plugins'
import { logInfo, logWarning, LogPrefix } from 'backend/logger'
import { secureDownloadFetch, secureFetch } from './secureDns'

/**
 * Servidor de torrent do Nuvio (NuvioMedia/nuvio-engine, GPL-3.0), guardado
 * dentro do plugin do Nuvio em `torrent-engine/`.
 *
 * Só existe enquanto há um vídeo sendo assistido: cada reprodução abre um
 * processo isolado, que morre ao fechar o player. O vídeo é servido apenas em
 * 127.0.0.1, em porta aleatória e com token de 256 bits no endereço. O motor
 * não faz upload e mantém o vídeo só na memória. Como todo cliente torrent, ele
 * também abre portas na rede para falar com quem compartilha o vídeo.
 */

export const NUVIO_PLUGIN_ID = 'com.nuvio.player.addon'
const ENGINE_FOLDER = 'torrent-engine'
const TEMP_PREFIX = 'ghost-torrent-'
const START_TIMEOUT_MS = 90_000
const PROBE_TIMEOUT_MS = 20_000
const MIB = 1024 * 1024
const MAX_LIBRARY_BYTES = 64 * MIB

const PLATFORMS: Record<
  string,
  { library: string; upstream: string } | undefined
> = {
  'win32-x64': {
    library: 'nuvio_engine.dll',
    upstream: 'composeApp/src/desktopMain/native/windows/engine'
  }
}

// Os mesmos trackers públicos que o Nuvio Desktop usa.
const DEFAULT_TRACKERS = [
  'udp://zer0day.ch:1337/announce',
  'udp://tracker.publictracker.xyz:6969/announce',
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'http://tracker.renfei.net:8080/announce',
  'udp://udp.tracker.projectk.org:23333/announce',
  'udp://tracker.tryhackx.org:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://tracker.startwork.cv:1337/announce',
  'udp://tracker.qu.ax:6969/announce',
  'udp://tracker.plx.im:6969/announce',
  'udp://tracker.nyaa.vc:6969/announce',
  'udp://tracker.iperson.xyz:6969/announce',
  'udp://tracker.gmi.gd:6969/announce',
  'udp://tracker.fnix.net:6969/announce',
  'udp://tracker.flatuslifir.is:6969/announce',
  'udp://tracker.ducks.party:1984/announce',
  'udp://tracker.bluefrog.pw:2710/announce'
]

interface EngineManifest {
  nuvioVersion: string
  /** SHA-256 de cada binário, relativo à pasta do motor. */
  files: Record<string, string>
}

interface EnginePaths {
  host: string
  koffi: string
  library: string
}

type HostMessage =
  | { type: 'metadata' }
  | { type: 'ready'; url: string; fileIndex: number; fileSize: number }
  | { type: 'probe'; version: string; api: number }
  | { type: 'error'; message: string }

interface Session {
  child: UtilityProcess
  dataDirectory: string
  exited: Promise<void>
  url?: string
  cancel: (reason: Error) => void
}

export class TorrentStreamCancelled extends Error {
  constructor() {
    super('Reprodução cancelada.')
  }
}

let session: Session | undefined
/** Muda a cada início/parada; um início antigo percebe que foi superado. */
let generation = 0

function platformKey(): string {
  return `${process.platform}-${process.arch}`
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function readEngineManifest(engineDir: string): EngineManifest | undefined {
  try {
    const parsed = JSON.parse(
      readFileSync(join(engineDir, 'engine.json'), 'utf-8')
    )
    if (parsed && typeof parsed.files === 'object') return parsed
  } catch {}
  return undefined
}

/** Caminhos do motor, só se os binários baterem com o engine.json. */
export function verifiedEnginePaths(
  engineDir: string
): EnginePaths | undefined {
  const platform = PLATFORMS[platformKey()]
  const manifest = readEngineManifest(engineDir)
  if (!platform || !manifest) return undefined
  const host = join(engineDir, 'host.cjs')
  if (!existsSync(host)) return undefined
  const native = [
    `${platformKey()}/koffi.node`,
    `${platformKey()}/${platform.library}`
  ]
  for (const name of native) {
    try {
      if (sha256(join(engineDir, name)) !== manifest.files[name]) {
        logWarning(
          `[NuvioTorrent] Arquivo alterado ou corrompido, motor ignorado: ${name}`,
          LogPrefix.Backend
        )
        return undefined
      }
    } catch {
      return undefined
    }
  }
  return {
    host,
    koffi: join(engineDir, native[0]),
    library: join(engineDir, native[1])
  }
}

/** Cópia do plugin que vem dentro do próprio Ghost. */
function bundledEngineDir(): string {
  const root = app.isPackaged
    ? join(process.resourcesPath, 'plugins')
    : join(app.getAppPath(), 'plugins')
  return join(root, 'nuvio-player-addon', ENGINE_FOLDER)
}

function installedEngineDir(): string {
  return join(
    app.getPath('userData'),
    'plugins',
    NUVIO_PLUGIN_ID,
    ENGINE_FOLDER
  )
}

function findEngine(): EnginePaths | undefined {
  // Quem já tinha o plugin do Nuvio numa versão igual ou maior que a embutida
  // não recebe a pasta nova na sincronização; a cópia do Ghost cobre o caso.
  return (
    verifiedEnginePaths(installedEngineDir()) ??
    verifiedEnginePaths(bundledEngineDir())
  )
}

export function buildMagnet(infoHash: string, trackers: string[] = []): string {
  const hash = infoHash.trim().toLowerCase()
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(hash))
    throw new Error('O addon informou um torrent inválido.')
  const topic = hash.length === 40 ? `urn:btih:${hash}` : `urn:btmh:1220${hash}`
  const valid = trackers
    .filter((item) => typeof item === 'string')
    .map((item) => item.replace(/^tracker:/, '').trim())
    .filter((item) => /^(?:udp|https?):\/\/\S+$/i.test(item))
    .slice(0, 40)
  return `magnet:?xt=${topic}${[...new Set([...DEFAULT_TRACKERS, ...valid])]
    .map((tracker) => `&tr=${encodeURIComponent(tracker)}`)
    .join('')}`
}

/** Um oitavo da RAM, entre 256 MB e 1 GB. */
export function torrentMemoryBytes(total = totalmem()): number {
  return Math.floor(Math.min(1024 * MIB, Math.max(256 * MIB, total / 8)))
}

function removeDirectory(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 3 })
  } catch {}
}

/** Sobras de uma sessão que terminou à força (queda de luz, por exemplo). */
function removeStaleDirectories(): void {
  try {
    for (const name of readdirSync(tmpdir()))
      if (name.startsWith(TEMP_PREFIX)) removeDirectory(join(tmpdir(), name))
  } catch {}
}

function forkHost(paths: EnginePaths): UtilityProcess {
  // Só o que o Windows precisa para rede e certificados; nada das variáveis
  // do usuário (tokens, chaves) chega ao motor.
  const env: Record<string, string> = {}
  for (const name of ['SystemRoot', 'windir', 'TEMP', 'TMP', 'PATH']) {
    const value = process.env[name]
    if (value) env[name] = value
  }
  return utilityProcess.fork(paths.host, [paths.koffi, paths.library], {
    env,
    stdio: 'ignore',
    serviceName: 'Ghost Torrent'
  })
}

async function endSession(target: Session): Promise<void> {
  target.cancel(new TorrentStreamCancelled())
  try {
    target.child.postMessage({ type: 'shutdown' })
  } catch {}
  // Sozinho, o motor leva uns 17 s para se despedir da rede. Não há nada a
  // salvar, então o próximo vídeo não precisa esperar por isso.
  const timer = setTimeout(() => target.child.kill(), 1000)
  await target.exited
  clearTimeout(timer)
}

export async function startTorrentStream(
  request: TorrentStreamRequest
): Promise<string> {
  const magnet = buildMagnet(request.infoHash, request.sources)
  const current = ++generation
  if (session) await endSession(session)
  if (current !== generation) throw new TorrentStreamCancelled()

  const paths = findEngine()
  if (!paths)
    throw new Error('O servidor de torrent do plugin Nuvio não está instalado.')

  removeStaleDirectories()
  const dataDirectory = mkdtempSync(join(tmpdir(), TEMP_PREFIX))
  const child = forkHost(paths)

  return new Promise<string>((resolve, reject) => {
    const exited = new Promise<void>((done) => {
      child.once('exit', () => {
        clearTimeout(timer)
        if (session === own) session = undefined
        removeDirectory(dataDirectory)
        reject(new Error('O servidor de torrent foi encerrado.'))
        done()
      })
    })
    const own: Session = { child, dataDirectory, exited, cancel: reject }
    session = own
    const timer = setTimeout(() => {
      reject(
        new Error(
          'Não encontrei ninguém compartilhando este vídeo agora. Tente outra opção da lista, de preferência com mais seeds.'
        )
      )
      void endSession(own)
    }, START_TIMEOUT_MS)

    child.on('message', (message: HostMessage) => {
      if (message.type === 'ready') {
        clearTimeout(timer)
        own.url = message.url
        logInfo('[NuvioTorrent] Vídeo pronto.', LogPrefix.Backend)
        resolve(message.url)
      } else if (message.type === 'error') {
        logWarning(`[NuvioTorrent] ${message.message}`, LogPrefix.Backend)
        reject(new Error(message.message))
      }
    })
    child.postMessage({
      type: 'start',
      magnet,
      fileIndex: request.fileIdx,
      filename: request.filename,
      dataDirectory,
      memoryBytes: torrentMemoryBytes()
    })
  })
}

/** Sem `url`, para o que estiver aberto; com `url`, só se for aquele vídeo. */
export async function stopTorrentStream(url?: string): Promise<void> {
  if (url && session?.url !== url) return
  generation++
  if (session) await endSession(session)
}

/** Usado na atualização: prova que a biblioteca nova abre antes de trocar. */
async function probeEngine(paths: EnginePaths): Promise<void> {
  const dataDirectory = mkdtempSync(join(tmpdir(), `${TEMP_PREFIX}teste-`))
  const child = forkHost(paths)
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('o motor novo não respondeu')),
        PROBE_TIMEOUT_MS
      )
      child.once('exit', () => {
        clearTimeout(timer)
        reject(new Error('o motor novo não abriu'))
      })
      child.on('message', (message: HostMessage) => {
        clearTimeout(timer)
        if (message.type === 'probe') resolve()
        else if (message.type === 'error') reject(new Error(message.message))
      })
      child.postMessage({
        type: 'probe',
        dataDirectory,
        memoryBytes: 256 * MIB
      })
    })
  } finally {
    const exited = new Promise<void>((done) => {
      const limit = setTimeout(done, 3000)
      child.once('exit', () => {
        clearTimeout(limit)
        done()
      })
    })
    child.kill()
    await exited
    removeDirectory(dataDirectory)
  }
}

function gitBlobSha(content: Buffer): string {
  return createHash('sha1')
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest('hex')
}

async function downloadLibrary(
  repository: string,
  version: string
): Promise<Buffer> {
  const platform = PLATFORMS[platformKey()]!
  // As tags do Nuvio Desktop são a própria versão, sem "v" na frente.
  const listing = await secureFetch(
    `https://api.github.com/repos/${repository}/contents/${platform.upstream}?ref=${encodeURIComponent(version)}`,
    {
      headers: {
        'User-Agent': 'GhostLauncher-NuvioAddon/1.0',
        Accept: 'application/vnd.github+json'
      },
      signal: AbortSignal.timeout(15000)
    }
  )
  if (!listing.ok) throw new Error(`GitHub respondeu ${listing.status}`)
  const entries: Array<{ name?: string; sha?: string; size?: number }> =
    await listing.json()
  const entry = Array.isArray(entries)
    ? entries.find((item) => item.name === platform.library)
    : undefined
  if (!entry?.sha || !entry.size || entry.size > MAX_LIBRARY_BYTES)
    throw new Error('motor não encontrado nesta versão')

  const response = await secureDownloadFetch(
    `https://raw.githubusercontent.com/${repository}/${encodeURIComponent(version)}/${platform.upstream}/${platform.library}`,
    { signal: AbortSignal.timeout(180000) }
  )
  if (!response.ok) throw new Error(`GitHub respondeu ${response.status}`)
  const content = Buffer.from(await response.arrayBuffer())
  if (content.length !== entry.size || gitBlobSha(content) !== entry.sha)
    throw new Error('o arquivo baixado não confere com o do GitHub')
  return content
}

/**
 * Deixa o motor na mesma versão do plugin do Nuvio. O arquivo só entra no
 * lugar do atual depois de conferido e de abrir num processo de teste; se algo
 * falhar, o motor que já funcionava continua.
 */
export async function syncTorrentEngine(
  repository: string,
  version: string,
  pluginDirs: string[]
): Promise<void> {
  const platform = PLATFORMS[platformKey()]
  if (!platform) return
  const engineDirs = pluginDirs.map((dir) => join(dir, ENGINE_FOLDER))
  for (const dir of engineDirs) {
    const source = bundledEngineDir()
    if (
      dir !== source &&
      !verifiedEnginePaths(dir) &&
      verifiedEnginePaths(source)
    )
      cpSync(source, dir, { recursive: true })
  }
  const pending = engineDirs.filter(
    (dir) =>
      verifiedEnginePaths(dir) &&
      readEngineManifest(dir)?.nuvioVersion !== version
  )
  if (!pending.length) return
  if (session) throw new Error('há um vídeo em reprodução')

  const content = await downloadLibrary(repository, version)
  const name = `${platformKey()}/${platform.library}`
  const staging = mkdtempSync(join(tmpdir(), 'ghost-nuvio-engine-'))
  try {
    const candidate = join(staging, platform.library)
    writeFileSync(candidate, content)
    const working = verifiedEnginePaths(pending[0])!
    await probeEngine({ ...working, library: candidate })
    if (session) throw new Error('há um vídeo em reprodução')

    for (const dir of pending) {
      const manifest = readEngineManifest(dir)!
      const target = join(dir, name)
      const suffix = randomBytes(4).toString('hex')
      const backup = `${target}.${suffix}.old`
      copyFileSync(target, backup)
      try {
        copyFileSync(candidate, `${target}.${suffix}.new`)
        renameSync(`${target}.${suffix}.new`, target)
        const next: EngineManifest = {
          ...manifest,
          nuvioVersion: version,
          files: {
            ...manifest.files,
            [name]: createHash('sha256').update(content).digest('hex')
          }
        }
        const manifestPath = join(dir, 'engine.json')
        writeFileSync(`${manifestPath}.tmp`, JSON.stringify(next, null, 2))
        renameSync(`${manifestPath}.tmp`, manifestPath)
        rmSync(backup, { force: true })
      } catch (error) {
        try {
          renameSync(backup, target)
        } catch {}
        rmSync(`${target}.${suffix}.new`, { force: true })
        throw error
      }
    }
    logInfo(
      `[NuvioTorrent] Motor atualizado junto com o Nuvio v${version}.`,
      LogPrefix.Backend
    )
  } finally {
    removeDirectory(staging)
  }
}
