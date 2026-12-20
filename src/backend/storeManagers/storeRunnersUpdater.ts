import { createHash } from 'crypto'
import { execFile } from 'child_process'
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs'
import { dirname, join } from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { promisify } from 'util'
import type {
  StoreRunnerAction,
  StoreRunnerBinarySource,
  StoreRunnerId,
  StoreRunnersState,
  StoreRunnerStatus
} from 'common/types/storeRunners'

const execFileAsync = promisify(execFile)

const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000
const STARTUP_CHECK_DELAY_MS = 8 * 1000
const REQUEST_TIMEOUT_MS = 15 * 1000
const DOWNLOAD_TIMEOUT_MS = 120 * 1000
const SMOKE_TEST_TIMEOUT_MS = 10 * 1000
const DEFAULT_MIN_BINARY_BYTES = 100 * 1024
const USER_AGENT = 'GhostGamesLauncher-StoreRunners/1.0'

export interface GitHubReleaseAsset {
  name: string
  browser_download_url: string
  size?: number
  digest?: string | null
}

export interface GitHubReleasePayload {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  published_at?: string
  html_url?: string
  assets?: GitHubReleaseAsset[]
}

export interface StoreRunnerSpec {
  id: StoreRunnerId
  name: string
  storeLabel: string
  repository: string
  description: string
  activeDownloadRunner: 'gog' | 'legendary' | 'nile'
  defaultBundledVersion: string
  binaryBaseName: string
}

export const STORE_RUNNER_ORDER: StoreRunnerId[] = [
  'gogdl',
  'legendary',
  'nile',
  'comet'
]

export const STORE_RUNNER_SPECS: Record<StoreRunnerId, StoreRunnerSpec> = {
  gogdl: {
    id: 'gogdl',
    name: 'GOGDL',
    storeLabel: 'GOG',
    repository: 'Heroic-Games-Launcher/heroic-gogdl',
    description:
      'Motor oficial de autenticação, downloads, instalação e cloud saves da GOG.',
    activeDownloadRunner: 'gog',
    defaultBundledVersion: 'v1.4.1',
    binaryBaseName: 'gogdl'
  },
  legendary: {
    id: 'legendary',
    name: 'Legendary',
    storeLabel: 'Epic Games',
    repository: 'legendary-gl/legendary',
    description:
      'Motor oficial de biblioteca, downloads, atualizações e cloud saves da Epic Games Store.',
    activeDownloadRunner: 'legendary',
    defaultBundledVersion: '0.21.1',
    binaryBaseName: 'legendary'
  },
  nile: {
    id: 'nile',
    name: 'Nile',
    storeLabel: 'Amazon Games',
    repository: 'imLinguin/nile',
    description:
      'Motor oficial de biblioteca, autenticação e download de jogos da Amazon Games.',
    activeDownloadRunner: 'nile',
    defaultBundledVersion: 'v1.2.0',
    binaryBaseName: 'nile'
  },
  comet: {
    id: 'comet',
    name: 'Comet',
    storeLabel: 'GOG Galaxy / Conquistas',
    repository: 'imLinguin/comet',
    description:
      'Serviço auxiliar GOG Galaxy responsável por conquistas, presença e recursos online em jogos GOG.',
    activeDownloadRunner: 'gog',
    defaultBundledVersion: 'v0.4.1',
    binaryBaseName: 'comet'
  }
}

interface StoredRunnerRecord {
  activeVersion?: string
  activePath?: string
  previousVersion?: string
  previousPath?: string
  skippedVersion?: string
  latestVersion?: string
  latestMajorBlocked?: string
  publishedAt?: string
  releaseUrl?: string
  message?: string
  checkedAt?: string
}

interface PersistedStoreRunnersState {
  automatic: boolean
  checkedAt?: string
  runners: Partial<Record<StoreRunnerId, StoredRunnerRecord>>
}

export interface StoreRunnersRuntimeHooks {
  getCustomBinaryPath?: (id: StoreRunnerId) => string | undefined
  getBundledBinaryPath?: (id: StoreRunnerId) => string
  getBundledReleaseTagsPath?: () => string
  getActiveDownloadRunner?: () => string | null
  fetchImpl?: typeof fetch
  verifyBinaryImpl?: (
    binaryPath: string,
    id: StoreRunnerId
  ) => Promise<{ ok: boolean; output?: string; error?: string }>
  platform?: NodeJS.Platform
  arch?: string
  minBinaryBytes?: number
  logger?: {
    info?: (message: string) => void
    warn?: (message: string) => void
    error?: (message: string) => void
  }
}

