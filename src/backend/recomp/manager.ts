/**
 * Instalação, atualização e lançamento de recomps no Ghost.
 *
 * O catálogo vem do RecompLauncher (https://github.com/elripalda/RecompLauncher, GPL-3.0),
 * mas tudo o que é feito no PC segue só o que foi definido no Ghost: pasta de instalação,
 * pasta de ROMs e a associação de cada recomp com sua ROM.
 */
import { spawn } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'graceful-fs'
import { copyFile, cp, link, mkdir, readdir, rename, rm, stat, writeFile } from 'fs/promises'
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
import type { GameInfo } from 'common/types'
import type {
  RecompEntry,
  RecompInstalled,
  RecompJob,
  RecompListItem,
  RecompListQuery,
  RecompListResult,
  RecompRomMatch,
  RecompSettings,
  RecompState
} from 'common/types/recomp'
import { RecompCatalog } from './catalog'
import { matchRom, readRomIds, scanRomFolder, type RomFile } from './roms'

const UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000
const PREPARE_IDLE_LIMIT_MS = 60 * 60 * 1000
const MARKER = '.ghost-recomp.json'
/** Códigos de cor do terminal (ESC[...m) impressos pelo passo de preparo. */
const ANSI_COLORS = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const USER_AGENT = 'GhostGamesLauncher-Recomp/1.0'

interface StoredState {
  settings: RecompSettings
  installed: Record<string, RecompInstalled>
}

const defaultSettings = (): RecompSettings => ({
  installDirectory: '',
  romsDirectory: '',
  autoUpdate: true,
  manualRoms: {}
})

export const recompAppName = (id: string) => `recomp-${id}`

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

function placeholders(install: string, rom?: string) {
  const env = process.env
  return {
    '{install}': install,
    '{data}': join(install, 'recompdata'),
    '{game}': rom || '',
    '{input:game}': rom || '',
    '{local}': env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local'),
    '{appdata}': app.getPath('appData'),
    '{config}': app.getPath('appData'),
    '{documents}': app.getPath('documents'),
    '{home}': app.getPath('home'),
    '{pad}': 'xbox'
  } as Record<string, string>
}

export function fillPlaceholders(value: string, install: string, rom?: string): string {
  const map = placeholders(install, rom)
  return value.replace(/\{[a-z]+(?::[a-z0-9_.-]+)?\}/gi, (token) => (token in map ? map[token] : token))
}

const needsRomInArgs = (values: string[]) => values.some((value) => value.includes('{game}') || value.includes('{input:game}'))

export class RecompManager {
  private static instance?: RecompManager
  static get(): RecompManager {
    if (!this.instance) this.instance = new RecompManager()
    return this.instance
  }

  private readonly root = join(userDataPath, 'recomp')
  private readonly stateFile = join(this.root, 'state.json')
  readonly catalog = new RecompCatalog(this.root)
  private state: StoredState = { settings: defaultSettings(), installed: {} }
  private jobs: Record<string, RecompJob> = {}
  private queue: Array<{ id: string; kind: 'install' | 'update' | 'rom' }> = []
  private running = false
  private controllers = new Map<string, AbortController>()
  private romFiles?: Promise<RomFile[]>
  private matches = new Map<string, RecompRomMatch | null>()
  private timer?: ReturnType<typeof setInterval>

