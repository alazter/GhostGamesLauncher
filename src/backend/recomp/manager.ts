/**
 * Instalação, atualização e lançamento de recomps no Ghost.
 *
 * O catálogo vem do RecompLauncher (https://github.com/elripalda/RecompLauncher, GPL-3.0),
 * mas tudo o que é feito no PC segue só o que foi definido no Ghost: pasta de instalação,
 * pasta de ROMs e a associação de cada recomp com sua ROM.
 */
import { spawn } from 'child_process'
import { watch, type FSWatcher } from 'fs'
import { createHash, randomUUID } from 'crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'graceful-fs'
import {
  copyFile,
  cp,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from 'fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { app, dialog } from 'electron'
import { userDataPath } from 'backend/constants/paths'
import { logError, logInfo, logWarning, LogPrefix } from 'backend/logger'
import { sendFrontendMessage } from 'backend/ipc'
import { libraryStore } from 'backend/storeManagers/sideload/electronStores'
import { extractGame } from 'backend/plugins/externalFiles'
import { gameDirectoryName } from 'backend/plugins/installDirectory'
import { inside } from 'backend/plugins/externalPolicy'
import {
  GHOST_MANIFEST_FILENAME,
  readGhostManifest
} from 'backend/plugins/ghostManifest'
import { ExternalGames } from 'backend/plugins/externalGames'
import { gameOverridesStore } from 'backend/game_overrides/electronStores'
import type { GameInfo } from 'common/types'
import type {
  RecompVersionInfo,
  RecompEntry,
  RecompFeedback,
  RecompInstalled,
  RecompJob,
  RecompListItem,
  RecompListQuery,
  RecompListResult,
  RecompRomMatch,
  RecompSettings,
  RecompState,
  RecompUpstream
} from 'common/types/recomp'
import { fromManifest, RecompCatalog } from './catalog'
import {
  buildSwitchGameFolder,
  chooseSwitchUpdate,
  findProdKeys,
  readySwitchFolder,
  versionsInLabel
} from './switchGame'
import {
  isArchiveRom,
  matchRom,
  readRomIds,
  scanRomFolder,
  type RomFile
} from './roms'

const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000
const PREPARE_IDLE_LIMIT_MS = 60 * 60 * 1000
const MARKER = '.ghost-recomp.json'
/** Códigos de cor do terminal (ESC[...m) impressos pelo passo de preparo. */
const ANSI_COLORS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const USER_AGENT = 'GhostGamesLauncher-Recomp/1.0'

type StoredUpstream = Omit<
  RecompUpstream,
  'updateAvailable' | 'busy' | 'message'
>

interface StoredState {
  settings: RecompSettings
  installed: Record<string, RecompInstalled>
  /** Release do RecompLauncher (projeto original) em que o addon está sincronizado. */
  upstream: StoredUpstream
  /** Falhas de instalação/preparo: ficam na página Downloads (com log e código) até o usuário dispensar. */
  failures?: Record<string, RecompJob>
  /** Marca a migração que desligou a atualização automática que vinha ligada por padrão. */
  autoUpdateDefaultOff?: boolean
}

/** Código único de uma falha, para o usuário citar ao pedir ajuda (ex.: RCP-20261209-3F9A1C). */
export const recompErrorCode = (when = new Date()) =>
  `RCP-${when.toISOString().slice(0, 10).replace(/-/g, '')}-${randomUUID()
    .replace(/-/g, '')
    .slice(0, 6)
    .toUpperCase()}`

const JOB_LOG_LIMIT = 400

export const RECOMP_UPSTREAM_REPO = 'elripalda/RecompLauncher'

const defaultSettings = (): RecompSettings => ({
  enabled: true,
  installDirectory: '',
  romsDirectory: '',
  // Desligado por padrão: o usuário liga em Configurações de Buscar Jogos → Recomp.
  autoUpdate: false,
  manualRoms: {}
})

const ROM_SETTLE_MS = 20000
const FEEDBACK_TTL = 15 * 60 * 1000

type JsonObject = Record<string, unknown>
type RecompFeedbackVerdict = RecompFeedback['reports'][number]['verdict']
/** Respostas da API do recomplauncher.com: qualquer coisa que não seja objeto vira `{}`. */
const asObject = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {}

export const recompAppName = (id: string) => `recomp-${id}`

/**
 * Nome que o usuário deu ao jogo (Configurações do jogo → Nome). Regra do Ghost: esse nome nunca é
 * trocado por atualização, reparo ou reindexação.
 */
function userTitle(appName: string): string | undefined {
  try {
    const overrides = gameOverridesStore.get('overrides', {}) as Record<
      string,
      { title?: string } | undefined
    >
    const title = overrides[appName]?.title?.trim()
    return title || undefined
  } catch {
    return undefined
  }
}

const SWITCH_ANY = /\.(nsp|xci|nsz|xcz)$/i

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

function placeholders(
  install: string,
  rom?: string,
  data?: string,
  inputs: Record<string, string> = {}
) {
  const env = process.env
  return {
    ...Object.fromEntries(
      Object.entries(inputs).map(([id, value]) => [`{input:${id}}`, value])
    ),
    '{install}': install,
    '{data}': data || join(install, 'recompdata'),
    '{game}': rom || '',
    '{input:game}': rom || '',
    '{local}':
      env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local'),
    '{appdata}': app.getPath('appData'),
    '{config}': app.getPath('appData'),
    '{documents}': app.getPath('documents'),
    '{home}': app.getPath('home'),
    '{pad}': 'xbox'
  } as Record<string, string>
}

export function fillPlaceholders(
  value: string,
  install: string,
  rom?: string,
  data?: string,
  inputs?: Record<string, string>
): string {
  const map = placeholders(install, rom, data, inputs)
  return value.replace(/\{[a-z]+(?::[a-z0-9_.-]+)?\}/gi, (token) =>
    token in map ? map[token] : token
  )
}

/**
 * Texto de busca: sem acento, sem apóstrofo e sem pontuação. Assim "majoras mask" acha "Majora's Mask",
 * "mario kart world" acha o MKW Recomp (pelo nome do jogo) e "mariokart" acha "Mario Kart".
 */
const searchText = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/**
 * Argumentos com os marcadores trocados. Argumento que cita uma entrada opcional não preenchida
 * (ex.: `--firmware={input:firmware}`) sai da lista, em vez de ir com o marcador cru.
 */
function fillArgs(
  args: string[],
  install: string,
  rom?: string,
  data?: string,
  inputs: Record<string, string> = {}
) {
  return args
    .filter((arg) =>
      [...arg.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)].every(
        ([, id]) => id === 'game' || !!inputs[id]
      )
    )
    .map((arg) => fillPlaceholders(arg, install, rom, data, inputs))
}

const needsRomInArgs = (values: string[]) =>
  values.some(
    (value) => value.includes('{game}') || value.includes('{input:game}')
  )

export class RecompManager {
  private static instance?: RecompManager
  static get(): RecompManager {
    if (!this.instance) this.instance = new RecompManager()
    return this.instance
  }

  private readonly root = join(userDataPath, 'recomp')
  private readonly stateFile = join(this.root, 'state.json')
  readonly catalog = new RecompCatalog(this.root)
  private state: StoredState = {
    settings: defaultSettings(),
    installed: {},
    upstream: {},
    autoUpdateDefaultOff: true
  }
  private upstreamBusy = false
  private upstreamMessage?: string
  private jobs: Record<string, RecompJob> = {}
  private queue: Array<{ id: string; kind: 'install' | 'update' | 'rom' }> = []
  private running = false
  /** Recomp sendo instalado agora (o primeiro da fila). */
  private current?: string
  private controllers = new Map<string, AbortController>()
  private romFiles?: Promise<RomFile[]>
  private matches = new Map<string, RecompRomMatch | null>()
  private timer?: ReturnType<typeof setInterval>
  /** repairLibrary roda uma vez por sessão (e depois de cada instalação). */
  private repaired = false

  private constructor() {
    this.load()
  }

  /**
   * Relê o state.json depois de restaurar um backup. Sem isto o estado em
   * memória sobrescreveria o arquivo restaurado na próxima gravação.
   */
  reloadAfterRestore(): boolean {
    if (this.running || this.queue.length) return false
    this.jobs = {}
    this.matches.clear()
    this.romFiles = undefined
    this.repaired = false
    this.load()
    this.emit()
    return true
  }

  private load() {
    try {
      if (existsSync(this.stateFile)) {
        const data = JSON.parse(
          readFileSync(this.stateFile, 'utf8')
        ) as Partial<StoredState>
        this.state = {
          settings: {
            ...defaultSettings(),
            ...data.settings,
            manualRoms: { ...data.settings?.manualRoms },
            // A atualização automática vinha ligada por padrão; ela passa a ser escolha do usuário (uma vez).
            ...(data.autoUpdateDefaultOff ? {} : { autoUpdate: false }),
            ignoredRoms: { ...data.settings?.ignoredRoms }
          },
          installed: data.installed || {},
          upstream: data.upstream || {},
          autoUpdateDefaultOff: true,
          failures: data.failures || {}
        }
        for (const [id, job] of Object.entries(this.state.failures || {}))
          this.jobs[id] = job
      }
    } catch (error) {
      logWarning(
        `[Recomp] Estado ilegível, recomeçando: ${String(error)}`,
        LogPrefix.Backend
      )
    }
  }

  private save() {
    mkdirSync(this.root, { recursive: true })
    const temp = `${this.stateFile}.tmp`
    writeFileSync(temp, JSON.stringify(this.state, null, 2))
    renameSync(temp, this.stateFile)
  }

  private emit() {
    try {
      sendFrontendMessage('recomp-updated', this.getState())
    } catch {
      /* janela fechada */
    }
  }