export interface ParsedSemver {
  major: number
  minor: number
  patch: number
  raw: string
}

export function parseRunnerSemver(value?: string): ParsedSemver | null {
  if (!value) return null
  const cleaned = value.trim().replace(/^v/i, '')
  const match = cleaned.match(/^(\d+)\.(\d+)(?:\.(\d+))?/)
  if (!match) return null
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: match[3] ? Number.parseInt(match[3], 10) : 0,
    raw: value.trim()
  }
}

export function compareRunnerVersions(a?: string, b?: string): number {
  const pa = parseRunnerSemver(a)
  const pb = parseRunnerSemver(b)
  if (!pa && !pb) return 0
  if (!pa) return -1
  if (!pb) return 1
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1
  return 0
}

/**
 * Permite atualização apenas dentro da mesma linha major compatível
 * (ex.: 1.3.0 -> 1.4.1, 0.21.0 -> 0.21.1, 0.2.0 -> 0.4.1),
 * bloqueando saltos major automáticos (ex.: 1.x -> 2.0.0 ou 0.x -> 1.0.0).
 */
export function isCompatibleRunnerUpgrade(
  currentVersion: string,
  candidateVersion: string
): {
  compatible: boolean
  isNewer: boolean
  majorBlocked: boolean
} {
  const current = parseRunnerSemver(currentVersion)
  const candidate = parseRunnerSemver(candidateVersion)
  if (!current || !candidate) {
    return { compatible: false, isNewer: false, majorBlocked: false }
  }
  const cmp = compareRunnerVersions(candidateVersion, currentVersion)
  if (cmp <= 0) {
    return { compatible: false, isNewer: false, majorBlocked: false }
  }
  if (candidate.major !== current.major) {
    return { compatible: false, isNewer: true, majorBlocked: true }
  }
  return { compatible: true, isNewer: true, majorBlocked: false }
}

export function sanitizeRunnerTag(tag: string): string {
  return (
    tag
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'unknown'
  )
}

export function isTrustedGitHubDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'github.com' ||
      host === 'api.github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    )
  } catch {
    return false
  }
}

