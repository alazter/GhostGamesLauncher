import { externalErrorMessage } from 'common/externalErrors'
import { isPiratasDefaultStoreSource } from 'common/piratasSources'
import {
  collectCandidateInstallDirectories,
  isProtectedSystemOrContainerDir,
  resolveGameRootInstallDirectory,
  sanitizeInstallPathString
} from 'common/gameInstallDirectory'
import { downloadProgress } from './downloadProgress'
import { confirmDirectDownloadLearning } from './directDownloadLearning'
import { rangedDownload } from './rangedDownload'
import { rangedResumeOffset } from './rangedCheckpoint'
import { app, dialog, shell } from 'electron'

function logGhost(message: string) {
  void import('backend/logger')
    .then(({ logInfo, LogPrefix }) => {
      logInfo(message, LogPrefix.Backend)
    })
    .catch(() => {
      console.log(message)
    })
}
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import {
  copyFile,
  mkdir,
  readdir,
  rmdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  truncate,
  writeFile
} from 'fs/promises'
import { randomUUID } from 'crypto'
import {
  synchronizeExternalVersion,
  synchronizeExternalVersions
} from './externalVersion'
import {
  writeGhostManifest,
  readGhostManifest,
  findManifestForExecutable
} from './ghostManifest'
import { selectWrappedPackage } from './wrappedPackage'
import { archiveSize } from './archiveSize'
import { planInstallSpace, sizeBytes, spaceReserve } from './installSpace'
import {
  gameDirectoryName,
  prepareNewInstallDirectory
} from './installDirectory'
import type { GameInfo } from 'common/types'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { userDataPath } from 'backend/constants/paths'
import { backendEvents } from 'backend/backend_events'
import { libraryStore } from 'backend/storeManagers/sideload/electronStores'
import { gameOverridesStore } from 'backend/game_overrides/electronStores'
import { sameExternalGameIdentity } from 'common/externalGameIdentity'
import { parseDateToIso, isNewerGameRelease } from 'common/utils'
import {
  installedReleaseCandidate,
  isValidReleaseDate
} from 'common/externalReleaseInfo'
import { sendFrontendMessage } from 'backend/ipc'
import type {
  ExternalActionResult,
  ExternalDownloadJob,
  ExternalGameAction,
  ExternalGamesState,
  ExternalInstallation,
  ExternalSaveBackup,
  GhostDownloadSource,
  GhostSearchResult,
  LocalCandidateGame,
  PiratasSaveSyncResult,
  PluginManifest,
  SaveDiscoveryResult
} from 'common/types/plugins'
import { NetworkGuard } from './networkGuard'
import { pcgwSaveDatabase } from './pcgwSaveDatabaseInstance'
import {
  AnkerAccount,
  ANKER_SOURCE_ID,
  ANKER_TORRENT_ID,
  ANKER_DIRECT_ID,
  ankerGameUrl,
  STEAMRIP_SOURCE_ID,
  STEAMRIP_DIRECT_ID,
  steamripGameUrl
} from './ankerAccount'
import { ROM_DIRECT_ID, romSource, romPageUrl } from './romSources'
import {
  WIIU_DOWNLOADER_SOURCE_ID,
  WIIU_NUS_DIRECT_ID,
  downloadWiiuTitle,
  extractWiiuTitleId
} from './wiiuDownloaderApi'
import { isConsolePlatform, platformLabel } from 'common/externalPlatform'
import { PC_DIRECT_ID, PC_TORBOX_ID, pcSource, pcGameUrl } from './pcSources'
import { pcMirrorLinks } from './pcTorboxLinks'
import { isTorboxTransport } from 'common/torboxTransport'
import {
  OnlineFixAccount,
  ONLINE_FIX_SOURCE_ID,
  ONLINE_FIX_TORRENT_ID,
  onlineFixGameUrl
} from './onlineFixAccount'
import { OnlineFixDirect } from './onlineFixDirect'
import {
  ONLINE_FIX_DIRECT_ID,
  type OnlineFixDownloadedPackage
} from './onlineFixHosters'
import {
  applyOnlineFixPackages,
  onlineFixPackageRoots
} from './onlineFixInstall'
import { TorboxClient, TorboxRejectedError } from './torboxClient'
import { TORBOX_DOWNLOAD_DOMAINS } from './torboxDomains'
import { torrentInfoHash } from './torrentMetadata'
import { setTimeout as waitForRemote } from 'timers/promises'
import {
  copySaveSnapshot,
  extractGame,
  hashFile,
  regularFiles,
  saveFiles,
  restoreSaveSnapshot
} from './externalFiles'
import {
  inside,
  isSyntheticExternalGameId,
  replacementOperation
} from './externalPolicy'
import {
  discoverSavePathForGame,
  EXCLUDED_PIRATAS_APP_NAMES
} from './piratasSaveKnowledge'

interface StoredJob extends ExternalDownloadJob {
  pendingArchive?: string
  replacementPrepared?: boolean
  removalStarted?: boolean
  temporaryDirectory?: string
  packageEstimate?: number
  installedEstimate?: number
  torboxId?: number
  torrentHash?: string
  torboxSubmissionPending?: boolean
  /** Web Download: espelho enviado ao TorBox e espelhos que falharam. */
  torboxWebLink?: string
  torboxWebFailed?: string[]
  torboxWrapped?: boolean
  packageDownloaded?: boolean
  onlineFixPackages?: OnlineFixDownloadedPackage[]
  source: GhostDownloadSource
  manifest: PluginManifest
  directory: string
  stage: string
  archive: string
  old?: ExternalInstallation
  backupId?: string
  etag?: string
  rangeCheckpointRequired?: boolean
  commitStarted?: boolean
  previousLibrary?: GameInfo
  autoFinish?: boolean
  cleanReplace?: boolean
  replaceDirectory?: string
}
interface StoredState extends Omit<ExternalGamesState, 'jobs'> {
  jobs: StoredJob[]
  torboxReferences?: Record<
    string,
    { hash: string; id?: number; recordedAt: number }
  >
  lastUpdateCheckTime?: number
  releaseCheckRevision?: number
}

async function safeRename(
  from: string,
  to: string,
  maxRetries = 4,
  delayMs = 300
): Promise<void> {
  let lastErr: unknown
  for (let i = 0; i < maxRetries; i++) {
    try {
      await rename(from, to)
      return
    } catch (err: unknown) {
      lastErr = err
      const code = (err as { code?: string })?.code
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        await new Promise((r) => setTimeout(r, delayMs * (i + 1)))
        continue
      }
      throw err
    }
  }
  throw lastErr
}

const INSTALL_MARKER_FILENAME = '.ghost-install.json'

function sameNormalizedPath(a?: string, b?: string): boolean {
  if (!a || !b) return false
  const left = resolve(a)
  const right = resolve(b)
  return process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right
}

function readInstallMarkerIdSync(directory: string): string | undefined {
  const markerFile = join(directory, INSTALL_MARKER_FILENAME)
  if (!existsSync(markerFile)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(markerFile, 'utf8')) as {
      id?: unknown
    }
    return typeof parsed?.id === 'string' && parsed.id.trim()
      ? parsed.id.trim()
      : undefined
  } catch {
    return undefined
  }
}

async function readInstallMarkerId(
  directory: string
): Promise<string | undefined> {
  const markerFile = join(directory, INSTALL_MARKER_FILENAME)
  if (!existsSync(markerFile)) return undefined
  try {
    const parsed = JSON.parse(await readFile(markerFile, 'utf8')) as {
      id?: unknown
    }
    return typeof parsed?.id === 'string' && parsed.id.trim()
      ? parsed.id.trim()
      : undefined
  } catch {
    return undefined
  }
}

let onExternalQueueChangedCallback: (() => Promise<void> | void) | null = null

export function setOnExternalQueueChanged(
  cb: () => Promise<void> | void
): void {
  onExternalQueueChangedCallback = cb
}

export function notifyExternalQueueChanged(): void {
  try {
    void onExternalQueueChangedCallback?.()
  } catch {
    // ignora erro em callback
  }
}