  init() {
    // Primeira consulta pouco depois da abertura; depois a cada 6h.
    const tick = () =>
      void this.checkForUpdates().catch((error) =>
        logWarning(
          `[Recomp] Verificação de atualizações falhou: ${String(error)}`,
          LogPrefix.Backend
        )
      )
    setTimeout(tick, 45000).unref?.()
    this.timer = setInterval(tick, UPDATE_INTERVAL_MS)
    this.timer.unref?.()
    this.watchRoms()
  }

  private romWatcher?: FSWatcher
  private romWatchTimer?: ReturnType<typeof setTimeout>

  /**
   * Acompanha a pasta de ROMs: quando entra uma ROM nova, o Ghost refaz a varredura, associa ao recomp instalado
   * que estava sem ROM (ou sem preparo) e roda o preparo sozinho.
   */
  private watchRoms() {
    this.romWatcher?.close()
    this.romWatcher = undefined
    clearTimeout(this.romWatchTimer)
    const folder = this.state.settings.romsDirectory
    if (!this.state.settings.enabled || !folder || !existsSync(folder)) return
    try {
      this.romWatcher = watch(folder, { recursive: true }, (_event, file) => {
        // Downloads e cópias em andamento: espera o arquivo final.
        if (
          file &&
          /\.(part|tmp|crdownload|download|!qb|aria2)$/i.test(String(file))
        )
          return
        clearTimeout(this.romWatchTimer)
        // Espera a pasta ficar 20s quieta, para não pegar uma ROM ainda sendo copiada.
        this.romWatchTimer = setTimeout(
          () => void this.onRomsChanged(),
          ROM_SETTLE_MS
        )
      })
      this.romWatcher.on('error', (error) => {
        logWarning(
          `[Recomp] Monitor da pasta de ROMs parou: ${String(error)}`,
          LogPrefix.Backend
        )
        this.romWatcher?.close()
        this.romWatcher = undefined
      })
    } catch (error) {
      logWarning(
        `[Recomp] Não foi possível monitorar a pasta de ROMs: ${String(error)}`,
        LogPrefix.Backend
      )
    }
  }

  private async onRomsChanged() {
    this.rescanRoms()
    const busy = [
      'queued',
      'downloading',
      'verifying',
      'extracting',
      'preparing'
    ]
    for (const installed of Object.values(this.state.installed)) {
      const entry = this.catalog.entry(installed.id)
      if (!entry || entry.romHow === 'none' || entry.romHow === 'self') continue
      if (busy.includes(this.jobs[installed.id]?.status ?? '')) continue
      const romOk = Boolean(installed.rom && existsSync(installed.rom))
      if (installed.prepared && romOk) continue
      const rom = await this.romFor(entry).catch(() => undefined)
      if (!rom) continue
      logInfo(
        `[Recomp] ROM nova para ${entry.name}: ${rom.path}`,
        LogPrefix.Backend
      )
      this.enqueue(entry.id, 'rom')
    }
    this.emit()
  }

  isConfigured() {
    const { installDirectory, romsDirectory } = this.state.settings
    return Boolean(installDirectory && romsDirectory)
  }

  getState(): RecompState {
    this.reconcile()
    const cache = this.catalog.current()
    const counts = new Map<string, number>()
    for (const entry of this.catalog.entries())
      counts.set(entry.origin, (counts.get(entry.origin) || 0) + 1)
    const upstream = this.state.upstream
    return {
      upstream: {
        ...upstream,
        updateAvailable: Boolean(
          upstream.latest && upstream.installed !== upstream.latest
        ),
        busy: this.upstreamBusy,
        message: this.upstreamMessage
      },
      configured: this.isConfigured(),
      settings: this.state.settings,
      catalogUpdatedAt: cache?.updated,
      catalogCheckedAt: cache?.fetchedAt,
      catalogError: this.catalog.lastError,
      catalogWarning: cache?.warning,
      installed: this.state.installed,
      jobs: this.jobsWithPositions(),
      origins: (cache?.origins || [])
        .filter((origin) => counts.has(origin.id))
        .map((origin) => ({ ...origin, count: counts.get(origin.id) || 0 }))
    }
  }

  /**
   * Conserta cards de recomp que outro processo sobrescreveu com dados de outro jogo. Aconteceu com
   * Mario Kart World × Ocarina of Time: um manifesto do Ghost gravado na pasta-raiz dos recomps fazia o
   * Longshot.exe "pertencer" ao card do Mario Kart World. A fonte da verdade é o estado do RecompManager
   * (pasta, executável e id de cada recomp instalado).
   */
  private repairLibrary() {
    const root = this.state.settings.installDirectory
    if (root) {
      const manifest = readGhostManifest(root)
      if (manifest?.ghostAppId.startsWith('recomp-')) {
        try {
          unlinkSync(join(root, GHOST_MANIFEST_FILENAME))
          logWarning(
            `[Recomp] Manifesto de ${manifest.ghostAppId} removido da pasta-raiz dos recomps (${root}).`,
            LogPrefix.Backend
          )
        } catch {
          /* sem permissão: o filtro do findManifestForExecutable já ignora */
        }
      }
    }
    const library = libraryStore.get('games', [])
    for (const installed of Object.values(this.state.installed)) {
      const game = library.find((item) => item.app_name === installed.appName)
      if (!game) continue
      const exe = game.install?.executable || ''
      const broken =
        game.install?.recompId !== installed.id ||
        resolve(game.install?.install_path || '.').toLowerCase() !==
          resolve(installed.directory).toLowerCase() ||
        !exe ||
        !(
          resolve(exe).toLowerCase() ===
            resolve(installed.executable).toLowerCase() ||
          inside(installed.directory, exe)
        )
      const custom = userTitle(installed.appName)
      if (!broken && custom && game.title !== custom) {
        libraryStore.set(
          'games',
          libraryStore
            .get('games', [])
            .map((item) =>
              item.app_name === installed.appName
                ? { ...item, title: custom }
                : item
            )
        )
      }
      if (broken) {
        const entry = this.catalog.entry(installed.id)
        if (!entry) continue
        logWarning(
          `[Recomp] Card de ${entry.name} apontava para outro jogo (${exe || 'sem executável'}); refeito a partir da instalação.`,
          LogPrefix.Backend
        )
        this.registerInLibrary(entry, installed, true)
      }
      try {
        const entry = this.catalog.entry(installed.id)
        ExternalGames.getInstance().repairInstallation(
          installed.appName,
          installed.directory,
          broken ? installed.executable : exe,
          {
            title: custom || entry?.name || game.title,
            version: installed.version,
            providerId: 'recomp',
            providerName: 'Recomps',
            sourceDate:
              installed.releasedAt ||
              (entry?.tag === installed.tag ? entry?.releasedAt : undefined)
          }
        )
      } catch {
        /* ExternalGames indisponível (testes) */
      }
    }
  }

  /** Remove instalações apagadas por fora (desinstaladas pela Biblioteca ou pasta removida). */
  private reconcile() {
    if (!this.repaired) {
      this.repaired = true
      this.repairLibrary()
      void this.syncSaves()
    }
    const library = libraryStore.get('games', [])
    let changed = false
    for (const [id, installed] of Object.entries(this.state.installed)) {
      const inLibrary = library.some(
        (game) =>
          game.app_name === installed.appName && game.is_installed !== false
      )
      if (!inLibrary || !existsSync(installed.directory)) {
        delete this.state.installed[id]
        changed = true
      }
    }
    if (changed) this.save()
  }

  async saveSettings(next: Partial<RecompSettings>): Promise<RecompState> {
    const settings = { ...this.state.settings, ...next }
    for (const key of ['installDirectory', 'romsDirectory'] as const) {
      if (settings[key]) {
        settings[key] = resolve(settings[key])
        await mkdir(settings[key], { recursive: true })
      }
    }
    if (
      settings.installDirectory &&
      settings.romsDirectory &&
      resolve(settings.installDirectory) === resolve(settings.romsDirectory)
    )
      throw new Error(
        'Use pastas diferentes para instalar os recomps e para as ROMs.'
      )
    const romsChanged =
      settings.romsDirectory !== this.state.settings.romsDirectory
    this.state.settings = settings
    this.save()
    if (romsChanged) this.rescanRoms()
    this.watchRoms()
    if (romsChanged) void this.onRomsChanged()
    this.emit()
    return this.getState()
  }

  /**
   * Seletor de pasta. Abre no caminho já definido (o digitado no setup ou o salvo), subindo até a primeira pasta
   * que existe. As duas pastas usam o seletor de pastas do Windows.
   */
  async pickFolder(
    kind: 'install' | 'roms',
    current?: string
  ): Promise<string | undefined> {
    const saved =
      kind === 'install'
        ? this.state.settings.installDirectory
        : this.state.settings.romsDirectory
    let start = (current || saved || '').trim()
    while (start && !existsSync(start) && dirname(start) !== start)
      start = dirname(start)
    if (start && !existsSync(start)) start = ''
    if (kind === 'install') {
      const result = await dialog.showOpenDialog({
        title: 'Pasta onde os recomps serão instalados',
        defaultPath: start || undefined,
        properties: ['openDirectory', 'createDirectory']
      })
      return result.canceled ? undefined : result.filePaths[0]
    }
    // Seletor de pasta do Windows: escolhe a pasta (ex.: RetroBat/roms) e confirma no botão.
    // A janela de arquivos não deixa escolher uma pasta, só abri-la; por isso a de pastas aqui.
    const result = await dialog.showOpenDialog({
      title:
        'Escolha a sua pasta de ROMs (pode ser a principal, com as subpastas por console)',
      defaultPath: start || undefined,
      buttonLabel: 'Usar esta pasta de ROMs',
      properties: ['openDirectory', 'dontAddToRecent']
    })
    return result.canceled ? undefined : result.filePaths[0]
  }