export function getRunnerAssetCandidates(
  id: StoreRunnerId,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string[] {
  const isArm64 = arch === 'arm64' || arch === 'aarch64'
  switch (id) {
    case 'gogdl':
      if (platform === 'win32') {
        return isArm64
          ? ['gogdl_windows_arm64.exe', 'gogdl_windows_x86_64.exe']
          : ['gogdl_windows_x86_64.exe']
      }
      if (platform === 'darwin') {
        return isArm64
          ? [
              'gogdl_macos_arm64',
              'gogdl_macOS_arm64',
              'gogdl_macos_x86_64',
              'gogdl_macOS_x86_64'
            ]
          : ['gogdl_macos_x86_64', 'gogdl_macOS_x86_64']
      }
      return isArm64 ? ['gogdl_linux_arm64'] : ['gogdl_linux_x86_64']

    case 'legendary':
      if (platform === 'win32') {
        return isArm64
          ? [
              'legendary_windows_arm64.exe',
              'legendary_windows_x64.exe',
              'legendary_windows_x86_64.exe'
            ]
          : ['legendary_windows_x64.exe', 'legendary_windows_x86_64.exe']
      }
      if (platform === 'darwin') {
        return isArm64
          ? [
              'legendary_macOS_arm64',
              'legendary_macos_arm64',
              'legendary_macOS_x64',
              'legendary_macos_x64'
            ]
          : ['legendary_macOS_x64', 'legendary_macos_x64']
      }
      return isArm64
        ? ['legendary_linux_arm64']
        : ['legendary_linux_x64', 'legendary_linux_x86_64']

    case 'nile':
      if (platform === 'win32') {
        return isArm64
          ? ['nile_windows_arm64.exe', 'nile_windows_x86_64.exe']
          : ['nile_windows_x86_64.exe']
      }
      if (platform === 'darwin') {
        return isArm64
          ? [
              'nile_macOS_arm64',
              'nile_macos_arm64',
              'nile_macOS_x86_64',
              'nile_macos_x86_64'
            ]
          : ['nile_macOS_x86_64', 'nile_macos_x86_64']
      }
      return isArm64 ? ['nile_linux_arm64'] : ['nile_linux_x86_64']

    case 'comet':
      if (platform === 'win32') {
        return isArm64
          ? [
              'comet-aarch64-pc-windows-msvc.exe',
              'comet-x86_64-pc-windows-msvc.exe'
            ]
          : ['comet-x86_64-pc-windows-msvc.exe']
      }
      if (platform === 'darwin') {
        return isArm64
          ? ['comet-aarch64-apple-darwin', 'comet-x86_64-apple-darwin']
          : ['comet-x86_64-apple-darwin']
      }
      return isArm64
        ? ['comet-aarch64-unknown-linux-gnu']
        : ['comet-x86_64-unknown-linux-gnu']
  }
}

export function selectRunnerReleaseAsset(
  id: StoreRunnerId,
  assets: GitHubReleaseAsset[] | undefined,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): GitHubReleaseAsset | undefined {
  if (!Array.isArray(assets) || assets.length === 0) return undefined
  const candidates = getRunnerAssetCandidates(id, platform, arch)
  const byLowerName = new Map(
    assets
      .filter((asset) => Boolean(asset?.name && asset?.browser_download_url))
      .map((asset) => [asset.name.toLowerCase(), asset])
  )
  for (const candidate of candidates) {
    const match = byLowerName.get(candidate.toLowerCase())
    if (match) return match
  }
  return undefined
}

let storageRootDir: string | undefined
let runtimeHooks: StoreRunnersRuntimeHooks = {}
let persistedState: PersistedStoreRunnersState = {
  automatic: true,
  runners: {}
}
const busyRunners = new Set<StoreRunnerId>()
let startupTimer: NodeJS.Timeout | undefined
let periodicTimer: NodeJS.Timeout | undefined
let bundledTagsCache: Partial<Record<StoreRunnerId, string>> | null = null

function getStoreRunnersDir(): string {
  if (!storageRootDir) {
    throw new Error('Diretório dos motores das lojas ainda não inicializado.')
  }
  return join(storageRootDir, 'store-runners')
}

function getStateFilePath(): string {
  return join(getStoreRunnersDir(), 'state.json')
}

function getTargetExeName(
  id: StoreRunnerId,
  platform: NodeJS.Platform
): string {
  const base = STORE_RUNNER_SPECS[id].binaryBaseName
  return platform === 'win32' ? `${base}.exe` : base
}

function readBundledVersions(): Record<StoreRunnerId, string> {
  if (!bundledTagsCache) {
    bundledTagsCache = {}
    const tagsPath = runtimeHooks.getBundledReleaseTagsPath?.()
    if (tagsPath && existsSync(tagsPath)) {
      try {
        const parsed = JSON.parse(readFileSync(tagsPath, 'utf8')) as Record<
          string,
          string
        >
        for (const id of STORE_RUNNER_ORDER) {
          if (typeof parsed[id] === 'string' && parsed[id].trim()) {
            bundledTagsCache[id] = parsed[id].trim()
          }
        }
      } catch {
        // usa fallback padrão abaixo
      }
    }
  }
  return {
    gogdl:
      bundledTagsCache.gogdl || STORE_RUNNER_SPECS.gogdl.defaultBundledVersion,
    legendary:
      bundledTagsCache.legendary ||
      STORE_RUNNER_SPECS.legendary.defaultBundledVersion,
    nile:
      bundledTagsCache.nile || STORE_RUNNER_SPECS.nile.defaultBundledVersion,
    comet:
      bundledTagsCache.comet || STORE_RUNNER_SPECS.comet.defaultBundledVersion
  }
}

function loadPersistedState(): void {
  persistedState = { automatic: true, runners: {} }
  if (!storageRootDir) return
  try {
    const file = getStateFilePath()
    if (!existsSync(file)) return
    const parsed = JSON.parse(
      readFileSync(file, 'utf8')
    ) as Partial<PersistedStoreRunnersState>
    persistedState = {
      automatic:
        typeof parsed.automatic === 'boolean' ? parsed.automatic : true,
      checkedAt:
        typeof parsed.checkedAt === 'string' ? parsed.checkedAt : undefined,
      runners: parsed.runners && typeof parsed.runners === 'object'
        ? parsed.runners
        : {}
    }
  } catch {
    persistedState = { automatic: true, runners: {} }
  }
}

function savePersistedState(): void {
  if (!storageRootDir) return
  try {
    const file = getStateFilePath()
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(persistedState, null, 2), 'utf8')
    try {
      renameSync(tmp, file)
    } catch {
      writeFileSync(file, JSON.stringify(persistedState, null, 2), 'utf8')
      rmSync(tmp, { force: true })
    }
  } catch (error) {
    runtimeHooks.logger?.warn?.(
      `[StoreRunners] Não foi possível salvar estado em disco: ${String(error)}`
    )
  }
}