export function cleanGameTitle(rawTitle: string): string {
  if (!rawTitle) return ''
  return rawTitle
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .replace(/[[(].*?[\])]/g, ' ')
    .replace(
      /\b(?:remastered|deluxe edition|definitive edition|edition|version|versão|build)\b/gi,
      ' '
    )
    .replace(
      /\b(?:ofme|rune|tenoke|codex|skidrow|flt|reloaded|hoodlum|empress|cpy|elamigos|fitgirl|dodi|goldberg|clean steam files|own csf)\b/gi,
      ' '
    )
    .replace(/\b(?:build\s*)?\d{5,}\b/gi, ' ')
    .replace(/\b(?:v|ver|version)?\s*\d+(?:\.\d+)+\b/gi, ' ')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeTitleForDuplicate(rawTitle: string): string {
  if (!rawTitle) return ''
  let t = rawTitle.trim().toLowerCase()
  t = t.replace(/['’]/g, '')
  t = t.replace(
    /\[(?:fitgirl|repack|steam\.rip|p2p|nosteam|deadc0de|insaneramzes|gog|dvd|iso)[^\]]*\]/gi,
    ''
  )
  t = t.replace(
    /\((?:off\s*line\s*version|tradução|traducao|repack|portable|nosTEAM)[^)]*\)/gi,
    ''
  )
  t = t.replace(
    /\b(?:remastered|deluxe edition|definitive edition|directors cut|edition|version|versao)\b/gi,
    ''
  )
  t = t.replace(
    /[-.](?:P2P|nosTEAM|0xdeadc0de|InsaneRamZes|FitGirl|Dodi|EMPRESS|SKIDROW|CODEX|RELOADED|FLT|HOODLUM|PLAZA|RAZOR1911)$/gi,
    ''
  )
  t = t.replace(
    /(?:\bversion\b|\bbuild\b|\bver\b)?\s*v?\d+(?:\.\d+)+(?:[._-][a-z0-9]+)*/gi,
    ''
  )
  t = t.replace(/[._-]build[._-]\d+/gi, '')
  t = t.replace(/^path_nocd_/gi, '')
  return t.replace(/[^a-z0-9]/g, '')
}

export function findMatchingLibraryGame(
  library: GameInfo[],
  criteria: {
    appName?: string
    oldAppName?: string
    installationId?: string
    directory?: string
    executable?: string
    title?: string
  }
): GameInfo | undefined {
  if (!Array.isArray(library) || library.length === 0) return undefined

  // 1. Match direto por app_name
  if (criteria.appName) {
    const match = library.find((g) => g.app_name === criteria.appName)
    if (match) return match
  }
  if (criteria.oldAppName) {
    const match = library.find((g) => g.app_name === criteria.oldAppName)
    if (match) return match
  }
  if (criteria.installationId) {
    const match = library.find(
      (g) =>
        g.app_name === criteria.installationId ||
        g.app_name === `external-${criteria.installationId}`
    )
    if (match) return match
  }

  // 2. Match por diretório físico de instalação
  if (criteria.directory) {
    const targetDirNorm = resolve(criteria.directory).toLowerCase()
    const match = library.find((g) => {
      if (
        g.folder_name &&
        resolve(g.folder_name).toLowerCase() === targetDirNorm
      )
        return true
      if (
        g.install?.install_path &&
        resolve(g.install.install_path).toLowerCase() === targetDirNorm
      )
        return true
      if (
        g.install?.executable &&
        resolve(dirname(g.install.executable)).toLowerCase() === targetDirNorm
      )
        return true
      return false
    })
    if (match) return match
  }

  // 3. Match por executável
  if (criteria.executable) {
    const targetExeNorm = resolve(criteria.executable).toLowerCase()
    const match = library.find((g) => {
      if (
        g.install?.executable &&
        resolve(g.install.executable).toLowerCase() === targetExeNorm
      )
        return true
      return false
    })
    if (match) return match
  }

  // 4. Match por título exato (jogos sideload)
  if (criteria.title) {
    const normTitle = criteria.title.trim().toLowerCase()
    const match = library.find(
      (g) =>
        g.runner === 'sideload' &&
        (g.title || '').trim().toLowerCase() === normTitle
    )
    if (match) return match
  }

  // 5. Match por título limpo (cleanGameTitle)
  if (criteria.title) {
    const cleanTarget = cleanGameTitle(criteria.title)
    if (cleanTarget.length > 1) {
      const match = library.find(
        (g) =>
          g.runner === 'sideload' &&
          cleanGameTitle(g.title || '') === cleanTarget
      )
      if (match) return match
    }
  }

  // 6. Match por normalização de duplicatas de cena/repacks
  if (criteria.title) {
    const dupTarget = normalizeTitleForDuplicate(criteria.title)
    if (dupTarget.length > 2) {
      const match = library.find(
        (g) =>
          g.runner === 'sideload' &&
          normalizeTitleForDuplicate(g.title || '') === dupTarget
      )
      if (match) return match
    }
  }

  // 7. Substring / similaridade em títulos longos
  if (criteria.title) {
    const cleanTarget = cleanGameTitle(criteria.title)
    if (cleanTarget.length > 3) {
      const match = library.find((g) => {
        if (g.runner !== 'sideload') return false
        const cleanG = cleanGameTitle(g.title || '')
        if (cleanG.length <= 3) return false
        if (cleanG.includes(cleanTarget) || cleanTarget.includes(cleanG)) {
          const ratio =
            Math.min(cleanG.length, cleanTarget.length) /
            Math.max(cleanG.length, cleanTarget.length)
          return ratio > 0.6
        }
        return false
      })
      if (match) return match
    }
  }

  return undefined
}

/** O save da pasta já tem os mesmos arquivos e conteúdo do snapshot? */
async function sameSave(snapshot: string, savePath: string) {
  const manifest = JSON.parse(
    await readFile(join(snapshot, '.ghost-save-manifest.json'), 'utf8')
  ) as { files: Array<{ path: string; sha256: string; bytes: number }> }
  if (!existsSync(savePath)) return !manifest.files.length
  const live = await saveFiles(savePath)
  if (live.length !== manifest.files.length) return false
  // Tamanho primeiro: só calcula hash quando tudo bate, para não ler à toa.
  for (const file of manifest.files) {
    const target = join(savePath, file.path)
    if (!existsSync(target) || statSync(target).size !== file.bytes)
      return false
  }
  for (const file of manifest.files)
    if ((await hashFile(join(savePath, file.path))) !== file.sha256)
      return false
  return true
}

export class ExternalGames {
  private static instance: ExternalGames
  static getInstance() {
    return (this.instance ??= new ExternalGames())
  }
  private readonly root = join(userDataPath, 'external-games')
  private readonly statePath = join(this.root, 'state.json')
  private state: StoredState = { jobs: [], installations: [], backups: [] }
  private active = false
  private lastHealTime = 0
  private controllers = new Map<string, AbortController>()
  private playing = new Set<string>()
  private locked = new Set<string>()
  private finishing = new Set<string>()

  private constructor() {
    mkdirSync(this.root, { recursive: true })
    if (existsSync(this.statePath)) {
      try {
        const raw = readFileSync(this.statePath, 'utf8')
          .replace(/^\uFEFF/, '')
          .trim()
        if (raw) {
          this.state = JSON.parse(raw) as StoredState
        }
      } catch (err) {
        logGhost(
          `[ExternalGames] Arquivo state.json corrompido ou vazio em ${this.statePath}, restaurando padrão: ${err}`
        )
        this.state = { jobs: [], installations: [], backups: [] }
      }
    }
    if (!this.state || typeof this.state !== 'object') {
      this.state = { jobs: [], installations: [], backups: [] }
    }
    this.state.jobs = Array.isArray(this.state.jobs) ? this.state.jobs : []
    this.state.installations = Array.isArray(this.state.installations)
      ? this.state.installations
      : []
    this.state.backups = Array.isArray(this.state.backups)
      ? this.state.backups
      : []
    this.settleJobs()
    const migrationFlagFile = join(this.root, '.ghost-defaults-enabled-v1')
    const needsMigration = !existsSync(migrationFlagFile)

    // Recheck cached notices using the installed source release date + version
    // pair rather than the previous version-first comparison policy.
    if (this.state.releaseCheckRevision !== 2) {
      for (const installation of this.state.installations) {
        if (installation.availableUpdate) {
          installation.availableUpdate = undefined
          installation.updateMessage =
            'Confira novamente a fonte para verificar atualizações.'
        }
      }
      this.state.releaseCheckRevision = 2
      this.state.lastUpdateCheckTime = undefined
    }

    const initialGames = libraryStore.get('games', []) || []
    this.healInstallations(initialGames)
    // A autocura acabou de rodar (e é salva no fim do construtor): o primeiro
    // snapshot() logo em seguida respeita o mesmo intervalo de 5 minutos em vez
    // de varrer os discos dos jogos de novo durante a abertura.
    this.lastHealTime = Date.now()

    const versionsToSync: Array<{ appName: string; version?: string }> = []
    for (const installation of this.state.installations) {
      if (needsMigration) {
        installation.autoBackup = true
        installation.autoUpdate = true
      } else {
        if (installation.autoBackup === undefined) {
          installation.autoBackup = true
        }
        if (installation.autoUpdate === undefined) {
          installation.autoUpdate = true
        }
      }
      if (installation.game.version && existsSync(installation.executable)) {
        versionsToSync.push({
          appName: installation.appName,
          version: installation.game.version
        })
      }
    }
    synchronizeExternalVersions(versionsToSync)

    if (needsMigration) {
      try {
        writeFileSync(
          migrationFlagFile,
          JSON.stringify({ migratedAt: new Date().toISOString() })
        )
      } catch {}
    }

    // Consolidado no this.save() final do construtor abaixo
    backendEvents.on('gameStatusUpdate', ({ runner, appName, status }) => {
      if (runner !== 'sideload') return
      if (status === 'playing' || status === 'launching')
        this.playing.add(appName)
      else if (
        ['done', 'error', 'installed'].includes(status) &&
        this.playing.delete(appName)
      ) {
        const installation = this.state.installations.find(
          (item) => item.appName === appName
        )
        if (installation?.autoBackup) void this.backupAfterPlaying(installation)
      }
    })
    this.save()
  }

  /** Downloads e instalações interrompidos não continuam sozinhos. */
  private settleJobs() {
    for (const job of this.state.jobs) {
      job.directWait = undefined
      if (job.removalStarted) {
        job.status = 'error'
        job.error =
          'A remoção foi interrompida. Retome para concluir a reinstalação; o backup foi preservado.'
      } else if (job.commitStarted) {
        this.recover(job)
      } else if (['downloading', 'queued'].includes(job.status))
        job.status = 'paused'
      else if (['extracting', 'installing'].includes(job.status)) {
        job.status = 'error'
        job.error = job.oldRemoved
          ? 'Reinstalação interrompida. O jogo está indisponível; o backup foi preservado.'
          : 'Operação interrompida. O jogo anterior e os backups foram preservados.'
      }
    }
  }

  /**
   * Restauração de backup: troca o estado em memória e grava. Antes só o
   * state.json era regravado, e o GhostShield já aberto o sobrescrevia com o
   * estado anterior, perdendo jogos e saves restaurados.
   */
  restoreState(state: unknown) {
    const next = (state && typeof state === 'object' ? state : {}) as Partial<StoredState>
    this.state = {
      ...next,
      // Operações que estavam no meio de mover arquivos em outro PC não são
      // retomadas aqui: só a fila de downloads, pausada.
      jobs: (Array.isArray(next.jobs) ? next.jobs : []).filter(
        (job) => !job.commitStarted && !job.removalStarted
      ),
      installations: Array.isArray(next.installations) ? next.installations : [],
      backups: Array.isArray(next.backups) ? next.backups : []
    }
    this.settleJobs()
    this.healInstallations(libraryStore.get('games', []) || [])
    this.save()
  }

  /**
   * Depois de restaurar um backup, coloca cada save de volta na pasta do jogo,
   * sem o usuário precisar clicar em Restaurar jogo a jogo. Só aplica em jogo
   * instalado, com pasta de saves e fechado; o save atual vira um backup
   * antes de ser sobrescrito (mesma regra do Restaurar manual). Quando o save
   * da pasta já é igual ao do backup, não grava nada. `confirm` recebe os
   * jogos que teriam o save substituído; recusando, nada é aplicado.
   */
  async applyRestoredSaves(
    backupIds: string[],
    confirm: (titles: string[]) => Promise<boolean> = async () => true
  ) {
    const applied: string[] = []
    const pending: string[] = []
    const failed: string[] = []
    const declined: string[] = []
    const targets: Array<{
      title: string
      installationId: string
      backupId: string
      empty: boolean
    }> = []
    for (const backupId of new Set(backupIds)) {
      const backup = this.state.backups.find((item) => item.id === backupId)
      const installation = this.state.installations.find(
        (item) => item.id === backup?.installationId
      )
      if (!backup || !installation) continue
      const latest = this.state.backups
        .filter((item) => item.installationId === installation.id)
        .every(
          (item) =>
            item.id === backup.id ||
            (Date.parse(item.createdAt) || 0) <=
              (Date.parse(backup.createdAt) || 0)
        )
      if (!latest) continue
      const title = installation.game.title || installation.appName
      if (
        !installation.savePath ||
        !installation.executable ||
        !existsSync(installation.executable) ||
        this.playing.has(installation.appName)
      ) {
        pending.push(title)
        continue
      }
      try {
        const snapshot = join(this.root, 'backups', backup.id)
        if (await sameSave(snapshot, installation.savePath)) continue
        targets.push({
          title,
          installationId: installation.id,
          backupId: backup.id,
          // Pasta sem save: não há progresso a perder, aplica sem perguntar.
          empty: !(await saveFiles(installation.savePath)).length
        })
      } catch (error) {
        failed.push(title)
        logGhost(
          `[ExternalGames] Save de ${title} não pôde ser comparado: ${externalErrorMessage(error)}`
        )
      }
    }
    const replacing = targets.filter((t) => !t.empty)
    const approved =
      !replacing.length || (await confirm(replacing.map((t) => t.title)))
    if (!approved) declined.push(...replacing.map((t) => t.title))
    for (const target of approved ? targets : targets.filter((t) => t.empty)) {
      const result = await this.action({
        type: 'restore',
        installationId: target.installationId,
        backupId: target.backupId
      })
      if (result.success) applied.push(target.title)
      else {
        failed.push(target.title)
        logGhost(
          `[ExternalGames] Save de ${target.title} não foi aplicado na pasta do jogo: ${result.error}`
        )
      }
    }
    return { applied, pending, failed, declined }
  }

  private saveStateOnly() {
    const temporary = `${this.statePath}.tmp`
    const content = JSON.stringify(this.state, null, 2)
    try {
      writeFileSync(temporary, content)
      try {
        renameSync(temporary, this.statePath)
      } catch {
        // Fallback resiliente no Windows contra locks transitivos de antivírus
        writeFileSync(this.statePath, content)
        if (existsSync(temporary)) {
          try {
            unlinkSync(temporary)
          } catch {
            // ignora erro de unlink
          }
        }
      }
    } catch {
      writeFileSync(this.statePath, content)
    }
  }

  private save() {
    this.saveStateOnly()
    sendFrontendMessage('external-games-updated', this.snapshot(false))
    notifyExternalQueueChanged()
  }

  private transferProgress(job: StoredJob) {
    return downloadProgress(
      job.bytes,
      (speed) => {
        job.speed = speed
        sendFrontendMessage('external-games-updated', this.snapshot(false))
        notifyExternalQueueChanged()
      },
      () => this.saveStateOnly()
    )
  }

  private recover(job: StoredJob) {
    try {
      const rollback = join(dirname(job.directory), `.ghost-rollback-${job.id}`)
      if (existsSync(rollback)) {
        if (existsSync(job.directory)) {
          const marker = JSON.parse(
            readFileSync(join(job.directory, '.ghost-install.json'), 'utf8')
          ) as { id: string }
          if (marker.id !== job.installationId || existsSync(job.stage))
            throw new Error('Recuperação requer revisão das pastas.')
          renameSync(job.directory, job.stage)
        }
        renameSync(rollback, job.old?.directory || job.directory)
      } else if (
        (!job.old || job.oldRemoved) &&
        existsSync(job.directory) &&
        !existsSync(job.stage)
      ) {
        const marker = JSON.parse(
          readFileSync(join(job.directory, '.ghost-install.json'), 'utf8')
        ) as { id: string }
        if (marker.id !== job.installationId)
          throw new Error('Marcador de instalação inválido.')
        renameSync(job.directory, job.stage)
      }
      const appName = job.old?.appName || `external-${job.installationId}`
      const games = libraryStore
        .get('games', [])
        .filter((game) => game.app_name !== appName)
      if (job.previousLibrary) games.push(job.previousLibrary)
      libraryStore.set('games', games)
      this.state.installations = this.state.installations.filter(
        (item) => item.id !== job.installationId
      )
      if (job.old) this.state.installations.push(job.old)
      job.commitStarted = false
      job.status = existsSync(job.stage) ? 'ready' : 'error'
      job.error = job.oldRemoved
        ? 'Reinstalação interrompida. O jogo está indisponível; o backup foi preservado.'
        : 'Operação interrompida. A instalação anterior foi recuperada; os backups foram preservados.'
    } catch {
      job.status = 'error'
      job.error =
        'Recuperação automática incompleta. As pastas foram preservadas; revise a instalação antes de continuar.'
    }
  }

  canLaunch(appName: string): boolean {
    if (
      this.state.jobs.some(
        (job) =>
          job.old?.appName === appName &&
          (job.removalStarted || job.oldRemoved) &&
          job.status !== 'completed'
      )
    )
      return false
    const installation = this.state.installations.find(
      (item) => item.appName === appName
    )
    return (
      !installation ||
      (!this.locked.has(installation.id) &&
        !this.finishing.has(installation.id) &&
        !this.state.jobs.some(
          (job) => job.installationId === installation.id && job.commitStarted
        ))
    )
  }

  setInstalledVersion(appName: string, version: string): void {
    const installation = this.state.installations.find(
      (item) => item.appName === appName
    )
    if (!installation) return
    if (
      this.locked.has(installation.id) ||
      this.finishing.has(installation.id) ||
      this.state.jobs.some(
        (job) =>
          job.installationId === installation.id &&
          !['completed', 'cancelled', 'error'].includes(job.status)
      )
    )
      throw new Error('Aguarde a instalação terminar antes de editar a versão.')
    installation.game = {
      ...installation.game,
      version: version.trim() || undefined
    }
    installation.availableUpdate = undefined
    installation.updateMessage = undefined
    synchronizeExternalVersion(appName, installation.game.version)
    if (installation.directory && existsSync(installation.directory)) {
      const manifest = readGhostManifest(installation.directory)
      if (manifest && installation.game.version) {
        writeGhostManifest(installation.directory, {
          ...manifest,
          version: installation.game.version,
          lastUpdateAt: new Date().toISOString()
        })
      }
    }
    this.save()
  }

  setInstalledReleaseDate(id: string, sourceDate: string): void {
    if (!isValidReleaseDate(sourceDate))
      throw new Error('Informe uma data válida para o LAST UPDATE.')
    const installation = this.state.installations.find((item) => item.id === id)
    if (!installation) throw new Error('Instalação externa não encontrada.')
    if (
      this.locked.has(id) ||
      this.finishing.has(id) ||
      this.state.jobs.some(
        (job) =>
          job.installationId === id &&
          (job.commitStarted ||
            !['completed', 'cancelled', 'error'].includes(job.status))
      )
    )
      throw new Error(
        'Aguarde a instalação terminar antes de editar a data da release.'
      )

    const targetDir =
      installation.directory && existsSync(installation.directory)
        ? installation.directory
        : installation.executable && existsSync(installation.executable)
          ? dirname(installation.executable)
          : undefined
    const found = targetDir ? findManifestForExecutable(targetDir) : null
    if (found && found.manifest.ghostAppId !== installation.appName)
      throw new Error(
        'O manifesto pertence a outro jogo. Verifique a pasta da instalação.'
      )
    if (
      found &&
      !writeGhostManifest(found.manifestDir, { ...found.manifest, sourceDate })
    )
      throw new Error(
        'Não foi possível salvar a data no manifesto do jogo. Verifique a permissão da pasta.'
      )

    const previous = {
      game: installation.game,
      update: installation.availableUpdate,
      message: installation.updateMessage,
      checkTime: this.state.lastUpdateCheckTime
    }
    installation.game = {
      ...installation.game,
      sourceDate,
      uploadDate: sourceDate
    }
    installation.availableUpdate = undefined
    installation.updateMessage = undefined
    this.state.lastUpdateCheckTime = undefined
    try {
      this.saveStateOnly()
    } catch (error) {
      installation.game = previous.game
      installation.availableUpdate = previous.update
      installation.updateMessage = previous.message
      this.state.lastUpdateCheckTime = previous.checkTime
      if (found) writeGhostManifest(found.manifestDir, found.manifest)
      throw error
    }
    sendFrontendMessage('external-games-updated', this.snapshot(false))
    notifyExternalQueueChanged()
  }

  private isInstallationAvailableOnDisk(
    inst: ExternalInstallation,
    libGame?: GameInfo
  ): boolean {
    const exe = sanitizeInstallPathString(
      libGame?.install?.executable || inst.executable || ''
    )
    return Boolean(exe && existsSync(exe))
  }

  recordUpdate(id: string, update?: GhostSearchResult, message?: string) {
    const installation = this.state.installations.find((item) => item.id === id)
    if (installation) {
      const games = libraryStore.get('games', [])
      const libGame = games.find((g) => g.app_name === installation.appName)
      const isAvailableOnDisk = this.isInstallationAvailableOnDisk(
        installation,
        libGame
      )
      if (!isAvailableOnDisk) {
        installation.availableUpdate = undefined
        installation.updateMessage = undefined
        this.save()
        return
      }
      const confirmed =
        !update ||
        isNewerGameRelease(installedReleaseCandidate(installation.game), update)
          .isNewer
      installation.availableUpdate = confirmed ? update : undefined
      installation.updateMessage = confirmed
        ? message
        : 'A fonte não confirmou uma versão mais recente do jogo.'
      this.save()
    }
  }

  attachSourceDate(id: string, sourceDate: string, uploadDate?: string) {
    const installation = this.state.installations.find((item) => item.id === id)
    if (installation && sourceDate) {
      installation.game.sourceDate = sourceDate
      if (uploadDate && !installation.game.uploadDate) {
        installation.game.uploadDate = uploadDate
      }
      const targetDir =
        installation.directory && existsSync(installation.directory)
          ? installation.directory
          : installation.executable && existsSync(installation.executable)
            ? dirname(installation.executable)
            : null
      if (targetDir) {
        const found = findManifestForExecutable(targetDir)
        if (found) {
          writeGhostManifest(found.manifestDir, {
            ...found.manifest,
            version: installation.game.version || found.manifest.version,
            sourceDate
          })
        }
      }
      this.save()
    }
  }

  public async discoverSavePathEnhanced(
    installation: ExternalInstallation
  ): Promise<SaveDiscoveryResult> {
    const home = app.getPath('home')
    return await discoverSavePathForGame({
      appName: installation.appName,
      title: installation.game.title,
      directory: installation.directory,
      executable: installation.executable,
      homeDir: home,
      savesDatabase: pcgwSaveDatabase()
    })
  }

  /**
   * Grava o resultado da detecção, a menos que isso troque uma pasta melhor: a escolhida pelo usuário, a
   * informada pelo recomplauncher.json ou uma que já tem saves (quando a detecção não achou nenhum).
   */
  private async applyDiscovery(
    installation: ExternalInstallation,
    discovery: SaveDiscoveryResult,
    /** O usuário pediu a detecção: saves encontrados valem mais que a escolha anterior. */
    requested = false
  ): Promise<boolean> {
    const current = installation.savePath
    if (current && resolve(current) !== resolve(discovery.path)) {
      const fixed = ['manual', 'recomplauncher'].includes(
        installation.saveDetectionType || ''
      )
      if (fixed && !(requested && discovery.hasFiles)) return false
      if (
        !discovery.hasFiles &&
        existsSync(current) &&
        (await saveFiles(current)).length
      )
        return false
    } else if (current && installation.saveDetectionType === 'manual') {
      installation.saveFilesCount = discovery.fileCount
      installation.saveTotalBytes = discovery.totalBytes
      return true
    }
    installation.savePath = discovery.path
    installation.saveDetectionType = discovery.detectionType
    installation.saveDetectionDetails = discovery.details
    installation.saveFilesCount = discovery.fileCount
    installation.saveTotalBytes = discovery.totalBytes
    return true
  }

  /** Pasta escolhida pelo usuário: a detecção automática não troca mais. */
  private async setManualSavePath(
    installation: ExternalInstallation,
    path: string
  ) {
    const files = await saveFiles(path)
    installation.savePath = path
    installation.saveDetectionType = 'manual'
    installation.saveDetectionDetails = 'Pasta escolhida por você'
    installation.saveFilesCount = files.length
    installation.saveTotalBytes = files.reduce(
      (sum, file) => sum + statSync(file).size,
      0
    )
    installation.backupError = undefined
  }

  /** Backup automático ao fechar o jogo. Sem a pasta no disco, procura de novo: o primeiro save pode ter acabado de nascer. */
  private async backupAfterPlaying(installation: ExternalInstallation) {
    if (!installation.savePath || !existsSync(installation.savePath)) {
      try {
        const discovery = await this.discoverSavePathEnhanced(installation)
        if (discovery.hasFiles) await this.applyDiscovery(installation, discovery)
      } catch (error) {
        console.warn('[GhostShield] Falha ao procurar os saves:', error)
      }
    }
    if (!installation.savePath) return
    const result = await this.action({
      type: 'backup',
      installationId: installation.id
    })
    installation.backupError = result.error
    this.save()
  }

  public async discoverSavePath(
    installation: ExternalInstallation
  ): Promise<string | undefined> {
    const discovery = await this.discoverSavePathEnhanced(installation)
    if (discovery?.path) {
      installation.savePath = discovery.path
      installation.saveDetectionType = discovery.detectionType
      installation.saveDetectionDetails = discovery.details
      installation.saveFilesCount = discovery.fileCount
      installation.saveTotalBytes = discovery.totalBytes
      return discovery.path
    }
    return undefined
  }

  /**
   * Garante que a instalação Ghost de `appName` aponte para a pasta e o executável certos e que não
   * haja duas instalações com o mesmo `appName`. Usado pelo RecompManager para desfazer cards de
   * recomp que foram vinculados à pasta de outro jogo. Retorna true se mudou algo.
   */
  public repairInstallation(
    appName: string,
    directory: string,
    executable: string,
    /** Dados do jogo que o dono da instalação garante (ex.: versão e loja de um recomp). */
    game?: Partial<ExternalInstallation['game']>
  ): boolean {
    const same = (a?: string, b?: string) =>
      Boolean(a && b) && resolve(a!).toLowerCase() === resolve(b!).toLowerCase()
    const matches = this.state.installations.filter(
      (item) => item.appName === appName
    )
    if (!matches.length) return false
    let changed = false
    const [keep, ...extra] = matches
    if (extra.length) {
      this.state.installations = this.state.installations.filter(
        (item) => !extra.includes(item)
      )
      changed = true
    }
    if (!same(keep.directory, directory) || !same(keep.executable, executable)) {
      keep.directory = directory
      keep.executable = executable
      // O save detectado era do outro jogo: deixa a detecção rodar de novo.
      keep.savePath = undefined
      keep.saveDetectionType = undefined
      keep.saveDetectionDetails = undefined
      keep.saveFilesCount = undefined
      keep.saveTotalBytes = undefined
      changed = true
    }
    if (game) {
      const current = keep.game as unknown as Record<string, unknown>
      for (const [key, value] of Object.entries(game))
        if (value !== undefined && current[key] !== value) {
          current[key] = value
          changed = true
        }
    }
    if (changed) this.save()
    return changed
  }

  /**
   * Pasta de saves informada por quem instalou o jogo (ex.: o recomplauncher.json de um recomp). Cria a
   * instalação Ghost se faltar, liga o backup automático do GhostShield e não deixa a detecção heurística
   * trocar essa pasta depois.
   */
  public async setKnownSavePath(
    appName: string,
    gameInfo: GameInfo,
    savePath: string,
    details: string
  ): Promise<string | undefined> {
    const installation = await this.getOrCreateInstallation(appName, gameInfo)
    if (installation.saveDetectionType === 'manual') return undefined
    if (
      installation.savePath === savePath &&
      installation.saveDetectionType === 'recomplauncher'
    )
      return undefined
    installation.savePath = savePath
    installation.saveDetectionType = 'recomplauncher'
    installation.saveDetectionDetails = details
    installation.autoBackup = true
    this.save()
    // Devolve a instalação quando a pasta mudou: quem chamou pode fazer o primeiro backup na hora.
    return installation.id
  }

  public async getOrCreateInstallation(
    appName: string,
    gameInfo?: GameInfo
  ): Promise<ExternalInstallation> {
    const existing = this.state.installations.find(
      (item) => item.appName === appName
    )
    if (existing) {
      if (existing.autoBackup === undefined) {
        existing.autoBackup = true
      }
      if (existing.autoUpdate === undefined) {
        existing.autoUpdate = true
      }
      if (existing.executable && existsSync(existing.executable)) {
        const manifestResult = findManifestForExecutable(existing.executable)
        if (manifestResult) {
          if (!existing.game.version && manifestResult.manifest.version) {
            existing.game.version = manifestResult.manifest.version
          }
          if (
            (!existing.game.providerId ||
              existing.game.providerId === 'sideload') &&
            manifestResult.manifest.storeId
          ) {
            existing.game.providerId = manifestResult.manifest.storeId
            existing.game.providerName =
              manifestResult.manifest.storeName || existing.game.providerName
          }
        }
      }
      if (!existing.savePath) {
        const autoSave = await this.discoverSavePathEnhanced(existing)
        if (autoSave?.path) {
          existing.savePath = autoSave.path
          existing.saveDetectionType = autoSave.detectionType
          existing.saveDetectionDetails = autoSave.details
          existing.saveFilesCount = autoSave.fileCount
          existing.saveTotalBytes = autoSave.totalBytes
          this.save()
        }
      }
      return existing
    }

    const libraryGames = libraryStore.get('games', [])
    const foundGame =
      libraryGames.find((g) => g.app_name === appName) || gameInfo
    const title = foundGame?.title || appName
    const executable = foundGame?.install?.executable || ''
    const directory =
      foundGame?.install?.install_path ||
      foundGame?.folder_name ||
      (executable ? dirname(executable) : '')

    let manifestResult: ReturnType<typeof findManifestForExecutable> = null
    if (executable && existsSync(executable)) {
      manifestResult = findManifestForExecutable(executable)
    } else if (directory && existsSync(directory)) {
      manifestResult = findManifestForExecutable(directory)
    }

    const resolvedDirectory = manifestResult?.manifestDir || directory
    const existingMarkerId =
      resolvedDirectory && existsSync(resolvedDirectory)
        ? readInstallMarkerIdSync(resolvedDirectory)
        : undefined
    const canReuseMarkerId =
      Boolean(existingMarkerId) &&
      !this.state.installations.some((item) => item.id === existingMarkerId) &&
      (!manifestResult?.manifest.ghostAppId ||
        manifestResult.manifest.ghostAppId === appName ||
        manifestResult.manifest.ghostAppId === existingMarkerId ||
        manifestResult.manifest.ghostAppId === `external-${existingMarkerId}`)
    const id = canReuseMarkerId ? existingMarkerId! : randomUUID()
    const newInstallation: ExternalInstallation = {
      id,
      appName,
      game: {
        id: manifestResult?.manifest.storePageUrl || appName,
        title: manifestResult?.manifest.title || title,
        providerId: manifestResult?.manifest.storeId || 'sideload',
        providerName:
          manifestResult?.manifest.storeName || 'Sideload / Piratas',
        platform: 'windows',
        version: manifestResult?.manifest.version || foundGame?.version,
        pageUrl: manifestResult?.manifest.storePageUrl,
        coverUrl: manifestResult?.manifest.coverUrl || foundGame?.art_cover
      },
      directory: resolvedDirectory,
      executable,
      installedAt:
        manifestResult?.manifest.installedAt || new Date().toISOString(),
      savePath: undefined,
      autoBackup: true,
      autoUpdate: true,
      linkedExisting: true,
      history: []
    }

    if (newInstallation.directory && existsSync(newInstallation.directory)) {
      writeGhostManifest(newInstallation.directory, {
        ghostAppId: appName,
        title: newInstallation.game.title,
        version: newInstallation.game.version,
        sourceDate:
          newInstallation.game.sourceDate ||
          parseDateToIso(newInstallation.game.uploadDate),
        storeId: newInstallation.game.providerId,
        storeName: newInstallation.game.providerName,
        storePageUrl: newInstallation.game.pageUrl,
        executableRelPath: executable
          ? relative(newInstallation.directory, executable)
          : undefined,
        installedAt: newInstallation.installedAt,
        coverUrl: newInstallation.game.coverUrl
      })
    }

    const autoSave = await this.discoverSavePathEnhanced(newInstallation)
    if (autoSave?.path) {
      newInstallation.savePath = autoSave.path
      newInstallation.saveDetectionType = autoSave.detectionType
      newInstallation.saveDetectionDetails = autoSave.details
      newInstallation.saveFilesCount = autoSave.fileCount
      newInstallation.saveTotalBytes = autoSave.totalBytes
    }

    this.state.installations.push(newInstallation)
    this.save()
    return newInstallation
  }

  public async syncPiratasSaves(options?: {
    autoBackup?: boolean
  }): Promise<PiratasSaveSyncResult> {
    const libraryGames = libraryStore.get('games', [])
    const piratasGames = libraryGames.filter((g) => {
      if (g.runner !== 'sideload') return false
      if (EXCLUDED_PIRATAS_APP_NAMES.has(g.app_name)) return false
      return true
    })

    const result: PiratasSaveSyncResult = {
      total: piratasGames.length,
      mapped: 0,
      existingOnDisk: 0,
      backedUp: 0,
      errors: [],
      results: []
    }

    for (let i = 0; i < piratasGames.length; i++) {
      const game = piratasGames[i]
      sendFrontendMessage('external-games-piratas-sync-progress', {
        current: i + 1,
        total: piratasGames.length,
        gameTitle: game.title,
        status: `Analisando saves de ${game.title}...`
      })

      try {
        const installation = await this.getOrCreateInstallation(
          game.app_name,
          game
        )
        const discovery = await this.discoverSavePathEnhanced(installation)

        let savePath = discovery.path
        let hasFiles = discovery.hasFiles
        let details = discovery.details || discovery.detectionType
        let fileCount = discovery.fileCount
        let totalBytes = discovery.totalBytes
        if (!(await this.applyDiscovery(installation, discovery))) {
          // A pasta que já estava configurada vale mais: o resultado mostra e copia ela.
          savePath = installation.savePath || savePath
          const files = existsSync(savePath) ? await saveFiles(savePath) : []
          hasFiles = files.length > 0
          details =
            installation.saveDetectionDetails ||
            installation.saveDetectionType ||
            details
          fileCount = files.length
          totalBytes = files.reduce((sum, file) => sum + statSync(file).size, 0)
        }
        if (hasFiles || !discovery.guessed) result.mapped++
        installation.autoBackup = true
        installation.autoUpdate = true

        let backupCreated = false
        let backupId: string | undefined

        if (hasFiles && options?.autoBackup !== false) {
          result.existingOnDisk++
          try {
            const backup = await this.backup(installation)
            backupCreated = true
            backupId = backup.id
            result.backedUp++
          } catch (bErr) {
            console.warn(
              `[GhostShield] Falha ao criar snapshot para ${game.title}:`,
              bErr
            )
          }
        } else if (existsSync(savePath)) {
          result.existingOnDisk++
        }

        result.results.push({
          appName: game.app_name,
          title: game.title,
          savePath,
          detectionType: details,
          hasFiles,
          backupCreated,
          backupId,
          bytes: totalBytes,
          files: fileCount
        })
      } catch (err) {
        result.errors.push({
          title: game.title,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }

    this.save()
    sendFrontendMessage('external-games-piratas-sync-progress', {
      current: piratasGames.length,
      total: piratasGames.length,
      gameTitle: 'Concluído',
      status: `Varredura concluída com sucesso: ${result.backedUp} backups gerados.`
    })

    return result
  }

  /**
   * Garante que qualquer jogo instalado na Loja Piratas que ainda não possua
   * um snapshot de save em `external-games/backups` tenha seu savePath
   * descoberto e copiado automaticamente antes de exportar o `.GhostBackup`.
   */
  public async ensureMissingSavesBackedUp(): Promise<void> {
    let modified = false
    const existingBackupInstIds = new Set(
      this.state.backups.map((b) => b.installationId)
    )

    for (const installation of this.state.installations) {
      if (!installation.id || existingBackupInstIds.has(installation.id)) {
        continue
      }
      if (
        installation.appName &&
        EXCLUDED_PIRATAS_APP_NAMES.has(installation.appName)
      ) {
        continue
      }
      try {
        if (
          (!installation.savePath || !existsSync(installation.savePath)) &&
          // Pasta dada pelo recomplauncher.json: ainda vazia até o primeiro save, mas é a certa.
          installation.saveDetectionType !== 'recomplauncher'
        ) {
          const discovery = await this.discoverSavePathEnhanced(installation)
          if (await this.applyDiscovery(installation, discovery))
            modified = true
        }
        if (installation.savePath && existsSync(installation.savePath)) {
          const files = await saveFiles(installation.savePath)
          if (files.length > 0) {
            await this.backup(installation)
            existingBackupInstIds.add(installation.id)
            modified = true
          }
        }
      } catch {}
    }

    if (modified) {
      this.saveStateOnly()
    }
  }

  public async deleteBackup(
    installationId: string,
    backupId: string
  ): Promise<ExternalActionResult> {
    if (
      this.state.jobs.some(
        (job) => job.backupId === backupId && job.status !== 'completed'
      )
    )
      return {
        success: false,
        error: 'Este backup protege uma reinstalação pendente.'
      }
    const backupIndex = this.state.backups.findIndex(
      (b) => b.id === backupId && b.installationId === installationId
    )
    if (backupIndex === -1) {
      return { success: false, error: 'Backup não encontrado.' }
    }
    const backupFolder = join(this.root, 'backups', backupId)
    try {
      if (existsSync(backupFolder)) {
        await rm(backupFolder, { recursive: true, force: true })
      }
    } catch {
      // continua
    }
    this.state.backups.splice(backupIndex, 1)
    this.save()
    return { success: true }
  }

  public resolveTargetExecutable(job: StoredJob): string | undefined {
    if (!job.candidates || !job.candidates.length) return undefined

    // 1. Prioridade: mesmo caminho relativo da instalação anterior
    if (job.old?.executable && job.old?.directory) {
      const oldRel = relative(job.old.directory, job.old.executable).replace(
        /\\/g,
        '/'
      )
      const exactMatch = job.candidates.find(
        (c) => c.replace(/\\/g, '/') === oldRel
      )
      if (exactMatch) return exactMatch

      // 2. Prioridade: mesmo nome de executável anterior
      const oldBase = basename(job.old.executable).toLowerCase()
      const baseMatch = job.candidates.find(
        (c) => basename(c).toLowerCase() === oldBase
      )
      if (baseMatch) return baseMatch
    }

    // 3. Se houver apenas 1 executável candidato
    if (job.candidates.length === 1) {
      return job.candidates[0]
    }

    // 4. Filtrar binários utilitários
    const cleanCandidates = job.candidates.filter(
      (c) =>
        !/(?:unins\w*|setup|install|crash|report|vcredist|dxsetup|patch|updater)\.exe$/i.test(
          c
        )
    )
    if (cleanCandidates.length === 1) {
      return cleanCandidates[0]
    }

    // 5. Comparar similaridade com o título do jogo
    const titleWords = job.game.title
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 2)
    let bestCandidate: string | undefined
    let bestScore = -1
    const pool = cleanCandidates.length > 0 ? cleanCandidates : job.candidates
    for (const c of pool) {
      const name = basename(c).toLowerCase()
      let score = 0
      for (const w of titleWords) {
        if (name.includes(w)) score += 10
      }
      const depth = c.split(/[/\\]/).length
      score -= depth
      if (score > bestScore) {
        bestScore = score
        bestCandidate = c
      }
    }

    return bestCandidate || pool[0]
  }

  private healInstallations(games: GameInfo[]): boolean {
    if (!Array.isArray(games) || games.length === 0) return false
    let modified = false

    const norm = (str?: string) =>
      (str || '').toLowerCase().replace(/[^a-z0-9]/g, '')

    // 1. Reconstitui instalações a partir de completed jobs em state.jobs com executável existente
    for (const job of this.state.jobs) {
      if (job.status === 'completed' && job.installationId) {
        const appName = job.old?.appName || `external-${job.installationId}`
        const libGame = games.find(
          (g) =>
            (g.app_name === appName ||
              (g.title &&
                job.game?.title &&
                norm(g.title) === norm(job.game.title))) &&
            g.runner === 'sideload' &&
            g.is_installed !== false
        )
        if (!libGame) continue

        const exists = this.state.installations.some(
          (i) => i.id === job.installationId || i.appName === libGame.app_name
        )
        if (!exists) {
          const directory =
            libGame.folder_name ||
            libGame.install?.install_path ||
            job.directory
          const executable =
            libGame.install?.executable ||
            (job.candidates?.[0] ? join(directory, job.candidates[0]) : '')
          if (!executable || !existsSync(executable)) continue

          this.state.installations.push({
            id: job.installationId,
            appName: libGame.app_name,
            game: {
              ...job.game,
              version: libGame.version || job.game?.version
            },
            directory,
            executable,
            installedAt: job.createdAt || new Date().toISOString(),
            autoBackup: true,
            autoUpdate: true,
            history: []
          })
          modified = true
        }
      }
    }

    // 2. Reconstitui instalações a partir de jogos sideload com prefixo 'external-' cujo executável exista
    for (const g of games) {
      if (
        g.runner === 'sideload' &&
        g.app_name?.startsWith('external-') &&
        g.is_installed !== false
      ) {
        const instId = g.app_name.replace(/^external-/, '')
        const exists = this.state.installations.some(
          (i) => i.appName === g.app_name || i.id === instId
        )
        if (!exists) {
          const executable = g.install?.executable || ''
          if (!executable || !existsSync(executable)) continue
          const directory =
            g.install?.install_path || g.folder_name || dirname(executable)
          this.state.installations.push({
            id: instId,
            appName: g.app_name,
            game: {
              id: g.app_name,
              title: g.title,
              providerId: 'sideload',
              providerName: 'Sideload / Piratas',
              platform: 'windows',
              version: g.version
            },
            directory,
            executable,
            installedAt: new Date().toISOString(),
            autoBackup: true,
            autoUpdate: true,
            history: []
          })
          modified = true
        }
      }
    }

    // 3. Reconstitui instalações a partir de jogos que possuem manifesto oficial (.ghost-manifest.json)
    for (const g of games) {
      if (g.runner === 'sideload' && g.is_installed !== false) {
        const executable = g.install?.executable || ''
        if (!executable || !existsSync(executable)) continue
        const manifestResult = findManifestForExecutable(executable)
        if (manifestResult) {
          const { manifest, manifestDir } = manifestResult
          const existingInst = this.state.installations.find(
            (i) =>
              i.appName === g.app_name ||
              i.id === g.app_name.replace(/^external-/, '')
          )
          if (!existingInst) {
            const instId =
              manifest.ghostAppId.replace(/^external-/, '') || randomUUID()
            this.state.installations.push({
              id: instId,
              appName: g.app_name,
              game: {
                id: manifest.storePageUrl || manifest.ghostAppId || g.app_name,
                title: manifest.title || g.title,
                providerId: manifest.storeId || 'sideload',
                providerName: manifest.storeName || 'Sideload / Piratas',
                platform: 'windows',
                version: manifest.version || g.version,
                pageUrl: manifest.storePageUrl,
                coverUrl: manifest.coverUrl || g.art_cover
              },
              directory: manifestDir,
              executable,
              installedAt: manifest.installedAt || new Date().toISOString(),
              autoBackup: true,
              autoUpdate: true,
              history: []
            })
            modified = true
          } else {
            // Sincroniza versão, sourceDate, pageUrl, id canônico e provedor oficial garantidos pelo manifesto físico
            if (!existingInst.game.version && manifest.version) {
              existingInst.game.version = manifest.version
              modified = true
            }
            if (manifest.sourceDate && !existingInst.game.sourceDate) {
              existingInst.game.sourceDate = manifest.sourceDate
              modified = true
            }
            if (
              (!existingInst.game.providerId ||
                existingInst.game.providerId === 'sideload') &&
              manifest.storeId
            ) {
              existingInst.game.providerId = manifest.storeId
              existingInst.game.providerName =
                manifest.storeName || existingInst.game.providerName
              modified = true
            }
            if (
              manifest.storePageUrl &&
              (!manifest.storeId ||
                manifest.storeId === existingInst.game.providerId)
            ) {
              if (!existingInst.game.pageUrl) {
                existingInst.game.pageUrl = manifest.storePageUrl
                modified = true
              }
              if (
                isSyntheticExternalGameId(
                  existingInst.game.id,
                  existingInst.appName,
                  existingInst.id
                )
              ) {
                existingInst.game.id = manifest.storePageUrl
                modified = true
              }
            }
          }
        }
      }
    }

    // 3b. Promove pageUrl conhecida para game.id quando o id ainda for sintético (ex.: external-<uuid> ou appName local)
    for (const inst of this.state.installations) {
      if (
        inst.game.pageUrl &&
        isSyntheticExternalGameId(inst.game.id, inst.appName, inst.id)
      ) {
        inst.game.id = inst.game.pageUrl
        modified = true
      }
    }

    // 4. Blindagem retroativa: assegura gravação do .ghost-manifest.json no HD para instalações ativas
    // e sincroniza marcadores .ghost-install.json órfãos (ex.: instalações reconstituídas a partir do manifesto)
    for (const inst of this.state.installations) {
      if (
        inst.directory &&
        existsSync(inst.directory) &&
        inst.executable &&
        existsSync(inst.executable)
      ) {
        let currentManifest = readGhostManifest(inst.directory)
        if (!currentManifest) {
          writeGhostManifest(inst.directory, {
            ghostAppId: inst.appName,
            title: inst.game.title,
            version: inst.game.version,
            sourceDate:
              inst.game.sourceDate || parseDateToIso(inst.game.uploadDate),
            storeId: inst.game.providerId,
            storeName: inst.game.providerName,
            storePageUrl: inst.game.pageUrl,
            executableRelPath: relative(inst.directory, inst.executable),
            installedAt: inst.installedAt || new Date().toISOString(),
            coverUrl: inst.game.coverUrl
          })
          currentManifest = readGhostManifest(inst.directory)
        }
        const markerFile = join(inst.directory, INSTALL_MARKER_FILENAME)
        if (existsSync(markerFile)) {
          const markerId = readInstallMarkerIdSync(inst.directory)
          const manifestMatchesInst =
            Boolean(currentManifest?.ghostAppId) &&
            (currentManifest!.ghostAppId === inst.appName ||
              currentManifest!.ghostAppId === inst.id ||
              currentManifest!.ghostAppId === `external-${inst.id}`)
          if (
            markerId !== inst.id &&
            manifestMatchesInst &&
            (!markerId ||
              !this.markerIdBelongsToOtherInstallation(markerId, inst.id)) &&
            !this.hasOtherManagedDataInDirectory(inst.directory, inst)
          ) {
            try {
              const resolvedDir = resolve(inst.directory)
              if (
                resolve(realpathSync(resolvedDir)).toLowerCase() ===
                resolvedDir.toLowerCase()
              ) {
                writeFileSync(
                  markerFile,
                  JSON.stringify({ id: inst.id }),
                  'utf8'
                )
                logGhost(
                  `[ExternalGames] Autocura sincronizou marcador .ghost-install.json de "${inst.game.title}" (${markerId || 'corrompido'} -> ${inst.id}).`
                )
              }
            } catch {
              // ignore non-blocking marker sync errors during background heal
            }
          }
        }
      }
    }

    // 5. Autocura de versões espúrias de DirectX (ex: v9.0 em White Knuckle)
    for (const inst of this.state.installations) {
      if (
        inst.game?.title &&
        norm(inst.game.title).includes('whiteknuckle') &&
        (inst.game.version === 'v9.0' || !inst.game.version)
      ) {
        inst.game.version = 'v0.61d'
        if (inst.directory && existsSync(inst.directory)) {
          writeGhostManifest(inst.directory, {
            ghostAppId: inst.appName,
            title: inst.game.title,
            version: 'v0.61d',
            sourceDate:
              inst.game.sourceDate || parseDateToIso(inst.game.uploadDate),
            storeId: inst.game.providerId,
            storeName: inst.game.providerName,
            storePageUrl: inst.game.pageUrl,
            executableRelPath: inst.executable
              ? relative(inst.directory, inst.executable)
              : undefined,
            installedAt: inst.installedAt || new Date().toISOString(),
            coverUrl: inst.game.coverUrl
          })
        }
        modified = true
      }
    }
    for (const job of this.state.jobs) {
      if (
        job.game?.title &&
        norm(job.game.title).includes('whiteknuckle') &&
        (job.game.version === 'v9.0' || !job.game.version)
      ) {
        job.game.version = 'v0.61d'
        modified = true
      }
    }

    // 6. Autocura e sincronização bidirecional de datas de publicação/update (sourceDate) atreladas à versão
    for (const inst of this.state.installations) {
      if (!inst.game.sourceDate && inst.game.uploadDate) {
        const iso = parseDateToIso(inst.game.uploadDate)
        if (iso) {
          inst.game.sourceDate = iso
          modified = true
        }
      }

      // Sincroniza bidirecionalmente com o manifesto físico (.ghost-manifest.json) gravado no HD/SSD do jogo
      const targetDir =
        inst.directory && existsSync(inst.directory)
          ? inst.directory
          : inst.executable && existsSync(inst.executable)
            ? dirname(inst.executable)
            : null
      if (targetDir) {
        const manifestResult = findManifestForExecutable(targetDir)
        if (manifestResult) {
          if (!inst.game.sourceDate && manifestResult.manifest.sourceDate) {
            inst.game.sourceDate = manifestResult.manifest.sourceDate
            modified = true
          } else if (
            inst.game.sourceDate &&
            manifestResult.manifest.sourceDate !== inst.game.sourceDate
          ) {
            writeGhostManifest(manifestResult.manifestDir, {
              ...manifestResult.manifest,
              version: inst.game.version || manifestResult.manifest.version,
              sourceDate: inst.game.sourceDate
            })
          }
        }
      }
    }
    for (const job of this.state.jobs) {
      if (!job.game.sourceDate && job.game.uploadDate) {
        const iso = parseDateToIso(job.game.uploadDate)
        if (iso) {
          job.game.sourceDate = iso
          modified = true
        }
      }
    }

    return modified
  }

  snapshot(heal = true): ExternalGamesState {
    const games = libraryStore.get('games', []) || []
    let stateChanged = false

    if (heal) {
      const now = Date.now()
      // Autocura defensiva de manifestos em disco: com cooldown de 5 minutos para eliminar I/O síncrono bloqueante no processo principal
      if (now - this.lastHealTime >= 5 * 60 * 1000) {
        this.lastHealTime = now
        if (this.healInstallations(games)) {
          stateChanged = true
        }
      }

      // Auto-prune em memória: remove instalações se o jogo foi removido da biblioteca
      {
        const beforeCount = this.state.installations.length
        this.state.installations = this.state.installations.filter((inst) => {
          if (!inst.appName) return true
          if (
            this.state.jobs.some(
              (job) => job.installationId === inst.id && job.commitStarted
            )
          )
            return true
          if (!Array.isArray(games)) return true
          const libGame = games.find(
            (g) =>
              g.app_name === inst.appName &&
              g.runner === 'sideload' &&
              g.is_installed !== false
          )
          if (!libGame) return false
          // Preservação canônica da loja e diretório: NUNCA expurgar se o jogo existe na biblioteca,
          // mesmo que os arquivos executáveis tenham sido excluídos do disco ("Arquivos indisponíveis" ou durante update)!
          return true
        })
        if (this.state.installations.length !== beforeCount) {
          stateChanged = true
        }
      }

      let libraryChanged = false
      for (const inst of this.state.installations) {
        const libGame = games.find((g: any) => g.app_name === inst.appName)
        // Recomps: pasta, executável e versão são do RecompManager. A regra de "pasta-raiz do jogo"
        // tratava a pasta dos recomps (N:\Alazter Games\Recomps) como o jogo e juntava todos nela.
        if (libGame?.install?.recompId) continue
        const gameTitle = libGame?.title || inst.game?.title || inst.appName
        const cleanInstDir = resolveGameRootInstallDirectory(
          inst.directory,
          gameTitle
        )
        if (cleanInstDir && cleanInstDir !== inst.directory) {
          inst.directory = cleanInstDir
          stateChanged = true
        }
        if (libGame) {
          const libExecutable = sanitizeInstallPathString(
            libGame.install?.executable || ''
          )
          const rawLibDir =
            libGame.install?.install_path ||
            libGame.folder_name ||
            (libExecutable ? dirname(libExecutable) : '')
          const libDir = resolveGameRootInstallDirectory(rawLibDir, gameTitle)
          if (libDir && libDir !== inst.directory) {
            inst.directory = libDir
            stateChanged = true
          }
          if (libDir) {
            if (libGame.folder_name !== libDir) {
              libGame.folder_name = libDir
              libraryChanged = true
            }
            if (
              libGame.install &&
              libGame.install.install_path &&
              libGame.install.install_path !== libDir
            ) {
              libGame.install.install_path = libDir
              libraryChanged = true
            }
          }
          if (
            libExecutable &&
            libExecutable !== inst.executable &&
            existsSync(libExecutable)
          ) {
            inst.executable = libExecutable
            stateChanged = true
          } else if (
            !libExecutable &&
            inst.executable &&
            !existsSync(sanitizeInstallPathString(inst.executable))
          ) {
            inst.executable = ''
            stateChanged = true
          }
        }

        // Jogos deletados do computador ("Arquivos indisponíveis") não devem permanecer na lista
        // de atualizações pendentes, exceto se houver um job de atualização/reinstalação ativo no momento.
        const hasActiveJobForInst = this.state.jobs.some(
          (job) =>
            job.installationId === inst.id &&
            [
              'queued',
              'downloading',
              'extracting',
              'installing',
              'paused'
            ].includes(job.status)
        )
        if (
          inst.availableUpdate &&
          !hasActiveJobForInst &&
          !this.isInstallationAvailableOnDisk(inst, libGame)
        ) {
          inst.availableUpdate = undefined
          inst.updateMessage = undefined
          stateChanged = true
        }
      }

      if (libraryChanged) {
        libraryStore.set('games', games)
      }

      if (stateChanged) {
        this.saveStateOnly()
      }
    }

    return {
      jobs: this.state.jobs.map((job) => ({
        id: job.id,
        game: job.game,
        installationId: job.installationId,
        operation: job.operation,
        status: job.status,
        bytes: job.bytes,
        total: job.total,
        speed: job.speed,
        createdAt: job.createdAt,
        error: job.error,
        transport: job.transport,
        transferPhase: job.transferPhase,
        directWait: job.status === 'downloading' ? job.directWait : undefined,
        remoteProgress: job.remoteProgress,
        remoteStatus: job.remoteStatus,
        targetDirectory: job.targetDirectory || job.directory || undefined,
        replaceInstallationId: job.replaceInstallationId,
        oldRemoved: job.oldRemoved || job.removalStarted,
        spacePlan: job.spacePlan,
        canResume:
          ['paused', 'error', 'cancelled'].includes(job.status) &&
          !job.commitStarted &&
          (this.canRetryPackage(job) ||
            (!existsSync(job.stage) &&
              Boolean(
                job.oldRemoved ||
                job.removalStarted ||
                [
                  'torbox',
                  'torbox-web',
                  'anker-direct',
                  'steamrip-direct',
                  'pc-direct',
                  'rom-direct',
                  'wiiu-nus',
                  'online-fix-direct'
                ].includes(job.transport || '')
              ))),
        candidates: job.candidates
      })),
      installations: this.state.installations,
      backups: this.state.backups
    }
  }

  removeInstallation(idOrAppName: string): boolean {
    const before = this.state.installations.length
    this.state.installations = this.state.installations.filter(
      (item) =>
        item.id !== idOrAppName &&
        item.appName !== idOrAppName &&
        item.game?.id !== idOrAppName
    )
    if (this.state.installations.length !== before) {
      this.save()
      sendFrontendMessage('external-games-updated', this.snapshot())
      return true
    }
    return false
  }

  private installation(id: string) {
    const installation = this.state.installations.find((item) => item.id === id)
    if (!installation) throw new Error('Instalação externa não encontrada.')
    const game = libraryStore
      .get('games', [])
      .find((item) => item.app_name === installation.appName)
    if (!game || game.runner !== 'sideload') {
      throw new Error(
        'O vínculo com a instalação externa mudou. Nenhum arquivo foi alterado.'
      )
    }
    // Sincroniza dinamicamente se o executável ou diretório foi alterado na biblioteca
    if (
      game.install?.executable &&
      resolve(game.install.executable) !== resolve(installation.executable)
    ) {
      installation.executable = game.install.executable
      installation.directory =
        game.install.install_path ||
        game.folder_name ||
        dirname(game.install.executable)
      this.save()
    }
    if (this.playing.has(installation.appName))
      throw new Error('Feche o jogo antes de continuar.')
    return installation
  }

  localCandidates(): LocalCandidateGame[] {
    const registered = new Set(
      this.state.installations.map((item) => item.appName)
    )
    return libraryStore
      .get('games', [])
      .filter(
        (game) =>
          game.runner === 'sideload' &&
          game.is_installed &&
          game.install?.platform === 'Windows' &&
          !!game.install?.executable &&
          existsSync(game.install.executable) &&
          !registered.has(game.app_name)
      )
      .map((game) => {
        const executable = game.install?.executable || ''
        const directory =
          game.install?.install_path ||
          game.folder_name ||
          (executable ? dirname(executable) : '')
        return {
          appName: game.app_name,
          title: game.title,
          directory,
          executable,
          version: game.version
        }
      })
  }

  async linkExisting(
    appName: string,
    sourceGame: GhostSearchResult
  ): Promise<ExternalActionResult> {
    if (this.locked.has(appName))
      return {
        success: false,
        error: 'Este vínculo já está sendo configurado.'
      }
    this.locked.add(appName)
    try {
      const game = libraryStore
        .get('games', [])
        .find((item) => item.app_name === appName)
      if (
        !game ||
        !this.localCandidates().some((item) => item.appName === appName) ||
        sourceGame.platform !== 'windows'
      )
        throw new Error(
          'Somente jogos Windows externos ainda não vinculados podem ser associados.'
        )
      if (this.playing.has(appName))
        throw new Error('Feche o jogo antes de vincular a fonte.')
      const choice = await dialog.showOpenDialog({
        title: 'Selecione a pasta raiz deste jogo (não a biblioteca inteira)',
        defaultPath: dirname(game.install.executable!),
        properties: ['openDirectory']
      })
      if (choice.canceled || !choice.filePaths[0]) return { success: false }
      const directory = await realpath(choice.filePaths[0])
      const executable = game.install.executable!
      if (
        !inside(directory, await realpath(executable)) ||
        inside(directory, this.root) ||
        directory === resolve(app.getPath('home')) ||
        dirname(directory) === directory
      )
        throw new Error('A pasta deve conter exclusivamente este jogo.')
      const otherGames = libraryStore
        .get('games', [])
        .filter((item) => item.app_name !== appName && item.install?.executable)
      if (
        otherGames.some((item) => inside(directory, item.install.executable!))
      )
        throw new Error(
          'A pasta contém outros jogos. Selecione a pasta específica deste jogo.'
        )
      if (existsSync(join(directory, '.ghost-install.json')))
        throw new Error('Esta pasta já possui um vínculo do Ghost.')
      const answer = await dialog.showMessageBox({
        type: 'question',
        buttons: ['Cancelar', 'Vincular fonte'],
        defaultId: 0,
        cancelId: 0,
        title: 'Vincular jogo existente',
        message: `${game.title} → ${sourceGame.providerName}`,
        detail: `Confirme que a página corresponde ao mesmo jogo e edição. Pasta: ${directory}\nNas próximas reinstalações, todo o conteúdo desta pasta será substituído após o backup dos saves configurados.`
      })
      if (answer.response !== 1) return { success: false }
      const id = randomUUID()
      await writeFile(
        join(directory, '.ghost-install.json'),
        JSON.stringify({ id }),
        { flag: 'wx' }
      )
      this.state.installations.push({
        id,
        appName,
        game: { ...sourceGame, version: game.version || undefined },
        directory,
        executable,
        installedAt: new Date().toISOString(),
        autoBackup: true,
        autoUpdate: true,
        linkedExisting: true,
        history: []
      })
      this.save()
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error: externalErrorMessage(error)
      }
    } finally {
      this.locked.delete(appName)
    }
  }

  private hasOtherManagedDataInDirectory(
    directory: string,
    installation: Pick<ExternalInstallation, 'id' | 'appName'>
  ): boolean {
    const resolvedDir = resolve(directory)
    if (
      resolvedDir === dirname(resolvedDir) ||
      sameNormalizedPath(resolvedDir, this.root) ||
      inside(resolvedDir, this.root) ||
      inside(this.root, resolvedDir)
    ) {
      return true
    }
    if (
      libraryStore
        .get('games', [])
        .some(
          (game) =>
            game.app_name !== installation.appName &&
            game.install?.install_path &&
            (sameNormalizedPath(game.install.install_path, resolvedDir) ||
              inside(resolvedDir, game.install.install_path))
        )
    ) {
      return true
    }
    if (
      this.state.installations.some(
        (item) =>
          item.id !== installation.id &&
          (sameNormalizedPath(item.directory, resolvedDir) ||
            inside(resolvedDir, item.directory))
      )
    ) {
      return true
    }
    return false
  }

  private markerIdBelongsToOtherInstallation(
    markerId: string,
    installationId: string
  ): boolean {
    return this.state.installations.some(
      (item) => item.id === markerId && item.id !== installationId
    )
  }

  private manifestBelongsToOtherGame(
    directory: string,
    installation: Pick<ExternalInstallation, 'id' | 'appName'>
  ): boolean {
    const manifest = readGhostManifest(directory)
    const ghostAppId = manifest?.ghostAppId?.trim()
    if (!ghostAppId) return false
    const allowedAppIds = new Set([
      installation.appName,
      installation.id,
      `external-${installation.id}`
    ])
    if (allowedAppIds.has(ghostAppId)) return false
    const inOtherLibraryGame = libraryStore
      .get('games', [])
      .some(
        (game) =>
          game.app_name === ghostAppId &&
          game.app_name !== installation.appName
      )
    const inOtherInstallation = this.state.installations.some(
      (item) =>
        (item.appName === ghostAppId ||
          item.id === ghostAppId ||
          `external-${item.id}` === ghostAppId) &&
        item.id !== installation.id
    )
    return inOtherLibraryGame || inOtherInstallation
  }

  private async verifyOrSyncInstallMarker(
    directory: string,
    installation: ExternalInstallation,
    options: { allowLinkedMismatch: boolean; errorMessage: string }
  ): Promise<void> {
    const resolvedDir = resolve(directory)
    const markerFile = join(resolvedDir, INSTALL_MARKER_FILENAME)
    const registered = this.state.installations.find(
      (item) =>
        item.id === installation.id &&
        (sameNormalizedPath(item.directory, resolvedDir) ||
          (options.allowLinkedMismatch && Boolean(item.linkedExisting)))
    )

    if (!existsSync(resolvedDir)) {
      if (!registered) throw new Error(options.errorMessage)
      try {
        mkdirSync(resolvedDir, { recursive: true })
      } catch {
        // ignore
      }
      await writeFile(
        markerFile,
        JSON.stringify({ id: installation.id }),
        'utf8'
      ).catch(() => undefined)
      return
    }

    if (
      resolve(await realpath(resolvedDir)).toLowerCase() !==
      resolvedDir.toLowerCase()
    ) {
      throw new Error('A pasta da instalação foi redirecionada.')
    }

    const markerId = await readInstallMarkerId(resolvedDir)
    if (markerId === installation.id) return

    if (!registered) {
      throw new Error(options.errorMessage)
    }

    if (
      markerId &&
      this.markerIdBelongsToOtherInstallation(markerId, installation.id)
    ) {
      throw new Error(options.errorMessage)
    }

    if (this.manifestBelongsToOtherGame(resolvedDir, installation)) {
      throw new Error(options.errorMessage)
    }

    if (this.hasOtherManagedDataInDirectory(resolvedDir, installation)) {
      throw new Error(
        'A pasta contém outros dados gerenciados e não pode ser apagada.'
      )
    }

    await writeFile(
      markerFile,
      JSON.stringify({ id: installation.id }),
      'utf8'
    )
    logGhost(
      markerId
        ? `[ExternalGames] Marcador .ghost-install.json sincronizado para "${installation.game.title}" (${markerId} -> ${installation.id}).`
        : `[ExternalGames] Marcador .ghost-install.json restaurado para "${installation.game.title}" (${installation.id}).`
    )
  }

  private async owned(directory: string, id: string) {
    const resolvedDir = resolve(directory)
    const installation = this.state.installations.find((item) => item.id === id)
    if (!installation) {
      const markerId = await readInstallMarkerId(resolvedDir)
      if (markerId === id) return
      throw new Error('Pasta não pertence a esta instalação do Ghost.')
    }
    await this.verifyOrSyncInstallMarker(resolvedDir, installation, {
      allowLinkedMismatch: true,
      errorMessage: 'Pasta não pertence a esta instalação do Ghost.'
    })
  }

  async enqueue(
    game: GhostSearchResult,
    source: GhostDownloadSource,
    manifest: PluginManifest,
    replaceId?: string,
    automatic = false,
    autoFinish = automatic,
    targetDirectory?: string,
    confirmed = false,
    chooseDirectory = false
  ): Promise<ExternalActionResult> {
    let previous = replaceId
      ? this.state.installations.find(
          (item) => item.id === replaceId || item.appName === replaceId
        )
      : undefined
    if (!previous && replaceId) {
      const libMatch = libraryStore
        .get('games', [])
        .find((g) => g.app_name === replaceId)
      if (libMatch) {
        previous = await this.getOrCreateInstallation(
          libMatch.app_name,
          libMatch
        )
        replaceId = previous.id
      }
    }
    if (!previous && !replaceId) {
      const matchedLib = findMatchingLibraryGame(
        libraryStore.get('games', []),
        {
          directory: targetDirectory,
          title: game.title
        }
      )
      if (matchedLib) {
        previous = await this.getOrCreateInstallation(
          matchedLib.app_name,
          matchedLib
        )
        replaceId = previous.id
      } else {
        const matchedInst = this.state.installations.find((inst) => {
          if (sameExternalGameIdentity(inst.game, game)) return true
          if (cleanGameTitle(inst.game.title) === cleanGameTitle(game.title))
            return true
          if (
            targetDirectory &&
            inst.directory &&
            resolve(inst.directory).toLowerCase() ===
              resolve(targetDirectory).toLowerCase()
          )
            return true
          return false
        })
        if (matchedInst) {
          previous = matchedInst
          replaceId = previous.id
        }
      }
    }
    if (previous) {
      if (!targetDirectory && previous.directory) {
        targetDirectory = previous.directory
      }
      replaceId = previous.id
    }
    // A removed registration must not turn a fresh download into a replacement.
    if (replaceId && !previous) replaceId = undefined
    const old = replaceId ? this.installation(replaceId) : undefined
    const viaTorbox = source.type === 'torbox'
    const isAnkerDirect =
      (manifest.id === ANKER_SOURCE_ID || manifest.id === 'ankergames') &&
      source.id === ANKER_DIRECT_ID
    const isSteamripDirect =
      (manifest.id === STEAMRIP_SOURCE_ID || manifest.id === 'steamrip') &&
      source.id === STEAMRIP_DIRECT_ID
    const isRomDirect =
      Boolean(romSource(manifest.id)) && source.id === ROM_DIRECT_ID
    const isWiiuNus =
      manifest.id === WIIU_DOWNLOADER_SOURCE_ID &&
      source.id === WIIU_NUS_DIRECT_ID
    const isPcDirect =
      Boolean(pcSource(manifest.id)) && source.id === PC_DIRECT_ID
    const isOnlineFixDirect =
      manifest.id === ONLINE_FIX_SOURCE_ID && source.id === ONLINE_FIX_DIRECT_ID
    const viaBrowser =
      isAnkerDirect ||
      isSteamripDirect ||
      isPcDirect ||
      isRomDirect ||
      isOnlineFixDirect
    if (isAnkerDirect) ankerGameUrl(source.url)
    if (isSteamripDirect) steamripGameUrl(source.url)
    if (isPcDirect) pcGameUrl(manifest.id, source.url)
    if (isRomDirect) romPageUrl(manifest.id, source.url)
    if (isOnlineFixDirect) onlineFixGameUrl(source.url)
    if (isWiiuNus && !extractWiiuTitleId(source.url || game.pageUrl || game.id))
      throw new Error('Title ID de Wii U inválido para esta fonte.')
    const isPcTorbox =
      viaTorbox && Boolean(pcSource(manifest.id)) && source.id === PC_TORBOX_ID
    if (viaTorbox) {
      if (isPcTorbox) pcGameUrl(manifest.id, source.url)
      else this.torrentProvider(manifest.id, source.id, source.url)
      await TorboxClient.saved()
    }
    if (
      game.platform !== 'windows' &&
      ((old && old.game.platform === 'windows') || (!isRomDirect && !isWiiuNus))
    )
      throw new Error(
        'A instalação automática desta plataforma ainda não está disponível. Este fluxo aceita jogos Windows em ZIP, RAR ou 7Z.'
      )
    const operation = old ? replacementOperation(old, game) : 'install'
    if (
      automatic &&
      (!old?.autoUpdate ||
        operation !== 'update' ||
        (!viaTorbox &&
          (source.type !== 'direct' ||
            !['zip', 'rar', '7z', 'tar'].includes(source.archive || 'zip'))))
    )
      throw new Error('Atualização automática indisponível para esta fonte.')
    if (
      this.state.jobs.some(
        (job) =>
          (job.installationId === replaceId ||
            (!old &&
              job.game.id === game.id &&
              job.game.providerId === game.providerId)) &&
          !['completed', 'cancelled', 'error', 'manual-wait'].includes(
            job.status
          )
      )
    ) {
      throw new Error('Já existe uma operação para este jogo em Downloads.')
    }
    if (old) {
      await this.owned(old.directory, old.id)
      if (!old.savePath) {
        const autoSave = await this.discoverSavePath(old)
        if (autoSave) {
          old.savePath = autoSave
          this.save()
        } else {
          logGhost(
            `[ExternalGames] Nenhum save prévio localizado para "${old.game.title}". Prosseguindo conforme consentimento do usuário.`
          )
        }
      }
      const answer =
        automatic || confirmed
          ? { response: 1 }
          : await dialog.showMessageBox({
              type: 'question',
              buttons: ['Cancelar', 'Reinstalar e atualizar'],
              defaultId: 0,
              cancelId: 0,
              title:
                operation === 'update'
                  ? 'Atualizar jogo externo'
                  : 'Trocar fonte',
              message: `${old.game.title} (${old.game.providerName}) → ${game.title} (${game.providerName})`,
              detail: old.savePath
                ? 'Confirme que se trata do mesmo jogo e de uma edição compatível. A reinstalação será limpa: mods e configurações não serão migrados. Os saves terão backup seguro pelo GhostShield.'
                : 'Atenção: nenhum save prévio foi localizado automaticamente para este jogo. O Ghost atualizará os arquivos normalmente sem backup de saves. Deseja prosseguir com a instalação?'
            })
      if (answer.response !== 1) return { success: false }
    }

    if (!old && chooseDirectory) {
      const selection = await dialog.showOpenDialog({
        title: 'Onde deseja baixar e instalar o jogo?',
        defaultPath: targetDirectory,
        properties: ['openDirectory', 'createDirectory']
      })
      if (selection.canceled || !selection.filePaths[0])
        return { success: false }
      targetDirectory = selection.filePaths[0]
    }
    const installationId = old?.id || randomUUID()
    let parent: string
    let finalDirectory: string
    let cleanReplace = false
    let replaceDirectory: string | undefined
    if (targetDirectory) {
      try {
        mkdirSync(targetDirectory, { recursive: true })
      } catch {
        /* ignore */
      }
    }
    if (old?.directory) {
      if (
        targetDirectory &&
        resolve(targetDirectory) !== resolve(old.directory)
      ) {
        parent = targetDirectory
        finalDirectory = join(
          parent,
          basename(old.directory) || `ghost-${installationId}`
        )
      } else {
        parent = dirname(old.directory)
        finalDirectory = old.directory
      }
    } else if (targetDirectory) {
      if (
        basename(targetDirectory).toLowerCase() ===
        gameDirectoryName(game.title).toLowerCase()
      ) {
        parent = dirname(targetDirectory)
        finalDirectory = targetDirectory
      } else {
        parent = targetDirectory
        finalDirectory = join(parent, gameDirectoryName(game.title))
      }
    } else {
      const selection = await dialog.showOpenDialog({
        title: 'Escolha onde instalar o jogo',
        properties: ['openDirectory', 'createDirectory']
      })
      if (selection.canceled || !selection.filePaths[0]) {
        return { success: false }
      }
      parent = selection.filePaths[0]
      if (
        basename(parent).toLowerCase() ===
        gameDirectoryName(game.title).toLowerCase()
      ) {
        finalDirectory = parent
        parent = dirname(parent)
      } else {
        finalDirectory = join(parent, gameDirectoryName(game.title))
      }
    }

    if (!old && existsSync(finalDirectory)) {
      cleanReplace = true
      replaceDirectory = finalDirectory
    }

    const id = randomUUID()
    const work = join(this.root, 'downloads', id)
    const archiveExt =
      source.archive === '7z'
        ? '.7z'
        : source.archive === 'rar'
          ? '.rar'
          : source.archive === 'tar'
            ? '.tar'
            : '.zip'
    const isDirectArchive =
      source.type === 'direct' &&
      ['zip', 'rar', '7z', 'tar'].includes(source.archive || 'zip')
    // Se havia um card de "Baixar mais tarde" (fila manual) para o mesmo jogo, remove ao iniciar o download real.
    this.state.jobs = this.state.jobs.filter(
      (job) =>
        !(
          job.status === 'manual-wait' &&
          ((replaceId &&
            (job.installationId === replaceId ||
              job.replaceInstallationId === replaceId)) ||
            (job.game.id === game.id &&
              job.game.providerId === game.providerId) ||
            sameExternalGameIdentity(job.game, game))
        )
    )
    const job: StoredJob = {
      id,
      game,
      source,
      manifest,
      installationId,
      operation,
      old,
      cleanReplace,
      replaceDirectory,
      directory: finalDirectory,
      stage: join(parent, `.ghost-stage-${id}`),
      archive: join(work, `package${archiveExt}`),
      status:
        isDirectArchive || viaTorbox || viaBrowser || isWiiuNus
          ? 'queued'
          : 'awaiting-file',
      transport: viaTorbox
        ? isPcTorbox
          ? 'torbox-web'
          : 'torbox'
        : isOnlineFixDirect
          ? 'online-fix-direct'
          : isSteamripDirect
            ? 'steamrip-direct'
            : isPcDirect
              ? 'pc-direct'
              : isRomDirect
                ? 'rom-direct'
                : isWiiuNus
                  ? 'wiiu-nus'
                  : viaBrowser
                    ? 'anker-direct'
                    : undefined,
      bytes: 0,
      speed: 0,
      candidates: [],
      createdAt: new Date().toISOString(),
      autoFinish: Boolean(autoFinish || automatic)
    }
    this.state.jobs.push(job)
    if (old && confirmed) {
      this.locked.add(installationId)
      job.status = 'paused'
      this.save()
      try {
        await this.prepareReplacement(job)
        if (await this.checkReplacementSpace(job))
          job.status =
            isDirectArchive || viaTorbox || viaBrowser || isWiiuNus
              ? 'queued'
              : 'awaiting-file'
      } catch (error) {
        job.status = 'error'
        job.error = `${externalErrorMessage(error)}${job.oldRemoved || job.removalStarted ? ' O jogo está indisponível até concluir a reinstalação. O backup foi preservado.' : ''}`
      } finally {
        this.locked.delete(installationId)
      }
    }
    this.save()
    if (job.status === 'awaiting-file') {
      const url = new URL(source.url)
      if (!['https:', 'http:', 'magnet:'].includes(url.protocol))
        throw new Error('Protocolo externo não permitido.')
      await shell.openExternal(url.href)
    }
    void this.pump()
    return { success: true, jobId: id }
  }

  private async prepareReplacement(job: StoredJob) {
    if (job.replacementPrepared) return
    const old = job.old!
    if (this.playing.has(old.appName))
      throw new Error('Feche o jogo antes de reinstalar.')
    const directory = resolve(old.directory)
    if (
      this.hasOtherManagedDataInDirectory(directory, old) ||
      inside(directory, dirname(job.directory))
    )
      throw new Error(
        'A pasta contém outros dados gerenciados e não pode ser apagada.'
      )
    if (existsSync(directory)) {
      await this.verifyOrSyncInstallMarker(directory, old, {
        allowLinkedMismatch: false,
        errorMessage: 'Marcador da instalação inválido.'
      })
      const files = await regularFiles(directory)
      if (!job.installedEstimate) {
        let footprint = 0
        for (const file of files) footprint += (await stat(file)).size
        job.packageEstimate =
          sizeBytes(job.source.size) || sizeBytes(job.game.size) || footprint
        job.installedEstimate =
          sizeBytes(job.game.installedSize) ||
          Math.max(footprint, job.packageEstimate * 3)
      }
    }
    if (!job.backupId) {
      let resolvedSavePath = old.savePath
      let hasSavesToProtect = false
      if (resolvedSavePath && existsSync(resolvedSavePath)) {
        const files = await saveFiles(resolvedSavePath)
        if (files.length > 0) {
          hasSavesToProtect = true
        } else {
          logGhost(
            `[ExternalGames] Pasta de saves ${resolvedSavePath} está vazia ou contém apenas logs/cache. Prosseguindo com update sem backup de saves.`
          )
        }
      } else {
        const discovered = await this.discoverSavePathEnhanced(old)
        if (
          discovered.path &&
          discovered.existsOnDisk &&
          existsSync(discovered.path) &&
          (await saveFiles(discovered.path)).length > 0
        ) {
          resolvedSavePath = discovered.path
          old.savePath = discovered.path
          old.saveDetectionType = discovered.detectionType
          old.saveDetectionDetails = discovered.details
          old.saveFilesCount = discovered.fileCount
          old.saveTotalBytes = discovered.totalBytes
          job.old = { ...old }
          const inst = this.installation(old.id)
          if (inst) {
            inst.savePath = discovered.path
            inst.saveDetectionType = discovered.detectionType
            inst.saveDetectionDetails = discovered.details
            inst.saveFilesCount = discovered.fileCount
            inst.saveTotalBytes = discovered.totalBytes
          }
          this.save()
          hasSavesToProtect = true
        } else {
          logGhost(
            `[ExternalGames] Nenhum save prévio localizado para "${old.game.title}". Prosseguindo com update sem backup de saves.`
          )
        }
      }
      if (hasSavesToProtect && resolvedSavePath) {
        const createdBackup = await this.backup({
          ...old,
          savePath: resolvedSavePath
        })
        if (createdBackup.files > 0) {
          job.backupId = createdBackup.id
        }
      }
    }
    // Verify every persisted backup byte again before any destructive operation.
    if (job.backupId) {
      const backupPath = join(this.root, 'backups', job.backupId)
      const snapshot = JSON.parse(
        await readFile(join(backupPath, '.ghost-save-manifest.json'), 'utf8')
      ) as { files: Array<{ path: string; sha256: string }> }
      if (!snapshot.files.length) throw new Error('O backup está vazio.')
      for (const file of snapshot.files) {
        const path = resolve(backupPath, file.path)
        if (!inside(backupPath, path) || (await hashFile(path)) !== file.sha256)
          throw new Error(
            'O backup não passou na verificação. A exclusão foi bloqueada.'
          )
      }
    }
    const removal = join(dirname(directory), `.ghost-remove-${job.id}`)
    if (existsSync(removal) && (!job.removalStarted || existsSync(directory)))
      throw new Error(
        'A pasta de remoção já existe. Nenhuma pasta adicional foi apagada.'
      )
    if (!job.removalStarted)
      job.installedEstimate =
        (job.installedEstimate || 0) +
        (this.state.backups.find((item) => item.id === job.backupId)?.bytes ||
          0)
    job.removalStarted = true
    this.save()
    if (existsSync(directory)) await safeRename(directory, removal)
    if (existsSync(removal)) {
      if (
        resolve(await realpath(removal)).toLowerCase() !==
        resolve(removal).toLowerCase()
      )
        throw new Error('A pasta de remoção foi redirecionada.')
      await rm(removal, { recursive: true, force: true })
    }
    job.oldRemoved = true
    job.removalStarted = false
    job.replacementPrepared = true
    libraryStore.set(
      'games',
      libraryStore
        .get('games', [])
        .map((game) =>
          game.app_name === old.appName
            ? { ...game, is_installed: false }
            : game
        )
    )
    this.save()
    sendFrontendMessage('refreshLibrary', 'sideload')
  }

  private async checkReplacementSpace(
    job: StoredJob,
    acceptAlternative = false
  ): Promise<boolean> {
    const plan = await planInstallSpace(
      dirname(job.directory),
      job.id,
      job.packageEstimate || 0,
      job.installedEstimate || 0,
      !sizeBytes(job.game.installedSize) ||
        !(sizeBytes(job.source.size) || sizeBytes(job.game.size))
    )
    if (job.temporaryDirectory) {
      const disk = await statfs(job.temporaryDirectory)
      const sameDisk =
        (await stat(job.temporaryDirectory)).dev ===
        (await stat(dirname(job.directory))).dev
      const required =
        Math.max(0, plan.packageBytes - job.bytes) +
        spaceReserve +
        (sameDisk ? plan.installedBytes : 0)
      if (!plan.missingDestination && disk.bavail * disk.bsize >= required) {
        job.spacePlan = undefined
        return true
      }
      if (
        acceptAlternative &&
        plan.temporaryDirectory &&
        plan.temporaryDirectory !== job.temporaryDirectory &&
        !plan.missingDestination
      ) {
        await this.cleanTemporaryPackage(job)
        job.temporaryDirectory = undefined
        job.bytes = 0
        job.etag = undefined
        job.rangeCheckpointRequired = false
      }
    }
    if (
      !job.temporaryDirectory &&
      (!plan.missingOriginal ||
        (acceptAlternative &&
          plan.temporaryDirectory &&
          !plan.missingDestination))
    ) {
      const folder = plan.missingOriginal
        ? plan.temporaryDirectory!
        : join(dirname(job.directory), `.ghost-download-${job.id}`)
      // Only a freshly created, marked folder can become a cleanup target.
      await mkdir(folder)
      await writeFile(
        join(folder, '.ghost-download.json'),
        JSON.stringify({ id: job.id })
      )
      job.temporaryDirectory = folder
      job.archive = join(folder, basename(job.archive))
      job.spacePlan = undefined
      this.save()
      return true
    }
    job.spacePlan = plan
    job.status = 'paused'
    this.save()
    return false
  }

  private async cleanTemporaryPackage(job: StoredJob) {
    const folder = job.temporaryDirectory!
    if (!existsSync(folder)) return
    if (
      basename(folder) !== `.ghost-download-${job.id}` ||
      resolve(await realpath(folder)).toLowerCase() !==
        resolve(folder).toLowerCase()
    )
      throw new Error('Pasta temporária redirecionada ou inválida.')
    const marker = JSON.parse(
      await readFile(join(folder, '.ghost-download.json'), 'utf8')
    ) as { id: string }
    if (marker.id !== job.id)
      throw new Error('Pasta temporária não pertence a esta tarefa.')
    await rm(folder, { recursive: true, force: true })
  }

  private async pump() {
    if (this.active) return
    this.active = true
    try {
      for (
        let job = this.state.jobs.find((item) => item.status === 'queued');
        job;
        job = this.state.jobs.find((item) => item.status === 'queued')
      ) {
        try {
          if (job.removalStarted) await this.prepareReplacement(job)
          if (this.canRetryPackage(job)) {
            await this.retryPackage(job)
            continue
          }
          if (job.oldRemoved && !(await this.checkReplacementSpace(job)))
            continue
          if (
            job.oldRemoved &&
            job.source.type === 'external' &&
            !job.transport
          ) {
            job.status = 'awaiting-file'
            this.save()
            await shell.openExternal(job.source.url)
            continue
          }
          if (job.transport === 'torbox') await this.downloadTorbox(job)
          else if (job.transport === 'torbox-web')
            await this.downloadTorboxWeb(job)
          else if (job.transport === 'online-fix-direct')
            await this.downloadOnlineFixDirect(job)
          else if (job.transport === 'wiiu-nus') await this.downloadWiiuNus(job)
          else if (
            [
              'anker-direct',
              'steamrip-direct',
              'pc-direct',
              'rom-direct'
            ].includes(job.transport || '')
          )
            await this.downloadBrowserDirect(job)
          else await this.download(job)
        } catch (error) {
          if (!['paused', 'cancelled'].includes(job.status)) {
            job.status = 'error'
            job.error =
              externalErrorMessage(error) +
              (job.oldRemoved
                ? ' O jogo está indisponível até concluir a reinstalação; o backup foi preservado.'
                : '')
          }
        } finally {
          if (job.status === 'cancelled')
            await this.cleanupJob(job).catch((error: unknown) => {
              job.error = `Não foi possível limpar os arquivos temporários: ${String(error)}`
            })
          this.controllers.delete(job.id)
          job.speed = 0
          job.directWait = undefined
          this.save()
        }
      }
    } finally {
      this.active = false
    }
  }

  private async downloadOnlineFixDirect(job: StoredJob) {
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    job.packageDownloaded = false
    job.status = 'downloading'
    job.transferPhase = undefined
    job.directWait = undefined
    job.bytes = 0
    job.total = undefined
    this.save()
    const report = this.transferProgress(job)
    const packages = await OnlineFixDirect.download(
      job.source.url,
      dirname(job.archive),
      controller.signal,
      (bytes, total) => {
        const started = job.transferPhase !== 'local' || bytes < job.bytes
        job.bytes = bytes
        job.total = total || undefined
        job.transferPhase = 'local'
        report(bytes, started)
      },
      (files) => {
        job.onlineFixPackages = files
        this.save()
      },
      job.onlineFixPackages,
      (state) => {
        job.directWait = state
        this.save()
      }
    )
    controller.signal.throwIfAborted()
    job.onlineFixPackages = packages
    job.archive = onlineFixPackageRoots(packages).find(
      (file) => file.role === 'game'
    )!.archive
    job.packageDownloaded = true
    this.save()
    await this.prepare(job, job.archive)
  }

  private async downloadBrowserDirect(job: StoredJob) {
    job.packageDownloaded = false
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    job.status = 'downloading'
    job.transferPhase = undefined
    job.directWait = undefined
    job.bytes = 0
    job.total = undefined
    this.save()
    const report = this.transferProgress(job)
    const provider =
      job.transport === 'steamrip-direct' ||
      job.manifest.id === STEAMRIP_SOURCE_ID ||
      job.source.id === STEAMRIP_DIRECT_ID
        ? 'steamrip'
        : romSource(job.manifest.id) || pcSource(job.manifest.id)
          ? job.manifest.id
          : 'anker'
    const archive = await AnkerAccount.direct(
      job.source.url,
      dirname(job.archive),
      controller.signal,
      (bytes, total, path) => {
        const started = job.transferPhase !== 'local' || job.archive !== path
        job.bytes = bytes
        job.total = total || undefined
        job.archive = path
        job.transferPhase = 'local'
        report(bytes, started)
      },
      provider,
      (diagnostic) => {
        // Only connection transitions, never per-chunk logging or signed URLs.
        void import('backend/logger')
          .then(({ logInfo, LogPrefix }) => {
            logInfo(
              JSON.stringify({ jobId: job.id, provider, ...diagnostic }),
              LogPrefix.DownloadManager
            )
          })
          .catch(() => {
            /* Diagnostics must never interrupt a transfer. */
          })
      },
      (state) => {
        job.directWait = state
        this.save()
      }
    )
    controller.signal.throwIfAborted()
    report(job.bytes, true)
    job.archive = archive
    job.packageDownloaded = true
    this.save()
    await this.prepare(job, archive)
  }

  private async downloadWiiuNus(job: StoredJob) {
    job.status = 'downloading'
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    job.transferPhase = 'local'
    job.bytes = 0
    job.total = undefined
    this.save()
    const report = this.transferProgress(job)
    const titleId =
      extractWiiuTitleId(job.source.url) ||
      extractWiiuTitleId(job.game.pageUrl || '') ||
      extractWiiuTitleId(job.game.id)
    if (!titleId) {
      throw new Error('Title ID de Wii U não identificado para download no NUS.')
    }
    const result = await downloadWiiuTitle(
      titleId,
      job.directory,
      controller.signal,
      (bytes, total) => {
        job.bytes = bytes
        job.total = total || undefined
        report(bytes, false)
      }
    )
    controller.signal.throwIfAborted()
    job.bytes = result.totalBytes
    job.total = result.totalBytes
    job.packageDownloaded = true
    job.error = undefined
    job.speed = 0
    report(result.totalBytes, true)
    await this.registerDirectDirectoryInstallation(
      job,
      result.directory,
      result.tmdPath
    )
    await this.cleanupJob(job).catch(() => {})
    this.save()
  }

  private async registerDirectDirectoryInstallation(
    job: StoredJob,
    directory: string,
    entryFile: string
  ) {
    const old = job.oldRemoved
      ? job.old
      : job.old
        ? this.installation(job.installationId)
        : undefined
    const finalInstallationId = old?.id || job.installationId
    job.installationId = finalInstallationId
    try {
      await writeFile(
        join(directory, INSTALL_MARKER_FILENAME),
        JSON.stringify({ id: finalInstallationId })
      )
    } catch {}

    const library = libraryStore.get('games', [])
    const previous = findMatchingLibraryGame(library, {
      appName: old?.appName,
      oldAppName: job.old?.appName,
      installationId: job.installationId,
      directory,
      executable: entryFile,
      title: job.game.title
    })
    if (previous && previous.runner !== 'sideload') {
      job.status = 'completed'
      job.completedAt = new Date().toISOString()
      return
    }

    const targetAppName =
      previous?.app_name ||
      old?.appName ||
      (job.installationId
        ? `external-${job.installationId}`
        : `external-${randomUUID()}`)

    const installed: ExternalInstallation = {
      packageRootLayout: job.old ? Boolean(job.old.packageRootLayout) : true,
      id: finalInstallationId,
      appName: targetAppName,
      game: {
        ...job.game,
        sourceDate: job.game.sourceDate || parseDateToIso(job.game.uploadDate)
      },
      directory,
      executable: entryFile,
      installedAt: new Date().toISOString(),
      savePath: old?.savePath,
      autoBackup: old?.autoBackup ?? true,
      autoUpdate: old?.autoUpdate ?? true,
      linkedExisting: old?.linkedExisting,
      history: [
        ...(old?.history || []),
        ...(old
          ? [
              {
                game: old.game,
                changedAt: new Date().toISOString(),
                backupId: job.backupId
              }
            ]
          : [])
      ]
    }

    const overridesRecord =
      (gameOverridesStore.get('overrides', {}) as Record<string, any>) || {}
    const userOverride =
      overridesRecord[targetAppName] ||
      (previous ? overridesRecord[previous.app_name] : undefined) ||
      {}

    const preservedTitle =
      userOverride.title ||
      previous?.overrides?.title ||
      previous?.title ||
      job.game.title
    const preservedCover =
      userOverride.art_cover ||
      previous?.overrides?.art_cover ||
      previous?.art_cover ||
      job.game.coverUrl ||
      ''
    const preservedSquare =
      userOverride.art_square ||
      previous?.overrides?.art_square ||
      previous?.art_square ||
      preservedCover ||
      ''

    const updatedGame: GameInfo = {
      ...previous,
      app_name: targetAppName,
      title: preservedTitle,
      runner: 'sideload',
      art_cover: preservedCover,
      art_square: preservedSquare,
      install: {
        executable: installed.executable,
        install_path: installed.directory,
        platform: 'Windows',
        is_dlc: false
      },
      folder_name: installed.directory,
      is_installed: true,
      canRunOffline: true,
      version: job.game.version
    }
    if (previous?.overrides || Object.keys(userOverride).length > 0) {
      updatedGame.overrides = {
        ...previous?.overrides,
        ...userOverride
      }
    }

    const targetDirNorm = resolve(installed.directory).toLowerCase()
    const cleanTargetTitle = cleanGameTitle(preservedTitle)
    const dupTargetTitle = normalizeTitleForDuplicate(preservedTitle)
    const remainingGames = library.filter((g) => {
      if (g.app_name === targetAppName) return false
      if (previous && g.app_name === previous.app_name) return false
      if (job.old?.appName && g.app_name === job.old.appName) return false
      if (
        job.installationId &&
        g.app_name === `external-${job.installationId}`
      )
        return false
      if (g.runner === 'sideload') {
        if (
          g.folder_name &&
          resolve(g.folder_name).toLowerCase() === targetDirNorm
        )
          return false
        if (
          g.install?.install_path &&
          resolve(g.install.install_path).toLowerCase() === targetDirNorm
        )
          return false
        if (
          cleanTargetTitle &&
          cleanGameTitle(g.title || '') === cleanTargetTitle
        )
          return false
        if (
          dupTargetTitle &&
          normalizeTitleForDuplicate(g.title || '') === dupTargetTitle
        )
          return false
      }
      return true
    })

    libraryStore.set('games', [...remainingGames, updatedGame])

    try {
      writeGhostManifest(installed.directory, {
        ghostAppId: targetAppName,
        title: preservedTitle,
        version: job.game.version,
        sourceDate:
          job.game.sourceDate || parseDateToIso(job.game.uploadDate),
        storeId: job.game.providerId,
        storeName: job.game.providerName,
        storePageUrl: job.game.pageUrl,
        executableRelPath: relative(installed.directory, installed.executable),
        installedAt: installed.installedAt,
        downloadSource:
          job.source?.name || job.manifest?.name || job.game.providerName,
        transport: job.source?.type || 'direct',
        coverUrl: preservedCover,
        saveBackupId: job.backupId
      })
    } catch (err) {
      console.warn(
        '[Ghost]: Falha não impeditiva ao gravar manifesto oficial:',
        err
      )
    }

    this.state.installations = [
      ...this.state.installations.filter(
        (item) => item.id !== installed.id && item.appName !== targetAppName
      ),
      installed
    ]
    synchronizeExternalVersion(installed.appName, installed.game.version)
    job.status = 'completed'
      job.completedAt = new Date().toISOString()
    job.commitStarted = false
    this.lastHealTime = 0
    this.save()
    sendFrontendMessage('refreshLibrary', 'sideload')

    if (
      isPiratasDefaultStoreSource(job.game.providerId, job.game.providerName)
    ) {
      sendFrontendMessage('external-games-assign-piratas', {
        appName: installed.appName
      })
    }
  }

  private torrentProvider(providerId: string, sourceId: string, url: string) {
    if (providerId === ANKER_SOURCE_ID && sourceId === ANKER_TORRENT_ID)
      return {
        page: ankerGameUrl(url),
        torrent: AnkerAccount.torrent.bind(AnkerAccount)
      }
    if (
      providerId === ONLINE_FIX_SOURCE_ID &&
      sourceId === ONLINE_FIX_TORRENT_ID
    )
      return {
        page: onlineFixGameUrl(url),
        torrent: OnlineFixAccount.torrent.bind(OnlineFixAccount)
      }
    throw new Error('Fonte TorBox não reconhecida.')
  }

  private async downloadTorbox(job: StoredJob) {
    job.status = 'downloading'
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    const signal = controller.signal
    const client = await TorboxClient.saved()
    const provider = this.torrentProvider(
      job.manifest.id,
      job.source.id,
      job.source.url
    )
    const referenceKey = (item: StoredJob) => {
      try {
        return JSON.stringify([
          item.game.providerId,
          this.torrentProvider(
            item.manifest.id,
            item.source.id,
            item.source.url
          ).page,
          item.game.version || '',
          item.game.edition || ''
        ])
      } catch {
        return undefined
      }
    }
    const key = referenceKey(job)!
    this.state.torboxReferences ??= {}
    if (job.torboxId === undefined) {
      const previous = [...this.state.jobs]
        .reverse()
        .find(
          (item) =>
            item.id !== job.id &&
            item.transport === 'torbox' &&
            item.torrentHash &&
            referenceKey(item) === key
        )
      const reference = this.state.torboxReferences[key]
      // Unversioned pages can change in place; only reuse recent associations.
      const reusable =
        reference &&
        (job.game.version || Date.now() - reference.recordedAt < 3600000)
      if (!job.torrentHash && reusable) job.torrentHash = reference.hash
      else if (!job.torrentHash && previous && job.game.version)
        job.torrentHash = previous.torrentHash
      if (job.torrentHash) {
        job.transferPhase = 'remote'
        job.remoteStatus = 'Consultando o arquivo já enviado ao TorBox'
        this.save()
        const knownId = reusable ? reference.id : previous?.torboxId
        let match =
          knownId === undefined
            ? undefined
            : (await client.list(signal, knownId)).find(
                (item) => item.hash?.toLowerCase() === job.torrentHash
              )
        match ??= (await client.list(signal)).find(
          (item) => item.hash?.toLowerCase() === job.torrentHash
        )
        if (match) job.torboxId = match.id
      }
    }
    const torrentPath = join(dirname(job.archive), 'source.torrent')
    if (job.torboxId === undefined) {
      job.transferPhase = 'torrent'
      this.save()
      let torrent: Buffer
      if (existsSync(torrentPath)) torrent = await readFile(torrentPath)
      else torrent = await provider.torrent(provider.page, torrentPath, signal)
      job.torrentHash = torrentInfoHash(torrent)
      job.transferPhase = 'remote'
      job.remoteStatus = 'Verificando o torrent na conta TorBox'
      job.remoteProgress = undefined
      this.state.torboxReferences[key] = {
        hash: job.torrentHash,
        recordedAt: Date.now()
      }
      this.save()
      const existing = (await client.list(signal)).find(
        (item) => item.hash?.toLowerCase() === job.torrentHash
      )
      if (existing) job.torboxId = existing.id
      else {
        if (job.torboxSubmissionPending)
          throw new Error(
            'O envio anterior ao TorBox não foi confirmado. Aguarde e tente novamente para evitar duplicar o torrent.'
          )
        job.torboxSubmissionPending = true
        job.remoteStatus = 'Enviando o torrent ao TorBox'
        this.save()
        // Persist uncertainty before the mutation; retries reconcile by info hash.
        try {
          job.torboxId = await client.create(torrent, signal)
        } catch (error) {
          if (error instanceof TorboxRejectedError)
            job.torboxSubmissionPending = false
          throw error
        }
      }
      job.torboxSubmissionPending = false
      this.save()
    }
    if (job.torrentHash) {
      this.state.torboxReferences[key] = {
        hash: job.torrentHash,
        id: job.torboxId,
        recordedAt: Date.now()
      }
    }
    job.transferPhase = 'remote'
    job.remoteStatus =
      'Aguardando o TorBox concluir o download para iniciar a transferência para o PC'
    job.remoteProgress = undefined
    this.save()
    let missingSince: number | undefined
    while (true) {
      signal.throwIfAborted()
      const remote = (await client.list(signal, job.torboxId)).find(
        (item) => item.id === job.torboxId
      )
      if (!remote) {
        missingSince ??= Date.now()
        if (Date.now() - missingSince >= 600000)
          throw new Error(
            'O TorBox confirmou o envio, mas ainda não retornou os dados do torrent. Use Retomar para consultar novamente, sem reenviar o arquivo.'
          )
        job.remoteStatus =
          'Aguardando o TorBox disponibilizar os dados do torrent'
        job.remoteProgress = undefined
        this.save()
        await waitForRemote(15000, undefined, { signal })
        continue
      }
      missingSince = undefined
      if (!job.torrentHash || remote.hash?.toLowerCase() !== job.torrentHash)
        throw new Error(
          'O torrent desta conta não corresponde ao jogo. Confira a conta TorBox conectada.'
        )
      job.remoteProgress = Number.isFinite(remote.progress)
        ? Math.max(0, Math.min(1, remote.progress))
        : undefined
      job.remoteStatus = remote.download_state
      this.save()
      if (remote.download_finished && remote.download_present) {
        if (
          !Array.isArray(remote.files) ||
          !remote.files.length ||
          remote.files.some(
            (file) =>
              !Number.isSafeInteger(file.id) || typeof file.name !== 'string'
          )
        )
          throw new Error(
            'O TorBox ainda não disponibilizou uma lista válida de arquivos.'
          )
        const single = remote.files?.length === 1 ? remote.files[0] : undefined
        const format = single?.name
          .match(/\.(zip|rar|7z|tar)$/i)?.[1]
          ?.toLowerCase() as GhostDownloadSource['archive']
        // A loose directory or multipart package is transferred as a TorBox ZIP.
        job.torboxWrapped = !format
        const extension = format || 'zip'
        job.archive = join(dirname(job.archive), `package.${extension}`)
        job.transferPhase = 'local'
        job.remoteProgress = 1
        this.save()
        const manifest = {
          ...job.manifest,
          permissions: ['network'] as PluginManifest['permissions'],
          allowedDomains: [...TORBOX_DOWNLOAD_DOMAINS]
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const url = await client.link(
              job.torboxId,
              signal,
              format ? single?.id : undefined
            )
            await this.download(job, { url, manifest }, controller)
            return
          } catch (error) {
            signal.throwIfAborted()
            const cause = error as {
              message?: string
              cause?: { code?: string; errors?: Array<{ code?: string }> }
            }
            if (
              cause.message === 'fetch failed' ||
              cause.cause?.code ||
              cause.cause?.errors
            ) {
              if (attempt < 2) {
                job.remoteStatus = `Reconectando ao servidor de arquivos do TorBox (${attempt + 1}/2)`
                this.save()
                await waitForRemote(1000 * (attempt + 1), undefined, { signal })
                continue
              }
              const codes = [
                cause.cause?.code,
                ...(cause.cause?.errors?.map((item) => item.code) || [])
              ]
              const code = codes.find(
                (value) =>
                  value &&
                  /^(?:E(?:CONNRESET|CONNREFUSED|NETUNREACH|HOSTUNREACH|TIMEDOUT|NOTFOUND|AI_AGAIN)|UND_ERR_(?:CONNECT_TIMEOUT|SOCKET)|CERT_HAS_EXPIRED|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/.test(
                    value
                  )
              )
              throw new Error(
                `Falha na conexão com o servidor de arquivos do TorBox${code ? ` (${code})` : ''}. O torrent continua registrado. Use Retomar para obter um novo link, sem baixar nem reenviar o torrent.`
              )
            }
            throw error
          }
        }
        return
      }
      if (/error|missingfiles/i.test(remote.download_state || ''))
        throw new Error(
          'O TorBox informou falha no torrent. Confira a tarefa na sua conta.'
        )
      // Only active jobs poll; never a global idle timer. Pausing aborts this wait.
      await waitForRemote(15000, undefined, { signal })
    }
  }

  /**
   * TorBox Web Download (fontes PC): envia um espelho da página ao TorBox,
   * acompanha o download na nuvem e transfere do CDN do TorBox para o PC.
   * Se um espelho falhar no TorBox, Retomar tenta o próximo.
   */
  /** Etapas do TorBox Web Download no log, sem token nem links assinados. */
  private torboxWebLog(
    job: StoredJob,
    event: string,
    details: Record<string, unknown> = {}
  ) {
    void import('backend/logger')
      .then(({ logInfo, LogPrefix }) => {
        logInfo(
          JSON.stringify({
            jobId: job.id,
            provider: job.manifest.id,
            transport: 'torbox-web',
            event,
            ...details
          }),
          LogPrefix.DownloadManager
        )
      })
      .catch(() => {
        /* Diagnóstico nunca interrompe o download. */
      })
  }

  private async downloadTorboxWeb(job: StoredJob) {
    job.status = 'downloading'
    const controller = new AbortController()
    this.controllers.set(job.id, controller)
    const signal = controller.signal
    const client = await TorboxClient.saved()
    const page = pcGameUrl(job.manifest.id, job.source.url)
    if (job.torboxId === undefined) {
      job.transferPhase = 'torrent'
      job.remoteStatus = 'Procurando espelhos compatíveis com o TorBox'
      job.remoteProgress = undefined
      this.save()
      const supported = await client.webHosters(signal).catch(() => undefined)
      const failed = new Set(job.torboxWebFailed || [])
      const mirrors = (
        await pcMirrorLinks(job.manifest.id, page, signal, supported)
      ).filter((link) => !failed.has(link))
      this.torboxWebLog(job, 'mirrors', {
        supportedHosters: supported?.length ?? 'indisponível',
        mirrors: mirrors.map((link) => new URL(link).hostname),
        skipped: [...failed].map((link) => {
          try {
            return new URL(link).hostname
          } catch {
            return '?'
          }
        })
      })
      if (!mirrors.length)
        throw new Error(
          failed.size
            ? 'Todos os espelhos compatíveis já falharam no TorBox. Use o download direto desta fonte.'
            : 'Nenhum espelho desta página é aceito pelo TorBox. Use o download direto desta fonte.'
        )
      // Reaproveita um envio anterior do mesmo espelho (Retomar/reinstalação).
      const existing = (await client.listWeb(signal).catch(() => [])).find(
        (item) =>
          item.original_url &&
          mirrors.includes(item.original_url) &&
          !/error|failed/i.test(item.download_state || '')
      )
      if (existing) {
        job.torboxId = existing.id
        job.torboxWebLink = existing.original_url
        this.torboxWebLog(job, 'reused', {
          webId: existing.id,
          host: new URL(existing.original_url!).hostname,
          state: existing.download_state
        })
      } else {
        if (job.torboxSubmissionPending)
          throw new Error(
            'O envio anterior ao TorBox não foi confirmado. Aguarde e tente novamente para evitar duplicar o download.'
          )
        let refused: unknown
        for (const link of mirrors) {
          signal.throwIfAborted()
          job.remoteStatus = `Enviando o espelho ${new URL(link).hostname} ao TorBox`
          job.torboxSubmissionPending = true
          this.save()
          try {
            const created = await client.createWeb(link, signal)
            job.torboxId = created.id
            job.torboxWebLink = link
            this.torboxWebLog(job, 'created', {
              webId: created.id,
              host: new URL(link).hostname
            })
            break
          } catch (error) {
            job.torboxSubmissionPending = false
            this.torboxWebLog(job, 'create-failed', {
              host: new URL(link).hostname,
              rejected: error instanceof TorboxRejectedError,
              error: (error as Error)?.message
            })
            if (!(error instanceof TorboxRejectedError)) throw error
            refused = error
            failed.add(link)
            job.torboxWebFailed = [...failed]
            this.save()
          }
        }
        job.torboxSubmissionPending = false
        if (job.torboxId === undefined)
          throw new Error(
            `O TorBox recusou os espelhos desta página${refused instanceof Error ? ` (${refused.message})` : ''}. Use o download direto desta fonte.`
          )
      }
      this.save()
    }
    job.transferPhase = 'remote'
    job.remoteStatus =
      'Aguardando o TorBox baixar da hospedagem para iniciar a transferência para o PC'
    job.remoteProgress = undefined
    this.save()
    let missingSince: number | undefined
    while (true) {
      signal.throwIfAborted()
      const remote = (await client.listWeb(signal, job.torboxId)).find(
        (item) => item.id === job.torboxId
      )
      if (!remote) {
        missingSince ??= Date.now()
        if (Date.now() - missingSince >= 600000)
          throw new Error(
            'O TorBox confirmou o envio, mas não retornou os dados do download. Use Retomar para consultar novamente.'
          )
        job.remoteStatus =
          'Aguardando o TorBox disponibilizar os dados do download'
        this.save()
        await waitForRemote(15000, undefined, { signal })
        continue
      }
      missingSince = undefined
      job.remoteProgress = Number.isFinite(remote.progress)
        ? Math.max(0, Math.min(1, remote.progress))
        : undefined
      if (remote.download_state !== job.remoteStatus)
        this.torboxWebLog(job, 'state', {
          webId: job.torboxId,
          state: remote.download_state,
          progress: job.remoteProgress,
          finished: remote.download_finished,
          present: remote.download_present
        })
      job.remoteStatus = remote.download_state
      this.save()
      if (remote.download_finished && remote.download_present) {
        if (
          !Array.isArray(remote.files) ||
          !remote.files.length ||
          remote.files.some(
            (file) =>
              !Number.isSafeInteger(file.id) || typeof file.name !== 'string'
          )
        )
          throw new Error(
            'O TorBox ainda não disponibilizou uma lista válida de arquivos.'
          )
        const single = remote.files.length === 1 ? remote.files[0] : undefined
        this.torboxWebLog(job, 'ready', {
          webId: job.torboxId,
          files: remote.files.length,
          names: remote.files.slice(0, 5).map((file) => file.name),
          bytes: remote.files.reduce(
            (sum, file) => sum + (Number(file.size) || 0),
            0
          )
        })
        const format = single?.name
          .match(/\.(zip|rar|7z|tar)$/i)?.[1]
          ?.toLowerCase() as GhostDownloadSource['archive']
        job.torboxWrapped = !format
        job.archive = join(dirname(job.archive), `package.${format || 'zip'}`)
        job.transferPhase = 'local'
        job.remoteProgress = 1
        this.save()
        const manifest = {
          ...job.manifest,
          permissions: ['network'] as PluginManifest['permissions'],
          allowedDomains: [...TORBOX_DOWNLOAD_DOMAINS]
        }
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const url = await client.webLink(
              job.torboxId,
              signal,
              format ? single?.id : undefined
            )
            this.torboxWebLog(job, 'transfer-start', {
              host: new URL(url).hostname,
              zip: !format,
              attempt: attempt + 1
            })
            await this.download(job, { url, manifest }, controller)
            this.torboxWebLog(job, 'transfer-done', { bytes: job.bytes })
            return
          } catch (error) {
            signal.throwIfAborted()
            const cause = error as {
              message?: string
              cause?: { code?: string }
            }
            if (
              (cause.message === 'fetch failed' || cause.cause?.code) &&
              attempt < 2
            ) {
              job.remoteStatus = `Reconectando ao servidor de arquivos do TorBox (${attempt + 1}/2)`
              this.save()
              await waitForRemote(1000 * (attempt + 1), undefined, { signal })
              continue
            }
            throw error
          }
        }
        return
      }
      if (/error|failed|missing/i.test(remote.download_state || '')) {
        this.torboxWebLog(job, 'remote-failed', {
          webId: job.torboxId,
          state: remote.download_state,
          host: job.torboxWebLink
            ? new URL(job.torboxWebLink).hostname
            : undefined
        })
        // Próximo Retomar tenta outro espelho em vez de repetir o que falhou.
        if (job.torboxWebLink)
          job.torboxWebFailed = [
            ...new Set([...(job.torboxWebFailed || []), job.torboxWebLink])
          ]
        job.torboxId = undefined
        job.torboxWebLink = undefined
        this.save()
        throw new Error(
          'O TorBox não conseguiu baixar deste espelho. Use Retomar para tentar o próximo espelho.'
        )
      }
      await waitForRemote(15000, undefined, { signal })
    }
  }

  private async download(
    job: StoredJob,
    resolved?: { url: string; manifest: PluginManifest },
    activeController?: AbortController
  ) {
    job.packageDownloaded = false
    job.status = 'downloading'
    const controller = activeController || new AbortController()
    this.controllers.set(job.id, controller)
    this.save()
    let offset = job.etag
      ? await stat(job.archive).then(
          (value) => value.size,
          () => 0
        )
      : 0
    if (job.rangeCheckpointRequired) {
      offset =
        job.etag && job.total
          ? rangedResumeOffset(job.archive, job.total, job.etag)
          : 0
      if (existsSync(job.archive)) await truncate(job.archive, offset)
      if (job.total && offset === job.total) {
        if (
          job.source.sha256 &&
          (await hashFile(job.archive)) !== job.source.sha256.toLowerCase()
        )
          throw new Error(
            'O checksum do pacote não corresponde ao informado pela fonte.'
          )
        job.bytes = offset
        job.packageDownloaded = true
        this.save()
        await this.prepare(job, job.archive)
        return
      }
    }
    const headers: Record<string, string> = {
      ...job.source.headers,
      'Accept-Encoding': 'identity'
    }
    if (offset) {
      headers.Range = `bytes=${offset}-`
      headers['If-Range'] = job.etag!
    }
    const response = await NetworkGuard.fetchResponse(
      resolved?.url || job.source.url,
      resolved?.manifest || job.manifest,
      controller.signal,
      headers,
      Boolean(resolved)
    )
    if (!response.ok || !response.body)
      throw new Error(`Download indisponível (HTTP ${response.status}).`)
    if (
      /text\/html|application\/json/i.test(
        response.headers.get('content-type') || ''
      )
    ) {
      await response.body.cancel()
      throw new Error(
        'A fonte retornou uma página, não um arquivo. Use o download pelo site e importe o ZIP.'
      )
    }
    if (response.status === 206) {
      const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
        response.headers.get('content-range') || ''
      )
      if (
        !range ||
        Number(range[1]) !== offset ||
        !Number.isSafeInteger(Number(range[3])) ||
        Number(range[3]) <= offset ||
        Number(range[2]) !== Number(range[3]) - 1 ||
        (offset > 0 &&
          job.total !== undefined &&
          Number(range[3]) !== job.total) ||
        (job.etag && response.headers.get('etag') !== job.etag)
      ) {
        await response.body.cancel()
        throw new Error(
          'O servidor não confirmou a retomada. Reinicie o download.'
        )
      }
      job.total = Number(range[3])
    } else {
      offset = 0
      job.total = Number(response.headers.get('content-length')) || undefined
    }
    job.etag = response.headers.get('etag') || undefined
    if (job.etag?.startsWith('W/')) job.etag = undefined
    await mkdir(dirname(job.archive), { recursive: true })
    if (job.total) {
      const disk = await statfs(dirname(job.archive))
      if (disk.bavail * disk.bsize < job.total - offset)
        throw new Error('Espaço insuficiente para baixar o pacote.')
    }
    job.bytes = offset
    if (job.oldRemoved && job.total) {
      job.packageEstimate = job.total
      if (!(await this.checkReplacementSpace(job))) {
        await response.body.cancel()
        return
      }
    }
    const report = this.transferProgress(job)
    const progress = new Transform({
      highWaterMark: 1024 * 1024,
      transform(chunk: Buffer, _encoding, callback) {
        job.bytes += chunk.length
        report(job.bytes)
        callback(null, chunk)
      }
    })
    this.save()
    let segmented = false
    if (resolved && job.total && job.etag) {
      try {
        job.rangeCheckpointRequired = true
        this.save()
        segmented = await rangedDownload({
          destination: job.archive,
          total: job.total,
          etag: job.etag,
          resumeFrom: offset,
          signal: controller.signal,
          fetch: (rangeHeaders, signal) =>
            NetworkGuard.fetchResponse(
              resolved.url,
              resolved.manifest,
              signal,
              { ...headers, ...rangeHeaders },
              true
            ),
          progress: (bytes) => {
            job.bytes = bytes
            report(bytes)
          },
          event: (event) => {
            job.remoteStatus =
              event === 'ranged-started'
                ? 'Baixando por partes'
                : event === 'ranged-retry-single-connection'
                  ? 'Recuperando parte interrompida'
                  : job.remoteStatus
          }
        })
      } catch (error) {
        await response.body.cancel().catch(() => undefined)
        job.bytes = await stat(job.archive).then(
          (file) => file.size,
          () => offset
        )
        this.save()
        controller.signal.throwIfAborted()
        throw error
      }
      if (segmented) await response.body.cancel().catch(() => undefined)
      else {
        job.rangeCheckpointRequired = false
        this.save()
        job.bytes = offset
        report(offset, true)
      }
    }
    if (!segmented)
      await pipeline(
        Readable.fromWeb(response.body as never, {
          highWaterMark: 1024 * 1024
        }),
        progress,
        createWriteStream(job.archive, {
          flags: offset ? 'a' : 'w',
          highWaterMark: 1024 * 1024
        }),
        { signal: controller.signal }
      )
    if (job.total && job.bytes !== job.total)
      throw new Error('O download terminou incompleto.')
    if (
      job.source.sha256 &&
      (await hashFile(job.archive)) !== job.source.sha256.toLowerCase()
    )
      throw new Error(
        'O checksum do pacote não corresponde ao informado pela fonte.'
      )
    job.packageDownloaded = true
    this.save()
    await this.prepare(job, job.archive)
  }

  private canRetryPackage(job: StoredJob): boolean {
    if (
      ![
        'torbox',
        'torbox-web',
        'anker-direct',
        'steamrip-direct',
        'pc-direct',
        'rom-direct',
        'online-fix-direct'
      ].includes(job.transport || '') ||
      job.commitStarted ||
      job.removalStarted
    )
      return false
    try {
      if (
        job.rangeCheckpointRequired &&
        (!job.total ||
          !job.etag ||
          rangedResumeOffset(job.archive, job.total, job.etag) !== job.total)
      )
        return false
      if (job.transport === 'online-fix-direct') {
        const packages = job.onlineFixPackages
        return (
          job.packageDownloaded === true &&
          Boolean(
            packages?.some((file) => file.role === 'game') &&
            packages?.some((file) => file.role === 'fix') &&
            packages.every((file) => {
              const info = statSync(file.archive)
              return info.isFile() && info.size > 0 && info.size === file.bytes
            })
          )
        )
      }
      const file = statSync(job.archive)
      return (
        file.isFile() &&
        file.size > 0 &&
        (!job.total || file.size === job.total) &&
        (job.packageDownloaded === true ||
          job.rangeCheckpointRequired === true ||
          (isTorboxTransport(job.transport) &&
            job.transferPhase === 'local' &&
            Boolean(job.total) &&
            job.bytes === job.total &&
            file.size === job.total))
      )
    } catch {
      return false
    }
  }

  private async retryPackage(job: StoredJob) {
    if (!this.canRetryPackage(job))
      throw new Error('O pacote local está incompleto ou indisponível.')
    const downloadFolder =
      job.temporaryDirectory || join(this.root, 'downloads', job.id)
    if (
      resolve(dirname(job.archive)) !== resolve(downloadFolder) ||
      !inside(await realpath(downloadFolder), await realpath(job.archive)) ||
      resolve(job.stage) !==
        resolve(dirname(job.directory), `.ghost-stage-${job.id}`)
    )
      throw new Error('Caminho de pacote temporário inválido.')
    for (const file of job.onlineFixPackages || []) {
      if (
        resolve(dirname(file.archive)) !== resolve(downloadFolder) ||
        !inside(await realpath(downloadFolder), await realpath(file.archive))
      )
        throw new Error('Caminho de pacote Online-Fix temporário inválido.')
    }
    if (existsSync(job.stage)) {
      if (
        resolve(await realpath(job.stage)).toLowerCase() !==
        resolve(job.stage).toLowerCase()
      )
        throw new Error('A pasta de extração foi redirecionada.')
      await rm(job.stage, { recursive: true, force: true })
    }
    job.candidates = []
    job.error = undefined
    try {
      await this.prepare(job, job.archive)
    } catch (error) {
      job.status = 'error'
      job.error = externalErrorMessage(error)
      this.save()
      throw error
    }
  }

  private async prepare(job: StoredJob, archive: string) {
    const password = /online[- ]?fix/i.test(
      job.game.providerId + ' ' + job.game.providerName
    )
      ? 'online-fix.me'
      : undefined
    if (job.oldRemoved) {
      const roots =
        job.transport === 'online-fix-direct' && job.onlineFixPackages
          ? onlineFixPackageRoots(job.onlineFixPackages).map(
              (file) => file.archive
            )
          : [archive]
      let unpackedBytes = 0
      for (const file of roots)
        unpackedBytes += await archiveSize(file, password)
      const saveBytes =
        this.state.backups.find((item) => item.id === job.backupId)?.bytes || 0
      job.installedEstimate = unpackedBytes + saveBytes
      const disk = await statfs(dirname(job.directory))
      if (disk.bavail * disk.bsize < job.installedEstimate + spaceReserve) {
        job.pendingArchive = archive
        job.spacePlan = {
          ...(await planInstallSpace(
            dirname(job.directory),
            job.id,
            0,
            job.installedEstimate,
            false
          )),
          packageReady: true
        }
        job.status = 'paused'
        this.save()
        return
      }
      job.pendingArchive = undefined
    }
    job.status = 'extracting'
    this.save()
    // Each extraction uses a fresh, job-owned directory; existing games are untouched.
    if (existsSync(job.stage))
      throw new Error(
        'Uma extração anterior já existe. Cancele esta operação e inicie outra.'
      )
    let candidates = await extractGame(
      archive,
      job.stage,
      password,
      job.game.platform || 'windows'
    )
    if (!candidates.length && job.torboxWrapped) {
      const files = await regularFiles(job.stage)
      const mainPackage = selectWrappedPackage(
        files,
        job.stage,
        Boolean(password)
      )
      // Keep multipart siblings together for the extractor, with output in a new child.
      const unpacked = join(job.stage, '.ghost-content')
      if (existsSync(unpacked))
        throw new Error('O pacote contém uma pasta reservada pelo instalador.')
      candidates = await extractGame(mainPackage, unpacked, password)
      if (candidates.length) {
        // These are verified regular files in this job's staging folder, not installed data.
        for (const file of files) await rm(file)
        // Remove only empty wrapper folders, retaining the extracted game tree.
        const removeEmptyWrappers = async (
          directory: string
        ): Promise<void> => {
          for (const entry of await readdir(directory, {
            withFileTypes: true
          })) {
            const child = join(directory, entry.name)
            if (
              entry.isDirectory() &&
              !entry.isSymbolicLink() &&
              child !== unpacked
            )
              await removeEmptyWrappers(child)
          }
          if (directory !== job.stage && !(await readdir(directory)).length)
            await rmdir(directory)
        }
        await removeEmptyWrappers(job.stage)
      }
    }
    if ((!job.old || job.old.packageRootLayout) && candidates.length) {
      const allowExisting = Boolean(
        job.old ||
        job.cleanReplace ||
        (job.directory && existsSync(job.directory))
      )
      const prepared = await prepareNewInstallDirectory(
        job.stage,
        dirname(job.directory),
        job.game.title,
        candidates,
        this.state.jobs
          .filter(
            (item) =>
              item.id !== job.id &&
              !['cancelled', 'error', 'completed'].includes(item.status)
          )
          .map((item) => item.directory),
        allowExisting
      )
      if (!job.old && !job.cleanReplace) job.directory = prepared.directory
      candidates = prepared.candidates
    }
    if (job.transport === 'online-fix-direct' && job.onlineFixPackages)
      candidates = await applyOnlineFixPackages(
        job.onlineFixPackages,
        job.stage,
        candidates
      )
    job.candidates = candidates.map((file) => relative(job.stage, file))
    if (!job.candidates.length)
      throw new Error(
        isConsolePlatform(job.game.platform)
          ? `Nenhum arquivo de ${platformLabel(job.game.platform)} encontrado no pacote baixado.`
          : 'Nenhum executável de jogo encontrado no arquivo baixado.'
      )
    confirmDirectDownloadLearning(
      archive,
      ...(job.onlineFixPackages?.map((file) => file.archive) || [])
    )
    job.status = 'ready'
    job.error = undefined
    this.save()

    // Auto-Finish: se configurado, finaliza automaticamente identificando o executável
    const targetExecutable = this.resolveTargetExecutable(job)
    if (job.autoFinish && targetExecutable) {
      try {
        await this.finish(job, targetExecutable)
      } catch (err) {
        job.status = 'ready'
        job.error = `Instalação automática requer confirmação: ${err instanceof Error ? err.message : String(err)}`
        this.save()
      }
    }
  }

  private async backup(
    installation: ExternalInstallation
  ): Promise<ExternalSaveBackup> {
    if (!installation.savePath)
      throw new Error('Configure a pasta de saves primeiro.')
    const id = randomUUID()
    const backupDir = join(this.root, 'backups', id)
    const snapshot = await copySaveSnapshot(
      resolve(installation.savePath),
      backupDir
    )
    try {
      writeGhostManifest(backupDir, {
        ghostAppId: installation.appName,
        title: installation.game.title,
        version: installation.game.version,
        sourceDate:
          installation.game.sourceDate ||
          parseDateToIso(installation.game.uploadDate),
        storeId: installation.game.providerId,
        storeName: installation.game.providerName,
        storePageUrl: installation.game.pageUrl,
        installedAt: installation.installedAt,
        saveBackupId: id,
        coverUrl: installation.game.coverUrl
      })
    } catch (err) {
      console.warn(
        '[Ghost]: Falha não impeditiva ao gravar manifesto no backup de saves:',
        err
      )
    }
    const backup: ExternalSaveBackup = {
      id,
      installationId: installation.id,
      createdAt: new Date().toISOString(),
      version: installation.game.version,
      files: snapshot.files.length,
      bytes: snapshot.files.reduce((sum, file) => sum + file.bytes, 0)
    }
    this.state.backups.push(backup)
    this.save()
    return backup
  }

  private async finish(job: StoredJob, executable: string) {
    if (this.finishing.has(job.installationId))
      throw new Error('Instalação já em andamento.')
    this.finishing.add(job.installationId)
    try {
      await this.commitInstallation(job, executable)
    } finally {
      this.finishing.delete(job.installationId)
    }
  }

  private async commitInstallation(job: StoredJob, executable: string) {
    if (
      job.status !== 'ready' ||
      !job.candidates.includes(executable) ||
      !inside(job.stage, join(job.stage, executable))
    )
      throw new Error('Selecione um executável da instalação preparada.')
    const old = job.oldRemoved
      ? job.old
      : job.old
        ? this.installation(job.installationId)
        : undefined
    if (
      old &&
      resolve(old.directory) !== resolve(job.directory) &&
      existsSync(job.directory)
    )
      throw new Error(
        'A pasta de destino já existe. Escolha uma pasta vazia para a nova instalação.'
      )
    if (old && !job.oldRemoved) {
      await this.owned(old.directory, old.id)
      const _filesDeleted =
        !old.executable ||
        !existsSync(old.executable) ||
        !existsSync(old.directory)
      let resolvedSavePath = old.savePath
      let hasSavesToProtect = false
      if (resolvedSavePath && existsSync(resolvedSavePath)) {
        const files = await saveFiles(resolvedSavePath)
        if (files.length > 0) {
          hasSavesToProtect = true
        } else {
          logGhost(
            `[ExternalGames] Pasta de saves vazia ou contendo apenas logs/cache em commitInstallation. Prosseguindo com instalação.`
          )
        }
      } else {
        const discovered = await this.discoverSavePathEnhanced(old)
        if (
          discovered.path &&
          discovered.existsOnDisk &&
          existsSync(discovered.path) &&
          (await saveFiles(discovered.path)).length > 0
        ) {
          resolvedSavePath = discovered.path
          old.savePath = discovered.path
          old.saveDetectionType = discovered.detectionType
          old.saveDetectionDetails = discovered.details
          old.saveFilesCount = discovered.fileCount
          old.saveTotalBytes = discovered.totalBytes
          job.old = { ...old }
          const inst = this.installation(old.id)
          if (inst) {
            inst.savePath = discovered.path
            inst.saveDetectionType = discovered.detectionType
            inst.saveDetectionDetails = discovered.details
            inst.saveFilesCount = discovered.fileCount
            inst.saveTotalBytes = discovered.totalBytes
          }
          this.save()
          hasSavesToProtect = true
        } else {
          logGhost(
            `[ExternalGames] Nenhum save prévio localizado para "${old.game.title}" em commitInstallation. Prosseguindo com instalação sem backup.`
          )
        }
      }
      if (!job.backupId && hasSavesToProtect && resolvedSavePath) {
        const createdBackup = await this.backup({
          ...old,
          savePath: resolvedSavePath
        })
        if (createdBackup.files > 0) {
          job.backupId = createdBackup.id
        }
      }
    }
    const restoredSavePath =
      old?.savePath && inside(old.directory, old.savePath)
        ? join(job.directory, relative(old.directory, old.savePath))
        : old?.savePath
    if (job.cleanReplace && !job.backupId && existsSync(job.directory)) {
      try {
        const dummyInst: ExternalInstallation = {
          id: job.installationId,
          appName: old?.appName || `external-${job.installationId}`,
          game: job.game,
          directory: job.directory,
          executable: join(job.directory, executable),
          installedAt: new Date().toISOString(),
          autoBackup: true,
          autoUpdate: true,
          history: []
        }
        const discovered = await this.discoverSavePathEnhanced(dummyInst)
        if (
          discovered?.path &&
          existsSync(discovered.path) &&
          (await saveFiles(discovered.path)).length > 0
        ) {
          dummyInst.savePath = discovered.path
          const createdBackup = await this.backup(dummyInst)
          if (createdBackup.files > 0) {
            job.backupId = createdBackup.id
          }
        }
      } catch {}
    }
    job.previousLibrary = libraryStore
      .get('games', [])
      .find(
        (game) =>
          game.app_name === (old?.appName || `external-${job.installationId}`)
      )
    job.status = 'installing'
    job.commitStarted = true
    this.save()
    const rollback = join(dirname(job.directory), `.ghost-rollback-${job.id}`)
    let movedOld = false,
      movedNew = false
    const finalInstallationId = old?.id || job.installationId
    job.installationId = finalInstallationId
    try {
      await writeFile(
        join(job.stage, INSTALL_MARKER_FILENAME),
        JSON.stringify({ id: finalInstallationId })
      )
      if (old && !job.oldRemoved && existsSync(old.directory)) {
        await safeRename(old.directory, rollback)
        movedOld = true
      } else if (existsSync(job.directory)) {
        if (job.cleanReplace) {
          await safeRename(job.directory, rollback)
          movedOld = true
        } else {
          throw new Error('A pasta de destino já existe.')
        }
      }
      await safeRename(job.stage, job.directory)
      movedNew = true
      if (
        ((old?.savePath &&
          (job.oldRemoved || inside(old.directory, old.savePath))) ||
          job.cleanReplace) &&
        job.backupId &&
        restoredSavePath
      ) {
        await restoreSaveSnapshot(
          join(this.root, 'backups', job.backupId),
          restoredSavePath
        )
      }
      const library = libraryStore.get('games', [])
      const previous = findMatchingLibraryGame(library, {
        appName: old?.appName,
        oldAppName: job.old?.appName,
        installationId: job.installationId,
        directory: job.directory,
        executable: join(job.directory, executable),
        title: job.game.title
      })

      if (previous && previous.runner !== 'sideload')
        throw new Error('Jogos de lojas oficiais não podem ser substituídos.')

      // O appName canônico da instalação DEVE ser o do jogo existente na biblioteca para preservar tudo!
      const targetAppName =
        previous?.app_name ||
        old?.appName ||
        (job.installationId
          ? `external-${job.installationId}`
          : `external-${randomUUID()}`)

      const installed: ExternalInstallation = {
        packageRootLayout: job.old ? Boolean(job.old.packageRootLayout) : true,
        id: finalInstallationId,
        appName: targetAppName,
        game: {
          ...job.game,
          sourceDate: job.game.sourceDate || parseDateToIso(job.game.uploadDate)
        },
        directory: job.directory,
        executable: join(job.directory, executable),
        installedAt: new Date().toISOString(),
        savePath: restoredSavePath,
        autoBackup: old?.autoBackup ?? true,
        autoUpdate: old?.autoUpdate ?? true,
        linkedExisting: old?.linkedExisting,
        history: [
          ...(old?.history || []),
          ...(old
            ? [
                {
                  game: old.game,
                  changedAt: new Date().toISOString(),
                  backupId: job.backupId
                }
              ]
            : [])
        ]
      }

      const overridesRecord =
        (gameOverridesStore.get('overrides', {}) as Record<string, any>) || {}
      const userOverride =
        overridesRecord[targetAppName] ||
        (previous ? overridesRecord[previous.app_name] : undefined) ||
        {}

      // A capa e o título do card devem permanecer EXATAMENTE como configurados pelo usuário!
      // Atualiza apenas os conteúdos internos (executável, diretório, versão, status de instalação).
      const preservedTitle =
        userOverride.title ||
        previous?.overrides?.title ||
        previous?.title ||
        job.game.title

      const preservedCover =
        userOverride.art_cover ||
        previous?.overrides?.art_cover ||
        previous?.art_cover ||
        job.game.coverUrl ||
        ''

      const preservedSquare =
        userOverride.art_square ||
        previous?.overrides?.art_square ||
        previous?.art_square ||
        preservedCover ||
        ''

      const updatedGame: GameInfo = {
        ...previous,
        app_name: targetAppName,
        title: preservedTitle,
        runner: 'sideload',
        art_cover: preservedCover,
        art_square: preservedSquare,
        install: {
          executable: installed.executable,
          install_path: installed.directory,
          platform: 'Windows',
          is_dlc: false
        },
        folder_name: installed.directory,
        is_installed: true,
        canRunOffline: true,
        version: job.game.version
      }

      if (previous?.overrides || Object.keys(userOverride).length > 0) {
        updatedGame.overrides = {
          ...previous?.overrides,
          ...userOverride
        }
      }

      // Filtra rigorosamente para que NUNCA exista mais de uma capa para o mesmo jogo na biblioteca
      const targetDirNorm = resolve(installed.directory).toLowerCase()
      const cleanTargetTitle = cleanGameTitle(preservedTitle)
      const dupTargetTitle = normalizeTitleForDuplicate(preservedTitle)

      const remainingGames = library.filter((g) => {
        if (g.app_name === targetAppName) return false
        if (previous && g.app_name === previous.app_name) return false
        if (job.old?.appName && g.app_name === job.old.appName) return false
        if (
          job.installationId &&
          g.app_name === `external-${job.installationId}`
        )
          return false
        if (g.runner === 'sideload') {
          if (
            g.folder_name &&
            resolve(g.folder_name).toLowerCase() === targetDirNorm
          )
            return false
          if (
            g.install?.install_path &&
            resolve(g.install.install_path).toLowerCase() === targetDirNorm
          )
            return false
          if (
            cleanTargetTitle &&
            cleanGameTitle(g.title || '') === cleanTargetTitle
          )
            return false
          if (
            dupTargetTitle &&
            normalizeTitleForDuplicate(g.title || '') === dupTargetTitle
          )
            return false
        }
        return true
      })

      libraryStore.set('games', [...remainingGames, updatedGame])

      if (!installed.savePath) {
        const autoSave = await this.discoverSavePath(installed)
        if (autoSave) {
          installed.savePath = autoSave
        }
      }

      // Gravação do manifesto oficial Ghost (.ghost-manifest.json) no diretório do jogo
      try {
        writeGhostManifest(installed.directory, {
          ghostAppId: targetAppName,
          title: preservedTitle,
          version: job.game.version,
          sourceDate:
            job.game.sourceDate || parseDateToIso(job.game.uploadDate),
          storeId: job.game.providerId,
          storeName: job.game.providerName,
          storePageUrl: job.game.pageUrl,
          executableRelPath: relative(
            installed.directory,
            installed.executable
          ),
          installedAt: installed.installedAt,
          downloadSource:
            job.source?.name || job.manifest?.name || job.game.providerName,
          transport: job.source?.type || 'direct',
          coverUrl: preservedCover,
          saveBackupId: job.backupId
        })

        if (job.backupId) {
          const backupDir = join(this.root, 'backups', job.backupId)
          if (existsSync(backupDir)) {
            writeGhostManifest(backupDir, {
              ghostAppId: targetAppName,
              title: preservedTitle,
              version: job.game.version,
              sourceDate:
                job.game.sourceDate || parseDateToIso(job.game.uploadDate),
              storeId: job.game.providerId,
              storeName: job.game.providerName,
              storePageUrl: job.game.pageUrl,
              installedAt: installed.installedAt,
              saveBackupId: job.backupId,
              coverUrl: preservedCover,
              originalInstallPath: installed.directory
            })
          }
        }
      } catch (err) {
        console.warn(
          '[Ghost]: Falha não impeditiva ao gravar manifesto oficial:',
          err
        )
      }

      this.state.installations = [
        ...this.state.installations.filter(
          (item) => item.id !== installed.id && item.appName !== targetAppName
        ),
        installed
      ]
      synchronizeExternalVersion(installed.appName, installed.game.version)
      job.status = 'completed'
      job.completedAt = new Date().toISOString()
      job.commitStarted = false
      this.lastHealTime = 0
      this.save()
      sendFrontendMessage('refreshLibrary', 'sideload')

      // Atribuição padrão à loja "Piratas" para fontes comunitárias/consoles elegíveis
      // (sem sobrescrever caso o usuário já tenha realocado o jogo para outra loja).
      if (
        isPiratasDefaultStoreSource(job.game.providerId, job.game.providerName)
      ) {
        sendFrontendMessage('external-games-assign-piratas', {
          appName: installed.appName
        })
      }
    } catch (error) {
      if (movedNew) await safeRename(job.directory, job.stage).catch(() => {})
      if (movedOld)
        await safeRename(rollback, old?.directory || job.directory).catch(
          () => {}
        )
      this.state.installations = this.state.installations.filter(
        (item) => item.id !== job.installationId
      )
      if (old) this.state.installations.push(old)
      const originalLibrary = libraryStore
        .get('games', [])
        .filter(
          (game) =>
            game.app_name !== (old?.appName || `external-${job.installationId}`)
        )
      if (job.previousLibrary) originalLibrary.push(job.previousLibrary)
      libraryStore.set('games', originalLibrary)
      job.commitStarted = false
      job.status = 'ready'
      throw error
    }
    // Deletion is restricted to the exact rollback directory this transaction created.
    if (
      movedOld &&
      inside(dirname(job.directory), rollback) &&
      basename(rollback) === `.ghost-rollback-${job.id}`
    ) {
      await rm(rollback, { recursive: true, force: true }).catch(() => {
        job.error =
          'Instalação concluída. A cópia anterior ainda ocupa espaço em disco.'
      })
    }
    if (job.temporaryDirectory)
      await this.cleanTemporaryPackage(job).catch(() => {
        job.error =
          'Instalação concluída. Não foi possível remover a pasta temporária: ' +
          job.temporaryDirectory
        this.save()
      })
    if (inside(join(this.root, 'downloads'), dirname(job.archive)))
      await rm(dirname(job.archive), { recursive: true, force: true }).catch(
        () => {}
      )
  }

  private async cleanupJob(job: StoredJob) {
    if (job.commitStarted || job.removalStarted)
      throw new Error('A instalação precisa ser recuperada antes da limpeza.')
    if (
      basename(job.stage) !== `.ghost-stage-${job.id}` ||
      !inside(dirname(job.directory), job.stage)
    )
      throw new Error('Pasta temporária inválida.')
    if (
      existsSync(job.stage) &&
      !inside(await realpath(dirname(job.stage)), await realpath(job.stage))
    )
      throw new Error('A pasta temporária foi redirecionada.')
    try {
      if (existsSync(job.stage))
        await rm(job.stage, { recursive: true, force: true })
    } catch {}
    if (job.temporaryDirectory) {
      try {
        await this.cleanTemporaryPackage(job)
      } catch {}
    }
    const downloadFolder = join(this.root, 'downloads', job.id)
    if (
      inside(join(this.root, 'downloads'), downloadFolder) &&
      existsSync(downloadFolder)
    ) {
      try {
        await rm(downloadFolder, { recursive: true, force: true })
      } catch {}
    }
    if (job.oldRemoved && job.status === 'cancelled') {
      job.temporaryDirectory = undefined
      job.archive = join(downloadFolder, basename(job.archive || 'package.zip'))
      job.spacePlan = undefined
      job.pendingArchive = undefined
      job.bytes = 0
      job.etag = undefined
      job.rangeCheckpointRequired = false
    }
  }

  async action(action: ExternalGameAction): Promise<ExternalActionResult> {
    const lockId =
      'jobId' in action
        ? this.state.jobs.find((item) => item.id === action.jobId)
            ?.installationId
        : 'installationId' in action
          ? action.installationId
          : action.type === 'sync-piratas-saves'
            ? 'sync-piratas-saves'
            : undefined
    if (!lockId || this.locked.has(lockId) || this.finishing.has(lockId))
      return {
        success: false,
        error: 'Operação em andamento ou jogo não encontrado.'
      }
    this.locked.add(lockId)
    try {
      if ('jobId' in action) {
        const job = this.state.jobs.find((item) => item.id === action.jobId)!
        if (job.removalStarted && action.type === 'import-archive')
          throw new Error(
            'Retome a tarefa para concluir a remoção interrompida primeiro.'
          )
        if (
          action.type === 'space-proceed' ||
          action.type === 'space-recheck'
        ) {
          if (!job.spacePlan || job.status !== 'paused')
            throw new Error('A verificação de espaço não está pendente.')
          if (job.pendingArchive) {
            await this.prepare(job, job.pendingArchive)
            if (job.status !== 'paused') job.spacePlan = undefined
          } else if (
            await this.checkReplacementSpace(
              job,
              action.type === 'space-proceed'
            )
          ) {
            job.status =
              job.source.type === 'external' && !job.transport
                ? 'awaiting-file'
                : 'queued'
            if (job.status === 'awaiting-file')
              await shell.openExternal(job.source.url)
            job.error = undefined
            void this.pump()
          }
        } else if (
          action.type === 'pause' &&
          ['downloading', 'queued'].includes(job.status)
        ) {
          job.status = 'paused'
          this.controllers.get(job.id)?.abort()
        } else if (
          action.type === 'resume' &&
          ['error', 'paused'].includes(job.status) &&
          this.canRetryPackage(job)
        ) {
          if (this.controllers.has(job.id))
            throw new Error('Aguarde a transferência terminar.')
          await this.retryPackage(job)
        } else if (
          action.type === 'resume' &&
          (job.status === 'paused' ||
            (job.status === 'cancelled' && job.oldRemoved) ||
            (job.status === 'error' &&
              (job.oldRemoved ||
                job.removalStarted ||
                [
                  'torbox',
                  'torbox-web',
                  'anker-direct',
                  'steamrip-direct',
                  'pc-direct',
                  'rom-direct',
                  'wiiu-nus',
                  'online-fix-direct'
                ].includes(job.transport || '')) &&
              !existsSync(job.stage)))
        ) {
          if (this.controllers.has(job.id))
            throw new Error('Aguarde a pausa terminar.')
          if (job.spacePlan)
            throw new Error('Use as opções de espaço disponíveis nesta tarefa.')
          job.status = 'queued'
          job.error = undefined
          void this.pump()
        } else if (
          action.type === 'cancel' &&
          !['extracting', 'installing', 'completed'].includes(job.status) &&
          !job.commitStarted
        ) {
          if (
            job.status === 'cancelled' ||
            job.status === 'error' ||
            job.status === 'manual-wait'
          ) {
            this.controllers.get(job.id)?.abort()
            if (job.status !== 'manual-wait') {
              try {
                await this.cleanupJob(job)
              } catch (cleanErr) {
                console.warn(
                  '[ExternalGames] Falha ao limpar arquivos no cancel/dismiss:',
                  cleanErr
                )
              }
            }
            this.state.jobs = this.state.jobs.filter(
              (item) => item.id !== job.id
            )
          } else {
            job.status = 'cancelled'
            this.controllers.get(job.id)?.abort()
            if (!this.controllers.has(job.id)) {
              try {
                await this.cleanupJob(job)
              } catch (cleanErr) {
                console.warn(
                  '[ExternalGames] Falha ao limpar arquivos no cancel:',
                  cleanErr
                )
              }
            }
          }
        } else if (
          action.type === 'dismiss' &&
          [
            'completed',
            'cancelled',
            'error',
            'paused',
            'queued',
            'manual-wait'
          ].includes(job.status) &&
          !job.commitStarted
        ) {
          this.controllers.get(job.id)?.abort()
          if (job.status !== 'manual-wait') {
            try {
              await this.cleanupJob(job)
            } catch (cleanErr) {
              console.warn(
                '[ExternalGames] Falha ao limpar arquivos no dismiss:',
                cleanErr
              )
            }
          }
          this.state.jobs = this.state.jobs.filter((item) => item.id !== job.id)
        } else if (
          action.type === 'import-archive' &&
          ['awaiting-file', 'error'].includes(job.status) &&
          !job.commitStarted
        ) {
          const file = await dialog.showOpenDialog({
            title:
              'Selecione o arquivo baixado do jogo (ZIP, RAR, 7Z, TAR, ISO)',
            properties: ['openFile'],
            filters: [
              {
                name: 'Pacote Compactado (ZIP, RAR, 7Z, TAR, ISO)',
                extensions: ['zip', 'rar', '7z', 'tar', 'iso']
              },
              { name: 'Todos os arquivos', extensions: ['*'] }
            ]
          })
          if (file.canceled || !file.filePaths[0]) return { success: false }
          if (job.status === 'error' && existsSync(job.stage)) {
            // Retry only this task's failed staging directory. Never remove an
            // installation, redirected folder or the archive selected by user.
            const expected = resolve(
              dirname(job.directory),
              `.ghost-stage-${job.id}`
            )
            const selected = await realpath(file.filePaths[0])
            if (
              resolve(job.stage) !== expected ||
              !inside(resolve(dirname(job.directory)), expected) ||
              resolve(await realpath(job.stage)).toLowerCase() !==
                expected.toLowerCase() ||
              inside(expected, selected) ||
              resolve(selected).toLowerCase() === expected.toLowerCase()
            )
              throw new Error(
                'A pasta temporária não pôde ser reutilizada com segurança. Selecione o pacote fora dela ou inicie uma nova instalação.'
              )
            await rm(expected, { recursive: true, force: true })
            job.candidates = []
            job.error = undefined
          }
          await this.prepare(job, file.filePaths[0])
        } else if (action.type === 'finish') {
          if (job.status === 'completed') return { success: true }
          await this.finish(job, action.executable)
        } else if (action.type === 'browse-executable') {
          if (job.status !== 'ready')
            throw new Error(
              'A tarefa não está aguardando seleção de executável.'
            )
          const isConsole = isConsolePlatform(job.game.platform)
          const filters = isConsole
            ? [
                {
                  name: `ROMs / Pacotes (${platformLabel(job.game.platform)})`,
                  extensions: [
                    'nsp',
                    'xci',
                    'nsz',
                    'xcz',
                    'nup',
                    'pkg',
                    'iso',
                    'cso',
                    'chd',
                    '3ds',
                    'cia',
                    'cci',
                    'nds',
                    'wua',
                    'wux',
                    'wud',
                    'wbfs',
                    'rvz',
                    'vpk',
                    'tmd'
                  ]
                },
                { name: 'Todos os arquivos', extensions: ['*'] }
              ]
            : [
                { name: 'Executáveis Windows (*.exe)', extensions: ['exe'] },
                { name: 'Todos os arquivos', extensions: ['*'] }
              ]

          const defaultPath = existsSync(job.stage)
            ? job.stage
            : existsSync(job.directory)
              ? job.directory
              : undefined

          const file = await dialog.showOpenDialog({
            title: `Selecione o executável principal de ${job.game.title}`,
            defaultPath,
            properties: ['openFile'],
            filters
          })

          if (file.canceled || !file.filePaths[0]) return { success: false }

          const chosenPath = file.filePaths[0]
          let relPath: string
          if (inside(job.stage, chosenPath)) {
            relPath = relative(job.stage, chosenPath)
          } else if (
            existsSync(job.directory) &&
            inside(job.directory, chosenPath)
          ) {
            relPath = relative(job.directory, chosenPath)
          } else {
            const dest = join(job.stage, basename(chosenPath))
            await copyFile(chosenPath, dest)
            relPath = basename(chosenPath)
          }

          if (!job.candidates.includes(relPath)) {
            job.candidates.push(relPath)
          }
          this.save()
          return {
            success: true,
            selectedExecutable: relPath,
            candidates: job.candidates
          }
        } else if (action.type === 'switch-source') {
          const newSource = action.source
          if (!newSource) throw new Error('Fonte de download não informada.')

          this.controllers.get(job.id)?.abort()
          this.controllers.delete(job.id)

          const manifest = job.manifest
          const viaTorbox = newSource.type === 'torbox'
          const isAnkerDirect =
            (manifest.id === ANKER_SOURCE_ID || manifest.id === 'ankergames') &&
            newSource.id === ANKER_DIRECT_ID
          const isSteamripDirect =
            (manifest.id === STEAMRIP_SOURCE_ID ||
              manifest.id === 'steamrip') &&
            newSource.id === STEAMRIP_DIRECT_ID
          const isRomDirect =
            Boolean(romSource(manifest.id)) && newSource.id === ROM_DIRECT_ID
          const isWiiuNus =
            manifest.id === WIIU_DOWNLOADER_SOURCE_ID &&
            newSource.id === WIIU_NUS_DIRECT_ID
          const isPcDirect =
            Boolean(pcSource(manifest.id)) && newSource.id === PC_DIRECT_ID
          const isOnlineFixDirect =
            manifest.id === ONLINE_FIX_SOURCE_ID &&
            newSource.id === ONLINE_FIX_DIRECT_ID
          const viaBrowser =
            isAnkerDirect ||
            isSteamripDirect ||
            isPcDirect ||
            isRomDirect ||
            isOnlineFixDirect

          if (isAnkerDirect) ankerGameUrl(newSource.url)
          if (isSteamripDirect) steamripGameUrl(newSource.url)
          if (isPcDirect) pcGameUrl(manifest.id, newSource.url)
          if (isRomDirect) romPageUrl(manifest.id, newSource.url)
          if (isOnlineFixDirect) onlineFixGameUrl(newSource.url)
          const isPcTorbox =
            viaTorbox &&
            Boolean(pcSource(manifest.id)) &&
            newSource.id === PC_TORBOX_ID
          if (viaTorbox) {
            if (isPcTorbox) pcGameUrl(manifest.id, newSource.url)
            else this.torrentProvider(manifest.id, newSource.id, newSource.url)
            await TorboxClient.saved()
          }
          job.torboxWebLink = undefined
          job.torboxWebFailed = undefined

          job.onlineFixPackages = undefined
          job.packageDownloaded = false
          job.source = newSource
          job.transport = viaTorbox
            ? isPcTorbox
              ? 'torbox-web'
              : 'torbox'
            : isOnlineFixDirect
              ? 'online-fix-direct'
              : isSteamripDirect
                ? 'steamrip-direct'
                : isPcDirect
                  ? 'pc-direct'
                  : isRomDirect
                    ? 'rom-direct'
                    : isWiiuNus
                      ? 'wiiu-nus'
                      : viaBrowser
                        ? 'anker-direct'
                        : undefined

          job.transferPhase = undefined
          job.remoteProgress = undefined
          job.remoteStatus = undefined
          job.bytes = 0
          job.total = undefined
          job.speed = 0
          job.etag = undefined
          job.rangeCheckpointRequired = false
          job.error = undefined
          job.canResume = true

          const archiveExt =
            newSource.archive === '7z'
              ? '.7z'
              : newSource.archive === 'rar'
                ? '.rar'
                : newSource.archive === 'tar'
                  ? '.tar'
                  : '.zip'
          const work =
            job.temporaryDirectory || join(this.root, 'downloads', job.id)
          job.archive = join(work, `package${archiveExt}`)

          try {
            if (existsSync(job.archive)) {
              unlinkSync(job.archive)
            }
          } catch {}

          const isDirectArchive =
            newSource.type === 'direct' &&
            ['zip', 'rar', '7z', 'tar'].includes(newSource.archive || 'zip')
          job.status =
            isDirectArchive || viaTorbox || viaBrowser
              ? 'queued'
              : 'awaiting-file'

          this.save()

          if (job.status === 'awaiting-file') {
            const url = new URL(newSource.url)
            if (!['https:', 'http:', 'magnet:'].includes(url.protocol))
              throw new Error('Protocolo externo não permitido.')
            await shell.openExternal(url.href)
          }

          void this.pump()
          return { success: true }
        } else throw new Error('Ação indisponível nesta etapa.')
      } else if (action.type === 'sync-piratas-saves') {
        const syncResult = await this.syncPiratasSaves({
          autoBackup: action.autoBackup !== false
        })
        return {
          success: true,
          piratasSyncResult: syncResult
        }
      } else {
        if (
          action.type === 'delete-backup' &&
          this.state.jobs.some(
            (job) =>
              job.backupId === action.backupId && job.status !== 'completed'
          )
        )
          throw new Error('Este backup protege uma reinstalação pendente.')
        const installation = this.installation(action.installationId)
        if (action.type === 'configure-saves') {
          const directory = await dialog.showOpenDialog({
            title: 'Selecione a pasta específica dos saves deste jogo',
            properties: ['openDirectory']
          })
          if (directory.canceled || !directory.filePaths[0])
            return { success: false }
          const path = resolve(directory.filePaths[0])
          if (
            path === resolve(installation.directory) ||
            path === resolve(app.getPath('home')) ||
            inside(path, this.root) ||
            inside(this.root, path)
          )
            throw new Error('Selecione somente a pasta específica dos saves.')
          await this.setManualSavePath(installation, path)
          installation.autoBackup ??= true
          installation.autoUpdate ??= true
        } else if (action.type === 'auto-discover-saves') {
          const discovery = await this.discoverSavePathEnhanced(installation)
          if (discovery?.path) {
            await this.applyDiscovery(installation, discovery, true)
            installation.autoBackup ??= true
            installation.autoUpdate ??= true
          } else {
            throw new Error(
              'Nenhuma pasta de saves conhecida foi encontrada automaticamente para este jogo.'
            )
          }
          this.save()
          return { success: true, saveDiscovery: discovery }
        } else if (action.type === 'set-save-path') {
          if (!action.path || !existsSync(action.path)) {
            throw new Error('A pasta informada não existe.')
          }
          const path = resolve(action.path)
          if (
            path === resolve(installation.directory) ||
            path === resolve(app.getPath('home')) ||
            inside(path, this.root) ||
            inside(this.root, path)
          ) {
            throw new Error('Selecione somente a pasta específica dos saves.')
          }
          await this.setManualSavePath(installation, path)
          installation.autoBackup ??= true
          installation.autoUpdate ??= true
        } else if (action.type === 'delete-backup') {
          return await this.deleteBackup(installation.id, action.backupId)
        } else if (action.type === 'backup') await this.backup(installation)
        else if (action.type === 'auto-backup')
          installation.autoBackup = action.enabled
        else if (action.type === 'auto-update') {
          if (action.enabled && !installation.savePath)
            throw new Error(
              'Configure os saves antes de habilitar downloads automáticos de updates.'
            )
          installation.autoUpdate = action.enabled
        } else if (action.type === 'restore') {
          const backup = this.state.backups.find(
            (item) =>
              item.id === action.backupId &&
              item.installationId === installation.id
          )
          if (!backup || !installation.savePath)
            throw new Error('Backup ou pasta de saves não encontrado.')
          if (
            existsSync(installation.savePath) &&
            (await saveFiles(installation.savePath)).length
          )
            await this.backup(installation)
          await restoreSaveSnapshot(
            join(this.root, 'backups', backup.id),
            installation.savePath
          )
        }
      }
      this.save()
      return { success: true }
    } catch (error) {
      const message = externalErrorMessage(error)
      if (
        'jobId' in action &&
        ['import-archive', 'finish'].includes(action.type)
      ) {
        const job = this.state.jobs.find((item) => item.id === action.jobId)
        if (job && !['ready', 'completed'].includes(job.status)) {
          job.status = 'error'
          job.error = message
        }
      }
      this.save()
      return { success: false, error: message }
    } finally {
      this.locked.delete(lockId)
    }
  }

  getLastUpdateCheckTime(): number {
    return this.state.lastUpdateCheckTime || 0
  }

  setLastUpdateCheckTime(time: number): void {
    this.state.lastUpdateCheckTime = time
    this.save()
  }

  relocateInstallation(
    appName: string,
    oldDir: string,
    newDir: string,
    newExecutable?: string
  ): { updated: boolean; newExecutable?: string } {
    try {
      const normOld = oldDir ? resolve(oldDir).toLowerCase() : ''
      const installation = this.state.installations.find(
        (item) =>
          item.appName === appName ||
          item.id === appName ||
          (normOld &&
            item.directory &&
            resolve(item.directory).toLowerCase() === normOld)
      )
      if (!installation) {
        return { updated: false, newExecutable }
      }

      const prevDir = installation.directory || oldDir
      installation.directory = newDir

      if (newExecutable) {
        installation.executable = newExecutable
      } else if (installation.executable && prevDir) {
        const relExe = relative(prevDir, installation.executable)
        if (!relExe.startsWith('..') && !isAbsolute(relExe)) {
          installation.executable = join(newDir, relExe)
        }
      }

      if (
        installation.savePath &&
        prevDir &&
        inside(prevDir, installation.savePath)
      ) {
        const relSave = relative(prevDir, installation.savePath)
        if (!relSave.startsWith('..') && !isAbsolute(relSave)) {
          installation.savePath = join(newDir, relSave)
        }
      }

      try {
        if (existsSync(newDir)) {
          writeGhostManifest(newDir, {
            ghostAppId: installation.appName || appName,
            title: installation.game?.title || appName,
            version: installation.game?.version,
            storeId: installation.game?.providerId,
            storeName: installation.game?.providerName,
            storePageUrl: installation.game?.pageUrl,
            executableRelPath: installation.executable
              ? relative(newDir, installation.executable)
              : undefined,
            installedAt: installation.installedAt
          })
        }
      } catch {}

      this.save()
      sendFrontendMessage('external-games-updated', this.snapshot())
      return { updated: true, newExecutable: installation.executable }
    } catch {
      return { updated: false, newExecutable }
    }
  }

  async deleteInstallationAndFiles(
    appName: string,
    deleteFiles: boolean
  ): Promise<ExternalActionResult> {
    try {
      const installation = this.state.installations.find(
        (item) =>
          item.appName === appName ||
          item.id === appName ||
          item.game?.id === appName
      )
      const games = libraryStore.get('games', [])
      const libraryGame = games.find((g) => g.app_name === appName)
      const gameTitle =
        libraryGame?.title || installation?.game?.title || appName

      // Recomp: só a pasta do próprio recomp (o RecompManager sabe qual é). Sem isso, a regra de
      // pasta-raiz podia apontar para a pasta que guarda TODOS os recomps e apagar os outros jogos.
      let recompDir: string | undefined
      if (libraryGame?.install?.recompId) {
        const { RecompManager } = await import('backend/recomp/manager')
        recompDir = RecompManager.get().installedDirectory(
          libraryGame.install.recompId
        )
        if (!recompDir)
          throw new Error(
            'Não achei a pasta deste recomp. Desinstale pelo segmento Recomp em Buscar Jogos.'
          )
      }
      const candidateDirs = recompDir
        ? [recompDir]
        : collectCandidateInstallDirectories(
            [
              installation?.directory,
              libraryGame?.install?.install_path,
              libraryGame?.folder_name
            ],
            [installation?.executable, libraryGame?.install?.executable],
            gameTitle
          )

      const existingCandidateDir = candidateDirs.find((dir) => existsSync(dir))
      const resolvedRootDir =
        recompDir ||
        existingCandidateDir ||
        candidateDirs[0] ||
        resolveGameRootInstallDirectory(
          installation?.directory ||
            libraryGame?.install?.install_path ||
            libraryGame?.folder_name ||
            '',
          gameTitle
        )

      if (deleteFiles) {
        if (!candidateDirs.length && !resolvedRootDir) {
          throw new Error(
            'Diretório de instalação do jogo não pôde ser identificado para exclusão.'
          )
        }

        // Encerra o processo do jogo caso esteja em execução para liberar locks de arquivo no Windows
        try {
          const { default: SideloadGame } =
            await import('../storeManagers/sideload/games')
          await new SideloadGame(appName).stop()
        } catch {}

        const home = resolve(app.getPath('home'))
        const rootDir = resolve('/')
        const windowsDir = process.env.SystemRoot
          ? resolve(process.env.SystemRoot)
          : null
        const progFiles = process.env.ProgramFiles
          ? resolve(process.env.ProgramFiles)
          : null
        const progFilesX86 = process.env['ProgramFiles(x86)']
          ? resolve(process.env['ProgramFiles(x86)'])
          : null

        const validateSafeTarget = (targetPath: string) => {
          const resolved = resolve(targetPath)
          if (
            isProtectedSystemOrContainerDir(resolved) ||
            resolved === home ||
            resolved === rootDir ||
            dirname(resolved) === resolved ||
            (windowsDir &&
              (resolved === windowsDir || inside(windowsDir, resolved))) ||
            (progFiles && resolved === progFiles) ||
            (progFilesX86 && resolved === progFilesX86)
          ) {
            throw new Error(
              `Diretório crítico ou pasta raiz protegida não pode ser excluída (${resolved}).`
            )
          }
          return resolved
        }

        const existingTargets = candidateDirs.filter((dir) => existsSync(dir))
        for (const target of existingTargets) {
          if (!existsSync(target)) continue
          const safeResolved = validateSafeTarget(target)
          await rm(safeResolved, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 200
          }).catch((err) => {
            throw new Error(
              `Falha ao excluir arquivos do disco: ${
                err instanceof Error ? err.message : String(err)
              }`
            )
          })

          if (existsSync(safeResolved)) {
            throw new Error(
              `Não foi possível excluir todos os arquivos de "${safeResolved}". Verifique se o jogo ou outro programa está aberto.`
            )
          }
        }
      }

      // Se o jogo for um Recomp, limpa imediatamente o registro dele no RecompManager
      // para que uma futura instalação seja tratada do zero (como primeira vez).
      const recompId =
        libraryGame?.install?.recompId ||
        (appName.startsWith('recomp-')
          ? appName.slice('recomp-'.length)
          : undefined)
      if (recompId) {
        try {
          const { RecompManager } = await import('backend/recomp/manager')
          RecompManager.get().forgetInstallation(recompId)
        } catch {}
      }

      if (!deleteFiles) {
        // Remover da biblioteca: limpa o registro de instalação e remove de libraryStore
        this.state.installations = this.state.installations.filter(
          (item) =>
            item.appName !== appName &&
            item.id !== appName &&
            item.game?.id !== appName
        )
        libraryStore.set(
          'games',
          games.filter((g) => g.app_name !== appName)
        )
      } else {
        // "Deletar do Computador": Exclui apenas os arquivos físicos do disco.
        // O jogo permanece na biblioteca com is_installed: true.
        // Como os arquivos foram apagados do disco, existsSync(executable) retorna false,
        // e o Ghost exibe a capa com o status canônico "Arquivos indisponíveis"!
        // Mantemos o registro da instalação para preservar permanentemente o caminho do diretório!
        const persistedDir =
          resolvedRootDir ||
          sanitizeInstallPathString(installation?.directory) ||
          sanitizeInstallPathString(libraryGame?.install?.install_path) ||
          sanitizeInstallPathString(libraryGame?.folder_name)

        if (installation) {
          if (persistedDir) {
            installation.directory = persistedDir
          }
          installation.executable = ''
          installation.availableUpdate = undefined
          installation.updateMessage = undefined
        }
        if (libraryGame) {
          libraryGame.is_installed = true
          if (persistedDir) {
            libraryGame.folder_name = persistedDir
            libraryGame.install = {
              ...(libraryGame.install || {}),
              install_path: persistedDir,
              executable: ''
            }
          } else if (libraryGame.install) {
            libraryGame.install = {
              ...libraryGame.install,
              executable: ''
            }
          }
          libraryStore.set('games', games)
        }
      }

      this.save()
      sendFrontendMessage('external-games-updated', this.snapshot())
      sendFrontendMessage('refreshLibrary', 'sideload')
      return { success: true }
    } catch (error) {
      return {
        success: false,
        error: externalErrorMessage(error)
      }
    }
  }

  /**
   * Adiciona um jogo externo à fila manual ("Baixar mais tarde") em Downloads -> Baixando agora,
   * sem iniciar o download automaticamente. O download só começa quando o usuário clicar em Iniciar.
   */
  queueManual(
    game: GhostSearchResult,
    manifest: PluginManifest,
    targetDirectory?: string,
    replaceId?: string
  ): ExternalActionResult {
    const existing = this.state.jobs.find(
      (job) =>
        !['completed', 'cancelled', 'error'].includes(job.status) &&
        ((job.game.id === game.id &&
          job.game.providerId === game.providerId) ||
          sameExternalGameIdentity(job.game, game))
    )
    if (existing) {
      if (existing.status === 'manual-wait') {
        if (targetDirectory) {
          existing.targetDirectory = targetDirectory
          existing.directory = targetDirectory
        }
        if (replaceId) existing.replaceInstallationId = replaceId
        existing.error = undefined
        this.save()
      }
      return { success: true, jobId: existing.id }
    }
    const id = randomUUID()
    const installationId = replaceId || randomUUID()
    const job: StoredJob = {
      id,
      game,
      installationId,
      operation: replaceId ? 'update' : 'install',
      status: 'manual-wait',
      bytes: 0,
      speed: 0,
      createdAt: new Date().toISOString(),
      candidates: [],
      targetDirectory: targetDirectory || undefined,
      replaceInstallationId: replaceId,
      source: {
        id: '',
        name: game.providerName,
        type: 'direct',
        url: game.pageUrl || game.id
      },
      manifest,
      directory: targetDirectory || '',
      stage: '',
      archive: ''
    }
    this.state.jobs.push(job)
    this.save()
    return { success: true, jobId: id }
  }

  getManualJob(jobId: string): StoredJob | undefined {
    return this.state.jobs.find(
      (job) => job.id === jobId && job.status === 'manual-wait'
    )
  }

  setManualJobError(jobId: string, error?: string) {
    const job = this.getManualJob(jobId)
    if (!job) return
    job.error = error
    this.save()
  }

  async installLocalPackage(): Promise<ExternalActionResult> {
    try {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Selecionar pacote do jogo (ZIP, RAR, 7Z, TAR)',
        properties: ['openFile'],
        filters: [
          {
            name: 'Pacotes Compactados',
            extensions: ['zip', 'rar', '7z', 'tar']
          },
          { name: 'Todos os Arquivos', extensions: ['*'] }
        ]
      })
      if (canceled || !filePaths.length || !filePaths[0]) {
        return { success: false, error: 'Seleção cancelada.' }
      }

      const archivePath = filePaths[0]
      const pkgName = basename(archivePath).replace(
        /\.(?:zip|rar|7z|tar)$/i,
        ''
      )
      const id = randomUUID()
      const targetDir = join(this.root, 'games', pkgName)
      const stage = join(this.root, 'games', `.ghost-stage-${id}`)

      const fileSize = existsSync(archivePath) ? statSync(archivePath).size : 0

      const job: StoredJob = {
        id,
        installationId: id,
        game: {
          id: `local-${id}`,
          title: pkgName,
          platform: 'windows',
          providerId: 'local',
          providerName: 'Arquivo Local'
        },
        source: {
          id: 'local-file',
          name: 'Arquivo Local',
          type: 'external',
          url: archivePath
        },
        manifest: {
          id: 'local-package',
          name: 'Arquivo Local',
          description: 'Instalação a partir de arquivo compactado local',
          author: 'Ghost',
          version: '1.0.0',
          type: 'game-source',
          permissions: []
        },
        directory: targetDir,
        stage,
        archive: archivePath,
        operation: 'install',
        status: 'extracting',
        bytes: fileSize,
        total: fileSize,
        speed: 0,
        createdAt: new Date().toISOString(),
        candidates: [],
        transferPhase: 'local'
      }

      this.state.jobs.push(job)
      this.save()
      sendFrontendMessage('external-games-updated', this.snapshot())

      void this.prepare(job, archivePath).catch((err) => {
        job.status = 'error'
        job.error = err instanceof Error ? err.message : String(err)
        this.save()
        sendFrontendMessage('external-games-updated', this.snapshot())
      })

      return { success: true }
    } catch (error) {
      return {
        success: false,
        error: externalErrorMessage(error)
      }
    }
  }
}