  rescanRoms() {
    this.romFiles = undefined
    this.matches.clear()
  }

  private files(): Promise<RomFile[]> {
    const folder = this.state.settings.romsDirectory
    if (!folder || !existsSync(folder)) return Promise.resolve([])
    if (!this.romFiles) this.romFiles = scanRomFolder(folder).catch(() => [])
    return this.romFiles
  }

  async romFor(entry: RecompEntry): Promise<RecompRomMatch | undefined> {
    const manual = this.state.settings.manualRoms[entry.id]
    if (manual && existsSync(manual))
      return { path: manual, method: 'manual', confidence: 1 }
    if (this.matches.has(entry.id))
      return this.matches.get(entry.id) || undefined
    const ignored = new Set(this.state.settings.ignoredRoms?.[entry.id] || [])
    const files = (await this.files()).filter((file) => !ignored.has(file.path))
    const match = await matchRom(entry, files)
    this.matches.set(entry.id, match || null)
    return match
  }

  async setManualRom(id: string, path?: string): Promise<RecompState> {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    let chosen = path
    if (chosen === undefined) {
      const current = this.state.settings.manualRoms[id]
      const manualDir = current ? dirname(current) : undefined
      const filters = entry.romExtensions.length
        ? [
            // .zip/.7z também valem: o Ghost extrai a ROM na hora de usar.
            {
              name: `ROM / imagem (${entry.romExtensions.join(', ')}, zip, 7z)`,
              extensions: [...new Set([...entry.romExtensions, 'zip', '7z'])]
            },
            { name: 'Todos os arquivos', extensions: ['*'] }
          ]
        : undefined
      const result = await dialog.showOpenDialog({
        title: `ROM de ${entry.game}`,
        defaultPath:
          (manualDir && existsSync(manualDir)
            ? manualDir
            : this.state.settings.romsDirectory) || undefined,
        // No Windows/Linux, openFile + openDirectory vira seletor só de pasta e esconde as ROMs.
        properties:
          entry.romAcceptsFolder && process.platform === 'darwin'
            ? ['openFile', 'openDirectory']
            : ['openFile'],
        filters
      })
      if (result.canceled || !result.filePaths[0]) return this.getState()
      chosen = result.filePaths[0]
    }
    if (chosen) this.state.settings.manualRoms[id] = resolve(chosen)
    else delete this.state.settings.manualRoms[id]
    this.matches.delete(id)
    this.save()
    // Se já está instalado, aplica a nova ROM (copia para a pasta ou refaz o preparo).
    if (chosen && this.state.installed[id]) this.enqueue(id, 'rom')
    this.emit()
    return this.getState()
  }

  private scores?: { at: number; data: JsonObject }
  private feedbackCache = new Map<
    string,
    { at: number; data: RecompFeedback | null }
  >()

  /**
   * Avaliações dos jogadores (as mesmas do RecompLauncher): nota da versão atual e geral, por sistema, e os
   * relatos mais recentes. Vem da API pública do recomplauncher.com, guardado por 15 minutos.
   */
  async feedback(id: string): Promise<RecompFeedback | null> {
    const cached = this.feedbackCache.get(id)
    if (cached && Date.now() - cached.at < FEEDBACK_TTL) return cached.data
    const get = async (path: string) => {
      const response = await fetch(`https://recomplauncher.com${path}`, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000)
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return asObject(await response.json())
    }
    try {
      if (!this.scores || Date.now() - this.scores.at > FEEDBACK_TTL)
        this.scores = {
          at: Date.now(),
          data: asObject((await get('/api/play.php?a=scores')).pc)
        }
      const score = asObject(this.scores.data[id])
      const [reports, interest] = await Promise.all([
        get(`/api/pc.php?a=feedback&id=${encodeURIComponent(id)}`).catch(
          (): JsonObject => ({})
        ),
        get(`/api/pc.php?a=interest&id=${encodeURIComponent(id)}`).catch(
          (): JsonObject => ({})
        )
      ])
      const number = (value: unknown) =>
        typeof value === 'number' && Number.isFinite(value) ? value : undefined
      const text = (value: unknown) =>
        typeof value === 'string' || typeof value === 'number'
          ? String(value)
          : ''
      const cur = asObject(score.cur)
      const verdicts = asObject(score.verdicts ?? reports.counts)
      const isVerdict = (value: unknown): value is RecompFeedbackVerdict =>
        value === 'runs' || value === 'issues' || value === 'broken'
      const data: RecompFeedback = {
        score: number(cur.score) ?? number(score.score),
        allScore: number(score.all) ?? number(score.score),
        total:
          number(score.n) ??
          (number(verdicts.runs) || 0) +
            (number(verdicts.issues) || 0) +
            (number(verdicts.broken) || 0),
        verdicts: {
          runs: number(verdicts.runs) || 0,
          issues: number(verdicts.issues) || 0,
          broken: number(verdicts.broken) || 0
        },
        current: cur.version
          ? {
              version: text(cur.version),
              score: number(cur.score) || 0,
              total: number(cur.n) || 0
            }
          : undefined,
        systems: Object.entries(asObject(score.sys))
          .map(([system, value]) => {
            const entry = asObject(value)
            return {
              id: system,
              score: number(entry.score) || 0,
              total: number(entry.n) || 0
            }
          })
          .filter((system) => system.total > 0)
          .sort((a, b) => b.total - a.total),
        reports: (Array.isArray(reports.items)
          ? (reports.items as unknown[])
          : []
        )
          .map(asObject)
          .filter((item) => isVerdict(item.verdict))
          .slice(0, 60)
          .map((item) => ({
            verdict: item.verdict as RecompFeedbackVerdict,
            system: text(item.sys),
            version: text(item.version),
            specs: text(item.specs),
            note:
              typeof item.note === 'string' && item.note.trim()
                ? item.note.trim()
                : undefined,
            when: text(item.when)
          })),
        interest: number(interest.n)
      }
      const empty =
        data.total === 0 && !data.reports.length && data.interest === undefined
      this.feedbackCache.set(id, { at: Date.now(), data: empty ? null : data })
      return empty ? null : data
    } catch (error) {
      logWarning(
        [`[Recomp] Avaliações de ${id} indisponíveis:`, error],
        LogPrefix.Backend
      )
      return cached?.data ?? null
    }
  }

  /**
   * Desfaz a ROM associada ao recomp: a escolhida à mão é esquecida; a achada sozinha na pasta passa a ser
   * ignorada para este recomp (outras ROMs da pasta continuam valendo).
   */
  async clearRom(id: string): Promise<RecompState> {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    const settings = this.state.settings
    if (settings.manualRoms[id]) delete settings.manualRoms[id]
    else {
      const current = await this.romFor(entry)
      if (current) {
        const ignoredRoms = (settings.ignoredRoms ||= {})
        ignoredRoms[id] = [
          ...new Set([...(ignoredRoms[id] || []), current.path])
        ]
      }
    }
    this.matches.delete(id)
    this.save()
    this.emit()
    return this.getState()
  }

  async list(query: RecompListQuery): Promise<RecompListResult> {
    if (!this.catalog.current()) await this.catalog.refresh()
    else if (this.catalog.isStale())
      void this.catalog.refresh().then(() => this.emit())
    const pageSize = Math.min(Math.max(query.pageSize || 60, 1), 200)
    const page = Math.max(query.page || 1, 1)
    const words = searchText(query.query || '')
      .split(' ')
      .filter(Boolean)
    const all = this.catalog.entries().filter((entry) => {
      if (query.origin && entry.origin !== query.origin) return false
      if (query.onlyInstalled && !this.state.installed[entry.id]) return false
      return true
    })
    // Busca pelo jogo ou pelo projeto recomp (nome, repositório do GitHub, autor, etiquetas).
    const matches = (entry: RecompEntry) => {
      const haystack = searchText(
        [
          entry.name,
          entry.game,
          entry.id,
          entry.repo,
          entry.repo.split('/').pop() || '',
          entry.originName,
          entry.author || '',
          ...(entry.tags || [])
        ].join(' ')
      )
      const compact = haystack.replace(/ /g, '')
      return words.every(
        (word) => haystack.includes(word) || compact.includes(word)
      )
    }
    let entries = words.length ? all.filter(matches) : all
    // Achou pelo nome do projeto? Traz também as outras versões (projetos) do mesmo jogo.
    if (words.length && entries.length) {
      const games = new Set(entries.map((entry) => searchText(entry.game)))
      const found = new Set(entries.map((entry) => entry.id))
      entries = [
        ...entries,
        ...all.filter(
          (entry) => !found.has(entry.id) && games.has(searchText(entry.game))
        )
      ]
    }
    if (query.onlyWithRom) {
      const withRom: RecompEntry[] = []
      for (const entry of entries)
        if (await this.romFor(entry)) withRom.push(entry)
      entries = withRom
    }
    // Instalados, recomendados e com ROM encontrada primeiro; depois os mais baixados.
    const files = await this.files()
    const hasRom = new Map<string, boolean>()
    if (files.length && !query.onlyWithRom)
      for (const entry of entries.slice(0, 400))
        hasRom.set(entry.id, Boolean(await this.romFor(entry)))
    entries = [...entries].sort(
      (a, b) =>
        Number(Boolean(this.state.installed[b.id])) -
          Number(Boolean(this.state.installed[a.id])) ||
        // O mais bem avaliado do RecompLauncher vem antes das outras versões do mesmo jogo.
        Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
        Number(Boolean(hasRom.get(b.id))) - Number(Boolean(hasRom.get(a.id))) ||
        Number(b.supported) - Number(a.supported) ||
        (b.downloads || 0) - (a.downloads || 0)
    )
    const slice = entries.slice((page - 1) * pageSize, page * pageSize)
    const items: RecompListItem[] = []
    for (const entry of slice) {
      const installed = this.state.installed[entry.id]
      items.push({
        ...entry,
        rom: await this.romFor(entry),
        installed,
        updateAvailable: Boolean(
          installed && entry.tag && installed.tag !== entry.tag
        )
      })
    }
    return { items, total: entries.length, page, pageSize }
  }