function getRunnerRecord(id: StoreRunnerId): StoredRunnerRecord {
  const existing = persistedState.runners[id]
  if (existing) return existing
  const created: StoredRunnerRecord = {}
  persistedState.runners[id] = created
  return created
}

function resolveEffectiveManagedBinary(
  id: StoreRunnerId
): { version: string; path: string } | undefined {
  const record = persistedState.runners[id]
  if (!record?.activeVersion || !record?.activePath) return undefined
  if (!existsSync(record.activePath)) return undefined
  const bundledVersion = readBundledVersions()[id]
  if (compareRunnerVersions(record.activeVersion, bundledVersion) <= 0) {
    return undefined
  }
  return {
    version: record.activeVersion,
    path: record.activePath
  }
}

/**
 * Consulta síncrona e leve usada por `utils.ts` ao resolver `getGOGdlBin`,
 * `getLegendaryBin`, `getNileBin` e `getCometBin`.
 */
export function getManagedStoreRunnerPath(
  id: StoreRunnerId
): string | undefined {
  return resolveEffectiveManagedBinary(id)?.path
}

function buildRunnerStatus(id: StoreRunnerId): StoreRunnerStatus {
  const spec = STORE_RUNNER_SPECS[id]
  const record = persistedState.runners[id] || {}
  const bundledVersion = readBundledVersions()[id]
  const customPath = runtimeHooks.getCustomBinaryPath?.(id)?.trim()
  const managed = resolveEffectiveManagedBinary(id)
  const bundledPath = runtimeHooks.getBundledBinaryPath?.(id) || ''

  let source: StoreRunnerBinarySource = 'bundled'
  let activePath = bundledPath
  let installedVersion = bundledVersion

  if (customPath) {
    source = 'custom'
    activePath = customPath
    installedVersion = bundledVersion
  } else if (managed) {
    source = 'managed'
    activePath = managed.path
    installedVersion = managed.version
  }

  const upgradeCheck = record.latestVersion
    ? isCompatibleRunnerUpgrade(installedVersion, record.latestVersion)
    : { compatible: false, isNewer: false, majorBlocked: false }

  const previousVersion =
    source === 'managed'
      ? record.previousVersion &&
        record.previousPath &&
        existsSync(record.previousPath) &&
        compareRunnerVersions(record.previousVersion, bundledVersion) > 0
        ? record.previousVersion
        : bundledVersion
      : undefined

  return {
    id,
    name: spec.name,
    storeLabel: spec.storeLabel,
    repository: spec.repository,
    description: spec.description,
    bundledVersion,
    installedVersion,
    source,
    activePath,
    previousVersion,
    latestVersion: record.latestVersion,
    latestMajorBlocked:
      record.latestMajorBlocked ||
      (upgradeCheck.majorBlocked ? record.latestVersion : undefined),
    publishedAt: record.publishedAt,
    releaseUrl:
      record.releaseUrl || `https://github.com/${spec.repository}/releases`,
    updateAvailable: source !== 'custom' && upgradeCheck.compatible,
    busy: busyRunners.has(id),
    message: record.message,
    checkedAt: record.checkedAt
  }
}

export function getStoreRunnersState(): StoreRunnersState {
  return {
    automatic: persistedState.automatic,
    checkedAt: persistedState.checkedAt,
    runners: STORE_RUNNER_ORDER.map((id) => buildRunnerStatus(id))
  }
}

async function defaultVerifyBinary(
  binaryPath: string
): Promise<{ ok: boolean; output?: string; error?: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, ['--version'], {
      timeout: SMOKE_TEST_TIMEOUT_MS,
      windowsHide: true
    })
    const output = `${stdout || ''}\n${stderr || ''}`.trim()
    if (!output) {
      return {
        ok: false,
        error: 'O binário não retornou saída ao executar --version.'
      }
    }
    return { ok: true, output }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