  private constructor() {
    try {
      if (existsSync(this.stateFile)) {
        const data = JSON.parse(readFileSync(this.stateFile, 'utf8')) as Partial<StoredState>
        this.state = {
          settings: { ...defaultSettings(), ...data.settings, manualRoms: { ...data.settings?.manualRoms } },
          installed: data.installed || {}
        }
      }
    } catch (error) {
      logWarning(`[Recomp] Estado ilegível, recomeçando: ${String(error)}`, LogPrefix.Backend)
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
    const tick = () => void this.checkForUpdates().catch((error) =>
      logWarning(`[Recomp] Verificação de atualizações falhou: ${String(error)}`, LogPrefix.Backend))
    setTimeout(tick, 45000).unref?.()
    this.timer = setInterval(tick, UPDATE_INTERVAL_MS)
    this.timer.unref?.()
  }

  isConfigured() {
    const { installDirectory, romsDirectory } = this.state.settings
    return Boolean(installDirectory && romsDirectory)
  }

  getState(): RecompState {
    this.reconcile()
    const cache = this.catalog.current()
    const counts = new Map<string, number>()
    for (const entry of this.catalog.entries()) counts.set(entry.origin, (counts.get(entry.origin) || 0) + 1)
    return {
      configured: this.isConfigured(),
      settings: this.state.settings,
      catalogUpdatedAt: cache?.updated,
      catalogCheckedAt: cache?.fetchedAt,
      catalogError: this.catalog.lastError,
      installed: this.state.installed,
      jobs: this.jobs,
      origins: (cache?.origins || [])
        .filter((origin) => counts.has(origin.id))
        .map((origin) => ({ ...origin, count: counts.get(origin.id) || 0 }))
    }
  }

  /** Remove instalações apagadas por fora (desinstaladas pela Biblioteca ou pasta removida). */
  private reconcile() {
    const library = libraryStore.get('games', [])
    let changed = false
    for (const [id, installed] of Object.entries(this.state.installed)) {
      const inLibrary = library.some((game) => game.app_name === installed.appName && game.is_installed !== false)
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
    if (settings.installDirectory && settings.romsDirectory && resolve(settings.installDirectory) === resolve(settings.romsDirectory))
      throw new Error('Use pastas diferentes para instalar os recomps e para as ROMs.')
    const romsChanged = settings.romsDirectory !== this.state.settings.romsDirectory
    this.state.settings = settings
    this.save()
    if (romsChanged) this.rescanRoms()
    this.emit()
    return this.getState()
  }

  async pickFolder(kind: 'install' | 'roms'): Promise<string | undefined> {
    const result = await dialog.showOpenDialog({
      title: kind === 'install' ? 'Pasta onde os recomps serão instalados' : 'Pasta com suas ROMs e imagens de disco',
      defaultPath: kind === 'install' ? this.state.settings.installDirectory || undefined : this.state.settings.romsDirectory || undefined,
      properties: ['openDirectory', 'createDirectory']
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
    if (manual && existsSync(manual)) return { path: manual, method: 'manual', confidence: 1 }
    if (this.matches.has(entry.id)) return this.matches.get(entry.id) || undefined
    const match = await matchRom(entry, await this.files())
    this.matches.set(entry.id, match || null)
    return match
  }

  async setManualRom(id: string, path?: string): Promise<RecompState> {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    let chosen = path
    if (chosen === undefined) {
      const filters = entry.romExtensions.length
        ? [{ name: `ROM / imagem (${entry.romExtensions.join(', ')})`, extensions: entry.romExtensions }, { name: 'Todos os arquivos', extensions: ['*'] }]
        : undefined
      const result = await dialog.showOpenDialog({
        title: `ROM de ${entry.game}`,
        defaultPath: this.state.settings.romsDirectory || undefined,
        properties: entry.romAcceptsFolder ? ['openFile', 'openDirectory'] : ['openFile'],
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

  async list(query: RecompListQuery): Promise<RecompListResult> {
    if (!this.catalog.current()) await this.catalog.refresh()
    else if (this.catalog.isStale()) void this.catalog.refresh().then(() => this.emit())
    const pageSize = Math.min(Math.max(query.pageSize || 60, 1), 200)
    const page = Math.max(query.page || 1, 1)
    const words = (query.query || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/\s+/).filter(Boolean)
    let entries = this.catalog.entries().filter((entry) => {
      if (query.origin && entry.origin !== query.origin) return false
      if (query.onlyInstalled && !this.state.installed[entry.id]) return false
      if (!words.length) return true
      const haystack = `${entry.name} ${entry.game} ${entry.id} ${entry.originName} ${entry.author || ''}`.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
      return words.every((word) => haystack.includes(word))
    })
    if (query.onlyWithRom) {
      const withRom: RecompEntry[] = []
      for (const entry of entries) if (await this.romFor(entry)) withRom.push(entry)
      entries = withRom
    }
    // Instalados e jogos com ROM encontrada primeiro; depois os mais baixados.
    const files = await this.files()
    const hasRom = new Map<string, boolean>()
    if (files.length && !query.onlyWithRom)
      for (const entry of entries.slice(0, 400)) hasRom.set(entry.id, Boolean(await this.romFor(entry)))
    entries = [...entries].sort((a, b) =>
      Number(Boolean(this.state.installed[b.id])) - Number(Boolean(this.state.installed[a.id])) ||
      Number(Boolean(hasRom.get(b.id))) - Number(Boolean(hasRom.get(a.id))) ||
      Number(b.supported) - Number(a.supported) ||
      (b.downloads || 0) - (a.downloads || 0))
    const slice = entries.slice((page - 1) * pageSize, page * pageSize)
    const items: RecompListItem[] = []
    for (const entry of slice) {
      const installed = this.state.installed[entry.id]
      items.push({
        ...entry,
        rom: await this.romFor(entry),
        installed,
        updateAvailable: Boolean(installed && entry.tag && installed.tag !== entry.tag)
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

  /** Atualiza o catálogo e instala as versões novas dos recomps instalados. */
  async checkForUpdates(force = false): Promise<number> {
    await this.catalog.refresh(force)
    this.emit()
    if (!this.state.settings.autoUpdate && !force) return 0
    let queued = 0
    for (const installed of Object.values(this.state.installed)) {
      const entry = this.catalog.entry(installed.id)
      if (!entry?.supported || !entry.tag || entry.tag === installed.tag) continue
      logInfo(`[Recomp] Atualização de ${entry.name}: ${installed.tag} → ${entry.tag}`, LogPrefix.Backend)
      this.enqueue(entry.id, 'update')
      queued++
    }
    return queued
  }

  install(id: string): RecompState {
    if (!this.isConfigured()) throw new Error('Configure as pastas do Recomp antes de instalar.')
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported) throw new Error(entry.unsupportedReason || 'Este recomp ainda não é suportado.')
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

  dismissJob(id: string): RecompState {
    if (this.jobs[id] && ['done', 'error'].includes(this.jobs[id].status)) delete this.jobs[id]
    this.emit()
    return this.getState()
  }

  private enqueue(id: string, kind: 'install' | 'update' | 'rom') {
    const entry = this.catalog.entry(id)
    if (!entry) return
    const active = this.jobs[id]
    if (active && !['done', 'error'].includes(active.status)) return
    this.jobs[id] = {
      id,
      title: entry.name,
      status: 'queued',
      update: kind !== 'install',
      bytes: 0,
      total: 0,
      message: kind === 'rom' ? 'Aplicando a ROM escolhida…' : undefined
    }
    this.queue.push({ id, kind })
    this.emit()
    void this.pump()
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
        try {
          if (next.kind === 'rom') await this.applyRom(next.id, job)
          else await this.runInstall(next.id, job, controller.signal)
          job.status = 'done'
          job.message = job.message || (job.update ? 'Atualizado.' : 'Instalado.')
        } catch (error) {
          job.status = 'error'
          job.error = controller.signal.aborted ? 'Cancelado.' : error instanceof Error ? error.message : String(error)
          logError([`[Recomp] Falha em ${next.id}:`, error], LogPrefix.Backend)
        } finally {
          this.controllers.delete(next.id)
          this.emit()
        }
      }
    } finally {
      this.running = false
    }
  }

  private setJob(job: RecompJob, patch: Partial<RecompJob>) {
    Object.assign(job, patch)
    this.emit()
  }

  private async resolveAsset(entry: RecompEntry, signal: AbortSignal): Promise<{ url: string; name: string; size?: number; sha256?: string }> {
    if (entry.assetName && entry.tag)
      return {
        url: `https://github.com/${entry.repo}/releases/download/${encodeURIComponent(entry.tag)}/${encodeURIComponent(entry.assetName)}`,
        name: entry.assetName,
        sha256: entry.sha256
      }
    const api = entry.tag
      ? `https://api.github.com/repos/${entry.repo}/releases/tags/${encodeURIComponent(entry.tag)}`
      : `https://api.github.com/repos/${entry.repo}/releases/latest`
    const response = await fetch(api, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/vnd.github+json' },
      signal
    })
    if (!response.ok) throw new Error(`O GitHub do recomp respondeu ${response.status} ao procurar a versão ${entry.tag}.`)
    const release = (await response.json()) as { assets?: Array<{ name: string; browser_download_url: string; size: number }> }
    const pattern = globToRegExp(entry.assetPattern || '')
    const asset = release.assets?.find((item) => pattern.test(item.name))
    if (!asset) throw new Error('A release do recomp não tem o arquivo para Windows.')
    return { url: asset.browser_download_url, name: asset.name, size: asset.size }
  }

  private async download(url: string, target: string, job: RecompJob, signal: AbortSignal) {
    const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, redirect: 'follow', signal })
    if (!response.ok || !response.body) throw new Error(`Download falhou (${response.status}).`)
    const total = Number(response.headers.get('content-length')) || 0
    this.setJob(job, { status: 'downloading', total, bytes: 0, message: 'Baixando do GitHub do recomp…' })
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
    await pipeline(Readable.fromWeb(response.body as never), counter, createWriteStream(target), { signal })
    this.setJob(job, { bytes, total: total || bytes })
  }

  private async sha256(file: string): Promise<string> {
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
    return hash.digest('hex')
  }

  private async runInstall(id: string, job: RecompJob, signal: AbortSignal) {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported) throw new Error(entry.unsupportedReason || 'Recomp não suportado.')
    const settings = this.state.settings
    const previous = this.state.installed[id]
    const directory = previous?.directory || join(settings.installDirectory, gameDirectoryName(entry.name))
    if (previous && existsSync(join(directory, MARKER))) {
      const marker = JSON.parse(readFileSync(join(directory, MARKER), 'utf8')) as { id?: string }
      if (marker.id !== id) throw new Error('A pasta do recomp pertence a outro jogo. Nada foi alterado.')
    } else if (!previous && existsSync(directory) && (await readdir(directory)).length) {
      const markerPath = join(directory, MARKER)
      const marker = existsSync(markerPath) ? (JSON.parse(readFileSync(markerPath, 'utf8')) as { id?: string }) : undefined
      if (marker?.id !== id) throw new Error(`A pasta ${directory} já existe e não é deste recomp. Escolha outra pasta de instalação ou remova-a.`)
    }

    const work = join(settings.installDirectory, `.ghost-recomp-${randomUUID()}`)
    await mkdir(work, { recursive: true })
    try {
      this.setJob(job, { status: 'downloading', message: 'Procurando o arquivo da versão…' })
      const asset = await this.resolveAsset(entry, signal)
      const archive = join(work, basename(asset.name))
      await this.download(asset.url, archive, job, signal)
      if (asset.sha256) {
        this.setJob(job, { status: 'verifying', message: 'Conferindo o arquivo (SHA-256)…' })
        if ((await this.sha256(archive)) !== asset.sha256)
          throw new Error('O arquivo baixado não confere com o SHA-256 do catálogo. Nada foi instalado.')
      }
      signal.throwIfAborted()

      this.setJob(job, { status: 'extracting', message: 'Extraindo…' })
      const stage = join(work, 'stage')
      await mkdir(stage)
      if (/\.exe$/i.test(asset.name)) await rename(archive, join(stage, asset.name))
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
      await writeFile(join(directory, MARKER), JSON.stringify({ id, tag: entry.tag, source: entry.repo }, null, 2))

      const executable = await this.findProgram(directory, entry.programs, entry.name)
      if (!executable) throw new Error('Não encontrei o executável do recomp na pasta instalada.')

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
        prepared: !entry.prepare
      }
      this.state.installed[id] = installed
      this.registerInLibrary(entry, installed)
      this.save()
      await this.applyRom(id, job)
      job.message = previous ? `Atualizado para ${entry.version}.` : `Instalado (${entry.version}).`
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Coloca a ROM onde o recomp espera e roda o preparo do jogo, quando houver. */
  private async applyRom(id: string, job: RecompJob) {
    const entry = this.catalog.entry(id)
    const installed = this.state.installed[id]
    if (!entry || !installed) throw new Error('Instale o recomp primeiro.')
    const rom = await this.romFor(entry)
    installed.rom = rom?.path
    if (rom && entry.romHow === 'folder') await this.placeRom(entry, installed.directory, rom.path)
    if (entry.prepare) {
      const prepareArgs = [...entry.prepare.args, ...Object.values(entry.prepare.env)]
      if (needsRomInArgs(prepareArgs) && !rom) {
        installed.prepared = false
        job.message = 'Instalado. Falta a ROM para concluir a preparação.'
      } else {
        this.setJob(job, { status: 'preparing', message: entry.prepare.label || 'Preparando o jogo…' })
        await this.runPrepare(entry, installed, rom?.path, job)
        installed.prepared = true
        job.message = 'Pronto para jogar.'
      }
    } else if (!rom && entry.romHow !== 'none' && entry.romHow !== 'self') {
      job.message = 'Instalado. Associe a ROM para jogar.'
    }
    this.save()
  }

  private async placeRom(entry: RecompEntry, directory: string, rom: string) {
    const folder = resolve(directory, entry.romFolder || '.')
    if (!inside(directory, folder) && resolve(folder) !== resolve(directory))
      throw new Error('O recomp pediu uma pasta de ROM fora da instalação.')
    await mkdir(folder, { recursive: true })
    const romInfo = await stat(rom)
    if (romInfo.isDirectory()) throw new Error('Este recomp espera um arquivo de ROM, não uma pasta.')
    const target = join(folder, entry.romName || basename(rom))
    const current = await stat(target).catch(() => undefined)
    if (current?.size === romInfo.size) return
    await rm(target, { force: true })
    // Link físico quando possível (mesmo disco, sem gastar espaço); senão, cópia.
    await link(rom, target).catch(() => copyFile(rom, target))
  }

  private async runPrepare(entry: RecompEntry, installed: RecompInstalled, rom: string | undefined, job: RecompJob) {
    const prepare = entry.prepare!
    const program = await this.findProgram(installed.directory, prepare.programs, entry.name)
    if (!program) throw new Error('Não encontrei o programa de preparação do recomp.')
    const data = join(installed.directory, 'recompdata')
    const temp = join(installed.directory, '.recomplauncher-tmp')
    await rm(temp, { recursive: true, force: true })
    await mkdir(temp, { recursive: true })
    await mkdir(data, { recursive: true })
    const args = prepare.args.map((arg) => fillPlaceholders(arg, installed.directory, rom))
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.baseEnv(installed.directory),
      ...Object.fromEntries(Object.entries(prepare.env).map(([key, value]) => [key, fillPlaceholders(value, installed.directory, rom)])),
      TEMP: temp,
      TMP: temp,
      TMPDIR: temp
    }
    const lines: string[] = []
    try {
      await new Promise<void>((done, fail) => {
        const child = spawn(program, args, { cwd: dirname(program), env, windowsHide: true })
        let idle: ReturnType<typeof setTimeout>
        const touch = () => {
          clearTimeout(idle)
          idle = setTimeout(() => {
            child.kill()
            fail(new Error('A preparação ficou uma hora sem responder e foi interrompida.'))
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
              this.setJob(job, { bytes: Math.round(value * 1000), total: 1000, message: progress[2] || job.message })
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
          else if (wrongInput) fail(new Error(`A ROM associada não serve para este recomp: ${wrongInput}`))
          else fail(new Error(`A preparação parou com o código ${code}.${lines.length ? `\n${lines.join('\n')}` : ''}`))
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

  /** Primeiro programa listado que existe; sem lista, o .exe mais provável da pasta. */
  private async findProgram(directory: string, programs: string[], title: string): Promise<string | undefined> {
    for (const program of programs.filter((item) => !/\.(sh|appimage)$/i.test(item) && !item.includes('.app/'))) {
      const path = resolve(directory, program)
      if (inside(directory, path) && existsSync(path)) return path
    }
    const exes: string[] = []
    const walk = async (folder: string, depth: number) => {
      if (depth > 3) return
      for (const item of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const path = join(folder, item.name)
        if (item.isDirectory() && !item.name.startsWith('.') && item.name !== 'recompdata') await walk(path, depth + 1)
        else if (item.isFile() && extname(item.name).toLowerCase() === '.exe') exes.push(path)
      }
    }
    await walk(directory, 0)
    const wanted = new Set(programs.map((program) => basename(program).toLowerCase()))
    const named = exes.find((exe) => wanted.has(basename(exe).toLowerCase()))
    if (named) return named
    const useful = exes.filter((exe) => !/(unins|setup|install|crash|vc_?redist|dxsetup|updater)/i.test(basename(exe)))
    const words = title.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2)
    return useful.sort((a, b) => {
      const score = (exe: string) => words.filter((word) => basename(exe).toLowerCase().includes(word)).length * 10 - relative(directory, exe).split(/[\\/]/).length
      return score(b) - score(a)
    })[0]
  }

  private registerInLibrary(entry: RecompEntry, installed: RecompInstalled) {
    const library = libraryStore.get('games', [])
    const previous = library.find((game) => game.app_name === installed.appName)
    const game: GameInfo = {
      ...previous,
      app_name: installed.appName,
      runner: 'sideload',
      title: previous?.title || entry.name,
      art_cover: previous?.art_cover || entry.cover || entry.hero || '',
      art_square: previous?.art_square || entry.cover || '',
      art_logo: previous?.art_logo || entry.logo,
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
    libraryStore.set('games', [...library.filter((item) => item.app_name !== installed.appName), game])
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
      if (data.id === id) await rm(installed.directory, { recursive: true, force: true })
    }
    libraryStore.set('games', libraryStore.get('games', []).filter((game) => game.app_name !== installed.appName))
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

  /** Como iniciar o recomp a partir da Biblioteca, usando só a configuração do Ghost. */
  async launchCommand(id: string): Promise<{ executable: string; args: string[]; env: Record<string, string> }> {
    const installed = this.state.installed[id]
    if (!installed) throw new Error('Recomp não instalado pelo Ghost. Reinstale pela aba Recomp da busca.')
    const entry = this.catalog.entry(id)
    const executable = entry ? (await this.findProgram(installed.directory, entry.programs, entry.name)) || installed.executable : installed.executable
    if (!existsSync(executable)) throw new Error('O executável do recomp não foi encontrado. Reinstale pela aba Recomp.')
    const env = { ...this.baseEnv(installed.directory) }
    await mkdir(env.RECOMPLAUNCHER_DATA, { recursive: true })
    if (!entry) return { executable, args: [], env }
    const rom = await this.romFor(entry)
    if (entry.prepare && !installed.prepared)
      throw new Error(rom
        ? 'O recomp ainda não foi preparado. Abra a aba Recomp na busca e clique em Preparar.'
        : 'Associe a ROM deste recomp na aba Recomp da busca para concluir a preparação.')
    const needsRom = entry.romHow === 'flag' || entry.romHow === 'folder' || needsRomInArgs([...entry.args, ...Object.values(entry.env)])
    if (needsRom && !rom)
      throw new Error(`A ROM de ${entry.game} não foi encontrada na pasta de ROMs. Associe a ROM na aba Recomp da busca.`)
    if (rom && entry.romHow === 'folder') await this.placeRom(entry, installed.directory, rom.path)
    const args = entry.args.map((arg) => fillPlaceholders(arg, installed.directory, rom?.path))
    if (entry.romHow === 'flag' && entry.romFlag && rom) args.push(entry.romFlag, rom.path)
    for (const [key, value] of Object.entries(entry.env)) env[key as keyof typeof env] = fillPlaceholders(value, installed.directory, rom?.path)
    return { executable, args, env }
  }

  /** IDs lidos de um arquivo (diagnóstico na tela). */
  async romIds(path: string) {
    const info = await stat(path)
    return readRomIds({ path, name: basename(path), ext: extname(path).slice(1).toLowerCase(), size: info.size, mtimeMs: info.mtimeMs, key: '', tokens: [] })
  }
}