  async refreshCatalog(): Promise<RecompState> {
    await this.catalog.refresh(true)
    this.rescanRoms()
    this.emit()
    return this.getState()
  }

  /** Consulta a release mais nova do RecompLauncher (inclui betas, que é como o projeto publica). */
  async checkUpstream(): Promise<RecompState> {
    try {
      const response = await fetch(
        `https://api.github.com/repos/${RECOMP_UPSTREAM_REPO}/releases?per_page=1`,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/vnd.github+json'
          },
          signal: AbortSignal.timeout(15000)
        }
      )
      if (!response.ok) throw new Error(`GitHub respondeu ${response.status}`)
      const [release] = (await response.json()) as Array<{
        tag_name?: string
        published_at?: string
        html_url?: string
        body?: string
      }>
      const upstream = this.state.upstream
      upstream.checkedAt = new Date().toISOString()
      if (release?.tag_name) {
        upstream.latest = release.tag_name
        upstream.publishedAt = release.published_at
        upstream.url = release.html_url
        upstream.notes =
          typeof release.body === 'string'
            ? release.body.slice(0, 1200)
            : undefined
      }
      this.upstreamMessage =
        upstream.latest && upstream.installed !== upstream.latest
          ? `Nova versão ${upstream.latest} do RecompLauncher publicada.`
          : 'O addon Recomp está sincronizado com a versão mais recente do RecompLauncher.'
      this.save()
    } catch (error) {
      this.upstreamMessage = `Consulta ao GitHub do RecompLauncher falhou: ${error instanceof Error ? error.message : String(error)}`
    }
    this.emit()
    return this.getState()
  }

  /**
   * Sincroniza o addon com a release publicada do RecompLauncher: baixa o catálogo de novo
   * e instala as versões novas dos recomps já instalados, com as pastas do Ghost.
   */
  async syncUpstream(): Promise<RecompState> {
    if (this.upstreamBusy) return this.getState()
    this.upstreamBusy = true
    this.emit()
    try {
      if (!this.state.upstream.latest) await this.checkUpstream()
      const cache = await this.catalog.refresh(true)
      if (!cache || this.catalog.lastError)
        throw new Error(this.catalog.lastError || 'Catálogo indisponível.')
      this.rescanRoms()
      const upstream = this.state.upstream
      if (upstream.latest && upstream.installed !== upstream.latest) {
        upstream.previous = upstream.installed
        upstream.installed = upstream.latest
        upstream.installedAt = new Date().toISOString()
      }
      this.save()
      const queued = this.state.settings.autoUpdate
        ? this.queueGameUpdates()
        : 0
      this.upstreamMessage = `Sincronizado com o RecompLauncher ${upstream.installed || ''}.${queued ? ` ${queued} recomp(s) sendo atualizado(s).` : ''}`
    } catch (error) {
      this.upstreamMessage = `Falha ao sincronizar com o RecompLauncher: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      this.upstreamBusy = false
      this.emit()
    }
    return this.getState()
  }

  /** Recomps instalados com tag nova no catálogo: entram no "atualização pendente" da Biblioteca. */
  /** Versão instalada de um recomp e a mais recente do catálogo do RecompLauncher (mesma fonte do app). */
  versionInfo(id: string): RecompVersionInfo | null {
    const installed = this.state.installed[id]
    if (!installed) return null
    const entry = this.catalog.entry(id)
    const busy = [
      'queued',
      'downloading',
      'verifying',
      'extracting',
      'preparing'
    ].includes(this.jobs[id]?.status ?? '')
    const sameRelease = Boolean(entry?.tag && entry.tag === installed.tag)
    return {
      id,
      installedTag: installed.tag,
      installedVersion: installed.version,
      installedReleasedAt:
        installed.releasedAt || (sameRelease ? entry?.releasedAt : undefined),
      installedAt: installed.installedAt,
      updatedAt: installed.updatedAt,
      latestTag: entry?.tag,
      latestVersion: entry?.version,
      latestReleasedAt: entry?.releasedAt,
      updateAvailable: Boolean(
        entry?.supported && entry.tag && !sameRelease && !busy
      ),
      updating: busy,
      catalogUpdatedAt: this.catalog.current()?.updated
    }
  }

  pendingUpdates(): string[] {
    if (!this.state.settings.enabled) return []
    return Object.values(this.state.installed)
      .filter((installed) => {
        // Qualquer trabalho em andamento (fila, download, instalação, recompilação) segue no filtro até terminar.
        const job = this.jobs[installed.id]
        const updating =
          Boolean(job) &&
          [
            'queued',
            'downloading',
            'verifying',
            'extracting',
            'preparing'
          ].includes(job.status)
        if (updating) return true
        const entry = this.catalog.entry(installed.id)
        // Update só termina com o jogo preparado: versão nova baixada mas ainda não recompilada também conta.
        // Todo recomp fica na página até terminar: inclusive o que ainda espera a ROM para ser preparado.
        const unprepared = installed.prepared === false
        return Boolean(
          (entry?.supported && entry.tag && entry.tag !== installed.tag) ||
          unprepared
        )
      })
      .map((installed) => installed.appName)
  }

  private queueGameUpdates(): number {
    let queued = 0
    for (const installed of Object.values(this.state.installed)) {
      const entry = this.catalog.entry(installed.id)
      if (!entry?.supported || !entry.tag || entry.tag === installed.tag)
        continue
      logInfo(
        `[Recomp] Atualização de ${entry.name}: ${installed.tag} → ${entry.tag}`,
        LogPrefix.Backend
      )
      this.enqueue(entry.id, 'update')
      queued++
    }
    return queued
  }

  /**
   * Atualiza o catálogo e instala as versões novas dos recomps instalados.
   * Com `install = false` só consulta: as versões novas aparecem como "atualização disponível" na Biblioteca.
   */
  async checkForUpdates(force = false, install = true): Promise<number> {
    // Addon desligado na página de Plugins: nada roda em segundo plano.
    if (!force && !this.state.settings.enabled) return 0
    await this.checkUpstream()
    const upstream = this.state.upstream
    // Instalar versões novas sozinho só com a opção ligada; senão elas só aparecem como update pendente.
    const auto = install && this.state.settings.autoUpdate
    // Release nova do projeto original: sincroniza o addon (catálogo + recomps instalados).
    if (
      auto &&
      upstream.latest &&
      upstream.installed &&
      upstream.installed !== upstream.latest
    ) {
      await this.syncUpstream()
      return Object.values(this.jobs).filter((job) => job.status === 'queued')
        .length
    }
    await this.catalog.refresh(force)
    if (upstream.latest && !upstream.installed && this.catalog.current()) {
      upstream.installed = upstream.latest
      upstream.installedAt = new Date().toISOString()
      this.save()
    }
    this.emit()
    return auto ? this.queueGameUpdates() : 0
  }

  install(id: string): RecompState {
    if (!this.isConfigured())
      throw new Error('Configure as pastas do Recomp antes de instalar.')
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported)
      throw new Error(
        entry.unsupportedReason || 'Este recomp ainda não é suportado.'
      )
    this.enqueue(id, this.state.installed[id] ? 'update' : 'install')
    return this.getState()
  }

  /** Aplica de novo a ROM e o preparo (botão Preparar). */
  reapply(id: string): RecompState {
    if (!this.state.installed[id]) throw new Error('Instale o recomp primeiro.')
    this.rescanRoms()
    this.enqueue(id, 'rom')
    return this.getState()
  }

  cancel(id: string): RecompState {
    this.queue = this.queue.filter((item) => item.id !== id)
    this.controllers.get(id)?.abort()
    if (this.jobs[id] && this.jobs[id].status === 'queued') delete this.jobs[id]
    this.emit()
    return this.getState()
  }

  /** Relatório da falha (ou do último job) para anexar a um pedido de ajuda: código, etapas, sistema e erro. */
  jobReport(id: string): string {
    const job = this.jobs[id] || this.state.failures?.[id]
    if (!job)
      throw new Error('Nenhum registro deste recomp na página Downloads.')
    const entry = this.catalog.entry(id)
    const installed = this.state.installed[id]
    const lines = [
      `Ghost Games Launcher · relatório do Recomp`,
      `Código: ${job.errorCode || '(sem erro)'}`,
      `Recomp: ${job.title} (${id})`,
      `Projeto: ${entry?.repoUrl || entry?.repo || '?'} · versão ${job.version || entry?.version || '?'}`,
      `Página no RecompLauncher: https://recomplauncher.com/game/${id}`,
      `Etapa: ${job.kind || '?'} · status ${job.status}`,
      `Início: ${job.startedAt || '?'} · fim: ${job.finishedAt || '?'}`,
      `Ghost: ${app.getVersion()} · ${process.platform} ${process.arch} · Windows ${process.getSystemVersion?.() || ''}`,
      `Pasta de instalação: ${installed?.directory || this.state.settings.installDirectory || '?'}`,
      `ROM: ${installed?.rom || this.state.settings.manualRoms[id] || '(nenhuma)'}`,
      '',
      'Erro:',
      job.error || '(nenhum)',
      ...(job.errorStack ? ['', job.errorStack] : []),
      '',
      'Linha do tempo:',
      ...(job.log || []).map(
        (item) => `${item.at}  [${item.status}]  ${item.message || ''}`
      )
    ]
    return lines.join('\n')
  }

  async exportJobReport(id: string): Promise<string | undefined> {
    const job = this.jobs[id] || this.state.failures?.[id]
    const report = this.jobReport(id)
    const result = await dialog.showSaveDialog({
      title: 'Exportar relatório do recomp',
      defaultPath: join(
        app.getPath('downloads'),
        `${job?.errorCode || `recomp-${id}`}.txt`
      ),
      filters: [{ name: 'Texto', extensions: ['txt'] }]
    })
    if (result.canceled || !result.filePath) return undefined
    await writeFile(result.filePath, report, 'utf8')
    return result.filePath
  }

  dismissJob(id: string): RecompState {
    if (this.jobs[id] && ['done', 'error'].includes(this.jobs[id].status))
      delete this.jobs[id]
    if (this.state.failures?.[id]) {
      delete this.state.failures[id]
      this.save()
    }
    this.emit()
    return this.getState()
  }

  private enqueue(id: string, kind: 'install' | 'update' | 'rom') {
    const entry = this.catalog.entry(id)
    if (!entry) return
    const active = this.jobs[id]
    if (active && !['done', 'error'].includes(active.status)) return
    const startedAt = new Date().toISOString()
    const message =
      kind === 'rom' ? 'Aplicando a ROM escolhida…' : 'Na fila de instalação'
    this.jobs[id] = {
      id,
      title: entry.name,
      status: 'queued',
      update: kind !== 'install',
      bytes: 0,
      total: 0,
      message: kind === 'rom' ? message : undefined,
      kind,
      cover: entry.cover || entry.hero,
      version: entry.version,
      startedAt,
      log: [{ at: startedAt, status: 'queued', message }]
    }
    if (this.state.failures?.[id]) {
      delete this.state.failures[id]
      this.save()
    }
    this.queue.push({ id, kind })
    this.emit()
    void this.pump()
  }

  /** Número de cada recomp na fila (1 = instalando agora), para o selo no canto do card. */
  private jobsWithPositions(): Record<string, RecompJob> {
    const order = [
      ...new Set([
        ...(this.current ? [this.current] : []),
        ...this.queue.map((item) => item.id)
      ])
    ]
    const jobs: Record<string, RecompJob> = {}
    for (const [id, job] of Object.entries(this.jobs)) {
      const index = ['done', 'error'].includes(job.status)
        ? -1
        : order.indexOf(id)
      jobs[id] = { ...job, position: index >= 0 ? index + 1 : undefined }
    }
    return jobs
  }

  private async pump() {
    if (this.running) return
    this.running = true
    try {
      while (this.queue.length) {
        const next = this.queue.shift()!
        const job = this.jobs[next.id]
        if (!job) continue
        const controller = new AbortController()
        this.controllers.set(next.id, controller)
        this.current = next.id
        this.emit()
        try {
          if (next.kind === 'rom') await this.applyRom(next.id, job)
          else await this.runInstall(next.id, job, controller.signal)
          this.setJob(job, {
            status: 'done',
            message: job.message || (job.update ? 'Atualizado.' : 'Instalado.'),
            finishedAt: new Date().toISOString()
          })
        } catch (error) {
          const aborted = controller.signal.aborted
          const text = aborted
            ? 'Cancelado.'
            : error instanceof Error
              ? error.message
              : String(error)
          const code = recompErrorCode()
          this.setJob(job, {
            status: 'error',
            error: text,
            errorCode: aborted ? undefined : code,
            errorStack:
              !aborted && error instanceof Error ? error.stack : undefined,
            message: text,
            finishedAt: new Date().toISOString()
          })
          logError(
            [`[Recomp] Falha em ${next.id} (${code}):`, error],
            LogPrefix.Backend
          )
          if (!aborted) {
            this.state.failures = {
              ...this.state.failures,
              [next.id]: { ...job }
            }
            this.save()
          }
        } finally {
          this.controllers.delete(next.id)
          this.current = undefined
          this.emit()
        }
      }
    } finally {
      this.running = false
    }
  }

  private setJob(job: RecompJob, patch: Partial<RecompJob>) {
    const before = { status: job.status, message: job.message }
    Object.assign(job, patch)
    this.logJob(job, before)
    this.emit()
  }

  /**
   * Linha do tempo do job (o "log" do card na página Downloads): toda troca de etapa e as mensagens de
   * progresso, no máximo uma a cada 2 s para o preparo de shaders não inundar o registro.
   */
  private logJob(
    job: RecompJob,
    before: { status: RecompJob['status']; message?: string }
  ) {
    const log = (job.log ||= [])
    const now = new Date()
    const last = log[log.length - 1]
    const statusChanged = before.status !== job.status
    if (!statusChanged && (!job.message || job.message === before.message))
      return
    if (
      !statusChanged &&
      last &&
      now.getTime() - new Date(last.at).getTime() < 2000
    ) {
      last.message = job.message
      return
    }
    log.push({
      at: now.toISOString(),
      status: job.status,
      message: job.message
    })
    if (log.length > JOB_LOG_LIMIT) log.splice(0, log.length - JOB_LOG_LIMIT)
  }

  private async resolveAsset(
    entry: RecompEntry,
    signal: AbortSignal
  ): Promise<{ url: string; name: string; size?: number; sha256?: string }> {
    const host = entry.host || 'github'
    const site = entry.hostName || 'GitHub'
    const tag = encodeURIComponent(entry.tag)
    // GitHub e Forgejo têm o mesmo endereço de download direto: <site>/<dono>/<repo>/releases/download/<tag>/<arquivo>.
    if (entry.assetName && entry.tag && host !== 'gitlab') {
      const direct = `${entry.repoUrl || `https://github.com/${entry.repo}`}/releases/download/${tag}/${encodeURIComponent(entry.assetName)}`
      // Tags fixas como "nightly" são republicadas com outro nome de arquivo
      // antes do catálogo do RecompLauncher se atualizar: o arquivo listado
      // some (404) e só a release atual tem o build. Nesse caso procura pelo
      // padrão na própria release, como quando o catálogo não traz o nome.
      const probe = await fetch(direct, {
        method: 'HEAD',
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
        signal
      }).catch(() => undefined)
      if (probe?.status !== 404)
        return { url: direct, name: entry.assetName, sha256: entry.sha256 }
    }
    const pattern = globToRegExp(entry.assetPattern || '')
    const get = async (url: string) => {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal
      })
      if (response.status === 404 && entry.tag)
        throw new Error(
          `A versão ${entry.tag} não existe mais no ${site} do recomp (o autor removeu ou trocou a release). Tente de novo quando o catálogo atualizar.`
        )
      if (!response.ok)
        throw new Error(
          `O ${site} do recomp respondeu ${response.status} ao procurar a versão ${entry.tag}.`
        )
      return response.json() as Promise<Record<string, any>>
    }
    if (host === 'gitlab') {
      // GitLab: os arquivos da release são links (às vezes sem a extensão no nome).
      const release = await get(
        `https://gitlab.com/api/v4/projects/${encodeURIComponent(entry.repo)}/releases/${entry.tag ? tag : 'permalink/latest'}`
      )
      const links = (release.assets?.links || []) as Array<{
        name: string
        url: string
        direct_asset_url?: string
      }>
      const wanted = entry.assetName?.toLowerCase()
      const link = links.find((item) => {
        const name = item.name.toLowerCase()
        return (
          name === wanted ||
          Boolean(
            wanted && wanted.replace(/\.(zip|7z|exe|rar)$/i, '') === name
          ) ||
          pattern.test(item.name) ||
          ['.zip', '.7z', '.exe'].some((ext) => pattern.test(item.name + ext))
        )
      })
      if (!link)
        throw new Error('A release do recomp não tem o arquivo para Windows.')
      // Se a release trocou o arquivo, o SHA-256 do catálogo não vale para ele.
      const listed =
        Boolean(wanted) &&
        [wanted, wanted!.replace(/\.(zip|7z|exe|rar)$/i, '')].includes(
          link.name.toLowerCase()
        )
      return {
        url: link.direct_asset_url || link.url,
        name: entry.assetName || link.name,
        sha256: listed ? entry.sha256 : undefined
      }
    }
    const api =
      host === 'forgejo'
        ? `https://${entry.repo.split('/')[0]}/api/v1/repos/${entry.repo.split('/').slice(1).join('/')}/releases/${entry.tag ? `tags/${tag}` : 'latest'}`
        : entry.tag
          ? `https://api.github.com/repos/${entry.repo}/releases/tags/${tag}`
          : `https://api.github.com/repos/${entry.repo}/releases/latest`
    const release = (await get(api)) as {
      assets?: Array<{
        name: string
        browser_download_url: string
        size: number
        digest?: string | null
      }>
    }
    const asset = release.assets?.find((item) => pattern.test(item.name))
    if (!asset)
      throw new Error('A release do recomp não tem o arquivo para Windows.')
    // O SHA-256 do catálogo só vale para o arquivo que ele lista; para outro
    // arquivo, confere com o digest que o próprio GitHub publica no asset.
    const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || '')?.[1]
    return {
      url: asset.browser_download_url,
      name: asset.name,
      size: asset.size,
      sha256:
        asset.name === entry.assetName ? entry.sha256 : digest?.toLowerCase()
    }
  }

  private async download(
    url: string,
    target: string,
    job: RecompJob,
    signal: AbortSignal
  ) {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'follow',
      signal
    })
    if (!response.ok || !response.body)
      throw new Error(`Download falhou (${response.status}).`)
    const total = Number(response.headers.get('content-length')) || 0
    this.setJob(job, {
      status: 'downloading',
      total,
      bytes: 0,
      message: 'Baixando do site do desenvolvedor do recomp…'
    })
    let bytes = 0
    let lastEmit = 0
    const counter = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        bytes += chunk.length
        const now = Date.now()
        if (now - lastEmit > 400) {
          lastEmit = now
          this.setJob(job, { bytes })
        }
        done(null, chunk)
      }
    })
    await pipeline(
      Readable.fromWeb(response.body as never),
      counter,
      createWriteStream(target),
      { signal }
    )
    this.setJob(job, { bytes, total: total || bytes })
  }

  private async sha256(file: string): Promise<string> {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file))
      hash.update(chunk as Buffer)
    return hash.digest('hex')
  }

  private async runInstall(id: string, job: RecompJob, signal: AbortSignal) {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported)
      throw new Error(entry.unsupportedReason || 'Recomp não suportado.')
    const settings = this.state.settings
    const previous = this.state.installed[id]
    const directory =
      previous?.directory ||
      join(settings.installDirectory, gameDirectoryName(entry.name))
    if (previous && existsSync(join(directory, MARKER))) {
      const marker = JSON.parse(
        readFileSync(join(directory, MARKER), 'utf8')
      ) as { id?: string }
      if (marker.id !== id)
        throw new Error(
          'A pasta do recomp pertence a outro jogo. Nada foi alterado.'
        )
    } else if (
      !previous &&
      existsSync(directory) &&
      (await readdir(directory)).length
    ) {
      const markerPath = join(directory, MARKER)
      const marker = existsSync(markerPath)
        ? (JSON.parse(readFileSync(markerPath, 'utf8')) as { id?: string })
        : undefined
      if (marker?.id !== id)
        throw new Error(
          `A pasta ${directory} já existe e não é deste recomp. Escolha outra pasta de instalação ou remova-a.`
        )
    }

    const work = join(
      settings.installDirectory,
      `.ghost-recomp-${randomUUID()}`
    )
    await mkdir(work, { recursive: true })
    try {
      this.setJob(job, {
        status: 'downloading',
        message: 'Procurando o arquivo da versão…'
      })
      const asset = await this.resolveAsset(entry, signal)
      const archive = join(work, basename(asset.name))
      await this.download(asset.url, archive, job, signal)
      if (asset.sha256) {
        this.setJob(job, {
          status: 'verifying',
          message: 'Conferindo o arquivo (SHA-256)…'
        })
        if ((await this.sha256(archive)) !== asset.sha256)
          throw new Error(
            'O arquivo baixado não confere com o SHA-256 do catálogo. Nada foi instalado.'
          )
      }
      signal.throwIfAborted()

      this.setJob(job, { status: 'extracting', message: 'Extraindo…' })
      const stage = join(work, 'stage')
      await mkdir(stage)
      if (/\.exe$/i.test(asset.name))
        await rename(archive, join(stage, asset.name))
      else {
        await extractGame(archive, stage)
        // .tar.gz: o 7-Zip tira só a camada gz; extrai o .tar que sobrou.
        const inner = await readdir(stage)
        if (inner.length === 1 && /\.tar$/i.test(inner[0])) {
          const tar = join(work, inner[0])
          await rename(join(stage, inner[0]), tar)
          await extractGame(tar, stage)
        }
      }
      signal.throwIfAborted()

      // Atualização por cima: arquivos do jogo são trocados, saves e recompdata ficam.
      await mkdir(directory, { recursive: true })
      await cp(stage, directory, { recursive: true, force: true })
      await writeFile(
        join(directory, MARKER),
        JSON.stringify({ id, tag: entry.tag, source: entry.repo }, null, 2)
      )

      const { entry: run, root } = await this.runtime(entry, directory)
      const executable = await this.findProgram(root, run.programs, entry.name)
      if (!executable)
        throw new Error(
          'Não encontrei o executável do recomp na pasta instalada.'
        )

      const installed: RecompInstalled = {
        id,
        appName: previous?.appName || recompAppName(id),
        directory,
        tag: entry.tag,
        version: entry.version,
        executable,
        rom: previous?.rom,
        installedAt: previous?.installedAt || new Date().toISOString(),
        updatedAt: previous ? new Date().toISOString() : undefined,
        releasedAt: entry.releasedAt,
        prepared: !run.prepare
      }
      this.state.installed[id] = installed
      this.registerInLibrary(entry, installed)
      this.save()
      await this.applyRom(id, job)
      void this.syncSaves(id)
      job.message = previous
        ? `Atualizado para ${entry.version}.`
        : `Instalado (${entry.version}).`
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Coloca a ROM onde o recomp espera e roda o preparo do jogo, quando houver. */
  private async applyRom(id: string, job: RecompJob) {
    const catalogEntry = this.catalog.entry(id)
    const installed = this.state.installed[id]
    if (!catalogEntry || !installed)
      throw new Error('Instale o recomp primeiro.')
    const rom = await this.romFor(catalogEntry)
    installed.rom = rom?.path
    const { entry, root } = await this.runtime(
      catalogEntry,
      installed.directory
    )
    const romPath = rom
      ? await this.romFile(entry, installed.directory, rom.path, job)
      : undefined
    if (romPath && entry.romHow === 'folder')
      await this.placeRom(entry, root, romPath)
    if (entry.prepare) {
      const prepareArgs = [
        ...entry.prepare.args,
        ...Object.values(entry.prepare.env)
      ]
      if (needsRomInArgs(prepareArgs) && !rom) {
        installed.prepared = false
        job.message = 'Instalado. Falta a ROM para concluir a preparação.'
      } else {
        this.setJob(job, {
          status: 'preparing',
          message: entry.prepare.label || 'Preparando o jogo…'
        })
        const inputs = await this.autoInputValues(entry, rom?.path, job)
        this.setJob(job, {
          status: 'preparing',
          message: entry.prepare.label || 'Preparando o jogo…'
        })
        await this.runPrepare(entry, root, installed, romPath, job, inputs)
        installed.prepared = true
        job.message = 'Pronto para jogar.'
      }
    } else if (!rom && entry.romHow !== 'none' && entry.romHow !== 'self') {
      job.message = 'Instalado. Associe a ROM para jogar.'
    }
    this.save()
  }

  /**
   * Entradas extras que o Ghost preenche sozinho (ver `RecompEntry.autoInputs`): o prod.keys do usuário e a
   * atualização do jogo de Switch na pasta de ROMs, na versão que o recomp aceita.
   */
  private async autoInputValues(
    entry: RecompEntry,
    rom: string | undefined,
    job: RecompJob
  ): Promise<Record<string, string>> {
    const values: Record<string, string> = {}
    if (!entry.autoInputs?.length) return values
    const romsDirectory =
      this.state.settings.romsDirectory || (rom ? dirname(dirname(rom)) : '')
    const keysFile = await findProdKeys(romsDirectory || undefined)
    for (const input of entry.autoInputs) {
      if (input.kind === 'switch-keys') {
        if (!keysFile)
          throw new Error(
            'Este recomp pede o prod.keys do seu console. O Ghost procura nas pastas do Ryujinx, yuzu, Citron, Sudachi, Eden, suyu, torzu e na pasta bios do RetroBat, e também na pasta de ROMs. Coloque o seu prod.keys em um desses lugares e tente de novo.'
          )
        values[input.id] = keysFile
      } else if (input.kind === 'switch-update') {
        if (!rom)
          throw new Error('Associe o jogo antes de procurar a atualização.')
        this.setJob(job, {
          status: 'preparing',
          message: 'Procurando a atualização do jogo…'
        })
        const update = await chooseSwitchUpdate({
          rom,
          romsDirectory,
          keysFile,
          versions: input.versions || []
        }).catch((error: Error) => {
          if (input.optional) return undefined
          throw error
        })
        if (!update) continue
        logInfo(
          `Recomp ${entry.id}: atualização ${update.version || '?'} em ${update.path}`,
          LogPrefix.Backend
        )
        values[input.id] = update.path
      }
    }
    return values
  }

  /**
   * Caminho da ROM que o recomp vai receber. ROM compactada (.zip/.7z, comum em coleções de SNES, GBA, Mega Drive...)
   * é extraída uma vez para `recompdata/rom` da instalação; o arquivo original na pasta de ROMs não é tocado.
   */
  private async romFile(
    entry: RecompEntry,
    installDirectory: string,
    rom: string,
    job?: RecompJob
  ): Promise<string> {
    const ext = extname(rom).slice(1).toLowerCase()
    // Recomp que só aceita a pasta extraída (exefs/romfs): o Ghost monta essa pasta a partir do .nsp/.xci.
    if (entry.romSwitchFs && /^(nsp|xci|nsz|xcz)$/.test(ext))
      return this.switchGameFolder(entry, installDirectory, rom, job)
    if (!isArchiveRom({ ext }) || entry.romExtensions.includes(ext)) return rom
    const folder = join(installDirectory, 'recompdata', 'rom')
    const info = await stat(rom)
    const stamp = `${rom}|${info.size}|${info.mtimeMs}`
    const marker = join(folder, '.ghost-source')
    const pick = async () => {
      const files: { path: string; size: number }[] = []
      for (const name of await readdir(folder).catch(() => [] as string[])) {
        if (name === '.ghost-source') continue
        const path = join(folder, name)
        const fileInfo = await stat(path).catch(() => undefined)
        if (fileInfo?.isFile()) files.push({ path, size: fileInfo.size })
      }
      const wanted = files.filter((file) =>
        entry.romExtensions.includes(extname(file.path).slice(1).toLowerCase())
      )
      return (wanted.length ? wanted : files).sort((a, b) => b.size - a.size)[0]
        ?.path
    }
    if ((await readFile(marker, 'utf8').catch(() => '')) === stamp) {
      const ready = await pick()
      if (ready) return ready
    }
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    await extractGame(rom, folder)
    // Arquivos dentro de subpastas do .zip sobem para a pasta da ROM.
    for (const name of await readdir(folder)) {
      const path = join(folder, name)
      if (!(await stat(path)).isDirectory()) continue
      for (const inner of await readdir(path, { recursive: true }))
        if ((await stat(join(path, inner))).isFile())
          await rename(join(path, inner), join(folder, basename(inner))).catch(
            () => undefined
          )
      await rm(path, { recursive: true, force: true })
    }
    const extracted = await pick()
    if (!extracted)
      throw new Error(`O arquivo ${basename(rom)} não tem uma ROM dentro.`)
    await writeFile(marker, stamp, 'utf8')
    logInfo(
      `[Recomp] ROM extraída de ${basename(rom)} para ${extracted}`,
      LogPrefix.Backend
    )
    return extracted
  }

  private switchGameTarget(installDirectory: string) {
    return join(installDirectory, 'recompdata', 'switch-game')
  }

  /**
   * Recomp que só aceita a pasta do jogo de Switch extraído (exefs/romfs): o Ghost monta essa pasta em
   * `recompdata/switch-game` com o leitor nativo (switchNca.ts), aplicando a atualização da versão pedida e
   * conferindo os hashes. O .nsp/.xci e a atualização só são lidos. Ao abrir o jogo (sem job), só reaproveita.
   */
  private async switchGameFolder(
    entry: RecompEntry,
    installDirectory: string,
    rom: string,
    job?: RecompJob
  ): Promise<string> {
    const target = this.switchGameTarget(installDirectory)
    if (!job) {
      const ready = await readySwitchFolder(target, rom)
      if (ready) return ready
    }
    const romsDirectory =
      this.state.settings.romsDirectory || dirname(dirname(rom))
    const keysFile = await findProdKeys(romsDirectory)
    if (!keysFile)
      throw new Error(
        'Para montar o jogo de Switch é preciso o prod.keys do seu console. O Ghost procura nas pastas do Ryujinx, yuzu, Citron, Sudachi, Eden, suyu, torzu e na pasta bios do RetroBat, e também na pasta de ROMs. Coloque o seu prod.keys em um desses lugares e tente de novo.'
      )
    const report = (message: string, bytes?: number, total?: number) => {
      if (job)
        this.setJob(job, {
          status: 'preparing',
          message,
          ...(total ? { bytes: bytes || 0, total } : {})
        })
    }
    const started = Date.now()
    const result = await buildSwitchGameFolder({
      rom,
      romsDirectory,
      target,
      keysFile,
      wantedVersions: versionsInLabel(entry.romLabel),
      buildIds: entry.romSwitchFs?.buildIds || [],
      progress: report
    })
    logInfo(
      `Recomp ${entry.id}: jogo de Switch pronto em ${target} (versão ${result.version || '?'}${result.update ? `, atualização ${basename(result.update)}` : ''}, ${Math.round((Date.now() - started) / 1000)} s)`,
      LogPrefix.Backend
    )
    return target
  }

  private async placeRom(entry: RecompEntry, directory: string, rom: string) {
    const folder = resolve(directory, entry.romFolder || '.')
    if (!inside(directory, folder) && resolve(folder) !== resolve(directory))
      throw new Error('O recomp pediu uma pasta de ROM fora da instalação.')
    await mkdir(folder, { recursive: true })
    const romInfo = await stat(rom)
    if (romInfo.isDirectory())
      throw new Error('Este recomp espera um arquivo de ROM, não uma pasta.')
    const target = join(folder, entry.romName || basename(rom))
    const current = await stat(target).catch(() => undefined)
    if (current?.size === romInfo.size) return
    await rm(target, { force: true })
    // Link físico quando possível (mesmo disco, sem gastar espaço); senão, cópia.
    await link(rom, target).catch(() => copyFile(rom, target))
  }

  private async runPrepare(
    entry: RecompEntry,
    root: string,
    installed: RecompInstalled,
    rom: string | undefined,
    job: RecompJob,
    inputs: Record<string, string> = {}
  ) {
    const prepare = entry.prepare!
    const program = await this.findProgram(root, prepare.programs, entry.name)
    if (!program)
      throw new Error('Não encontrei o programa de preparação do recomp.')
    const data = join(installed.directory, 'recompdata')
    const temp = join(installed.directory, '.recomplauncher-tmp')
    await rm(temp, { recursive: true, force: true })
    await mkdir(temp, { recursive: true })
    await mkdir(data, { recursive: true })
    const args = fillArgs(prepare.args, root, rom, data, inputs)
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.baseEnv(installed.directory),
      ...Object.fromEntries(
        Object.entries(prepare.env).map(([key, value]) => [
          key,
          fillPlaceholders(value, root, rom, data, inputs)
        ])
      ),
      TEMP: temp,
      TMP: temp,
      TMPDIR: temp
    }
    const lines: string[] = []
    try {
      await new Promise<void>((done, fail) => {
        const child = spawn(program, args, {
          cwd: root,
          env,
          windowsHide: true
        })
        let idle: ReturnType<typeof setTimeout>
        const touch = () => {
          clearTimeout(idle)
          idle = setTimeout(() => {
            child.kill()
            fail(
              new Error(
                'A preparação ficou uma hora sem responder e foi interrompida.'
              )
            )
          }, PREPARE_IDLE_LIMIT_MS)
        }
        touch()
        let wrongInput = ''
        const read = (chunk: Buffer) => {
          touch()
          for (const raw of chunk.toString('utf8').split(/\r?\n/)) {
            const line = raw.replace(ANSI_COLORS, '').trim()
            if (!line) continue
            const progress = /^progress\s+([0-9.]+)\s*(.*)$/i.exec(line)
            if (progress) {
              const value = Math.max(0, Math.min(1, Number(progress[1]) || 0))
              this.setJob(job, {
                bytes: Math.round(value * 1000),
                total: 1000,
                message: progress[2] || job.message
              })
              continue
            }
            const wrong = /^wrong-input\s+(\S+)\s+(.*)$/i.exec(line)
            if (wrong) wrongInput = wrong[2]
            lines.push(line)
            if (lines.length > 10) lines.shift()
          }
        }
        child.stdout.on('data', read)
        child.stderr.on('data', read)
        child.on('error', (error) => {
          clearTimeout(idle)
          fail(error)
        })
        child.on('close', (code) => {
          clearTimeout(idle)
          if (code === 0) done()
          else if (wrongInput)
            fail(
              new Error(
                `A ROM associada não serve para este recomp: ${wrongInput}`
              )
            )
          else
            fail(
              new Error(
                `A preparação parou com o código ${code}.${lines.length ? `\n${lines.join('\n')}` : ''}`
              )
            )
        })
      })
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private baseEnv(directory: string): Record<string, string> {
    return {
      RECOMPLAUNCHER: '1',
      RECOMPLAUNCHER_DATA: join(directory, 'recompdata'),
      RECOMPLAUNCHER_MODE: 'desktop',
      RECOMPLAUNCHER_PAD: 'xbox'
    }
  }

  /**
   * O `launcher` do catálogo vem do pacote de outra plataforma (ex.: Linux, com `AppRun` e `.so`). O que vale no
   * Windows é o `recomplauncher.json` que veio dentro do zip instalado: dele saem programa, argumentos, preparo e
   * a pasta `{install}` (onde o manifesto está, que pode ser uma subpasta do zip).
   */
  /**
   * Pasta de saves do recomp segundo o recomplauncher.json do próprio projeto (`folders.saves` com as
   * condições `if`, depois `saves`). É a mesma pasta que o botão "Saves" do RecompLauncher abre.
   */
  async savePathFor(installed: RecompInstalled): Promise<string | undefined> {
    const manifest = await this.launcherManifest(installed.directory)
    if (!manifest) return undefined
    let launcher: JsonObject
    try {
      launcher = asObject(JSON.parse(await readFile(manifest, 'utf8')))
    } catch {
      return undefined
    }
    const fill = (value: string) =>
      resolve(
        fillPlaceholders(
          value,
          dirname(manifest),
          installed.rom,
          join(installed.directory, 'recompdata')
        )
      )
    const folders = asObject(launcher.folders)
    const options: string[] = []
    for (const item of Array.isArray(folders.saves) ? folders.saves : []) {
      const folder = asObject(item)
      if (typeof folder.path !== 'string') continue
      if (typeof folder.if === 'string' && !existsSync(fill(folder.if)))
        continue
      options.push(fill(folder.path))
    }
    for (const item of Array.isArray(launcher.saves) ? launcher.saves : [])
      if (typeof item === 'string') options.push(fill(item))
    if (!options.length) return undefined
    // Uma pasta que já existe vence; arquivo solto (ex.: mouse_sens.txt) vale pela pasta dele.
    const existing = options.find((path) => existsSync(path))
    const chosen = existing || options[0]
    return /\.[a-z0-9]{2,4}$/i.test(basename(chosen)) ? dirname(chosen) : chosen
  }

  /** Liga o GhostShield Saves (backup do Ghost) a cada recomp instalado, com a pasta do projeto. */
  private async syncSaves(only?: string) {
    const library = libraryStore.get('games', [])
    for (const installed of Object.values(this.state.installed)) {
      if (only && installed.id !== only) continue
      const game = library.find((item) => item.app_name === installed.appName)
      if (!game) continue
      const savePath = await this.savePathFor(installed).catch(() => undefined)
      if (!savePath) continue
      try {
        await ExternalGames.getInstance().setKnownSavePath(
          installed.appName,
          game,
          savePath,
          'Pasta de saves informada pelo recomplauncher.json do projeto'
        )
      } catch (error) {
        logWarning(
          `[Recomp] Não consegui ligar o GhostShield Saves de ${installed.id}: ${String(error)}`,
          LogPrefix.Backend
        )
      }
    }
  }

  private async launcherManifest(
    directory: string
  ): Promise<string | undefined> {
    const find = async (
      folder: string,
      depth: number
    ): Promise<string | undefined> => {
      const file = join(folder, 'recomplauncher.json')
      if (existsSync(file)) return file
      if (depth >= 2) return undefined
      for (const item of await readdir(folder, { withFileTypes: true }).catch(
        () => []
      ))
        if (
          item.isDirectory() &&
          !item.name.startsWith('.') &&
          item.name !== 'recompdata'
        ) {
          const found = await find(join(folder, item.name), depth + 1)
          if (found) return found
        }
      return undefined
    }
    return find(directory, 0)
  }

  private async runtime(
    entry: RecompEntry,
    directory: string
  ): Promise<{ entry: RecompEntry; root: string }> {
    const manifest = await this.launcherManifest(directory)
    if (!manifest) return { entry, root: directory }
    try {
      const launcher = JSON.parse(await readFile(manifest, 'utf8')) as Record<
        string,
        unknown
      >
      const local: RecompEntry = {
        ...entry,
        programs: [],
        args: [],
        env: {},
        prepare: undefined,
        extraInputs: []
      }
      fromManifest({ launcher }, local)
      return {
        entry: {
          ...local,
          supported: entry.supported,
          unsupportedReason: entry.unsupportedReason,
          extraInputs: entry.extraInputs
        },
        root: dirname(manifest)
      }
    } catch (error) {
      logWarning(
        `[Recomp] recomplauncher.json inválido em ${manifest}: ${String(error)}`,
        LogPrefix.Backend
      )
      return { entry, root: directory }
    }
  }

  /** Primeiro programa listado que existe; sem lista, o .exe mais provável da pasta. */
  private async findProgram(
    directory: string,
    programs: string[],
    title: string
  ): Promise<string | undefined> {
    for (const program of programs.filter(
      (item) => !/\.(sh|appimage)$/i.test(item) && !item.includes('.app/')
    )) {
      const path = resolve(directory, program)
      if (inside(directory, path) && existsSync(path)) return path
    }
    const exes: string[] = []
    const walk = async (folder: string, depth: number) => {
      if (depth > 3) return
      for (const item of await readdir(folder, { withFileTypes: true }).catch(
        () => []
      )) {
        const path = join(folder, item.name)
        if (
          item.isDirectory() &&
          !item.name.startsWith('.') &&
          item.name !== 'recompdata'
        )
          await walk(path, depth + 1)
        else if (item.isFile() && extname(item.name).toLowerCase() === '.exe')
          exes.push(path)
      }
    }
    await walk(directory, 0)
    const wanted = new Set(
      programs.map((program) => basename(program).toLowerCase())
    )
    const named = exes.find((exe) => wanted.has(basename(exe).toLowerCase()))
    if (named) return named
    const useful = exes.filter(
      (exe) =>
        !/(unins|setup|install|crash|vc_?redist|dxsetup|updater)/i.test(
          basename(exe)
        )
    )
    const words = title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2)
    return useful.sort((a, b) => {
      const score = (exe: string) =>
        words.filter((word) => basename(exe).toLowerCase().includes(word))
          .length *
          10 -
        relative(directory, exe).split(/[\\/]/).length
      return score(b) - score(a)
    })[0]
  }

  private registerInLibrary(
    entry: RecompEntry,
    installed: RecompInstalled,
    /** Ignora o que está salvo no card (usado quando ele foi sobrescrito com outro jogo). */
    fresh = false
  ) {
    const library = libraryStore.get('games', [])
    const previous = fresh
      ? undefined
      : library.find((game) => game.app_name === installed.appName)
    const game: GameInfo = {
      ...previous,
      app_name: installed.appName,
      runner: 'sideload',
      title: userTitle(installed.appName) || previous?.title || entry.name,
      art_cover: previous?.art_cover || entry.cover || entry.hero || '',
      art_square: previous?.art_square || entry.cover || '',
      // Capas verticais de Recomp já possuem o título/logo na própria arte; nunca sobrepor art_logo no meio da capa.
      art_logo: undefined,
      art_background: previous?.art_background || entry.hero,
      art_icon: previous?.art_icon || entry.icon,
      description: previous?.description || entry.blurb,
      developer: previous?.developer || entry.author,
      install: {
        ...previous?.install,
        executable: installed.executable,
        install_path: installed.directory,
        platform: 'Windows',
        is_dlc: false,
        recompId: entry.id
      },
      folder_name: installed.directory,
      is_installed: true,
      canRunOffline: true,
      version: entry.version
    }
    libraryStore.set('games', [
      ...library.filter((item) => item.app_name !== installed.appName),
      game
    ])
    try {
      sendFrontendMessage('refreshLibrary', 'sideload')
    } catch {
      /* janela fechada */
    }
  }

  async uninstall(id: string): Promise<RecompState> {
    const installed = this.state.installed[id]
    if (!installed) return this.getState()
    const answer = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Cancelar', 'Desinstalar'],
      defaultId: 0,
      cancelId: 0,
      title: 'Desinstalar recomp',
      message: `Remover ${this.catalog.entry(id)?.name || id}?`,
      detail: `A pasta ${installed.directory} será apagada, incluindo saves guardados dentro dela (recompdata). A sua ROM original não é tocada.`
    })
    if (answer.response !== 1) return this.getState()
    const marker = join(installed.directory, MARKER)
    if (existsSync(marker)) {
      const data = JSON.parse(readFileSync(marker, 'utf8')) as { id?: string }
      if (data.id === id)
        await rm(installed.directory, { recursive: true, force: true })
    }
    libraryStore.set(
      'games',
      libraryStore
        .get('games', [])
        .filter((game) => game.app_name !== installed.appName)
    )
    delete this.state.installed[id]
    this.save()
    try {
      sendFrontendMessage('refreshLibrary', 'sideload')
    } catch {
      /* janela fechada */
    }
    this.emit()
    return this.getState()
  }

  /** Pasta de um recomp instalado, só se ela tiver o marcador do Ghost com o mesmo id. */
  installedDirectory(id: string): string | undefined {
    const installed = this.state.installed[id]
    if (!installed) return undefined
    try {
      const marker = JSON.parse(
        readFileSync(join(installed.directory, MARKER), 'utf8')
      ) as { id?: string }
      return marker.id === id ? installed.directory : undefined
    } catch {
      return undefined
    }
  }

  /** Como iniciar o recomp a partir da Biblioteca, usando só a configuração do Ghost. */
  async launchCommand(id: string): Promise<{
    executable: string
    args: string[]
    env: Record<string, string>
  }> {
    const installed = this.state.installed[id]
    if (!installed)
      throw new Error(
        'Recomp não instalado pelo Ghost. Reinstale pela aba Recomp da busca.'
      )
    const catalogEntry = this.catalog.entry(id)
    const { entry, root } = catalogEntry
      ? await this.runtime(catalogEntry, installed.directory)
      : { entry: undefined, root: installed.directory }
    const executable = entry
      ? (await this.findProgram(root, entry.programs, entry.name)) ||
        installed.executable
      : installed.executable
    if (!existsSync(executable))
      throw new Error(
        'O executável do recomp não foi encontrado. Reinstale pela aba Recomp.'
      )
    const env = { ...this.baseEnv(installed.directory) }
    await mkdir(env.RECOMPLAUNCHER_DATA, { recursive: true })
    if (!entry) return { executable, args: [], env }
    const rom = await this.romFor(entry)
    if (entry.prepare && !installed.prepared)
      throw new Error(
        rom
          ? 'O recomp ainda não foi preparado. Abra a aba Recomp na busca e clique em Preparar.'
          : 'Associe a ROM deste recomp na aba Recomp da busca para concluir a preparação.'
      )
    const needsRom =
      entry.romHow === 'flag' ||
      entry.romHow === 'folder' ||
      needsRomInArgs([...entry.args, ...Object.values(entry.env)])
    if (needsRom && !rom)
      throw new Error(
        `A ROM de ${entry.game} não foi encontrada na pasta de ROMs. Associe a ROM na aba Recomp da busca.`
      )
    // Ao abrir o jogo, a pasta de Switch já montada é reaproveitada; montar de novo fica para a preparação.
    const romPath =
      rom && entry.romSwitchFs && SWITCH_ANY.test(rom.path)
        ? await readySwitchFolder(
            this.switchGameTarget(installed.directory),
            rom.path
          )
        : rom
          ? await this.romFile(entry, installed.directory, rom.path)
          : undefined
    if (needsRom && !romPath)
      throw new Error(
        `A pasta do jogo extraído de ${entry.game} não está pronta. Use "Preparar de novo" no recomp para o Ghost montá-la a partir do .nsp/.xci.`
      )
    if (romPath && entry.romHow === 'folder')
      await this.placeRom(entry, root, romPath)
    const args = entry.args.map((arg) =>
      fillPlaceholders(arg, root, romPath, env.RECOMPLAUNCHER_DATA)
    )
    if (entry.romHow === 'flag' && entry.romFlag && romPath)
      args.push(entry.romFlag, romPath)
    for (const [key, value] of Object.entries(entry.env))
      env[key as keyof typeof env] = fillPlaceholders(
        value,
        root,
        romPath,
        env.RECOMPLAUNCHER_DATA
      )
    return { executable, args, env }
  }

  /** IDs lidos de um arquivo (diagnóstico na tela). */
  async romIds(path: string) {
    const info = await stat(path)
    return readRomIds({
      path,
      name: basename(path),
      ext: extname(path).slice(1).toLowerCase(),
      size: info.size,
      mtimeMs: info.mtimeMs,
      key: '',
      tokens: []
    })
  }
}