async function fetchLatestRelease(
  id: StoreRunnerId
): Promise<GitHubReleasePayload> {
  const spec = STORE_RUNNER_SPECS[id]
  const fetchFn = runtimeHooks.fetchImpl || globalThis.fetch
  const url = `https://api.github.com/repos/${spec.repository}/releases/latest`
  const response = await fetchFn(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new Error(
      `GitHub retornou HTTP ${response.status} ao consultar ${spec.repository}.`
    )
  }
  const data = (await response.json()) as GitHubReleasePayload
  if (!data?.tag_name || data.draft || data.prerelease) {
    throw new Error(
      `Nenhuma release estável encontrada em ${spec.repository}.`
    )
  }
  return data
}

function isRunnerDownloadBusy(id: StoreRunnerId): boolean {
  const activeRunner = runtimeHooks.getActiveDownloadRunner?.()
  if (!activeRunner) return false
  return activeRunner === STORE_RUNNER_SPECS[id].activeDownloadRunner
}

async function downloadAndVerifyBinary(
  id: StoreRunnerId,
  tag: string,
  asset: GitHubReleaseAsset
): Promise<{ binaryPath: string; versionDir: string; versionOutput: string }> {
  if (!isTrustedGitHubDownloadUrl(asset.browser_download_url)) {
    throw new Error(
      `URL de download fora dos domínios oficiais do GitHub: ${asset.browser_download_url}`
    )
  }

  const platform = runtimeHooks.platform || process.platform
  const minBytes = runtimeHooks.minBinaryBytes ?? DEFAULT_MIN_BINARY_BYTES
  const sanitizedTag = sanitizeRunnerTag(tag)
  const versionDir = join(getStoreRunnersDir(), id, sanitizedTag)
  const finalPath = join(versionDir, getTargetExeName(id, platform))
  const tmpPath = `${finalPath}.download-${Date.now()}.tmp`

  mkdirSync(versionDir, { recursive: true })

  try {
    const fetchFn = runtimeHooks.fetchImpl || globalThis.fetch
    const response = await fetchFn(asset.browser_download_url, {
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': USER_AGENT
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    })

    if (response.url && !isTrustedGitHubDownloadUrl(response.url)) {
      throw new Error(
        `Redirecionamento bloqueado fora do GitHub oficial: ${response.url}`
      )
    }
    if (!response.ok) {
      throw new Error(
        `Falha ao baixar ${asset.name} (HTTP ${response.status}).`
      )
    }

    const hash = createHash('sha256')
    if (response.body) {
      const outStream = createWriteStream(tmpPath)
      const nodeReadable = Readable.fromWeb(
        response.body as unknown as Parameters<typeof Readable.fromWeb>[0]
      )
      nodeReadable.on('data', (chunk: Buffer) => {
        hash.update(chunk)
      })
      await pipeline(nodeReadable, outStream)
    } else if (typeof response.arrayBuffer === 'function') {
      const buffer = Buffer.from(await response.arrayBuffer())
      hash.update(buffer)
      writeFileSync(tmpPath, buffer)
    } else {
      throw new Error(`Resposta vazia ao baixar ${asset.name}.`)
    }

    const downloadedSize = statSync(tmpPath).size
    if (downloadedSize < minBytes) {
      throw new Error(
        `Arquivo baixado (${downloadedSize} bytes) está menor que o esperado.`
      )
    }

    if (
      typeof asset.digest === 'string' &&
      asset.digest.toLowerCase().startsWith('sha256:')
    ) {
      const expectedSha = asset.digest.slice('sha256:'.length).trim().toLowerCase()
      const actualSha = hash.digest('hex').toLowerCase()
      if (expectedSha && actualSha !== expectedSha) {
        throw new Error(
          `Falha de integridade SHA-256 ao validar ${asset.name}.`
        )
      }
    }

    if (platform !== 'win32') {
      chmodSync(tmpPath, 0o755)
    }

    if (existsSync(finalPath)) {
      rmSync(finalPath, { force: true })
    }
    renameSync(tmpPath, finalPath)

    const verifyFn = runtimeHooks.verifyBinaryImpl || defaultVerifyBinary
    const verification = await verifyFn(finalPath, id)
    if (!verification.ok) {
      throw new Error(
        `O binário ${STORE_RUNNER_SPECS[id].name} ${tag} falhou na verificação (--version): ${verification.error || 'erro desconhecido'}`
      )
    }

    return {
      binaryPath: finalPath,
      versionDir,
      versionOutput: verification.output || tag
    }
  } catch (error) {
    rmSync(tmpPath, { force: true })
    // Não remove o diretório caso a versão já estivesse ativa antes da tentativa
    const record = persistedState.runners[id]
    if (record?.activePath !== finalPath && record?.previousPath !== finalPath) {
      rmSync(versionDir, { recursive: true, force: true })
    }
    throw error
  }
}

function pruneUnusedVersions(id: StoreRunnerId): void {
  try {
    const runnerDir = join(getStoreRunnersDir(), id)
    if (!existsSync(runnerDir)) return
    const record = persistedState.runners[id]
    const keepDirs = new Set<string>()
    if (record?.activePath) keepDirs.add(dirname(record.activePath))
    if (record?.previousPath) keepDirs.add(dirname(record.previousPath))

    for (const entry of readdirSync(runnerDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const fullDir = join(runnerDir, entry.name)
      if (!keepDirs.has(fullDir)) {
        try {
          rmSync(fullDir, { recursive: true, force: true })
        } catch {
          // Pode estar em uso no Windows; será limpo na próxima atualização
        }
      }
    }
  } catch {
    // Limpeza best-effort
  }
}

async function checkSingleRunner(
  id: StoreRunnerId,
  options?: { autoApply?: boolean }
): Promise<GitHubReleasePayload | undefined> {
  const spec = STORE_RUNNER_SPECS[id]
  const record = getRunnerRecord(id)
  const now = new Date().toISOString()

  busyRunners.add(id)
  try {
    const release = await fetchLatestRelease(id)
    const latestTag = (release.tag_name || '').trim()
    const currentStatus = buildRunnerStatus(id)
    const compat = isCompatibleRunnerUpgrade(
      currentStatus.installedVersion,
      latestTag
    )

    record.latestVersion = latestTag
    record.publishedAt = release.published_at || record.publishedAt
    record.releaseUrl =
      release.html_url || `https://github.com/${spec.repository}/releases`
    record.checkedAt = now
    record.latestMajorBlocked = compat.majorBlocked ? latestTag : undefined

    if (currentStatus.source === 'custom') {
      record.message = `Binário personalizado configurado nas Configurações (${latestTag} disponível no GitHub).`
      savePersistedState()
      return release
    }

    if (compat.majorBlocked) {
      record.message = `Versão ${latestTag} exige atualização de linha major (bloqueada automaticamente para evitar quebras).`
      savePersistedState()
      return release
    }

    if (!compat.compatible) {
      record.message = `${spec.name} está atualizado na versão mais recente compatível (${currentStatus.installedVersion}).`
      savePersistedState()
      return release
    }

    record.message = `Nova versão ${latestTag} disponível no GitHub oficial (${spec.repository}).`
    savePersistedState()

    if (options?.autoApply && record.skippedVersion !== latestTag) {
      if (isRunnerDownloadBusy(id)) {
        record.message = `Download da ${spec.storeLabel} em andamento. A atualização ${latestTag} será aplicada depois.`
        savePersistedState()
        return release
      }
      await applyRunnerUpdate(id, release)
    }

    return release
  } catch (error) {
    record.checkedAt = now
    record.message =
      error instanceof Error
        ? error.message
        : `Não foi possível consultar atualizações de ${spec.name}.`
    savePersistedState()
    return undefined
  } finally {
    busyRunners.delete(id)
  }
}

async function applyRunnerUpdate(
  id: StoreRunnerId,
  prefetchedRelease?: GitHubReleasePayload
): Promise<void> {
  const spec = STORE_RUNNER_SPECS[id]
  const record = getRunnerRecord(id)
  const status = buildRunnerStatus(id)

  if (status.source === 'custom') {
    throw new Error(
      `${spec.name} está usando um binário personalizado configurado nas Configurações. Remova o caminho personalizado para usar o gerenciador automático.`
    )
  }

  if (isRunnerDownloadBusy(id)) {
    const busyMsg = `Há um download ativo da ${spec.storeLabel}. Aguarde terminar ou pause o download antes de atualizar o ${spec.name}.`
    record.message = busyMsg
    savePersistedState()
    throw new Error(busyMsg)
  }

  busyRunners.add(id)
  try {
    const release = prefetchedRelease || (await fetchLatestRelease(id))
    const latestTag = (release.tag_name || '').trim()
    const now = new Date().toISOString()

    record.latestVersion = latestTag
    record.publishedAt = release.published_at || record.publishedAt
    record.releaseUrl =
      release.html_url || `https://github.com/${spec.repository}/releases`
    record.checkedAt = now

    const compat = isCompatibleRunnerUpgrade(status.installedVersion, latestTag)
    record.latestMajorBlocked = compat.majorBlocked ? latestTag : undefined

    if (compat.majorBlocked) {
      const msg = `A versão ${latestTag} muda a linha major do ${spec.name} e foi bloqueada para proteger a compatibilidade com o Ghost.`
      record.message = msg
      savePersistedState()
      throw new Error(msg)
    }

    if (!compat.compatible) {
      record.message = `${spec.name} já está na versão mais recente compatível (${status.installedVersion}).`
      savePersistedState()
      return
    }

    const platform = runtimeHooks.platform || process.platform
    const arch = runtimeHooks.arch || process.arch
    const asset = selectRunnerReleaseAsset(id, release.assets, platform, arch)
    if (!asset) {
      throw new Error(
        `Release ${latestTag} de ${spec.name} não possui binário compatível para ${platform}/${arch}.`
      )
    }

    const { binaryPath } = await downloadAndVerifyBinary(id, latestTag, asset)

    // Revalida se um download da loja não começou durante o download do binário
    if (isRunnerDownloadBusy(id)) {
      const busyMsg = `Download da ${spec.storeLabel} iniciado durante a atualização. Ativação adiada por segurança.`
      record.message = busyMsg
      savePersistedState()
      throw new Error(busyMsg)
    }

    const currentManaged = resolveEffectiveManagedBinary(id)
    if (currentManaged && currentManaged.version !== latestTag) {
      record.previousVersion = currentManaged.version
      record.previousPath = currentManaged.path
    } else if (!currentManaged) {
      record.previousVersion = undefined
      record.previousPath = undefined
    }

    record.activeVersion = latestTag
    record.activePath = binaryPath
    record.skippedVersion = undefined
    record.message = `${spec.name} atualizado para ${latestTag} e verificado (--version OK).`
    persistedState.checkedAt = now
    savePersistedState()
    pruneUnusedVersions(id)

    runtimeHooks.logger?.info?.(
      `[StoreRunners] ${spec.name} atualizado para ${latestTag} (${binaryPath})`
    )
  } finally {
    busyRunners.delete(id)
  }
}

function rollbackSingleRunner(id: StoreRunnerId): void {
  const spec = STORE_RUNNER_SPECS[id]
  const record = getRunnerRecord(id)
  const status = buildRunnerStatus(id)

  if (status.source === 'custom') {
    throw new Error(
      `${spec.name} usa um binário personalizado configurado nas Configurações.`
    )
  }

  if (status.source !== 'managed') {
    throw new Error(
      `${spec.name} já está usando a versão padrão empacotada (${status.bundledVersion}).`
    )
  }

  if (isRunnerDownloadBusy(id)) {
    throw new Error(
      `Há um download ativo da ${spec.storeLabel}. Aguarde terminar antes de restaurar a versão do ${spec.name}.`
    )
  }

  const rolledBackFrom = status.installedVersion
  const bundledVersion = readBundledVersions()[id]

  if (
    record.previousVersion &&
    record.previousPath &&
    existsSync(record.previousPath) &&
    compareRunnerVersions(record.previousVersion, bundledVersion) > 0
  ) {
    record.activeVersion = record.previousVersion
    record.activePath = record.previousPath
    record.previousVersion = undefined
    record.previousPath = undefined
    record.skippedVersion = rolledBackFrom
    record.message = `${spec.name} restaurado para ${record.activeVersion}.`
  } else {
    record.activeVersion = undefined
    record.activePath = undefined
    record.previousVersion = undefined
    record.previousPath = undefined
    record.skippedVersion = rolledBackFrom
    record.message = `${spec.name} restaurado para a versão padrão empacotada (${bundledVersion}).`
  }

  savePersistedState()
  pruneUnusedVersions(id)

  runtimeHooks.logger?.info?.(
    `[StoreRunners] ${spec.name} restaurado (rollback de ${rolledBackFrom}).`
  )
}

export async function runStoreRunnersBackgroundCheck(
  options?: { force?: boolean; autoApply?: boolean }
): Promise<StoreRunnersState> {
  const now = Date.now()
  const lastCheck = persistedState.checkedAt
    ? Date.parse(persistedState.checkedAt)
    : 0
  const isStale = !lastCheck || now - lastCheck >= CHECK_INTERVAL_MS

  if (!options?.force && !isStale) {
    return getStoreRunnersState()
  }

  const autoApply = options?.autoApply ?? persistedState.automatic
  await Promise.allSettled(
    STORE_RUNNER_ORDER.map((id) => checkSingleRunner(id, { autoApply }))
  )
  persistedState.checkedAt = new Date().toISOString()
  savePersistedState()
  return getStoreRunnersState()
}

export function initializeStoreRunners(
  rootDir: string,
  hooks?: StoreRunnersRuntimeHooks,
  options?: { skipBackgroundSchedule?: boolean }
): StoreRunnersState {
  storageRootDir = rootDir
  runtimeHooks = hooks || {}
  bundledTagsCache = null
  loadPersistedState()

  // Valida se caminhos gerenciados salvos ainda existem em disco
  let mutated = false
  for (const id of STORE_RUNNER_ORDER) {
    const rec = persistedState.runners[id]
    if (rec?.activePath && !existsSync(rec.activePath)) {
      rec.activePath = undefined
      rec.activeVersion = undefined
      mutated = true
    }
    if (rec?.previousPath && !existsSync(rec.previousPath)) {
      rec.previousPath = undefined
      rec.previousVersion = undefined
      mutated = true
    }
  }
  if (mutated) {
    savePersistedState()
  }

  if (startupTimer) {
    clearTimeout(startupTimer)
    startupTimer = undefined
  }
  if (periodicTimer) {
    clearInterval(periodicTimer)
    periodicTimer = undefined
  }

  if (!options?.skipBackgroundSchedule) {
    startupTimer = setTimeout(() => {
      if (persistedState.automatic) {
        void runStoreRunnersBackgroundCheck({ autoApply: true }).catch(() => {})
      }
    }, STARTUP_CHECK_DELAY_MS)
    startupTimer.unref?.()

    periodicTimer = setInterval(() => {
      if (persistedState.automatic) {
        void runStoreRunnersBackgroundCheck({ autoApply: true }).catch(() => {})
      }
    }, CHECK_INTERVAL_MS)
    periodicTimer.unref?.()
  }

  return getStoreRunnersState()
}

export function disposeStoreRunnersTimers(): void {
  if (startupTimer) {
    clearTimeout(startupTimer)
    startupTimer = undefined
  }
  if (periodicTimer) {
    clearInterval(periodicTimer)
    periodicTimer = undefined
  }
}

export async function storeRunnerAction(
  action: StoreRunnerAction
): Promise<StoreRunnersState> {
  switch (action.type) {
    case 'check': {
      const targets = action.id ? [action.id] : STORE_RUNNER_ORDER
      await Promise.allSettled(
        targets.map((id) => checkSingleRunner(id, { autoApply: false }))
      )
      persistedState.checkedAt = new Date().toISOString()
      savePersistedState()
      return getStoreRunnersState()
    }

    case 'update': {
      const targets = action.id ? [action.id] : STORE_RUNNER_ORDER
      if (action.id) {
        await applyRunnerUpdate(action.id)
      } else {
        const errors: string[] = []
        for (const id of targets) {
          const status = buildRunnerStatus(id)
          if (status.source === 'custom') continue
          if (status.latestVersion && !status.updateAvailable) continue
          try {
            const release = await fetchLatestRelease(id)
            const latestTag = (release.tag_name || '').trim()
            const compat = isCompatibleRunnerUpgrade(
              status.installedVersion,
              latestTag
            )
            if (compat.compatible) {
              await applyRunnerUpdate(id, release)
            } else {
              const rec = getRunnerRecord(id)
              rec.latestVersion = latestTag
              rec.latestMajorBlocked = compat.majorBlocked
                ? latestTag
                : undefined
              rec.publishedAt = release.published_at || rec.publishedAt
              rec.releaseUrl =
                release.html_url ||
                `https://github.com/${STORE_RUNNER_SPECS[id].repository}/releases`
              rec.checkedAt = new Date().toISOString()
              savePersistedState()
            }
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error)
            if (!/já está na versão mais recente/i.test(msg)) {
              errors.push(`${STORE_RUNNER_SPECS[id].name}: ${msg}`)
            }
          }
        }
        if (errors.length > 0) {
          throw new Error(errors.join(' · '))
        }
      }
      return getStoreRunnersState()
    }

    case 'rollback': {
      rollbackSingleRunner(action.id)
      return getStoreRunnersState()
    }

    case 'set-automatic': {
      persistedState.automatic = Boolean(action.automatic)
      savePersistedState()
      if (persistedState.automatic) {
        await runStoreRunnersBackgroundCheck({ force: true, autoApply: true })
      }
      return getStoreRunnersState()
    }
  }
}
