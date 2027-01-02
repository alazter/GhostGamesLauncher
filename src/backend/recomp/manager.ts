/**
 * Instalação, atualização e lançamento de recomps no Ghost.
 *
 * O catálogo vem do RecompLauncher (https://github.com/elripalda/RecompLauncher, GPL-3.0),
 * mas tudo o que é feito no PC segue só o que foi definido no Ghost: pasta de instalação,
 * pasta de ROMs e a associação de cada recomp com sua ROM.
 */
import {
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptions
} from 'child_process'
import { watch, type FSWatcher } from 'fs'
import { createHash, randomUUID } from 'crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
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
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep
} from 'path'
import { Readable, Transform } from 'stream'
import { pipeline } from 'stream/promises'
import { app, dialog } from 'electron'
import { userDataPath } from 'backend/constants/paths'
import { logError, logInfo, logWarning, LogPrefix } from 'backend/logger'
import { sendFrontendMessage } from 'backend/ipc'
import { libraryStore } from 'backend/storeManagers/sideload/electronStores'
import {
  extractGame,
  saveFiles,
  type ExtractProgress
} from 'backend/plugins/externalFiles'
import { gameDirectoryName } from 'backend/plugins/installDirectory'
import { recompInstallRoot, recompMoveRoot } from './installRoot'
import { listFolderRecursive } from './listFolder'
import { inside } from 'backend/plugins/externalPolicy'
import {
  GHOST_MANIFEST_FILENAME,
  readGhostManifest
} from 'backend/plugins/ghostManifest'
import { ExternalGames } from 'backend/plugins/externalGames'
import { backendEvents } from 'backend/backend_events'
import { gameOverridesStore } from 'backend/game_overrides/electronStores'
import type { GameInfo } from 'common/types'
import type {
  RecompVersionInfo,
  RecompContentNeed,
  RecompContentPreview,
  RecompEntry,
  RecompExtras,
  RecompCommunityMod,
  RecompInstalledMod,
  RecompFeedback,
  RecompInstalled,
  RecompJob,
  RecompListItem,
  RecompListQuery,
  RecompListResult,
  RecompManualItem,
  RecompRomMatch,
  RecompSettings,
  RecompState,
  RecompSwitchFilesStatus,
  RecompUpstream
} from 'common/types/recomp'
import {
  recompCanonicalTitleKey,
  recompOfficialGameTitles,
  recompSearchScore,
  recompSearchText
} from 'common/recompSearch'
import { RECOMP_ORIGIN_BY_ID, sortRecompOrigins } from 'common/recompOrigins'
import { fromManifest, RecompCatalog } from './catalog'
import { asciiStageDirs, ensureAsciiPathForWindows } from './asciiPath'
import { hiddenConsolePrepare } from './hiddenConsole'
import { isSetupProgram, pickSetupProgram, setupKitGame } from './setupKit'
import {
  findStandardInstaller,
  msiProgramFolder,
  runSilentUninstaller,
  runUnattended,
  type InstallerKind
} from './installerRun'
import { buildSwitchBundle, updateRequiredByLabel } from './switchBundle'
import {
  describeWuaTitle,
  extractWuaFolder,
  readWuaTitles,
  wuaFolderMislabeled,
  wuaTitleId
} from './wiiuArchive'
import { findPs4Modules, wantsPs4Modules } from './ps4Modules'
import {
  findRomCompanions,
  findRomGameFolder,
  isFlattenedRom,
  isFontsFolder,
  moduleCount,
  restoreRomLayout,
  romFolderCheckFile,
  type RomCompanions
} from './romFolder'
import { ensureDlss, hasNvidiaRtx, type DlssFile } from './dlss'
import {
  communityModsFromReadme,
  isDlssInput,
  looseModFile,
  modFolderName,
  modsFoldersOf,
  nvidiaPrepareOptions,
  ownModManagerHint,
  programsIn
} from './recompExtras'
import {
  githubSha256,
  HASH_GITHUB_ONLY,
  HASH_MISMATCH,
  hashVerdict,
  type HashApproval
} from './hashCheck'
import { isSwitchFilesError, localizeRecompStep } from './recompText'
import {
  contentSignature,
  evaluateContent,
  previewContent,
  shouldAutoPrepare,
  updateRetry
} from './contentCheck'
import { friendlyPrepareError, validateNupForRecomp } from './nup'
import {
  applySm3dlRecipe,
  isSm3dlBuilt,
  isSm3dlInstallation,
  runSm3dlPrepare,
  SM3DL_PREPARE_MARKER,
  sm3dlGameExe,
  sm3dlSaveDir
} from './sm3dl'
import {
  buildSwitchGameFolder,
  chooseSwitchUpdate,
  baseTitleId,
  dlcNameFromFile,
  findDlcs,
  findUpdates,
  rankSwitchDlcs,
  findProdKeys,
  findSwitchFirmware,
  firmwareNcaCount,
  readySwitchFolder,
  userProdKeys,
  versionsInLabel
} from './switchGame'

/** Sem prod.keys: aponta para o campo das Pastas do Recomp, além dos lugares onde o Ghost procura sozinho. */
const MISSING_KEYS =
  'Este recomp pede o prod.keys do seu console e o Ghost não achou. Escolha o arquivo em Recomp > Pastas do Recomp > "3. Chaves do Switch (prod.keys)", ou coloque o prod.keys na pasta do Ryujinx, yuzu, Citron, Sudachi, Eden, suyu, torzu, na pasta bios do RetroBat ou na pasta de ROMs, e tente de novo.'
import {
  acceptedExtensions,
  applyArchiveCheck,
  findBios,
  findExtraFile,
  isArchiveRom,
  isIgnoredWatchPath,
  matchRom,
  normalize3dsNoCryptoRom,
  read3dsHeader,
  readRomIds,
  romRegionWarning,
  scanRomFolder,
  wantedRomIds,
  type RomFile
} from './roms'

/** ROM em .zip que não é a do recomp: o que tem no .zip, qual é a compatível e o que fazer. */
function incompatibleRomMessage(
  entry: RecompEntry,
  rom: RecompRomMatch
): string {
  return `A ROM em ${basename(rom.path)} não é compatível com ${entry.game}: o Ghost não instala nem prepara o recomp com ela. ${rom.warning || ''} Coloque a ROM certa na pasta de ROMs ou escolha outra em "ROM".`
    .replace(/\s+/g, ' ')
    .trim()
}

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
  /** Fila manual: recomps aguardando o usuário arrumar a ROM compatível antes de confirmar a instalação. */
  manualQueue?: Record<string, RecompManualItem>
  /**
   * Migração entre projetos do mesmo jogo e console (id do projeto novo → id do instalado que ele substitui). O
   * antigo só sai depois que o novo terminar de instalar; falhou ou cancelou, o antigo fica.
   */
  migrations?: Record<string, string>
  /** Marca a migração que desligou a atualização automática que vinha ligada por padrão. */
  autoUpdateDefaultOff?: boolean
  /**
   * Arquivos que não batem com o SHA-256 do catálogo mas batem com o GitHub e que o usuário mandou instalar
   * ("Instalar mesmo assim"). Vale só para aquele arquivo exato (nome + SHA-256).
   */
  hashApprovals?: Record<
    string,
    HashApproval & { file?: string; approvedAt: string; catalogSha256?: string }
  >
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

/**
 * Pastas de sistema próprias de cada recomp, dentro da pasta dele: `recompdata/local` faz o papel de
 * %LOCALAPPDATA%, `recompdata/roaming` o de %APPDATA% e `recompdata/temp` o de %TEMP%. Cache, saves,
 * configurações e temporários dos recomps ficam no disco escolhido no Ghost, não no disco do sistema (o Longshot
 * gravava 9 GB em C:\Users\…\AppData\Local\Longshot). Só os recomps: jogos normais não passam por aqui. O que um
 * recomp já tinha gravado no AppData de verdade é trazido para cá (ver `RecompManager.adoptUserData`). O
 * AppData\LocalLow não tem variável de ambiente (o Windows entrega direto), então não dá para redirecionar.
 */
export function recompUserDirs(install: string, data?: string) {
  const base = data || join(install, 'recompdata')
  return {
    local: join(base, 'local'),
    roaming: join(base, 'roaming'),
    temp: join(base, 'temp')
  }
}

/** Primeiro caminho que existe para um padrão com curinga nas partes (ex.: a pasta user01 para "user*"). */
export async function expandWildcard(
  pattern: string
): Promise<string | undefined> {
  const parts = pattern.split(/[\\/]/)
  let found = ['']
  for (const [index, part] of parts.entries()) {
    const next: string[] = []
    for (const base of found) {
      const prefix = index === 0 ? part : join(base, part)
      if (!part.includes('*')) {
        next.push(index === 0 ? part : prefix)
        continue
      }
      const test = wildcardRegExp(part)
      const names = await readdir(base || '.').catch((): string[] => [])
      for (const name of names.sort())
        if (test.test(name)) next.push(join(base, name))
    }
    found = next
  }
  return found.find((path) => existsSync(path))
}

const wildcardRegExp = (part: string) =>
  new RegExp(
    `^${part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`,
    'i'
  )

/**
 * Launchers SteelTemple (YATMB e afins, `romHow: self`) montam o jogo sozinhos: o usuário escolhe o dump/.nup e
 * clica em "Setup / Build", e o `<exe_name>` do `title.json` nasce ao lado do launcher. Enquanto ele não existe,
 * o launcher abre direto na aba de montagem (`--tab setup`), em vez de mostrar "Play" desabilitado.
 */
export function steelTempleNeedsBuild(launcher: string): boolean {
  const manifest = join(dirname(launcher), 'title.json')
  if (!existsSync(manifest)) return false
  try {
    const title = asObject(JSON.parse(readFileSync(manifest, 'utf8')))
    const game = typeof title.exe_name === 'string' ? title.exe_name : ''
    if (!game || /[\\/]/.test(game)) return false
    return !existsSync(join(dirname(launcher), game))
  } catch {
    return false
  }
}

export async function steelTempleSetupArgs(
  launcher: string
): Promise<string[]> {
  return steelTempleNeedsBuild(launcher) ? ['--tab', 'setup'] : []
}

/** Nome de pasta comparável: "Project Horizons" = "ProjectHorizons" = "project-horizons". */
const folderKey = (value: string) =>
  value
    .toLowerCase()
    .replace(/\.exe$/, '')
    .replace(/[^a-z0-9]/g, '')

function placeholders(
  install: string,
  rom?: string,
  data?: string,
  inputs: Record<string, string> = {}
) {
  return {
    ...Object.fromEntries(
      Object.entries(inputs).map(([id, value]) => [`{input:${id}}`, value])
    ),
    '{install}': install,
    '{data}': data || join(install, 'recompdata'),
    '{game}': rom || '',
    '{input:game}': rom || '',
    '{local}': recompUserDirs(install, data).local,
    '{appdata}': recompUserDirs(install, data).roaming,
    '{config}': recompUserDirs(install, data).roaming,
    '{documents}': app.getPath('documents'),
    '{home}': app.getPath('home'),
    '{pad}': 'xbox'
  } as Record<string, string>
}

/**
 * Inicia o programa do recomp. No Windows, .cmd/.bat não podem ser iniciados direto (o Node recusa com
 * `spawn EINVAL` desde a correção do CVE-2024-27980): vão pelo cmd.exe, com cada argumento entre aspas.
 */
export function spawnProgram(
  program: string,
  args: string[],
  options: SpawnOptions
): ChildProcessWithoutNullStreams {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(program)) {
    const quote = (value: string) => `"${value.replace(/"/g, '""')}"`
    const line = [program, ...args].map(quote).join(' ')
    return spawn(
      process.env.ComSpec || 'cmd.exe',
      ['/d', '/s', '/c', `"${line}"`],
      {
        ...options,
        windowsVerbatimArguments: true
      }
    ) as ChildProcessWithoutNullStreams
  }
  return spawn(program, args, options) as ChildProcessWithoutNullStreams
}

const USER_DATA_ROOTS = () =>
  [process.env.LOCALAPPDATA, process.env.APPDATA].filter(
    (path): path is string => !!path
  )

/** Pastas de primeiro nível do AppData (Local e Roaming) antes da preparação. */
async function userFolders(): Promise<Set<string>> {
  const found = new Set<string>()
  for (const root of USER_DATA_ROOTS())
    for (const name of await readdir(root).catch((): string[] => []))
      found.add(join(root, name).toLowerCase())
  return found
}

async function folderBytes(path: string): Promise<number> {
  let total = 0
  const entries = await readdir(path, {
    recursive: true,
    withFileTypes: true
  }).catch(() => [])
  for (const item of entries)
    if (item.isFile())
      total +=
        (await stat(join(item.parentPath, item.name)).catch(() => undefined))
          ?.size || 0
  return total
}

/** Pastas novas no AppData com mais de 50 MB: o que o recomp deixou no disco do sistema. */
async function newUserFolders(
  before: Set<string>
): Promise<Array<{ path: string; bytes: number }>> {
  const found: Array<{ path: string; bytes: number }> = []
  for (const root of USER_DATA_ROOTS())
    for (const name of await readdir(root).catch((): string[] => [])) {
      const path = join(root, name)
      if (before.has(path.toLowerCase())) continue
      const bytes = await folderBytes(path)
      if (bytes > 50 * 1024 * 1024) found.push({ path, bytes })
    }
  return found
}

const formatSize = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`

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
 * Argumentos com os marcadores trocados. Argumento que cita uma entrada opcional não preenchida
 * (ex.: `--firmware={input:firmware}`) sai da lista, em vez de ir com o marcador cru.
 */
export function fillArgs(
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
    .flatMap((arg) => {
      const first = fillPlaceholders(arg, install, rom, data, inputs)
      // Entrada com vários arquivos (DLCs: "dlc", "dlc#2", "dlc#3"…): o argumento se repete, um por arquivo.
      const ids = [...arg.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)]
        .map((match) => match[1])
        .filter((id) => id !== 'game')
      if (ids.length !== 1) return [first]
      const extras = Object.keys(inputs)
        .filter((key) => key.startsWith(`${ids[0]}#`) && inputs[key])
        .sort((a, b) => Number(a.split('#')[1]) - Number(b.split('#')[1]))
      return [
        first,
        ...extras.map((key) =>
          fillPlaceholders(
            arg.split(`{input:${ids[0]}}`).join(inputs[key]),
            install,
            rom,
            data,
            inputs
          )
        )
      ]
    })
}

/** Recomps conferidos cujo programa de preparação aceita `--dlc` repetido (todas as DLCs do jogo). */
export const MULTI_DLC_RECOMPS = new Set(['horizons'])

/**
 * Opção (`--dlc`) do argumento que cita a entrada, quando vem junto do valor: "--dlc={input:dlc}" → "--dlc".
 * Só assim dá para repetir o argumento, um por arquivo.
 */
export function joinedFlag(args: string[], id: string): string | undefined {
  const arg = args.find((value) => value.includes(`{input:${id}}`))
  return arg
    ? new RegExp(`^(--?[a-z0-9][a-z0-9_-]*)=\\{input:${id}\\}$`, 'i').exec(
        arg
      )?.[1]
    : undefined
}

/** A ajuda do programa diz que a opção pode se repetir ("[--dlc DIR]..." ou "--dlc … repeatable"). */
export function helpSaysRepeatable(help: string, flag: string): boolean {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return (
    new RegExp(`\\[${escaped}\\b[^\\]\\n]*\\]\\s*\\.\\.\\.`).test(help) ||
    new RegExp(
      `(^|\\n)\\s*${escaped}\\b[^\\n]*(\\n[^\\n]*){0,2}?\\brepeat(able|ed)?\\b`,
      'i'
    ).test(help)
  )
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
  /** Recomps pedidos em "Reinstalar": a próxima instalação limpa a pasta (menos saves/recompdata) antes de copiar. */
  private reinstalls = new Set<string>()
  /** Última montagem da pasta do jogo de Switch, por pasta de instalação: o que o recomp aceita e faltou. */
  private switchBuilds = new Map<string, RecompContentNeed[]>()
  /** Pastas de DLC (aocN) da última montagem, por pasta de instalação. */
  private switchDlcs = new Map<string, string[]>()
  /** Módulos e fontes que vieram no mesmo pacote da ROM (pasta do jogo de PS4), por pasta de instalação. */
  private romCompanions = new Map<string, RomCompanions>()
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
          failures: data.failures || {},
          manualQueue: data.manualQueue || {}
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
    // Ao abrir o Ghost: recomps instalados que ficaram sem ROM/preparo e cuja ROM já está na pasta são preparados
    // sozinhos (os que já falharam esperam uma ROM nova, para não repetir a falha a cada abertura). Em seguida
    // confere o conteúdo extra (DLCs).
    setTimeout(
      () =>
        void this.onRomsChanged(true).catch((error) =>
          logWarning(
            `[Recomp] Reavaliação de ROMs/DLCs falhou: ${String(error)}`,
            LogPrefix.Backend
          )
        ),
      60000
    ).unref?.()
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
        // Downloads, mídia raspada (images/videos/manuals) e saves: não invalidam a varredura de ROMs.
        if (file && isIgnoredWatchPath(String(file))) return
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

  private async onRomsChanged(startup = false) {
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
      if (startup && this.state.failures?.[installed.id]) continue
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
    await this.checkContent().catch(() => undefined)
  }

  isConfigured() {
    const { installDirectory, romsDirectory } = this.state.settings
    return Boolean(installDirectory && romsDirectory)
  }

  getState(): RecompState {
    this.reconcile()
    const cache = this.catalog.current()
    const counts = new Map<string, number>()
    const originNamesFromEntries = new Map<string, string>()
    for (const entry of this.catalog.entries()) {
      counts.set(entry.origin, (counts.get(entry.origin) || 0) + 1)
      if (entry.origin && !originNamesFromEntries.has(entry.origin)) {
        originNamesFromEntries.set(entry.origin, entry.originName)
      }
    }
    const mergedOrigins = new Map<
      string,
      { id: string; name: string; count: number }
    >()
    for (const origin of cache?.origins || []) {
      if (!origin?.id) continue
      mergedOrigins.set(origin.id, {
        id: origin.id,
        name:
          origin.name ||
          RECOMP_ORIGIN_BY_ID[origin.id]?.name ||
          origin.id.toUpperCase(),
        count: counts.get(origin.id) || 0
      })
    }
    for (const [originId, count] of counts.entries()) {
      if (!originId || mergedOrigins.has(originId)) continue
      mergedOrigins.set(originId, {
        id: originId,
        name:
          RECOMP_ORIGIN_BY_ID[originId]?.name ||
          originNamesFromEntries.get(originId) ||
          originId.toUpperCase(),
        count
      })
    }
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
      manualQueue: { ...(this.state.manualQueue || {}) },
      migrations: { ...(this.state.migrations || {}) },
      origins: sortRecompOrigins([...mergedOrigins.values()])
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
      if (!game || this.moving.has(installed.appName)) continue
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
      // Super Mario 3D Land Recompiled instalado antes do suporte automático: se ainda não foi
      // compilado em LauncherData\Game, marca como "Precisa preparar" em vez de abrir a tela "Build your game".
      if (
        isSm3dlInstallation(installed.id, installed.directory) &&
        installed.prepared !== false &&
        !isSm3dlBuilt(installed.directory)
      ) {
        installed.prepared = false
        this.save()
      } else if (
        isSm3dlInstallation(installed.id, installed.directory) &&
        isSm3dlBuilt(installed.directory) &&
        resolve(installed.executable).toLowerCase() !==
          resolve(sm3dlGameExe(installed.directory)).toLowerCase()
      ) {
        installed.executable = sm3dlGameExe(installed.directory)
        const entry = this.catalog.entry(installed.id)
        if (entry) this.registerInLibrary(entry, installed)
        this.save()
      }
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
    this.syncCatalogArtwork()
  }

  /**
   * Atualiza automaticamente capas/artes na Biblioteca e nos jobs de Downloads quando o catálogo
   * corrige uma arte incorreta vinda do próprio RecompLauncher (ex.: `pc-wondershot-cover-...` ->
   * capa oficial de Super Mario Bros. Wonder), sem nunca sobrescrever capas personalizadas pelo usuário.
   */
  private syncCatalogArtwork() {
    const overrides =
      (gameOverridesStore.get('overrides', {}) as Record<
        string,
        { art_cover?: string; art_square?: string }
      >) || {}
    const isAutoCatalogArt = (url: string | undefined, id: string) =>
      Boolean(
        url &&
        url.includes('recompstore.com/media/') &&
        url.toLowerCase().includes(`pc-${id.toLowerCase()}-`)
      )

    let libraryChanged = false
    const library = libraryStore.get('games', [])
    const updatedLibrary = library.map((game) => {
      const recompId = game.install?.recompId
      if (!recompId) return game
      const entry = this.catalog.entry(recompId)
      if (!entry) return game
      const entryRepoUrl =
        entry.repoUrl ||
        (entry.repo ? `https://github.com/${entry.repo}` : undefined)
      const needsMetaFix =
        (Boolean(entry.name) && game.install?.recompName !== entry.name) ||
        (Boolean(entry.origin) &&
          game.install?.recompOrigin !== entry.origin) ||
        (Boolean(entry.originName) &&
          game.install?.recompOriginName !== entry.originName) ||
        (Boolean(entryRepoUrl) && game.install?.recompRepoUrl !== entryRepoUrl)
      const needsDeveloperFix =
        Boolean(entry.author) && game.developer !== entry.author
      const custom = overrides[game.app_name]
      const canFixArt =
        Boolean(entry.cover) && !custom?.art_cover && !custom?.art_square
      const needsCoverFix =
        canFixArt &&
        game.art_cover !== entry.cover &&
        isAutoCatalogArt(game.art_cover, recompId)
      const needsSquareFix =
        canFixArt &&
        game.art_square !== entry.cover &&
        isAutoCatalogArt(game.art_square, recompId)
      const needsBgFix =
        canFixArt &&
        Boolean(entry.hero) &&
        game.art_background !== entry.hero &&
        isAutoCatalogArt(game.art_background, recompId)
      const needsIconFix =
        canFixArt &&
        Boolean(entry.icon) &&
        game.art_icon !== entry.icon &&
        isAutoCatalogArt(game.art_icon, recompId)
      if (
        !needsMetaFix &&
        !needsDeveloperFix &&
        !needsCoverFix &&
        !needsSquareFix &&
        !needsBgFix &&
        !needsIconFix
      )
        return game
      libraryChanged = true
      return {
        ...game,
        developer: needsDeveloperFix ? entry.author : game.developer,
        art_cover: needsCoverFix ? entry.cover! : game.art_cover,
        art_square: needsSquareFix ? entry.cover! : game.art_square,
        art_background: needsBgFix ? entry.hero : game.art_background,
        art_icon: needsIconFix ? entry.icon : game.art_icon,
        art_logo: undefined,
        install: needsMetaFix
          ? {
              ...game.install,
              recompName: entry.name || game.install?.recompName,
              recompOrigin: entry.origin || game.install?.recompOrigin,
              recompOriginName:
                entry.originName || game.install?.recompOriginName,
              recompRepoUrl: entryRepoUrl || game.install?.recompRepoUrl
            }
          : game.install
      }
    })
    if (libraryChanged) {
      libraryStore.set('games', updatedLibrary)
      try {
        sendFrontendMessage('refreshLibrary', 'sideload')
      } catch {
        /* janela fechada */
      }
    }

    let jobsChanged = false
    for (const job of Object.values(this.jobs)) {
      const entry = this.catalog.entry(job.id)
      if (
        entry?.cover &&
        job.cover !== entry.cover &&
        isAutoCatalogArt(job.cover, job.id)
      ) {
        job.cover = entry.cover
        jobsChanged = true
      }
    }
    if (jobsChanged) this.save()
  }

  /** Recomps sendo movidos de disco pela Biblioteca: a pasta antiga some no meio e não é desinstalação. */
  private readonly moving = new Set<string>()

  /** A Biblioteca vai mover o recomp de pasta ("Mover jogo"). */
  beginMove(appName: string) {
    this.moving.add(appName)
  }

  /**
   * Fim do "Mover jogo": aponta a instalação para a pasta nova (executável, ROM colocada dentro dela e arquivos
   * extras que estavam lá dentro). Sem isso o Ghost achava que o recomp foi apagado ou refazia o card com a pasta
   * antiga.
   */
  endMove(appName: string, from?: string, to?: string) {
    this.moving.delete(appName)
    const installed = Object.values(this.state.installed).find(
      (item) => item.appName === appName
    )
    if (!installed || !from || !to) return
    const source = resolve(from)
    const move = (path?: string) => {
      if (!path) return path
      const rel = relative(source, resolve(path))
      if (!rel) return to
      return rel.startsWith('..') || isAbsolute(rel) ? path : join(to, rel)
    }
    // Só a pasta do próprio recomp (ou uma que a contém) muda a instalação.
    if (move(installed.directory) === installed.directory) return
    installed.directory = move(installed.directory)!
    installed.executable = move(installed.executable) || installed.executable
    installed.rom = move(installed.rom)
    if (installed.inputs)
      installed.inputs = Object.fromEntries(
        Object.entries(installed.inputs).map(([id, path]) => [
          id,
          move(path) || path
        ])
      )
    this.matches.delete(installed.id)
    this.save()
    logInfo(
      `[Recomp] ${installed.id} movido de ${source} para ${installed.directory}`,
      LogPrefix.Backend
    )
  }

  /**
   * Remove todo o estado residual de um recomp deletado/removido (instalação, jobs antigos,
   * cache de ROM, ROM manual e ignoradas), garantindo que uma futura instalação seja tratada
   * 100% como se fosse a primeira vez.
   */
  forgetInstallation(idOrAppName: string): boolean {
    const id = this.state.installed[idOrAppName]
      ? idOrAppName
      : Object.values(this.state.installed).find(
          (item) => item.appName === idOrAppName
        )?.id ||
        (idOrAppName.startsWith('recomp-')
          ? idOrAppName.slice('recomp-'.length)
          : idOrAppName)
    let changed = false
    if (this.state.installed[id]) {
      delete this.state.installed[id]
      changed = true
    }
    if (this.jobs[id] && ['done', 'error'].includes(this.jobs[id].status)) {
      delete this.jobs[id]
      changed = true
    }
    if (this.state.settings.manualRoms[id]) {
      delete this.state.settings.manualRoms[id]
      changed = true
    }
    if (this.state.settings.ignoredRoms?.[id]) {
      delete this.state.settings.ignoredRoms[id]
      changed = true
    }
    this.matches.delete(id)
    this.romFiles = undefined
    if (changed) {
      this.save()
      this.emit()
    }
    return changed
  }

  /**
   * Traz para a pasta do recomp o que ele já gravou no AppData do disco do sistema antes do AppData próprio
   * existir (ex.: %APPDATA%\Longshot com os saves). Só pastas com o nome do recomp, do jogo ou do executável, e só
   * quando o destino ainda não existe: nada é sobrescrito. Cópia + remoção, porque o destino é outro disco.
   */
  private async adoptAllUserData() {
    for (const installed of Object.values(this.state.installed)) {
      const entry = this.catalog.entry(installed.id)
      if (entry && existsSync(installed.directory))
        await this.adoptUserData(installed, entry).catch(() => undefined)
    }
  }

  async adoptUserData(installed: RecompInstalled, entry: RecompEntry) {
    const dirs = recompUserDirs(installed.directory)
    const names = new Set(
      [entry.id, entry.name, entry.game, basename(installed.executable)]
        .filter(Boolean)
        .map(folderKey)
        .filter((key) => key.length >= 5)
    )
    const pairs: Array<[string | undefined, string]> = [
      [process.env.LOCALAPPDATA, dirs.local],
      [process.env.APPDATA, dirs.roaming]
    ]
    for (const [system, own] of pairs) {
      if (!system || resolve(system) === resolve(own)) continue
      for (const name of await readdir(system).catch((): string[] => [])) {
        if (!names.has(folderKey(name))) continue
        const from = join(system, name)
        const to = join(own, name)
        if (
          existsSync(to) ||
          !(await stat(from).catch(() => undefined))?.isDirectory()
        )
          continue
        try {
          await mkdir(own, { recursive: true })
          await cp(from, to, {
            recursive: true,
            errorOnExist: true,
            force: false
          })
          await rm(from, { recursive: true, force: true })
          logInfo(
            `[Recomp] ${entry.id}: ${from} movido para ${to} (fora do disco do sistema).`,
            LogPrefix.Backend
          )
        } catch (error) {
          logWarning(
            [
              `[Recomp] ${entry.id}: não deu para trazer ${from} para a pasta do recomp:`,
              error
            ],
            LogPrefix.Backend
          )
        }
      }
    }
  }

  /**
   * Pastas temporárias de instalação (`.ghost-recomp-<uuid>`, com o .zip baixado e a cópia extraída) que ficaram
   * para trás quando o Ghost foi fechado ou travou no meio de uma instalação: o `finally` que as apaga não chegou
   * a rodar. Na abertura nenhuma instalação está em andamento (cada uma cria uma pasta nova), então todas são
   * sobra. `.ghost-recomp-pending` (arquivo guardado para "Instalar mesmo assim") não entra.
   */
  private async cleanLeftoverWork() {
    const configured = this.state.settings.installDirectory
    if (!configured || this.current || this.queue.length) return
    // Recomps instalados em outro HD ("Instalar em") deixam a temporária na pasta-raiz daquele HD.
    const roots = [
      ...new Map(
        [
          configured,
          ...Object.values(this.state.installed).map((item) =>
            dirname(item.directory)
          )
        ]
          .filter(Boolean)
          .map((folder) => [resolve(folder).toLowerCase(), folder])
      ).values()
    ]
    for (const root of roots)
      for (const name of await readdir(root).catch((): string[] => [])) {
        if (!/^\.ghost-recomp-[0-9a-f-]{36}$/i.test(name)) continue
        const folder = join(root, name)
        // Segurança extra: uma instalação que acabou de começar mexe na pasta; só some o que está parado há 1 h.
        const changed = (await stat(folder).catch(() => undefined))?.mtimeMs
        if (!changed || Date.now() - changed < 60 * 60 * 1000) continue
        await rm(folder, { recursive: true, force: true })
          .then(() =>
            logInfo(
              `[Recomp] Pasta temporária de instalação que sobrou removida: ${folder}`,
              LogPrefix.Backend
            )
          )
          .catch((error) =>
            logWarning(
              [`[Recomp] Não consegui remover ${folder}:`, error],
              LogPrefix.Backend
            )
          )
      }
  }

  /** Remove instalações apagadas por fora (desinstaladas pela Biblioteca ou pasta removida). */
  private reconcile() {
    if (!this.repaired) {
      this.repaired = true
      this.repairLibrary()
      void this.cleanLeftoverWork()
      void this.adoptAllUserData().then(() => this.syncSaves())
      // Ao fechar um recomp, a pasta de saves dele pode ter acabado de nascer: liga o backup e faz o primeiro.
      backendEvents.on('gameStatusUpdate', ({ runner, appName, status }) => {
        if (runner !== 'sideload') return
        // Jogo aberto: a reavaliação não prepara de novo enquanto ele roda.
        if (status === 'playing' || status === 'launching')
          this.playing.add(appName)
        else if (status === 'done') this.playing.delete(appName)
        if (status !== 'done') return
        const installed = Object.values(this.state.installed).find(
          (item) => item.appName === appName
        )
        if (installed) void this.syncSaves(installed.id, true)
      })
    }
    const library = libraryStore.get('games', [])
    let changed = false
    for (const [id, installed] of Object.entries(this.state.installed)) {
      if (this.moving.has(installed.appName)) continue
      const inLibrary = library.some(
        (game) =>
          game.app_name === installed.appName && game.is_installed !== false
      )
      if (!inLibrary || !existsSync(installed.directory)) {
        delete this.state.installed[id]
        if (this.jobs[id] && ['done', 'error'].includes(this.jobs[id].status))
          delete this.jobs[id]
        if (this.state.settings.manualRoms[id])
          delete this.state.settings.manualRoms[id]
        if (this.state.settings.ignoredRoms?.[id])
          delete this.state.settings.ignoredRoms[id]
        this.matches.delete(id)
        this.romFiles = undefined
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
    // Chaves e firmware do Switch são opcionais: vazio volta à detecção automática; escolhido tem de servir.
    settings.prodKeys = settings.prodKeys?.trim() || undefined
    settings.switchFirmware = settings.switchFirmware?.trim() || undefined
    if (settings.prodKeys) {
      const keys = await userProdKeys(settings.prodKeys)
      if (!keys)
        throw new Error(
          'O prod.keys escolhido não serve: escolha o arquivo prod.keys do seu console (ou a pasta que tem ele).'
        )
      settings.prodKeys = keys
    }
    if (
      settings.switchFirmware &&
      !(await firmwareNcaCount(settings.switchFirmware))
    )
      throw new Error(
        'A pasta de firmware escolhida não tem os arquivos .nca do sistema. Escolha a pasta registered do firmware (ex.: citron\\nand\\system\\Contents\\registered).'
      )
    const romsChanged =
      settings.romsDirectory !== this.state.settings.romsDirectory
    const switchFilesChanged =
      (settings.prodKeys &&
        settings.prodKeys !== this.state.settings.prodKeys) ||
      (settings.switchFirmware &&
        settings.switchFirmware !== this.state.settings.switchFirmware)
    this.state.settings = settings
    this.save()
    if (switchFilesChanged) this.retrySwitchFileFailures()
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
    kind: 'install' | 'roms' | 'keys' | 'firmware' | 'ps4modules',
    current?: string
  ): Promise<string | undefined> {
    const saved =
      kind === 'install'
        ? this.state.settings.installDirectory
        : kind === 'roms'
          ? this.state.settings.romsDirectory
          : kind === 'keys'
            ? this.state.settings.prodKeys
            : kind === 'ps4modules'
              ? this.state.settings.ps4Modules
              : this.state.settings.switchFirmware
    let start = (current || saved || '').trim()
    while (start && !existsSync(start) && dirname(start) !== start)
      start = dirname(start)
    if (start && !existsSync(start)) start = ''
    if (kind === 'keys') {
      const result = await dialog.showOpenDialog({
        title: 'Escolha o prod.keys do seu console',
        defaultPath: start || undefined,
        buttonLabel: 'Usar este prod.keys',
        filters: [
          { name: 'prod.keys', extensions: ['keys'] },
          { name: 'Todos os arquivos', extensions: ['*'] }
        ],
        properties: ['openFile', 'dontAddToRecent']
      })
      return result.canceled ? undefined : result.filePaths[0]
    }
    if (kind === 'firmware') {
      const result = await dialog.showOpenDialog({
        title:
          'Escolha a pasta do firmware do Switch (a pasta registered, com os .nca)',
        defaultPath: start || undefined,
        buttonLabel: 'Usar esta pasta de firmware',
        properties: ['openDirectory', 'dontAddToRecent']
      })
      return result.canceled ? undefined : result.filePaths[0]
    }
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

  /**
   * Chaves ou firmware novos nas Pastas do Recomp: tenta de novo, uma vez, os recomps que pararam por falta deles.
   * Só roda quando o caminho salvo muda; se falhar de novo, fica o aviso (sem loop).
   */
  private retrySwitchFileFailures() {
    const failed = [
      ...Object.values(this.jobs),
      ...Object.values(this.state.failures || {})
    ]
    const seen = new Set<string>()
    for (const job of failed) {
      if (seen.has(job.id) || job.status !== 'error') continue
      seen.add(job.id)
      if (!isSwitchFilesError(job.error)) continue
      const kind =
        job.kind === 'install' || job.kind === 'update' ? job.kind : 'rom'
      if (kind === 'rom' && !this.state.installed[job.id]) continue
      logInfo(
        `[Recomp] Chaves/firmware do Switch escolhidos: tentando de novo ${job.id}.`,
        LogPrefix.Backend
      )
      this.enqueue(job.id, kind)
    }
  }

  /**
   * Chaves e firmware do Switch para as Pastas do Recomp: o que será usado e de onde veio. Recebe os caminhos
   * ainda não salvos do formulário (vazio = detecção automática).
   */
  async switchFilesStatus(draft?: {
    prodKeys?: string
    switchFirmware?: string
    romsDirectory?: string
  }): Promise<RecompSwitchFilesStatus> {
    const roms =
      draft?.romsDirectory?.trim() || this.state.settings.romsDirectory
    const chosenKeys = (draft?.prodKeys ?? this.state.settings.prodKeys)?.trim()
    const chosenFirmware = (
      draft?.switchFirmware ?? this.state.settings.switchFirmware
    )?.trim()
    const status: RecompSwitchFilesStatus = {
      keysSource: 'none',
      firmwareSource: 'none'
    }
    const validKeys = await userProdKeys(chosenKeys)
    if (validKeys) {
      status.keys = validKeys
      status.keysSource = 'chosen'
    } else {
      if (chosenKeys) status.keysInvalid = true
      const detected = await findProdKeys(roms || undefined)
      if (detected) {
        status.keys = detected
        status.keysSource = 'detected'
      }
    }
    const chosenCount = await firmwareNcaCount(chosenFirmware)
    if (chosenFirmware && chosenCount) {
      status.firmware = chosenFirmware
      status.firmwareSource = 'chosen'
      status.firmwareFiles = chosenCount
    } else {
      if (chosenFirmware) status.firmwareInvalid = true
      const detected = await findSwitchFirmware(roms || undefined)
      if (detected) {
        status.firmware = detected
        status.firmwareSource = 'detected'
        status.firmwareFiles = await firmwareNcaCount(detected)
      }
    }
    return status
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
    if (manual && existsSync(manual)) {
      if (extname(manual).slice(1).toLowerCase() === 'nup') {
        const check = await validateNupForRecomp(entry, manual)
        if (!check.ok)
          return {
            path: manual,
            method: 'manual',
            confidence: 1,
            unverified: true,
            warning: check.shortMessage
          }
      }
      const manualExt = extname(manual).slice(1).toLowerCase()
      // ROM escolhida em .zip: confere a ROM de dentro, como na busca automática.
      if (manualExt === 'zip') {
        const info = await stat(manual).catch(() => undefined)
        if (info)
          return applyArchiveCheck(
            entry,
            { path: manual, method: 'manual', confidence: 1 },
            {
              path: manual,
              ext: manualExt,
              size: info.size,
              mtimeMs: info.mtimeMs
            }
          )
      }
      const headerRegion = ['3ds', 'cci', 'cxi'].includes(manualExt)
        ? (await read3dsHeader(manual))?.region
        : undefined
      const regionWarn = romRegionWarning(entry, manual, headerRegion)
      if (regionWarn)
        return {
          path: manual,
          method: 'manual',
          confidence: 1,
          unverified: true,
          warning: regionWarn
        }
      return { path: manual, method: 'manual', confidence: 1 }
    }
    if (this.matches.has(entry.id))
      return this.matches.get(entry.id) || undefined
    const ignoredList = this.state.settings.ignoredRoms?.[entry.id]
    const allFiles = await this.files()
    const files = ignoredList?.length
      ? allFiles.filter((file) => !ignoredList.includes(file.path))
      : allFiles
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
      const accepted = [...acceptedExtensions(entry)]
      const filters = accepted.length
        ? [
            // .zip/.7z também valem: o Ghost extrai a ROM na hora de usar.
            {
              name: `ROM / imagem (${accepted.join(', ')}, zip, 7z)`,
              extensions: [...new Set([...accepted, 'zip', '7z'])]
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
    // Jogo de PC instalado: no Windows o seletor só escolhe arquivo. Escolhendo o executável que o projeto cita
    // (ReSettlered IV: Exe/S4_Main.exe), vai a pasta do jogo, que é o que o recomp pede.
    if (chosen && entry.romAcceptsFolder && entry.romFolderFile) {
      const wanted = entry.romFolderFile.split(/[\\/]+/)
      const parts = resolve(chosen).split(/[\\/]+/)
      const tail = parts.slice(-wanted.length).map((part) => part.toLowerCase())
      if (
        parts.length > wanted.length &&
        tail.join('/') === wanted.join('/').toLowerCase()
      )
        chosen = parts.slice(0, -wanted.length).join(sep)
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
    const apiId = this.catalog.entry(id)?.packageId || id
    const cached = this.feedbackCache.get(apiId)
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
      const score = asObject(this.scores.data[apiId])
      const [reports, interest] = await Promise.all([
        get(`/api/pc.php?a=feedback&id=${encodeURIComponent(apiId)}`).catch(
          (): JsonObject => ({})
        ),
        get(`/api/pc.php?a=interest&id=${encodeURIComponent(apiId)}`).catch(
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
      this.feedbackCache.set(apiId, {
        at: Date.now(),
        data: empty ? null : data
      })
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
    if (!this.catalog.current()) {
      await this.catalog.refresh()
      this.syncCatalogArtwork()
    } else if (this.catalog.needsSchemaUpgrade()) {
      const upgrade = this.catalog.refresh().then(() => {
        this.syncCatalogArtwork()
        this.emit()
      })
      await Promise.race([
        upgrade,
        new Promise<void>((resolve) => setTimeout(resolve, 4000))
      ])
    } else if (this.catalog.isStale())
      void this.catalog.refresh().then(() => {
        this.syncCatalogArtwork()
        this.emit()
      })
    // Catálogo vago sobre a ROM ("Your own copy of X"): lê o README dos projetos em segundo plano.
    this.refreshReadmes()
    const pageSize = Math.min(Math.max(query.pageSize || 60, 1), 200)
    const page = Math.max(query.page || 1, 1)
    const rawQuery = (query.query || '').trim()
    const hasQuery = Boolean(recompSearchText(rawQuery))
    const all = this.catalog.entries().filter((entry) => {
      if (query.origin && entry.origin !== query.origin) return false
      const installed = this.state.installed[entry.id]
      if (query.onlyInstalled && !installed) return false
      if (query.hideInstalled && installed) return false
      if (
        query.onlyUpdates &&
        !(installed && entry.tag && installed.tag !== entry.tag)
      )
        return false
      if (
        query.hideEnded &&
        (entry.archived || entry.projectStatus === 'ended')
      )
        return false
      if (query.onlyEasySetup && !entry.easySetup) return false
      if (query.hideUnsupported && !entry.supported) return false
      return true
    })
    // Busca pelo nome oficial do jogo (catálogo, IGDB, títulos canônicos, romTitles, romanos↔arábicos, &/and)
    // ou pelo projeto recomp (nome, repositório, autor, série, etiquetas).
    const matchScores = new Map<string, number>()
    let entries: RecompEntry[]
    if (hasQuery) {
      entries = []
      for (const entry of all) {
        const score = recompSearchScore(entry, rawQuery)
        if (score > 0) {
          matchScores.set(entry.id, score)
          entries.push(entry)
        }
      }
    } else {
      entries = all
    }
    const directEntry = rawQuery ? this.catalog.entry(rawQuery) : undefined
    if (
      directEntry &&
      all.some((entry) => entry.id === directEntry.id) &&
      !entries.some((entry) => entry.id === directEntry.id)
    ) {
      matchScores.set(directEntry.id, 4)
      entries = [directEntry, ...entries]
    }
    // Achou pelo nome do projeto ou nome oficial? Traz também as outras versões (projetos) do mesmo jogo.
    if (hasQuery && entries.length) {
      const games = new Set(
        entries.flatMap((entry) =>
          recompOfficialGameTitles(entry)
            .map(recompCanonicalTitleKey)
            .filter(Boolean)
        )
      )
      const found = new Set(entries.map((entry) => entry.id))
      const siblings = all.filter(
        (entry) =>
          !found.has(entry.id) &&
          recompOfficialGameTitles(entry).some((title) =>
            games.has(recompCanonicalTitleKey(title))
          )
      )
      for (const sibling of siblings) matchScores.set(sibling.id, 2)
      entries = [...entries, ...siblings]
    }
    const relevanceDelta = (a: RecompEntry, b: RecompEntry) =>
      hasQuery ? (matchScores.get(b.id) || 0) - (matchScores.get(a.id) || 0) : 0
    if (query.skipRomMatch && !query.onlyWithRom) {
      entries = [...entries].sort(
        (a, b) =>
          relevanceDelta(a, b) ||
          Number(Boolean(this.state.installed[b.id])) -
            Number(Boolean(this.state.installed[a.id])) ||
          Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
          Number(b.supported) - Number(a.supported) ||
          (b.downloads || 0) - (a.downloads || 0)
      )
      const slice = entries.slice((page - 1) * pageSize, page * pageSize)
      const items: RecompListItem[] = slice.map((entry) => {
        const installed = this.state.installed[entry.id]
        return {
          ...entry,
          rom: this.matches.get(entry.id) || undefined,
          installed,
          updateAvailable: Boolean(
            installed && entry.tag && installed.tag !== entry.tag
          )
        }
      })
      return { items, total: entries.length, page, pageSize }
    }
    const yieldTick = () =>
      new Promise<void>((resolve) => setImmediate(resolve))
    if (query.onlyWithRom) {
      const withRom: RecompEntry[] = []
      for (let i = 0; i < entries.length; i++) {
        if (i > 0 && i % 8 === 0) await yieldTick()
        const entry = entries[i]
        if (await this.romFor(entry)) withRom.push(entry)
      }
      entries = withRom
    }
    // Pré-ordena antes de sondar ROMs para testar apenas os candidatos mais relevantes sem travar a janela.
    entries = [...entries].sort(
      (a, b) =>
        relevanceDelta(a, b) ||
        Number(Boolean(this.state.installed[b.id])) -
          Number(Boolean(this.state.installed[a.id])) ||
        Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
        Number(b.supported) - Number(a.supported) ||
        (b.downloads || 0) - (a.downloads || 0)
    )
    // Instalados, recomendados e com ROM encontrada primeiro; depois os mais baixados.
    const files = await this.files()
    const hasRom = new Map<string, boolean>()
    if (files.length && !query.onlyWithRom) {
      const probeLimit = Math.min(
        entries.length,
        Math.max(page * pageSize * 2, 48),
        80
      )
      for (let i = 0; i < probeLimit; i++) {
        if (i > 0 && i % 8 === 0) await yieldTick()
        const entry = entries[i]
        hasRom.set(entry.id, Boolean(await this.romFor(entry)))
      }
    }
    entries = [...entries].sort(
      (a, b) =>
        relevanceDelta(a, b) ||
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
    for (let i = 0; i < slice.length; i++) {
      if (i > 0 && i % 8 === 0) await yieldTick()
      const entry = slice[i]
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

  /**
   * Catálogo vago sobre a ROM ("Your own copy of X"): lê o README dos projetos em segundo plano (com o motor
   * Obscura como plano B) e, com os dados novos (região, ID e hash da ROM certa), procura as ROMs de novo.
   */
  private refreshReadmes() {
    this.catalog.enrichFromReadmes(
      () => this.emit(),
      (found) => {
        if (!found) return
        this.rescanRoms()
        this.emit()
      }
    )
  }

  async refreshCatalog(): Promise<RecompState> {
    await this.catalog.refresh(true)
    this.refreshReadmes()
    this.syncCatalogArtwork()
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
      this.refreshReadmes()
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

  /**
   * Launcher próprio do projeto, quando o recomp traz um (YATMBLauncher.exe, NewSnapLauncher.exe,
   * "Project Horizons Launcher.exe", "Savage Wind Configuration.exe", TotK-Setup.exe...): .exe na pasta do recomp
   * com launcher/configuration/setup no nome. Desinstaladores, redistribuíveis e pastas temporárias ficam de fora.
   */
  async launcherOf(id: string): Promise<string | undefined> {
    const installed = this.state.installed[id]
    if (!installed || !existsSync(installed.directory)) return undefined
    const found: Array<{ path: string; rank: number; depth: number }> = []
    const rankOf = (name: string) =>
      /launcher/i.test(name)
        ? 0
        : /config(?:uration|urator)?\b/i.test(name)
          ? 1
          : /setup/i.test(name)
            ? 2
            : -1
    const walk = async (folder: string, depth: number) => {
      for (const item of await readdir(folder, { withFileTypes: true }).catch(
        () => []
      )) {
        const path = join(folder, item.name)
        if (item.isDirectory()) {
          if (
            depth < 3 &&
            !item.name.startsWith('.') &&
            !/^(recompdata|stage|work|generated|exefs|romfs.*|_?ghost-.*|redist|vcredist.*|directx)$/i.test(
              item.name
            )
          )
            await walk(path, depth + 1)
          continue
        }
        if (!/\.exe$/i.test(item.name)) continue
        if (/unins|redist|vc_?redist|dxsetup|crash/i.test(item.name)) continue
        const rank = rankOf(item.name)
        if (rank >= 0) found.push({ path, rank, depth })
      }
    }
    await walk(installed.directory, 0)
    found.sort((a, b) => a.rank - b.rank || a.depth - b.depth)
    return found[0]?.path
  }

  /** Abre o launcher do projeto com o mesmo ambiente do jogo (AppData do recomp na pasta dele). */
  async openLauncher(id: string): Promise<{ ok: boolean; error?: string }> {
    const launcher = await this.launcherOf(id)
    const installed = this.state.installed[id]
    if (!launcher || !installed)
      return { ok: false, error: 'Este recomp não traz launcher próprio.' }
    const env = this.baseEnv(installed.directory)
    for (const folder of [
      env.XDG_CACHE_HOME,
      env.LOCALAPPDATA,
      env.APPDATA,
      env.TEMP
    ])
      await mkdir(folder, { recursive: true })
    try {
      const child = spawnProgram(launcher, [], {
        cwd: dirname(launcher),
        env: { ...process.env, ...env },
        detached: true,
        stdio: 'ignore'
      })
      child.on('error', (error) =>
        logWarning(
          [`[Recomp] ${id}: o launcher não abriu:`, error],
          LogPrefix.Backend
        )
      )
      child.unref()
      return { ok: true }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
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
      id: entry?.id || id,
      gameTitle: entry?.game,
      recompName: entry?.name,
      origin: entry?.origin,
      originName: entry?.originName,
      host: entry?.host,
      hostName: entry?.hostName,
      repoUrl:
        entry?.repoUrl ||
        (entry?.repo ? `https://github.com/${entry.repo}` : undefined),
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
    this.refreshReadmes()
    if (upstream.latest && !upstream.installed && this.catalog.current()) {
      upstream.installed = upstream.latest
      upstream.installedAt = new Date().toISOString()
      this.save()
    }
    this.emit()
    return auto ? this.queueGameUpdates() : 0
  }

  /** HD escolhido em "Instalar em" para a primeira instalação de cada recomp (vale até instalar). */
  private installTargets = new Map<string, string>()

  /** Pasta-raiz onde o recomp vai ficar se for instalado agora (pasta escolhida → `<HD>\Alazter Games\Recomps`). */
  installRootFor(chosen?: string): string {
    return recompInstallRoot(chosen, this.state.settings.installDirectory)
  }

  /** Pasta-mãe para mover um recomp: `<HD>\Alazter Games\Recomps` (reaproveita Recomps existente). */
  moveRootFor(chosen?: string): string {
    return recompMoveRoot(chosen, this.state.settings.installDirectory)
  }

  private rememberTarget(id: string, chosen?: string) {
    if (this.state.installed[id]) return
    if (chosen?.trim()) this.installTargets.set(id, chosen.trim())
  }

  install(id: string, chosenFolder?: string): RecompState {
    if (!this.isConfigured())
      throw new Error('Configure as pastas do Recomp antes de instalar.')
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported)
      throw new Error(
        entry.unsupportedReason || 'Este recomp ainda não é suportado.'
      )
    this.assertManualInputs(entry)
    this.rememberTarget(id, chosenFolder)
    this.enqueue(id, this.state.installed[id] ? 'update' : 'install')
    return this.getState()
  }

  /**
   * Reinstalar um recomp já instalado (ex.: arquivos corrompidos): baixa a versão do catálogo de novo e, só depois
   * do download e da extração darem certo, apaga os arquivos do jogo na pasta e copia os novos. Ficam: recompdata
   * (saves e AppData do recomp), pastas de save, backups de saves e saves-migrados. Antes de limpar, os saves são
   * copiados para .ghost-save-backups. A ROM original nunca é tocada; o jogo é preparado de novo com ela.
   */
  reinstall(id: string): RecompState {
    if (!this.state.installed[id])
      throw new Error('Este recomp não está instalado.')
    if (!this.isConfigured())
      throw new Error('Configure as pastas do Recomp antes de reinstalar.')
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported)
      throw new Error(
        entry.unsupportedReason || 'Este recomp ainda não é suportado.'
      )
    const active = this.jobs[id]
    if (active && !['done', 'error'].includes(active.status))
      throw new Error('Este recomp já está instalando. Espere terminar.')
    this.assertManualInputs(entry)
    this.reinstalls.add(id)
    this.enqueue(id, 'update')
    return this.getState()
  }

  /**
   * Reinstalação: apaga da pasta do recomp tudo o que veio do pacote, mantendo recompdata, pastas de save, backups
   * e saves-migrados. Os caches de preparo dentro de recompdata também saem, para o jogo ser preparado do zero.
   */
  private async cleanForReinstall(installed: RecompInstalled) {
    const directory = installed.directory
    const keep = new Set<string>()
    const savePath = await this.savePathFor(installed).catch(() => undefined)
    if (savePath) {
      const rel = relative(resolve(directory), resolve(savePath))
      if (rel && !rel.startsWith('..') && !isAbsolute(rel))
        keep.add(rel.split(/[\\/]/)[0].toLowerCase())
    }
    for (const item of await readdir(directory, { withFileTypes: true })) {
      const name = item.name.toLowerCase()
      if (
        keep.has(name) ||
        (item.isDirectory() &&
          /^(recompdata|saves?|savedata|user|\.ghost-save-backups|saves-migrados)$/i.test(
            item.name
          ))
      )
        continue
      await rm(join(directory, item.name), { recursive: true, force: true })
    }
    for (const stale of [
      'cache',
      'switch-game',
      'rom',
      'rom-fixed',
      'ascii-inputs',
      'wua'
    ])
      await rm(join(directory, 'recompdata', stale), {
        recursive: true,
        force: true
      }).catch(() => undefined)
    for (const extraStage of asciiStageDirs(directory, installed.id))
      await rm(extraStage, { recursive: true, force: true }).catch(
        () => undefined
      )
  }

  /**
   * Migrar para outro projeto do mesmo jogo e do mesmo console (ex.: de um recomp de BotW de Switch para o outro):
   * instala `toId` normalmente e, só depois de instalado, guarda uma cópia dos saves do antigo na pasta do novo e
   * remove o antigo (pasta e card). Projeto de outro console não migra: vira um card separado.
   */
  migrate(toId: string, fromId: string): RecompState {
    const toEntry = this.catalog.entry(toId)
    const fromEntry = this.catalog.entry(fromId)
    if (!toEntry) throw new Error('Recomp não encontrado no catálogo.')
    if (toId === fromId || !this.state.installed[fromId])
      throw new Error('O projeto de origem não está instalado.')
    if (this.state.installed[toId])
      throw new Error(`${toEntry.name} já está instalado.`)
    if (fromEntry && fromEntry.origin !== toEntry.origin)
      throw new Error(
        'Só dá para migrar entre projetos do mesmo console; o de outro console é instalado como um card separado.'
      )
    this.state.migrations = { ...this.state.migrations, [toId]: fromId }
    this.save()
    try {
      return this.install(toId)
    } catch (error) {
      this.dropMigration(toId)
      throw error
    }
  }

  private dropMigration(toId: string) {
    if (!this.state.migrations?.[toId]) return
    delete this.state.migrations[toId]
    this.save()
  }

  /** Fim da migração: o projeto novo já instalou; guarda os saves do antigo e remove o antigo. */
  private async finishMigration(toId: string, job: RecompJob) {
    const fromId = this.state.migrations?.[toId]
    if (!fromId) return
    this.dropMigration(toId)
    const from = this.state.installed[fromId]
    const to = this.state.installed[toId]
    if (!from || !to) return
    const fromName = this.catalog.entry(fromId)?.name || fromId
    try {
      let copied: string | undefined
      const saves = await this.savePathFor(from).catch(() => undefined)
      if (saves && existsSync(saves)) {
        copied = join(
          to.directory,
          'saves-migrados',
          gameDirectoryName(fromName)
        )
        await mkdir(dirname(copied), { recursive: true })
        await cp(saves, copied, {
          recursive: true,
          force: false,
          errorOnExist: false
        })
      }
      await this.removeInstallation(fromId)
      logInfo(
        `[Recomp] Migrado de ${fromId} para ${toId}${copied ? ` (saves do antigo copiados para ${copied})` : ''}.`,
        LogPrefix.Backend
      )
      this.setJob(job, {
        message: `Migrado de ${fromName}: o projeto antigo foi removido.${copied ? ` Cópia dos saves dele em ${copied} (formatos de projetos diferentes podem não ser compatíveis).` : ''}`
      })
    } catch (error) {
      logWarning(
        [
          `[Recomp] Migração de ${fromId} para ${toId}: o antigo ficou instalado:`,
          error
        ],
        LogPrefix.Backend
      )
      this.setJob(job, {
        message: `Instalado. Não deu para remover ${fromName}; ele continua instalado e você pode desinstalá-lo depois.`
      })
    }
    this.emit()
  }

  /** Arquivos extras escolhidos pelo usuário para o recomp (só os que ainda existem no disco). */
  manualInputValues(id: string): Record<string, string> {
    const saved = this.state.settings.manualInputs?.[id] || {}
    const values = Object.fromEntries(
      Object.entries(saved).filter(([, path]) => !!path && existsSync(path))
    )
    // Módulos do sistema do PS4 que o usuário não escolheu: a pasta das Pastas do Recomp ou a do shadPS4.
    const entry = this.catalog.entry(id)
    for (const input of entry?.manualInputs || []) {
      // Pasta escolhida que não tem módulo nenhum (ex.: a pasta de ROMs do PS4) não serve: procura outra.
      if (
        values[input.id] &&
        wantsPs4Modules(input.label) &&
        !(() => {
          try {
            return readdirSync(values[input.id], { withFileTypes: true }).some(
              (item) => item.isFile() && /\.s?prx$/i.test(item.name)
            )
          } catch {
            return false
          }
        })()
      )
        delete values[input.id]
      if (
        values[input.id] ||
        !input.acceptsFolder ||
        !wantsPs4Modules(input.label)
      )
        continue
      const found = findPs4Modules(
        this.state.settings.ps4Modules,
        this.state.settings.romsDirectory
      )
      if (found) values[input.id] = found
    }
    return values
  }

  /** Arquivos extras obrigatórios que o usuário ainda não escolheu. */
  missingManualInputs(entry: RecompEntry) {
    const values = this.manualInputValues(entry.id)
    // Pasta do jogo de PS4 dentro de um .zip/.7z: o pacote costuma trazer os módulos do sistema junto, e o Ghost
    // os acha na preparação (withRomCompanions). Não trava a instalação por isso.
    const rom =
      this.state.installed[entry.id]?.rom ||
      this.matches.get(entry.id)?.path ||
      ''
    const packaged =
      !!romFolderCheckFile(entry) &&
      isArchiveRom({ ext: extname(rom).slice(1).toLowerCase() })
    return (entry.manualInputs || []).filter(
      (input) =>
        !input.optional &&
        !values[input.id] &&
        !(packaged && wantsPs4Modules(input.label))
    )
  }

  private assertManualInputs(entry: RecompEntry) {
    const missing = this.missingManualInputs(entry)
    if (missing.length)
      throw new Error(
        `Escolha antes de instalar o que o recomp pede além da ROM: ${missing.map((input) => input.label).join('; ')}`
      )
  }

  /**
   * Escolhe (ou limpa, com path null) um arquivo extra do recomp: pasta de módulos do PS4, disco 2, atualização
   * extraída... Sem path, abre o seletor de arquivo ou de pasta conforme o que o recomp aceita.
   */
  async setManualInput(
    id: string,
    inputId: string,
    options: { path?: string | null; pick?: 'file' | 'folder' } = {}
  ): Promise<RecompState> {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    const input = entry.manualInputs?.find((item) => item.id === inputId)
    if (!input) throw new Error('Este recomp não pede esse arquivo.')
    const all = { ...(this.state.settings.manualInputs || {}) }
    const current = { ...(all[id] || {}) }
    let chosen = options.path
    if (chosen === undefined) {
      const previous = current[inputId]
      const start =
        (previous && existsSync(dirname(previous)) ? dirname(previous) : '') ||
        this.state.settings.romsDirectory ||
        undefined
      // No Windows/Linux, openFile + openDirectory vira seletor só de pasta: arquivo tem prioridade quando aceita os dois.
      const folder =
        options.pick === 'folder'
          ? input.acceptsFolder
          : options.pick === 'file'
            ? !input.acceptsFile
            : input.acceptsFolder && !input.acceptsFile
      const result = await dialog.showOpenDialog({
        title: `${entry.game || entry.name}: ${input.label}`,
        defaultPath: start,
        buttonLabel: folder ? 'Usar esta pasta' : 'Usar este arquivo',
        properties:
          !options.pick &&
          input.acceptsFolder &&
          input.acceptsFile &&
          process.platform === 'darwin'
            ? ['openFile', 'openDirectory', 'dontAddToRecent']
            : folder
              ? ['openDirectory', 'dontAddToRecent']
              : ['openFile', 'dontAddToRecent'],
        filters:
          !folder && input.extensions.length
            ? [
                {
                  name: input.extensions.map((ext) => `.${ext}`).join(', '),
                  extensions: input.extensions
                },
                { name: 'Todos os arquivos', extensions: ['*'] }
              ]
            : undefined
      })
      if (result.canceled || !result.filePaths[0]) return this.getState()
      chosen = result.filePaths[0]
    }
    if (chosen) current[inputId] = resolve(chosen)
    else delete current[inputId]
    if (Object.keys(current).length) all[id] = current
    else delete all[id]
    this.state.settings.manualInputs = all
    this.save()
    this.emit()
    return this.getState()
  }

  /**
   * Adiciona o recomp à fila manual em Downloads ("Baixando agora") sem iniciar o download,
   * permitindo que o usuário consiga a ROM compatível antes de confirmar o início da instalação.
   */
  queueManual(id: string, chosenFolder?: string): RecompState {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    // Sem versão para Windows ainda: pode esperar na fila; o Instalar só libera quando o catálogo trouxer o build.
    if (!entry.supported && !entry.noWindowsBuild)
      throw new Error(
        entry.unsupportedReason || 'Este recomp ainda não é suportado.'
      )
    const active = this.jobs[id]
    if (active && !['done', 'error'].includes(active.status))
      return this.getState()
    this.rememberTarget(id, chosenFolder)
    const item: RecompManualItem = {
      id: entry.id,
      title: entry.game || entry.name,
      recompName: entry.name,
      cover: entry.cover || entry.hero,
      version: entry.version,
      origin: entry.origin,
      originName: entry.originName,
      addedAt:
        this.state.manualQueue?.[entry.id]?.addedAt || new Date().toISOString(),
      romLabel: entry.romLabel,
      needs: entry.needs,
      romDumps: entry.romDumps,
      romIds: entry.romIds,
      romNupBuildIds: entry.romNupBuildIds,
      romExtensions: entry.romExtensions,
      romAcceptsFolder: entry.romAcceptsFolder,
      romFacts: entry.romFacts,
      romCheckFile: entry.romCheckFile,
      romVersions: entry.romVersions
    }
    this.state.manualQueue = {
      ...(this.state.manualQueue || {}),
      [entry.id]: item
    }
    this.save()
    this.emit()
    return this.getState()
  }

  /** Remove um recomp da fila manual sem apagar arquivos ou ROMs. */
  removeManual(id: string): RecompState {
    if (this.state.manualQueue?.[id]) {
      const next = { ...this.state.manualQueue }
      delete next[id]
      this.state.manualQueue = next
      this.save()
      this.emit()
    }
    return this.getState()
  }

  /** Confirma que os arquivos necessários estão prontos e inicia a instalação normalmente. */
  startManual(id: string): RecompState {
    if (!this.isConfigured())
      throw new Error(
        'Configure as pastas do Recomp em Buscar Jogos → Recomp antes de iniciar a instalação.'
      )
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported)
      throw new Error(
        entry.unsupportedReason || 'Este recomp ainda não é suportado.'
      )
    this.assertManualInputs(entry)
    if (this.state.manualQueue?.[id]) {
      const next = { ...this.state.manualQueue }
      delete next[id]
      this.state.manualQueue = next
      this.save()
    }
    this.rescanRoms()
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
      ...(job.hashCheck
        ? [
            `Arquivo: ${job.hashCheck.assetName} · SHA-256 ${job.hashCheck.sha256} (igual ao GitHub) · catálogo ${job.hashCheck.catalogSha256 || '?'}`
          ]
        : []),
      ...(this.state.hashApprovals?.[id]
        ? [
            `Instalar mesmo assim: confirmado pelo usuário em ${this.state.hashApprovals[id].approvedAt} para ${this.state.hashApprovals[id].assetName} (SHA-256 ${this.state.hashApprovals[id].sha256})`
          ]
        : []),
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
    // Arquivo guardado esperando "Instalar mesmo assim": dispensou, apaga.
    const pending = (this.jobs[id] || this.state.failures?.[id])?.hashCheck
      ?.file
    if (pending)
      void rm(dirname(pending), { recursive: true, force: true }).catch(
        () => undefined
      )
    if (this.jobs[id] && ['done', 'error'].includes(this.jobs[id].status))
      delete this.jobs[id]
    if (this.state.failures?.[id] || this.state.manualQueue?.[id]) {
      if (this.state.failures?.[id]) delete this.state.failures[id]
      if (this.state.manualQueue?.[id]) delete this.state.manualQueue[id]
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
    if (this.state.failures?.[id] || this.state.manualQueue?.[id]) {
      if (this.state.failures?.[id]) delete this.state.failures[id]
      if (this.state.manualQueue?.[id]) delete this.state.manualQueue[id]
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
      const installed = this.state.installed[id]
      jobs[id] = {
        ...job,
        position: index >= 0 ? index + 1 : undefined,
        // Recomp que se monta no próprio launcher (YATMB): instalado não é jogável até o "Setup / Build" dele.
        needsSetup:
          job.status === 'done' &&
          installed &&
          steelTempleNeedsBuild(installed.executable)
            ? 'Falta montar o jogo: clique em Jogar e use "Setup / Build" no launcher do recomp.'
            : undefined
      }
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
          const auto = this.state.installed[next.id]?.autoContent
          if (auto?.status === 'queued') auto.status = 'done'
          const autoUpdate = this.state.installed[next.id]?.autoUpdate
          if (autoUpdate?.status === 'queued') autoUpdate.status = 'done'
          void this.checkContent(next.id)
          this.setJob(job, {
            status: 'done',
            message: job.message || (job.update ? 'Atualizado.' : 'Instalado.'),
            finishedAt: new Date().toISOString()
          })
          if (next.kind === 'install') await this.finishMigration(next.id, job)
        } catch (error) {
          const aborted = controller.signal.aborted
          const text = aborted
            ? 'Cancelado.'
            : error instanceof Error
              ? error.message
              : String(error)
          const code = recompErrorCode()
          // Migração: o novo não instalou, então o antigo fica como estava.
          this.dropMigration(next.id)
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
          // Preparação automática por conteúdo novo que falhou: fica só o aviso, sem tentar de novo (sem loop).
          const auto = this.state.installed[next.id]?.autoContent
          if (auto?.status === 'queued') auto.status = 'failed'
          const autoUpdate = this.state.installed[next.id]?.autoUpdate
          if (autoUpdate?.status === 'queued') autoUpdate.status = 'failed'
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
    const now = new Date().toISOString()
    // Etapa nova: o progresso, a velocidade e o tempo restante da etapa anterior não valem mais.
    if (patch.status && patch.status !== job.status) {
      Object.assign(job, {
        step: undefined,
        rate: undefined,
        eta: undefined,
        current: undefined,
        stepStartedAt: now,
        ...('bytes' in patch || 'total' in patch ? {} : { bytes: 0, total: 0 })
      })
    }
    Object.assign(job, patch, { aliveAt: now })
    this.logJob(job, before)
    this.emit()
  }

  /**
   * Acompanha uma etapa longa em bytes (extração, conferência): calcula a velocidade dos últimos segundos e o tempo
   * restante, e manda um sinal de vida a cada 2 s mesmo quando o arquivo da vez é gigante e o número não muda,
   * para o card nunca parecer travado. `stop()` encerra o acompanhamento e limpa a etapa.
   */
  private trackStep(
    job: RecompJob | undefined,
    start: Pick<RecompJob, 'status'> & { step?: string; message?: string }
  ) {
    if (!job)
      return {
        update: (() => undefined) as ExtractProgress,
        message: (_message: string) => undefined,
        stop: () => undefined
      }
    this.setJob(job, {
      ...start,
      bytes: 0,
      total: 0,
      rate: undefined,
      eta: undefined,
      current: undefined,
      stepStartedAt: new Date().toISOString()
    })
    const samples: Array<{ at: number; done: number }> = []
    let latest = { done: 0, total: 0, file: undefined as string | undefined }
    let lastEmit = 0
    let stopped = false
    const push = () => {
      if (stopped) return
      const at = Date.now()
      lastEmit = at
      samples.push({ at, done: latest.done })
      while (samples.length > 2 && at - samples[0].at > 15000) samples.shift()
      const first = samples[0]
      const seconds = (at - first.at) / 1000
      const rate =
        seconds >= 2 && latest.done >= first.done
          ? (latest.done - first.done) / seconds
          : undefined
      const left = latest.total - latest.done
      this.setJob(job, {
        bytes: latest.done,
        total: latest.total,
        current: latest.file,
        rate: rate && rate > 0 ? Math.round(rate) : rate === 0 ? 0 : undefined,
        eta: rate && rate > 0 && left > 0 ? Math.round(left / rate) : undefined
      })
    }
    const heartbeat = setInterval(push, 2000)
    heartbeat.unref?.()
    return {
      update: ((done, total, file) => {
        latest = { done, total, file: file || latest.file }
        if (Date.now() - lastEmit > 700) push()
      }) as ExtractProgress,
      message: (message: string) => {
        if (!stopped) this.setJob(job, { message })
      },
      stop: () => {
        if (stopped) return
        stopped = true
        clearInterval(heartbeat)
        // O que vem depois na mesma etapa (ex.: o preparo depois de extrair a ROM) começa do zero.
        Object.assign(job, {
          step: undefined,
          rate: undefined,
          eta: undefined,
          current: undefined,
          bytes: 0,
          total: 0,
          stepStartedAt: new Date().toISOString()
        })
        this.emit()
      }
    }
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

  /**
   * SHA-256 que o GitHub publica para o arquivo desta versão (digest do asset), para quando o do catálogo não bate.
   * Só GitHub; qualquer falha devolve undefined (e o arquivo continua bloqueado).
   */
  private async githubDigest(
    entry: RecompEntry,
    assetName: string,
    signal: AbortSignal
  ): Promise<string | undefined> {
    if ((entry.host || 'github') !== 'github' || !entry.repo || !entry.tag)
      return undefined
    const response = await fetch(
      `https://api.github.com/repos/${entry.repo}/releases/tags/${encodeURIComponent(entry.tag)}`,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/vnd.github+json'
        },
        signal
      }
    ).catch(() => undefined)
    if (!response?.ok) return undefined
    const release = (await response.json().catch(() => undefined)) as
      | { assets?: Array<{ name: string; digest?: string | null }> }
      | undefined
    const asset = release?.assets?.find((item) => item.name === assetName)
    return githubSha256(asset?.digest)
  }

  /**
   * "Instalar mesmo assim": o arquivo não bateu com o catálogo, mas bateu com o GitHub. Só aqui, com o clique do
   * usuário, o Ghost aceita aquele arquivo exato (nome + SHA-256) e instala, registrando a confirmação no log.
   */
  installAnyway(id: string): RecompState {
    const failure = this.jobs[id]?.hashCheck
      ? this.jobs[id]
      : this.state.failures?.[id]
    const check = failure?.hashCheck
    if (!check)
      throw new Error(
        'Não há arquivo aguardando confirmação para este recomp. Tente instalar de novo.'
      )
    const approvedAt = new Date().toISOString()
    this.state.hashApprovals = {
      ...this.state.hashApprovals,
      [id]: {
        assetName: check.assetName,
        sha256: check.sha256,
        catalogSha256: check.catalogSha256,
        file: check.file,
        approvedAt
      }
    }
    this.save()
    logWarning(
      `[Recomp] ${id}: o usuário mandou instalar mesmo assim ${check.assetName} (SHA-256 ${check.sha256}; catálogo ${check.catalogSha256 || '?'}).`,
      LogPrefix.Backend
    )
    if (this.jobs[id] && ['done', 'error'].includes(this.jobs[id].status))
      delete this.jobs[id]
    this.enqueue(id, failure?.kind === 'update' ? 'update' : 'install')
    const job = this.jobs[id]
    if (job)
      job.log?.push({
        at: approvedAt,
        status: job.status,
        message: `Você confirmou "Instalar mesmo assim": arquivo ${check.assetName} igual ao do GitHub do projeto, diferente do catálogo do RecompLauncher.`
      })
    return this.getState()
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
            wanted && wanted.replace(/\.(zip|7z|exe|msi|rar)$/i, '') === name
          ) ||
          pattern.test(item.name) ||
          ['.zip', '.7z', '.exe', '.msi'].some((ext) =>
            pattern.test(item.name + ext)
          )
        )
      })
      if (!link)
        throw new Error('A release do recomp não tem o arquivo para Windows.')
      // Se a release trocou o arquivo, o SHA-256 do catálogo não vale para ele.
      const listed =
        Boolean(wanted) &&
        [wanted, wanted!.replace(/\.(zip|7z|exe|msi|rar)$/i, '')].includes(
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
    const digest = githubSha256(asset.digest)
    return {
      url: asset.browser_download_url,
      name: asset.name,
      size: asset.size,
      sha256: asset.name === entry.assetName ? entry.sha256 : digest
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

  private async sha256(
    file: string,
    onProgress?: ExtractProgress
  ): Promise<string> {
    const hash = createHash('sha256')
    const total = onProgress ? (await stat(file)).size : 0
    let done = 0
    for await (const chunk of createReadStream(file)) {
      hash.update(chunk as Buffer)
      done += (chunk as Buffer).length
      onProgress?.(done, total)
    }
    return hash.digest('hex')
  }

  private async runInstall(id: string, job: RecompJob, signal: AbortSignal) {
    const entry = this.catalog.entry(id)
    if (!entry) throw new Error('Recomp não encontrado no catálogo.')
    if (!entry.supported)
      throw new Error(entry.unsupportedReason || 'Recomp não suportado.')
    // Sincroniza instalações apagadas pela Biblioteca/disco antes de decidir se é atualização ou primeira instalação.
    this.reconcile()
    const settings = this.state.settings
    const previous = this.state.installed[id]
    // Pedido de "Reinstalar": vale só para esta instalação (sai da lista mesmo se falhar).
    const reinstall = this.reinstalls.delete(id) && Boolean(previous)
    // Nova instalação (ou reinstalação após deletar o jogo): força varredura limpa da pasta de ROMs.
    if (!previous) {
      this.matches.delete(id)
      this.romFiles = undefined
    }
    // ROM em .zip que não é a do recomp: não baixa nem instala; o aviso diz o que tem no .zip e qual é a compatível.
    const romCheck = await this.romFor(entry).catch(() => undefined)
    if (romCheck?.incompatible)
      throw new Error(incompatibleRomMessage(entry, romCheck))
    const dirLabel = entry.packageId
      ? `${entry.game} (${entry.packageName || entry.name})`
      : entry.name
    // Primeira instalação: usa o HD escolhido em "Instalar em" (<HD>\Alazter Games\Recomps); sem escolha, a pasta configurada.
    const baseRoot = previous
      ? settings.installDirectory
      : this.installRootFor(this.installTargets.get(id))
    const directory =
      previous?.directory || join(baseRoot, gameDirectoryName(dirLabel))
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
      // Pasta residual do mesmo recomp após remoção da Biblioteca sem deletar arquivos: limpa caches antigos
      // de preparo/extração para reinstalar como primeira vez (mantendo eventuais saves).
      for (const stale of [
        join(directory, 'recompdata', 'cache'),
        join(directory, 'recompdata', 'switch-game'),
        join(directory, 'recompdata', 'rom'),
        join(directory, 'recompdata', 'rom-fixed'),
        join(directory, 'recompdata', 'ascii-inputs'),
        join(directory, 'recompdata', 'wua')
      ]) {
        await rm(stale, { recursive: true, force: true }).catch(() => undefined)
      }
    }

    // Temporária no mesmo HD da instalação (cópia final mais rápida e sem encher o outro disco).
    const workRoot = previous ? dirname(directory) : baseRoot
    const work = join(workRoot, `.ghost-recomp-${randomUUID()}`)
    await mkdir(work, { recursive: true })
    try {
      this.setJob(job, {
        status: 'downloading',
        message: 'Procurando o arquivo da versão…'
      })
      const asset = await this.resolveAsset(entry, signal)
      const approval = this.state.hashApprovals?.[id]
      // Arquivo que o usuário confirmou ("Instalar mesmo assim") e que ficou guardado: não baixa de novo.
      const keptFile =
        approval?.assetName === asset.name &&
        approval.file &&
        existsSync(approval.file)
          ? approval.file
          : undefined
      const archive = keptFile || join(work, basename(asset.name))
      if (!keptFile) await this.download(asset.url, archive, job, signal)
      if (asset.sha256) {
        const checking = this.trackStep(job, {
          status: 'verifying',
          message: 'Conferindo o arquivo (SHA-256)…'
        })
        const actual = await this.sha256(archive, checking.update).finally(
          checking.stop
        )
        const verdict =
          actual === asset.sha256
            ? 'ok'
            : hashVerdict({
                actual,
                catalog: asset.sha256,
                github: await this.githubDigest(entry, asset.name, signal),
                assetName: asset.name,
                approved: approval
              })
        if (verdict === 'github-only') {
          // Guarda o arquivo para o "Instalar mesmo assim" não baixar de novo; só instala com o clique do usuário.
          const pendingDir = join(workRoot, '.ghost-recomp-pending', id)
          await rm(pendingDir, { recursive: true, force: true }).catch(
            () => undefined
          )
          await mkdir(pendingDir, { recursive: true })
          const file = join(pendingDir, basename(asset.name))
          await rename(archive, file)
          this.setJob(job, {
            hashCheck: {
              assetName: asset.name,
              sha256: actual,
              catalogSha256: asset.sha256,
              file
            }
          })
          logWarning(
            `[Recomp] ${id}: ${asset.name} não confere com o SHA-256 do catálogo (${asset.sha256}), mas confere com o GitHub (${actual}). Aguardando a confirmação do usuário.`,
            LogPrefix.Backend
          )
          throw new Error(HASH_GITHUB_ONLY)
        }
        if (verdict === 'mismatch') throw new Error(HASH_MISMATCH)
        if (verdict === 'approved') {
          logWarning(
            `[Recomp] ${id}: instalando ${asset.name} (SHA-256 ${actual}, diferente do catálogo ${asset.sha256}) porque o usuário confirmou em ${approval?.approvedAt}. Confere com o GitHub do projeto.`,
            LogPrefix.Backend
          )
          this.setJob(job, {
            message:
              'Arquivo diferente do catálogo, mas igual ao do GitHub do projeto: instalando porque você confirmou (Instalar mesmo assim).'
          })
        }
      }
      signal.throwIfAborted()

      const extracting = this.trackStep(job, {
        status: 'extracting',
        step: 'Extraindo',
        message: `Extraindo ${basename(asset.name)}…`
      })
      const stage = join(work, 'stage')
      try {
        await mkdir(stage)
        if (/\.(exe|msi)$/i.test(asset.name))
          await rename(archive, join(stage, asset.name))
        else {
          await extractGame(
            archive,
            stage,
            undefined,
            'windows',
            extracting.update
          )
          // .tar.gz: o 7-Zip tira só a camada gz; extrai o .tar que sobrou.
          const inner = await readdir(stage)
          if (inner.length === 1 && /\.tar$/i.test(inner[0])) {
            const tar = join(work, inner[0])
            await rename(join(stage, inner[0]), tar)
            extracting.message(`Extraindo ${inner[0]}…`)
            await extractGame(
              tar,
              stage,
              undefined,
              'windows',
              extracting.update
            )
          }
        }
      } finally {
        extracting.stop()
      }
      signal.throwIfAborted()

      // Reinstalar: o pacote novo já baixou e extraiu; copia os saves e limpa os arquivos antigos do jogo.
      if (reinstall && previous && existsSync(directory)) {
        this.setJob(job, {
          message: 'Reinstalando: copiando os saves (backup)…'
        })
        await this.backupSaves(previous).catch((error) => {
          throw new Error(
            `Não consegui fazer o backup dos saves antes de reinstalar, então nada foi mexido: ${error instanceof Error ? error.message : String(error)}`
          )
        })
        this.setJob(job, {
          message: 'Reinstalando: removendo os arquivos antigos do jogo…'
        })
        await this.cleanForReinstall(previous)
      }
      // Atualização por cima: arquivos do jogo são trocados, saves e recompdata ficam.
      this.setJob(job, {
        message: 'Copiando os arquivos para a pasta do jogo…'
      })
      await mkdir(directory, { recursive: true })
      await cp(stage, directory, { recursive: true, force: true })
      await writeFile(
        join(directory, MARKER),
        JSON.stringify({ id, tag: entry.tag, source: entry.repo }, null, 2)
      )

      // Release que é um instalador padrão (Inno/NSIS/MSI) em vez de zip portátil: o programa do manifesto só
      // existe depois dele. Roda em modo silencioso dentro da pasta do recomp (installerRun.ts). Confere a versão
      // nova (stage), não a pasta, para uma atualização também rodar o instalador novo.
      const staged = await this.runtime(entry, stage)
      const stagedInstaller = (await this.listedProgram(
        staged.root,
        staged.entry.programs
      ))
        ? undefined
        : await findStandardInstaller(stage)
      if (stagedInstaller)
        await this.runReleaseInstaller(
          stagedInstaller.kind,
          join(directory, relative(stage, stagedInstaller.file)),
          directory,
          work,
          staged.entry.programs,
          job,
          signal
        )
      const { entry: run, root } = await this.runtime(entry, directory)
      const found = await this.findProgram(root, run.programs, entry.name)
      if (!found)
        throw new Error(
          stagedInstaller
            ? `O instalador do recomp rodou, mas o programa ${run.programs[0] || 'do jogo'} não apareceu na pasta instalada.`
            : 'Não encontrei o executável do recomp na pasta instalada.'
        )
      // Kit de instalação: se o jogo já foi compilado por esta versão do setup, o card abre o jogo direto.
      const setupKit = isSetupProgram(found)
      const executable = (setupKit && setupKitGame(id, directory)) || found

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
      // AppData do recomp dentro da pasta dele (ver recompUserDirs).
      for (const folder of Object.values(recompUserDirs(directory)))
        await mkdir(folder, { recursive: true })
      this.state.installed[id] = installed
      this.installTargets.delete(id)
      this.registerInLibrary(entry, installed)
      this.save()
      await this.applyRom(id, job)
      void this.syncSaves(id)
      const baseMsg = reinstall
        ? `Reinstalado (${entry.version}). Os saves foram mantidos`
        : previous
          ? `Atualizado para ${entry.version}`
          : `Instalado (${entry.version})`
      job.message =
        setupKit && executable === found
          ? `${baseMsg}. Este recomp é um instalador: ao Jogar pela Biblioteca abre o ${basename(found)}, onde você escolhe a ROM e as chaves e ele compila o jogo. Depois disso o Ghost passa a abrir o jogo direto.`
          : run.romHow === 'self' && !run.prepare
            ? `${baseMsg}. Este recomp configura a ROM no próprio launcher ao abrir.`
            : `${baseMsg}.`
      // Instalou com o arquivo confirmado: apaga a cópia guardada (a confirmação continua valendo só para ele).
      if (keptFile)
        await rm(dirname(keptFile), { recursive: true, force: true }).catch(
          () => undefined
        )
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
    const { entry, root } = await this.runtime(
      catalogEntry,
      installed.directory
    )
    if (job.kind === 'rom') this.matches.delete(id)
    const rom = await this.romFor(entry)
    // .zip com outra ROM dentro (outro jogo, região ou revisão): não prepara com ela.
    if (rom?.incompatible) throw new Error(incompatibleRomMessage(entry, rom))
    installed.rom = rom?.path
    this.switchBuilds.delete(installed.directory)
    this.switchDlcs.delete(installed.directory)
    // Preparar de novo um jogo que já estava pronto: copia os saves antes (nunca move nem apaga).
    if (installed.prepared && entry.prepare) {
      this.setJob(job, {
        status: 'preparing',
        message: 'Copiando os saves (backup)…'
      })
      await this.backupSaves(installed).catch((error) => {
        throw new Error(
          `Não consegui fazer o backup dos saves antes de preparar de novo, então nada foi mexido: ${error instanceof Error ? error.message : String(error)}`
        )
      })
    }
    const romPath = rom
      ? await this.romFile(entry, installed.directory, rom.path, job)
      : undefined
    // Pasta do jogo de Switch montada pelo Ghost: DLCs (aocN) montadas e o que faltou.
    const switchMissing = this.switchBuilds.get(installed.directory)
    installed.missing = switchMissing?.length ? [...switchMissing] : undefined
    if (this.switchDlcs.has(installed.directory)) {
      const dlcs = this.switchDlcs.get(installed.directory) || []
      installed.dlcs = dlcs.length ? dlcs : undefined
    }
    // Pré-validação instantânea de pacotes `.nup` (cabeçalho/TOC, Title ID Switch 2 `0400...` e `check.nup_build_id`)
    // para avisar em português claro antes de invocar o builder externo.
    if (romPath && extname(romPath).slice(1).toLowerCase() === 'nup') {
      const check = await validateNupForRecomp(entry, romPath)
      if (!check.ok && !check.buildMismatch) throw new Error(check.message)
      // Mesmo jogo, outro build: o recomp pode aceitar outras versões além da listada
      // (ex.: Recompia 3.0.0 e 2.0.1a). Só avisa; a preparação do recomp confere.
      if (!check.ok && check.buildMismatch) {
        logWarning(
          `[Recomp] ${entry.id}: build diferente do esperado; o recomp vai conferir. ${check.message}`,
          LogPrefix.Backend
        )
        this.setJob(job, {
          status: 'preparing',
          message:
            'Build do .nup diferente do esperado. O recomp vai conferir se aceita esta versão…'
        })
      }
    }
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
          message: localizeRecompStep(entry.prepare.label)
        })
        const missing = [...(this.switchBuilds.get(installed.directory) || [])]
        let inputs: Record<string, string>
        try {
          inputs = await this.autoInputValues(
            entry,
            rom?.path,
            job,
            missing,
            root
          )
        } finally {
          installed.missing = missing.length ? missing : undefined
          this.save()
        }
        // Arquivos extras escolhidos pelo usuário (módulos do PS4, disco 2...): o que o Ghost achou sozinho vence.
        inputs = { ...this.manualInputValues(entry.id), ...inputs }
        // Módulos e fontes que vieram no pacote da ROM (pasta do jogo de PS4) preenchem o que faltou ou não serve.
        inputs = await this.withRomCompanions(
          entry,
          installed.directory,
          inputs
        )
        installed.inputs = Object.keys(inputs).length ? inputs : undefined
        installed.multiDlc =
          Object.keys(inputs).some((key) => key.includes('#')) || undefined
        this.setJob(job, {
          status: 'preparing',
          message: localizeRecompStep(entry.prepare.label)
        })
        await this.adoptUserData(installed, catalogEntry)
        const before = await userFolders()
        // DLC é opcional: se o builder recusar com ela, prepara de novo sem a DLC em vez de falhar.
        const dlcInputIds = (entry.autoInputs || [])
          .filter((input) => input.kind === 'switch-dlc')
          .map((input) => input.id)
        const isDlcKey = (key: string) =>
          dlcInputIds.includes(key.split('#')[0])
        // Tirar DLCs da preparação: anota cada uma como não aceita (aviso na tela) e tira das entradas.
        const dropDlcs = (keys: string[]) => {
          for (const key of keys) {
            const need = entry.autoInputs?.find(
              (input) => input.id === key.split('#')[0]
            )
            missing.push({
              kind: 'dlc',
              id: key,
              label: `o recomp não aceitou ${basename(inputs[key])}`,
              name: key.includes('#')
                ? dlcNameFromFile(inputs[key])
                : need?.name || dlcNameFromFile(inputs[key]),
              optional: true
            })
            delete inputs[key]
          }
          installed.inputs = Object.keys(inputs).length ? inputs : undefined
          installed.missing = missing.length ? missing : undefined
        }
        // DLC é opcional. Ordem: todas as DLCs → só a citada pelo recomp → nenhuma. Nunca trava a instalação.
        const prepareOnce = async () => {
          const steps: Array<{ drop: string[]; message: string }> = []
          const extras = Object.keys(inputs).filter(
            (key) => key.includes('#') && isDlcKey(key)
          )
          const primary = Object.keys(inputs).filter(
            (key) => !key.includes('#') && isDlcKey(key)
          )
          if (extras.length)
            steps.push({
              drop: extras,
              message: 'Preparando de novo só com a DLC principal…'
            })
          if (primary.length)
            steps.push({
              drop: primary,
              message: 'Preparando de novo sem a DLC…'
            })
          for (let attempt = 0; ; attempt++) {
            try {
              await this.runPrepare(
                entry,
                root,
                installed,
                romPath,
                job,
                inputs
              )
              return
            } catch (error) {
              const step = steps[attempt]
              if (!step) throw error
              logWarning(
                `[Recomp] ${entry.id}: a preparação falhou com ${step.drop.map((key) => basename(inputs[key])).join(', ')}; ${step.message} Erro: ${error instanceof Error ? error.message : String(error)}`,
                LogPrefix.Backend
              )
              dropDlcs(step.drop)
              this.setJob(job, { status: 'preparing', message: step.message })
            }
          }
        }
        try {
          await prepareOnce()
        } catch (prepareError) {
          // Quando um .xci/.nsp contém mais de uma versão (ex.: SuperXCI com base 1.0.0 + update 1.1.0)
          // e o recomplauncher.json não informou quais versões aceita, o builder costuma dizer na saída
          // quais versões suporta (ex.: "supported ... versions: 1.0.0 and 1.2.2"). Nesse caso, remonta
          // automaticamente a pasta switch-game na versão compatível já presente no pacote e tenta de novo.
          // A última etapa que o recomp mostrou também conta (SuperNova1 diz "This version isn't supported" só
          // na etapa, e a saída de erro fica com as linhas [version]/[paths]).
          const errText = `${
            prepareError instanceof Error
              ? prepareError.message
              : String(prepareError)
          }\n${job.message || ''}`
          const canRetrySwitchVersion =
            Boolean(entry.romSwitchFs) &&
            Boolean(rom?.path) &&
            /\.(nsp|xci|nsz|xcz)$/i.test(rom!.path) &&
            /unsupported|supported.+version|(isn.t|not) supported|wrong build|build id/i.test(
              errText
            )
          if (!canRetrySwitchVersion) throw prepareError
          // A linha "[version] SuperNova1 v0.0.2" é a versão do próprio recomp, não a do jogo.
          const hintedVersions = versionsInLabel(
            errText.replace(/^\s*\[version\].*$/gim, '')
          ).filter((version) => version !== entry.version)
          const labelVersions = versionsInLabel(entry.romLabel)
          const retryVersions = hintedVersions.length
            ? hintedVersions
            : labelVersions.length
              ? labelVersions
              : ['1.0.0']
          const currentVersion = await readFile(
            join(
              this.switchGameTarget(installed.directory),
              '.ghost-switch-source.json'
            ),
            'utf8'
          )
            .then((text) => (JSON.parse(text) as { version?: string }).version)
            .catch(() => undefined)
          if (currentVersion && retryVersions.includes(currentVersion))
            throw prepareError
          logInfo(
            `[Recomp] ${entry.id}: versão ${currentVersion || '?'} não suportada pelo builder; tentando montar ${retryVersions.join(' ou ')} a partir do pacote.`,
            LogPrefix.Backend
          )
          this.setJob(job, {
            status: 'preparing',
            message: `Tentando outra versão compatível do jogo (${retryVersions.join(' ou ')})…`
          })
          const retryRomPath = await this.switchGameFolder(
            entry,
            installed.directory,
            rom!.path,
            job,
            retryVersions
          )
          this.setJob(job, {
            status: 'preparing',
            message: localizeRecompStep(entry.prepare.label)
          })
          await this.runPrepare(
            entry,
            root,
            installed,
            retryRomPath,
            job,
            inputs
          )
        }
        installed.prepared = true
        await this.applyDlss(installed, job).catch((error) =>
          logWarning(
            `[Recomp] ${entry.id}: não consegui colocar o NVIDIA DLSS na pasta do recomp: ${String(error)}`,
            LogPrefix.Backend
          )
        )
        job.message = 'Pronto para jogar.'
        // O recomp gravou pastas fora da pasta dele (AppData no disco do sistema)? Avisa com o tamanho.
        const outside = await newUserFolders(before)
        if (outside.length) {
          const list = outside
            .map((item) => `${item.path} (${formatSize(item.bytes)})`)
            .join('; ')
          logWarning(
            `[Recomp] ${entry.id} gravou fora da pasta de instalação: ${list}`,
            LogPrefix.Backend
          )
          job.message = `Pronto para jogar. Atenção: o recomp também gravou em ${list}.`
        }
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
    job?: RecompJob,
    /** Recebe a atualização/DLC aceita pelo recomp que não foi achada (para o aviso de instalação incompleta). */
    missingContent?: RecompContentNeed[],
    /** Pasta do recomp: para ler a ajuda do programa de preparação (`--dlc` repetível). */
    root?: string
  ): Promise<Record<string, string>> {
    const values: Record<string, string> = {}
    if (!entry.autoInputs?.length) return values
    const romsDirectory =
      this.state.settings.romsDirectory || (rom ? dirname(dirname(rom)) : '')
    const keysFile = await findProdKeys(
      romsDirectory || undefined,
      this.state.settings.prodKeys
    )
    // O jogo principal não pode ser escolhido de novo como disco 2 ou como o outro jogo da coletânea.
    const used = new Set<string>(rom ? [rom] : [])
    const missing: string[] = []
    for (const input of entry.autoInputs) {
      if (input.kind === 'nvidia-dlss') {
        const dlss = await this.dlssFile(job)
        if (dlss) values[input.id] = dlss.file
        continue
      }
      if (input.kind === 'switch-keys') {
        if (!keysFile) throw new Error(MISSING_KEYS)
        values[input.id] = keysFile
      } else if (input.kind === 'switch-update') {
        if (!rom)
          throw new Error('Associe o jogo antes de procurar a atualização.')
        if (job)
          this.setJob(job, {
            status: 'preparing',
            message: 'Procurando a atualização do jogo…'
          })
        const update = await chooseSwitchUpdate({
          rom,
          romsDirectory,
          keysFile,
          // Sem versão no rótulo da entrada: vale a que o texto do catálogo cita ("the 1.3.0 update").
          versions: input.versions?.length
            ? input.versions
            : entry.contentFacts?.updateVersions || []
        }).catch((error: Error) => {
          missingContent?.push({
            kind: 'update',
            id: input.id,
            label: input.label,
            versions: input.versions,
            optional: !!input.optional
          })
          // "Opcional" só quando o jogo já vem atualizado (.nup). Se o próprio rótulo do jogo pede essa versão
          // ("Scarlet or Violet 4.0.0 copy") e a ROM é o jogo base, o recomp recusa: avisa antes de preparar.
          const required = updateRequiredByLabel(
            entry.romLabel,
            input.versions,
            rom
          )
          if (required) throw new Error(required)
          if (input.optional) {
            logWarning(
              `[Recomp] ${entry.id}: atualização opcional${input.versions?.length ? ` ${input.versions.join(' ou ')}` : ''} não encontrada: ${error.message}`,
              LogPrefix.Backend
            )
            return undefined
          }
          throw error
        })
        if (!update) continue
        logInfo(
          `Recomp ${entry.id}: atualização ${update.version || '?'} em ${update.path}`,
          LogPrefix.Backend
        )
        values[input.id] = update.path
      } else if (input.kind === 'switch-dlc') {
        // DLC nunca trava a instalação: sem arquivo, o argumento --dlc=… só sai da linha de comando.
        if (!rom) continue
        if (job)
          this.setJob(job, {
            status: 'preparing',
            message: `Procurando a DLC${input.name ? ` ${input.name}` : ''}…`
          })
        const ranked = await rankSwitchDlcs({
          rom,
          romsDirectory,
          titleIds: entry.romIds,
          name: input.name,
          extensions: input.extensions,
          used
        }).catch((error: Error) => {
          logWarning(
            `[Recomp] ${entry.id}: erro ao procurar a DLC: ${error.message}`,
            LogPrefix.Backend
          )
          return [] as Awaited<ReturnType<typeof rankSwitchDlcs>>
        })
        const dlc = ranked[0]
        if (!dlc) {
          logInfo(
            `[Recomp] ${entry.id}: DLC${input.name ? ` "${input.name}"` : ''} não encontrada na pasta de ROMs (opcional; o jogo instala sem ela).`,
            LogPrefix.Backend
          )
          missingContent?.push({
            kind: 'dlc',
            id: input.id,
            label: input.label,
            name: input.name,
            optional: true
          })
          continue
        }
        used.add(dlc.path)
        logInfo(
          `[Recomp] ${entry.id}: DLC${input.name ? ` "${input.name}"` : ''} (${dlc.titleId}) em ${dlc.path}`,
          LogPrefix.Backend
        )
        values[input.id] = dlc.path
        // O recomp aceita várias DLCs (--dlc repetido): passa também as outras DLCs do jogo.
        const others = ranked.slice(1)
        if (
          others.length &&
          (await this.acceptsManyDlcs(entry, input.id, root))
        ) {
          others.forEach((other, index) => {
            used.add(other.path)
            values[`${input.id}#${index + 2}`] = other.path
            logInfo(
              `[Recomp] ${entry.id}: DLC extra (${other.titleId}) em ${other.path}`,
              LogPrefix.Backend
            )
          })
        } else if (others.length)
          logInfo(
            `[Recomp] ${entry.id}: o recomp recebe uma DLC só; ficaram de fora: ${others.map((other) => basename(other.path)).join('; ')}`,
            LogPrefix.Backend
          )
      } else {
        const found = await this.findOtherInput(
          entry,
          input,
          romsDirectory,
          used,
          job
        )
        if (!found) {
          // Opcional (ex.: firmware que o setup do recomp ainda tenta achar sozinho): o argumento só sai.
          if (input.optional) {
            logWarning(
              `[Recomp] ${entry.id}: "${input.label || input.id}" não encontrado (opcional).`,
              LogPrefix.Backend
            )
            continue
          }
          missing.push(input.label || input.id)
          continue
        }
        used.add(found)
        logInfo(
          `Recomp ${entry.id}: "${input.label || input.id}" em ${found}`,
          LogPrefix.Backend
        )
        values[input.id] = found
      }
    }
    if (missing.length)
      throw new Error(
        `O Ghost não achou ${missing.length > 1 ? 'estes arquivos que o recomp pede' : 'este arquivo que o recomp pede'}: ${missing.join('; ')}. Coloque ${missing.length > 1 ? 'os arquivos' : 'o arquivo'} na pasta de ROMs (no nome, o nome do jogo e, se for o caso, "Disc 2", "Update"...) ou a BIOS/firmware na pasta bios do RetroBat, e tente de novo.`
      )
    return values
  }

  private repeatableCache = new Map<string, boolean>()
  /** appName dos recomps abertos agora. */
  private playing = new Set<string>()
  private checkingContent = false

  /**
   * Reavalia o conteúdo extra dos recomps instalados: DLCs do jogo na pasta de ROMs que o recomp aceita e
   * ficaram de fora da última preparação, e DLCs que o recomp não declara aceitar. Roda ao abrir o Ghost e
   * quando a pasta de ROMs muda (uma leitura da pasta para todos os jogos). Achou DLC aceita e não usada:
   * faz backup dos saves e prepara de novo sozinho, uma vez por conjunto de arquivos (sem loop).
   */
  /**
   * Antes de instalar: o que o recomp aceita (atualização, DLCs, addons) e não está na pasta de ROMs, com o nome
   * exato de cada item. A tela pergunta se continua sem isso ou se o usuário vai providenciar. Só lê a pasta.
   */
  async contentPreview(id: string): Promise<RecompContentPreview> {
    const entry = this.catalog.entry(id)
    const romsDirectory = this.state.settings.romsDirectory
    if (!entry) return { items: [], romsDirectory }
    // Atalho para o Instalar responder na hora: sem atualização/DLC citada pelo recomp não há o que conferir,
    // e fora do Switch o aviso fica "não conferido" de qualquer jeito. Só aí vale procurar a ROM (pode ser lento).
    const unchecked = previewContent(entry, { updates: [], dlcs: [] })
    if (!unchecked.length) return { items: [], romsDirectory }
    if (!['switch', 'switch2'].includes(entry.origin))
      return { items: unchecked, romsDirectory }
    const rom = await this.romFor(entry).catch(() => undefined)
    const romName = rom?.path ? basename(rom.path) : ''
    const baseId = [
      ...[...romName.matchAll(/\[([0-9a-f]{16})\]/gi)].map((m) => m[1]),
      ...(entry.romIds || [])
    ]
      .map((value) => value.toLowerCase())
      .find((value) => /^0[14]00[0-9a-f]{12}$/.test(value))
    const ready = !!romsDirectory && existsSync(romsDirectory)
    const switchBase = baseId && ready ? baseTitleId(baseId) : undefined
    const updates = switchBase
      ? await findUpdates(romsDirectory, switchBase, true).catch(
          (): string[] => []
        )
      : []
    const dlcs = switchBase
      ? await findDlcs(romsDirectory, switchBase, [
          'nsp',
          'xci',
          'nsz',
          'nup'
        ]).catch(() => [])
      : []
    return {
      items: previewContent(entry, { switchBase, updates, dlcs }),
      romsDirectory
    }
  }

  async checkContent(only?: string): Promise<void> {
    const romsDirectory = this.state.settings.romsDirectory
    if (this.checkingContent || !romsDirectory || !existsSync(romsDirectory))
      return
    this.checkingContent = true
    try {
      const listing = await listFolderRecursive(romsDirectory).catch(
        (): string[] => []
      )
      const busy = [
        'queued',
        'downloading',
        'verifying',
        'extracting',
        'preparing'
      ]
      let changed = false
      for (const installed of Object.values(this.state.installed)) {
        if (only && installed.id !== only) continue
        const entry = this.catalog.entry(installed.id)
        if (!entry) continue
        const romName = installed.rom ? basename(installed.rom) : ''
        const baseId = [
          ...[...romName.matchAll(/\[([0-9a-f]{16})\]/gi)].map((m) => m[1]),
          ...(entry.romIds || [])
        ]
          .map((id) => id.toLowerCase())
          .find((id) => /^0[14]00[0-9a-f]{12}$/.test(id))
        if (!baseId) continue
        const found = await findDlcs(
          romsDirectory,
          baseTitleId(baseId),
          ['nsp', 'xci', 'nsz', 'nup'],
          listing
        ).catch(() => [])
        const check = evaluateContent(entry, installed, found, romsDirectory)
        const before = JSON.stringify({
          ...installed.contentCheck,
          checkedAt: ''
        })
        installed.contentCheck = check
        if (before !== JSON.stringify({ ...check, checkedAt: '' })) {
          changed = true
          for (const dlc of check.undeclaredDlcs)
            logInfo(
              `[Recomp] ${entry.id}: DLC na pasta de ROMs que o recomp não declara aceitar: ${dlc.name} (${dlc.titleId})`,
              LogPrefix.Backend
            )
        }
        if (
          shouldAutoPrepare(installed, check, {
            running: this.playing.has(installed.appName),
            busy: busy.includes(this.jobs[installed.id]?.status ?? '')
          })
        ) {
          const names = check.unusedDlcs.map((dlc) => dlc.name).join(', ')
          logInfo(
            `[Recomp] Ghost encontrou DLC não aplicada em ${entry.name} (${names}); preparando de novo.`,
            LogPrefix.Backend
          )
          installed.autoContent = {
            signature: contentSignature(check),
            status: 'queued',
            at: new Date().toISOString()
          }
          changed = true
          this.enqueue(installed.id, 'rom')
          const job = this.jobs[installed.id]
          if (job)
            this.setJob(job, {
              status: 'queued',
              message: `Ghost encontrou DLC não aplicada em ${entry.name} (${names}): preparando de novo.`
            })
        }
        // Parou por falta da atualização aceita: atualização nova em qualquer lugar da pasta de ROMs, tenta de novo.
        if (
          !installed.prepared &&
          entry.contentNeeds?.some((need) => need.kind === 'update')
        ) {
          const candidates = await findUpdates(
            romsDirectory,
            baseTitleId(baseId),
            true
          ).catch((): string[] => [])
          const retry = updateRetry(
            installed,
            candidates,
            this.state.failures?.[installed.id]?.error,
            {
              running: this.playing.has(installed.appName),
              busy: busy.includes(this.jobs[installed.id]?.status ?? '')
            }
          )
          if (retry) {
            installed.autoUpdate = {
              signature: candidates
                .map((path) => path.toLowerCase())
                .sort()
                .join('|'),
              status: retry === 'queue' ? 'queued' : 'failed',
              at: new Date().toISOString()
            }
            changed = true
          }
          if (retry === 'queue') {
            logInfo(
              `[Recomp] Ghost encontrou atualização nova de ${entry.name} na pasta de ROMs; preparando de novo.`,
              LogPrefix.Backend
            )
            this.enqueue(installed.id, 'rom')
            const job = this.jobs[installed.id]
            if (job)
              this.setJob(job, {
                status: 'queued',
                message: `Ghost encontrou atualização nova de ${entry.name}: preparando de novo.`
              })
          }
        }
      }
      if (changed) {
        this.save()
        this.emit()
      }
    } finally {
      this.checkingContent = false
    }
  }

  /**
   * Cópia dos saves antes de preparar de novo um recomp já pronto: a pasta de saves do recomplauncher.json e as
   * pastas user/save/saves dentro de recompdata. Vai para `.ghost-save-backups/<data>` na pasta do recomp; guarda
   * as 3 últimas. Só copia, nunca move nem apaga saves.
   */
  private async backupSaves(
    installed: RecompInstalled
  ): Promise<string | undefined> {
    const sources = new Set<string>()
    const savePath = await this.savePathFor(installed).catch(() => undefined)
    if (savePath && existsSync(savePath)) sources.add(resolve(savePath))
    const data = join(installed.directory, 'recompdata')
    const walk = async (folder: string, depth: number) => {
      for (const item of await readdir(folder, { withFileTypes: true }).catch(
        () => []
      ))
        if (item.isDirectory()) {
          const path = join(folder, item.name)
          if (/^(user|save|saves|savedata)$/i.test(item.name))
            sources.add(resolve(path))
          else if (
            depth < 3 &&
            !/^(extract|cache|switch-game|rom|rom-fixed|ascii-inputs|input|wua|local|temp|spirv|exefs|romfs)$/i.test(
              item.name
            )
          )
            await walk(path, depth + 1)
        }
    }
    await walk(data, 0)
    if (!sources.size) return undefined
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const root = join(installed.directory, '.ghost-save-backups')
    const target = join(root, stamp)
    for (const source of sources) {
      const name = inside(installed.directory, source)
        ? source
            .slice(resolve(installed.directory).length + 1)
            .replace(/[\\/]/g, '__')
        : `external__${basename(source)}`
      await cp(source, join(target, name), {
        recursive: true,
        errorOnExist: false
      })
    }
    const kept = (await readdir(root).catch((): string[] => [])).sort()
    for (const old of kept.slice(0, Math.max(0, kept.length - 3)))
      await rm(join(root, old), { recursive: true, force: true }).catch(
        () => undefined
      )
    installed.saveBackups = [...(installed.saveBackups || []), target].slice(-3)
    logInfo(
      `[Recomp] ${installed.id}: backup dos saves antes de preparar de novo em ${target} (${[...sources].join('; ')})`,
      LogPrefix.Backend
    )
    return target
  }

  /**
   * O programa de preparação aceita a entrada de DLC repetida (`--dlc=A --dlc=B`)? Vale a lista de recomps
   * conferidos; senão lê a ajuda do programa (`--help`, até 10 s), uma vez por versão instalada.
   */
  private async acceptsManyDlcs(
    entry: RecompEntry,
    inputId: string,
    root?: string
  ): Promise<boolean> {
    if (!entry.prepare) return false
    const flag = joinedFlag(entry.prepare.args, inputId)
    if (!flag) return false
    if (MULTI_DLC_RECOMPS.has(entry.id)) return true
    if (!root) return false
    const key = `${entry.id}|${entry.version}|${flag}`
    const cached = this.repeatableCache.get(key)
    if (cached !== undefined) return cached
    const program = await this.findProgram(
      root,
      entry.prepare.programs,
      entry.name
    ).catch(() => undefined)
    let help = ''
    if (program)
      help = await new Promise<string>((done) => {
        let text = ''
        let child: ReturnType<typeof spawnProgram> | undefined
        const finish = () => {
          clearTimeout(timer)
          child?.kill()
          done(text)
        }
        const timer = setTimeout(finish, 10_000)
        try {
          child = spawnProgram(program, ['--help'], {
            cwd: dirname(program),
            windowsHide: true
          })
          const read = (chunk: Buffer) => {
            text += chunk.toString('utf8')
            if (text.length > 64 * 1024) finish()
          }
          child.stdout.on('data', read)
          child.stderr.on('data', read)
          child.on('error', finish)
          child.on('close', finish)
        } catch {
          finish()
        }
      })
    const result = helpSaysRepeatable(help, flag)
    logInfo(
      `[Recomp] ${entry.id}: ${flag} ${result ? 'aceita' : 'não aceita'} várias DLCs (ajuda do programa de preparação).`,
      LogPrefix.Backend
    )
    this.repeatableCache.set(key, result)
    return result
  }

  /** Disco N, outro jogo, atualização de PS3/360, BIOS ou firmware que o recomp pede além do jogo. */
  private async findOtherInput(
    entry: RecompEntry,
    input: NonNullable<RecompEntry['autoInputs']>[number],
    romsDirectory: string,
    used: Set<string>,
    job?: RecompJob
  ): Promise<string | undefined> {
    if (job)
      this.setJob(job, {
        status: 'preparing',
        message: `Procurando: ${input.label || input.id}…`
      })
    if (input.kind === 'switch-firmware')
      return findSwitchFirmware(
        romsDirectory || undefined,
        (input.extensions || []).includes('zip'),
        this.state.settings.switchFirmware
      )
    if (input.kind === 'bios')
      return findBios(
        romsDirectory || undefined,
        entry.origin,
        input.label,
        input.extensions
      )
    const files = romsDirectory
      ? this.state.settings.romsDirectory === romsDirectory
        ? await this.files()
        : await scanRomFolder(romsDirectory).catch(() => [])
      : []
    return findExtraFile(entry, input, files, used)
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
    // Recomp que pede a pasta com os pacotes (jogo + atualização + prod.keys): o Ghost monta essa pasta na instalação.
    if (entry.romSwitchBundle && /^(nsp|xci|nsz|xcz)$/.test(ext)) {
      const romsDirectory =
        this.state.settings.romsDirectory || dirname(dirname(rom))
      const keysFile = await findProdKeys(
        romsDirectory,
        this.state.settings.prodKeys
      )
      if (!keysFile) throw new Error(MISSING_KEYS)
      if (job)
        this.setJob(job, {
          status: 'preparing',
          message: 'Juntando o jogo, a atualização e o prod.keys para o recomp…'
        })
      const bundle = await buildSwitchBundle({
        rom,
        romsDirectory,
        keysFile,
        target: join(installDirectory, 'recompdata', 'input'),
        label: entry.romLabel,
        progress: (message) =>
          job && this.setJob(job, { status: 'preparing', message })
      })
      logInfo(
        `[Recomp] ${entry.id}: pasta do jogo montada em ${bundle.folder} (${bundle.linked ? 'hard links' : 'cópias'}; jogo ${basename(rom)}${bundle.update ? `, atualização ${basename(bundle.update)}` : ''}${bundle.dlcs.length ? `, ${bundle.dlcs.length} DLC(s)` : ''}).`,
        LogPrefix.Backend
      )
      return bundle.folder
    }
    const maybeNormalize3ds = async (candidate: string) => {
      const candidateExt = extname(candidate).slice(1).toLowerCase()
      if (!['3ds', 'cci', 'cxi'].includes(candidateExt)) return candidate
      const normalized = await normalize3dsNoCryptoRom(
        candidate,
        join(installDirectory, 'recompdata', 'rom-fixed')
      ).catch(() => ({ path: candidate, fixed: false }))
      if (normalized.fixed) {
        logInfo(
          `[Recomp] ${entry.id}: ROM 3DS já descriptografada mas sem flag NoCrypto no cabeçalho NCCH — usando cópia normalizada em ${normalized.path}`,
          LogPrefix.Backend
        )
      }
      return normalized.path
    }
    // Arquivo do Cemu (.wua) com a pasta do jogo sem o nome certo: o recomp recebe a pasta extraída.
    if (ext === 'wua') return this.wuaGame(entry, installDirectory, rom, job)
    if (!isArchiveRom({ ext }) || entry.romExtensions.includes(ext))
      return maybeNormalize3ds(rom)
    const folder = join(installDirectory, 'recompdata', 'rom')
    const info = await stat(rom)
    const stamp = `${rom}|${info.size}|${info.mtimeMs}`
    const marker = join(folder, '.ghost-source')
    // Recomp que recebe a PASTA do jogo (PS4: eboot.bin + sce_sys): o pacote fica com as subpastas e o recomp
    // recebe a pasta certa de dentro dele, mais os módulos e as fontes que vieram junto.
    const checkFile = romFolderCheckFile(entry)
    if (checkFile)
      return this.romGameFolder(entry, installDirectory, rom, {
        folder,
        stamp,
        marker,
        checkFile,
        job
      })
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
    const extracting = this.trackStep(job, {
      status: 'preparing',
      step: 'Extraindo a ROM',
      message: `Extraindo ${basename(rom)}…`
    })
    try {
      await rm(folder, { recursive: true, force: true })
      await mkdir(folder, { recursive: true })
      await extractGame(rom, folder, undefined, 'windows', extracting.update)
    } finally {
      extracting.stop()
    }
    // Arquivos dentro de subpastas do .zip sobem para a pasta da ROM.
    for (const name of await readdir(folder)) {
      const path = join(folder, name)
      if (!(await stat(path)).isDirectory()) continue
      for (const inner of await listFolderRecursive(path))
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
    return maybeNormalize3ds(extracted)
  }

  /**
   * .wua de Wii U. O setup dos recomps (ex.: nsmbu-recomp) acha o jogo pelo NOME da pasta dentro do .wua
   * ("0005000010101d00_v0"); há .wua com o jogo certo numa pasta "0000000000000000_v0" (o meta.xml diz o título
   * real), que o setup recusa. Nesse caso, e só se o recomp aceita a pasta do jogo, o Ghost extrai essa pasta (code,
   * content, meta) para recompdata/wua e passa a pasta; o .wua só é lido. Nos outros casos passa o .wua como antes.
   */
  private async wuaGame(
    entry: RecompEntry,
    installDirectory: string,
    rom: string,
    job?: RecompJob
  ): Promise<string> {
    const info = await stat(rom)
    const titles = await readWuaTitles(rom, info.mtimeMs).catch(() => [])
    const wanted = wantedRomIds(entry).map((id) => id.toLowerCase())
    const title =
      titles.find((item) => wanted.includes(wuaTitleId(item) || '')) ||
      (titles.length === 1 ? titles[0] : undefined)
    if (!title || !wuaFolderMislabeled(title)) return rom
    const real = `${title.titleId}_v${title.version ?? 0}`
    if (!entry.romAcceptsFolder) {
      logWarning(
        `[Recomp] ${entry.id}: a pasta ${title.folder} do ${basename(rom)} tem ${describeWuaTitle(title)} (deveria se chamar ${real}), mas este recomp não aceita a pasta do jogo; o .wua vai como está.`,
        LogPrefix.Backend
      )
      return rom
    }
    const base = join(installDirectory, 'recompdata', 'wua')
    const game = join(base, real)
    const marker = join(base, '.ghost-source')
    const stamp = `${rom}|${info.size}|${info.mtimeMs}|${title.folder}`
    if (
      (await readFile(marker, 'utf8').catch(() => '')) === stamp &&
      existsSync(join(game, 'meta', 'meta.xml'))
    )
      return game
    const extracting = this.trackStep(job, {
      status: 'preparing',
      step: 'Extraindo a ROM',
      message: `A pasta do jogo no ${basename(rom)} está com o nome ${title.folder}; extraindo ${describeWuaTitle(title)} para o recomp…`
    })
    try {
      await rm(base, { recursive: true, force: true })
      await mkdir(base, { recursive: true })
      await extractWuaFolder(rom, title.folder, game, extracting.update)
    } finally {
      extracting.stop()
    }
    await writeFile(marker, stamp, 'utf8')
    logInfo(
      `[Recomp] ${entry.id}: ${basename(rom)} tem ${describeWuaTitle(title)} na pasta ${title.folder}; o recomp recebe a pasta extraída ${game}.`,
      LogPrefix.Backend
    )
    return game
  }

  /**
   * Pasta do jogo de dentro do .zip/.7z (a que tem o arquivo conferido pelo recomp, ex.: eboot.bin). Extrai uma vez,
   * mantendo as subpastas; uma pasta já extraída é reaproveitada (e, se uma versão antiga do Ghost a achatou,
   * as subpastas são refeitas movendo os arquivos, sem extrair o jogo de novo).
   */
  private async romGameFolder(
    entry: RecompEntry,
    installDirectory: string,
    rom: string,
    options: {
      folder: string
      stamp: string
      marker: string
      checkFile: string
      job?: RecompJob
    }
  ): Promise<string> {
    const { folder, stamp, marker, checkFile, job } = options
    const progress = (message: string) =>
      job && this.setJob(job, { status: 'preparing', message })
    const finish = async (game: string) => {
      this.romCompanions.set(
        installDirectory,
        await findRomCompanions(folder, game)
      )
      return game
    }
    if ((await readFile(marker, 'utf8').catch(() => '')) === stamp) {
      if (await isFlattenedRom(folder, checkFile)) {
        const started = Date.now()
        const result = await restoreRomLayout(folder, rom, progress)
        logInfo(
          `[Recomp] ${entry.id}: pastas do jogo refeitas em ${folder} (${result.moved} arquivo(s) movidos, ${result.extracted} extraídos de novo, ${Math.round((Date.now() - started) / 1000)} s).`,
          LogPrefix.Backend
        )
      }
      const ready = await findRomGameFolder(folder, checkFile)
      if (ready) return finish(ready)
    }
    const extracting = this.trackStep(job, {
      status: 'preparing',
      step: 'Extraindo a ROM',
      message: existsSync(folder)
        ? 'Apagando a extração anterior da ROM…'
        : `Extraindo ${basename(rom)}…`
    })
    try {
      await rm(folder, { recursive: true, force: true })
      await mkdir(folder, { recursive: true })
      extracting.message(`Extraindo ${basename(rom)}…`)
      await extractGame(rom, folder, undefined, 'windows', extracting.update)
      extracting.message('Procurando a pasta do jogo dentro da ROM extraída…')
    } finally {
      extracting.stop()
    }
    const game = await findRomGameFolder(folder, checkFile)
    if (!game)
      throw new Error(
        `O arquivo ${basename(rom)} não tem a pasta do jogo (com ${checkFile}) dentro.`
      )
    await writeFile(marker, stamp, 'utf8')
    logInfo(
      `[Recomp] ${entry.id}: pasta do jogo extraída de ${basename(rom)}: ${game}`,
      LogPrefix.Backend
    )
    return finish(game)
  }

  /**
   * Entradas da preparação que o próprio pacote da ROM já traz (módulos do sistema e fontes do PS4): valem quando
   * o usuário não escolheu nada ou escolheu uma pasta que não serve.
   */
  private async withRomCompanions(
    entry: RecompEntry,
    installDirectory: string,
    inputs: Record<string, string>
  ): Promise<Record<string, string>> {
    const found = this.romCompanions.get(installDirectory)
    if (!found?.modules && !found?.fonts) return inputs
    const cited = new Set(
      [
        ...(entry.prepare?.args || []),
        ...Object.values(entry.prepare?.env || {}),
        ...entry.args
      ].flatMap((value) =>
        [...value.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)].map(
          (match) => match[1]
        )
      )
    )
    const labels = new Map<string, string>()
    for (const input of [
      ...(entry.manualInputs || []),
      ...(entry.contentNeeds || [])
    ])
      if (input.id && !labels.has(input.id))
        labels.set(input.id, String(input.label || input.id))
    const result = { ...inputs }
    for (const id of cited) {
      const label = labels.get(id) || id
      if (
        found.modules &&
        (wantsPs4Modules(label) || /^(sys_?)?modules$/i.test(id)) &&
        !(await moduleCount(result[id]))
      )
        result[id] = found.modules
      else if (
        found.fonts &&
        (/\bfonts?\b/i.test(label) || /^fonts?$/i.test(id)) &&
        !(await isFontsFolder(result[id]))
      )
        result[id] = found.fonts
    }
    for (const id of Object.keys(result))
      if (result[id] !== inputs[id])
        logInfo(
          `[Recomp] ${entry.id}: ${labels.get(id) || id} veio no pacote da ROM: ${result[id]}`,
          LogPrefix.Backend
        )
    return result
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
    job?: RecompJob,
    wantedVersionsOverride?: string[]
  ): Promise<string> {
    const target = this.switchGameTarget(installDirectory)
    if (!job && !wantedVersionsOverride?.length) {
      const ready = await readySwitchFolder(target, rom)
      if (ready) return ready
    }
    const romsDirectory =
      this.state.settings.romsDirectory || dirname(dirname(rom))
    const keysFile = await findProdKeys(
      romsDirectory,
      this.state.settings.prodKeys
    )
    if (!keysFile) throw new Error(MISSING_KEYS)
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
      wantedVersions:
        wantedVersionsOverride && wantedVersionsOverride.length
          ? wantedVersionsOverride
          : versionsInLabel(entry.romLabel),
      buildIds: entry.romSwitchFs?.buildIds || [],
      dlcFolders: !!entry.romSwitchFs?.dlcFolders,
      progress: report
    })
    logInfo(
      `Recomp ${entry.id}: jogo de Switch pronto em ${target} (versão ${result.version || '?'}${result.update ? `, atualização ${basename(result.update)}` : ''}${result.dlcs?.length ? `, DLCs ${result.dlcs.join(' + ')}` : ''}, ${Math.round((Date.now() - started) / 1000)} s)`,
      LogPrefix.Backend
    )
    const missing: RecompContentNeed[] = []
    if (entry.romSwitchFs?.dlcFolders) {
      this.switchDlcs.set(installDirectory, result.dlcs || [])
      for (const problem of result.dlcErrors || [])
        logWarning(
          `[Recomp] ${entry.id}: DLC não montada (opcional): ${problem}`,
          LogPrefix.Backend
        )
      if (!result.dlcs?.length) {
        logInfo(
          `[Recomp] ${entry.id}: nenhuma DLC do jogo na pasta de ROMs (opcional; o jogo roda sem ela).`,
          LogPrefix.Backend
        )
        missing.push({
          kind: 'dlc',
          id: 'aoc',
          label: result.dlcErrors?.length
            ? `DLCs do jogo — achadas, mas não deu para abrir: ${result.dlcErrors.join('; ')}`
            : 'DLCs do jogo (.nsp na pasta de ROMs)',
          optional: true
        })
      }
    }
    this.switchBuilds.set(installDirectory, missing)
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

  /**
   * Garante caminhos 100% ASCII no Windows para ROM e entradas extras (`update`, `keys`, `dlc`, etc.)
   * antes de passá-los a executáveis de preparação/lançamento que usam `argv` ANSI/CP1252 sem manifesto UTF-8
   * (evita erros como `ARMS ... wasn't found` por causa de `™`, `®`, acentos ou símbolos Unicode).
   */
  private async asciiSafeInputs(
    installDirectory: string,
    recompId: string,
    rom: string | undefined,
    inputs: Record<string, string>,
    job?: RecompJob
  ): Promise<{
    rom: string | undefined
    inputs: Record<string, string>
    notified: boolean
  }> {
    let notified = false
    const onProgress = (message: string) => {
      notified = true
      if (job) this.setJob(job, { status: 'preparing', message })
    }
    const resolveOne = async (value: string): Promise<string> => {
      const result = await ensureAsciiPathForWindows(value, {
        installDirectory,
        recompId,
        onProgress
      })
      if (result.staged) {
        logInfo(
          `[Recomp] ${recompId}: caminho com caracteres não-ASCII (${basename(value)}) adaptado via ${result.method} para ${result.path}`,
          LogPrefix.Backend
        )
      }
      return result.path
    }
    const safeRom = rom ? await resolveOne(rom) : undefined
    const safeInputs: Record<string, string> = {}
    for (const [key, value] of Object.entries(inputs)) {
      safeInputs[key] = value ? await resolveOne(value) : value
    }
    return { rom: safeRom, inputs: safeInputs, notified }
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
    if (
      prepare.args[0] === SM3DL_PREPARE_MARKER &&
      isSm3dlInstallation(entry.id, root)
    ) {
      const safe = await this.asciiSafeInputs(
        installed.directory,
        entry.id,
        rom,
        {},
        job
      )
      const builtExe = await runSm3dlPrepare(
        root,
        safe.rom,
        (fraction, message) => {
          this.setJob(job, {
            status: 'preparing',
            bytes: Math.round(Math.max(0, Math.min(1, fraction)) * 1000),
            total: 1000,
            message
          })
        }
      )
      installed.executable = builtExe
      this.registerInLibrary(entry, installed)
      return
    }
    const program = await this.findProgram(root, prepare.programs, entry.name)
    if (!program)
      throw new Error('Não encontrei o programa de preparação do recomp.')
    const data = join(installed.directory, 'recompdata')
    const temp = join(installed.directory, '.recomplauncher-tmp')
    await rm(temp, { recursive: true, force: true })
    await mkdir(temp, { recursive: true })
    await mkdir(join(data, 'cache'), { recursive: true })
    const safe = await this.asciiSafeInputs(
      installed.directory,
      entry.id,
      rom,
      inputs,
      job
    )
    if (safe.notified) {
      this.setJob(job, {
        status: 'preparing',
        message: localizeRecompStep(prepare.label)
      })
    }
    const args = fillArgs(prepare.args, root, safe.rom, data, safe.inputs)
    // Opções da preparação que baixam os arquivos da NVIDIA do GitHub da NVIDIA (DLSS, geração de quadros).
    args.push(...(await this.nvidiaOptionArgs(installed.directory, job)))
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.baseEnv(installed.directory),
      ...Object.fromEntries(
        Object.entries(prepare.env).map(([key, value]) => [
          key,
          fillPlaceholders(value, root, safe.rom, data, safe.inputs)
        ])
      ),
      TEMP: temp,
      TMP: temp,
      TMPDIR: temp
    }
    const lines: string[] = []
    try {
      await new Promise<void>((done, fail) => {
        // .exe de janela que só abre o pythonw do pacote: roda o mesmo CLI pelo python.exe,
        // para que os consoles dos filhos fiquem escondidos (hiddenConsole.ts).
        const command = hiddenConsolePrepare(program, args)
        const child = spawnProgram(command.program, command.args, {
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
                message: progress[2]
                  ? localizeRecompStep(progress[2], job.message)
                  : job.message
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
                `A ROM associada não serve para este recomp: ${localizeRecompStep(wrongInput, wrongInput)}`
              )
            )
          else fail(new Error(friendlyPrepareError(code, lines, entry)))
        })
      })
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private baseEnv(directory: string): Record<string, string> {
    const dirs = recompUserDirs(directory)
    return {
      LOCALAPPDATA: dirs.local,
      APPDATA: dirs.roaming,
      TEMP: dirs.temp,
      TMP: dirs.temp,
      RECOMPLAUNCHER: '1',
      RECOMPLAUNCHER_DATA: join(directory, 'recompdata'),
      // Cache (build, shaders) na pasta do recomp, não no disco C: quem segue o padrão XDG (o Longshot procura
      // LONGSHOT_CACHE, depois XDG_CACHE_HOME e só então %LOCALAPPDATA%) grava aqui.
      XDG_CACHE_HOME: join(directory, 'recompdata', 'cache'),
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
    if (!manifest) {
      if (isSm3dlInstallation(installed.id, installed.directory))
        return sm3dlSaveDir(installed.directory)
      return this.ownAppDataSaves(installed)
    }
    let launcher: JsonObject
    try {
      launcher = asObject(JSON.parse(await readFile(manifest, 'utf8')))
    } catch {
      return this.ownAppDataSaves(installed)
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
    if (!options.length) return this.ownAppDataSaves(installed)
    // Caminhos antigos: antes do AppData próprio do recomp, "{local}" e "{appdata}" eram as pastas do Windows. Cada
    // opção ganha a versão antiga logo depois dela: a pasta nova vence quando existe, a antiga ainda é achada
    // (backup e nuvem continuam funcionando) até o Ghost trazê-la para a pasta do recomp.
    const dirs = recompUserDirs(installed.directory)
    for (const [own, system] of [
      [dirs.local, process.env.LOCALAPPDATA],
      [dirs.roaming, process.env.APPDATA]
    ] as const) {
      if (!system) continue
      const ownPath = resolve(own)
      const systemPath = resolve(system)
      if (systemPath.toLowerCase() === ownPath.toLowerCase()) continue
      for (let index = options.length - 1; index >= 0; index--) {
        const option = resolve(options[index])
        if (option.toLowerCase().startsWith(ownPath.toLowerCase() + sep))
          options.splice(
            index + 1,
            0,
            systemPath + option.slice(ownPath.length)
          )
      }
    }
    // Curinga no caminho ("{data}/user*/save", MK8-online): vale a pasta que existe de verdade. Sem expandir, o
    // backup ficava apontando para uma pasta chamada "user*", que nunca existe.
    for (let index = 0; index < options.length; index++)
      if (options[index].includes('*'))
        options[index] =
          (await expandWildcard(options[index])) || options[index]
    // Uma pasta que já existe vence; arquivo solto (ex.: mouse_sens.txt) vale pela pasta dele.
    const existing = options.find((path) => existsSync(path))
    const chosen = existing || options[0]
    return /\.[a-z0-9]{2,4}$/i.test(basename(chosen)) ? dirname(chosen) : chosen
  }

  /**
   * Recomp que não diz onde salva (YATMB, NewSnap): o AppData dele agora é só dele (recompdata/roaming e
   * recompdata/local), então o que ele gravar ali é dele. Vale a primeira dessas pastas com arquivos de save (o
   * lixo, como cache e logs, não conta e nem entra no backup). Antes do primeiro save, nada: a detecção normal do
   * Ghost continua valendo e a próxima abertura do Ghost tenta de novo.
   */
  private async ownAppDataSaves(
    installed: RecompInstalled
  ): Promise<string | undefined> {
    const dirs = recompUserDirs(installed.directory)
    for (const folder of [dirs.roaming, dirs.local])
      if ((await saveFiles(folder).catch((): string[] => [])).length)
        return folder
    return undefined
  }

  /** Liga o GhostShield Saves (backup do Ghost) a cada recomp instalado, com a pasta do projeto. */
  private async syncSaves(only?: string, backupNow = false) {
    const library = libraryStore.get('games', [])
    for (const installed of Object.values(this.state.installed)) {
      if (only && installed.id !== only) continue
      const game = library.find((item) => item.app_name === installed.appName)
      if (!game) continue
      const savePath = await this.savePathFor(installed).catch(() => undefined)
      if (!savePath) continue
      try {
        const changed = await ExternalGames.getInstance().setKnownSavePath(
          installed.appName,
          game,
          savePath,
          'Pasta de saves informada pelo recomplauncher.json do projeto'
        )
        // Pasta achada agora (primeiro save de um recomp que não informa onde salva): primeiro backup já, local e
        // depois nuvem, sem esperar a próxima partida.
        if (changed && backupNow)
          await ExternalGames.getInstance().action({
            type: 'backup',
            installationId: changed
          })
      } catch (error) {
        logWarning(
          `[Recomp] Não consegui ligar o GhostShield Saves de ${installed.id}: ${String(error)}`,
          LogPrefix.Backend
        )
      }
    }
  }

  private dlssGpu?: Promise<boolean>
  /** NVIDIA DLSS conferido, quando a opção está ligada e o PC tem placa RTX; senão undefined (o recomp segue sem). */
  private async dlssFile(job?: RecompJob): Promise<DlssFile | undefined> {
    if (this.state.settings.dlssAuto === false) return undefined
    this.dlssGpu ??= hasNvidiaRtx()
    if (!(await this.dlssGpu)) return undefined
    if (job)
      this.setJob(job, {
        status: 'preparing',
        message: 'Conferindo o NVIDIA DLSS (GitHub oficial da NVIDIA)…'
      })
    try {
      const dlss = await ensureDlss(join(this.root, 'runtimes'))
      logInfo(
        `[Recomp] NVIDIA DLSS ${dlss.version || ''} pronto: ${dlss.file} (SHA-256 ${dlss.sha256}, ${dlss.size} bytes, assinado por ${dlss.signer}, de ${dlss.source})`,
        LogPrefix.Backend
      )
      return dlss
    } catch (error) {
      logWarning(
        `[Recomp] NVIDIA DLSS não instalado: ${String(error)}`,
        LogPrefix.Backend
      )
      return undefined
    }
  }

  private async manifestJson(
    directory: string
  ): Promise<{ file: string; json: JsonObject } | undefined> {
    const file = await this.launcherManifest(directory)
    if (!file) return undefined
    try {
      return { file, json: asObject(JSON.parse(await readFile(file, 'utf8'))) }
    } catch {
      return undefined
    }
  }

  /** Argumentos das opções de preparação da NVIDIA (só com DLSS ligado e placa RTX). */
  private async nvidiaOptionArgs(
    directory: string,
    job?: RecompJob
  ): Promise<string[]> {
    const manifest = await this.manifestJson(directory)
    const options = nvidiaPrepareOptions(asObject(manifest?.json.prepare))
    if (!options.length || this.state.settings.dlssAuto === false) return []
    this.dlssGpu ??= hasNvidiaRtx()
    if (!(await this.dlssGpu)) return []
    if (job)
      logInfo(
        `[Recomp] ${job.id}: opções da NVIDIA ligadas na preparação: ${options.map((option) => `${option.label} (licença ${option.license})`).join('; ')}`,
        LogPrefix.Backend
      )
    return options.flatMap((option) => option.args)
  }

  /**
   * Coloca o NVIDIA DLSS onde o recomp espera ("destination" do manifesto, ex.: nvngx_dlss.dll ao lado do jogo).
   * Devolve true quando o arquivo certo está lá.
   */
  private async applyDlss(
    installed: RecompInstalled,
    job?: RecompJob
  ): Promise<boolean> {
    const manifest = await this.manifestJson(installed.directory)
    const inputs = Array.isArray(manifest?.json.inputs)
      ? (manifest.json.inputs as JsonObject[])
      : []
    const targets = inputs
      .filter(
        (input) => isDlssInput(input) && typeof input.destination === 'string'
      )
      .map((input) =>
        resolve(dirname(manifest!.file), String(input.destination))
      )
      .filter((target) => inside(dirname(manifest!.file), target))
    if (!targets.length) return false
    const dlss = await this.dlssFile(job)
    if (!dlss) return false
    for (const target of targets) {
      const same =
        existsSync(target) &&
        createHash('sha256')
          .update(await readFile(target))
          .digest('hex') === dlss.sha256
      if (!same) {
        await copyFile(dlss.file, target)
        logInfo(
          `[Recomp] ${installed.id}: NVIDIA DLSS copiado para ${target}`,
          LogPrefix.Backend
        )
      }
    }
    return true
  }

  /** Painel "Extras e mods" de um recomp instalado. */
  async extras(id: string): Promise<RecompExtras> {
    const installed = this.state.installed[id]
    if (!installed) throw new Error('Recomp não instalado.')
    const manifest = await this.manifestJson(installed.directory)
    const root = manifest ? dirname(manifest.file) : installed.directory
    const fill = (value: string) =>
      resolve(
        fillPlaceholders(
          value,
          root,
          installed.rom,
          join(installed.directory, 'recompdata')
        )
      )
    const launcher = manifest?.json
    const inputs = Array.isArray(launcher?.inputs)
      ? (launcher.inputs as JsonObject[])
      : []
    const wanted =
      inputs.some((input) => isDlssInput(input)) ||
      nvidiaPrepareOptions(asObject(launcher?.prepare)).length > 0
    this.dlssGpu ??= hasNvidiaRtx()
    const gpu = await this.dlssGpu
    const enabled = this.state.settings.dlssAuto !== false
    let dlss: RecompExtras['dlss'] = { wanted, gpu, enabled, applied: false }
    const metaFile = join(
      this.root,
      'runtimes',
      'nvidia-dlss',
      'nvngx_dlss.json'
    )
    if (wanted && existsSync(metaFile)) {
      try {
        const meta = JSON.parse(await readFile(metaFile, 'utf8')) as DlssFile
        dlss = {
          ...dlss,
          file: meta.file,
          sha256: meta.sha256,
          version: meta.version
        }
      } catch {
        // sem cópia conferida ainda
      }
    }
    if (wanted && dlss.file) {
      const targets = inputs
        .filter(
          (input) => isDlssInput(input) && typeof input.destination === 'string'
        )
        .map((input) => resolve(root, String(input.destination)))
      dlss.applied = targets.length
        ? targets.every((target) => existsSync(target))
        : !!installed.prepared
    }
    // README(s) do recomp: mods da comunidade e gerenciador próprio.
    let readme = ''
    for (const folder of [root, installed.directory])
      for (const name of ['README.md', 'README.txt', 'readme.md', 'Readme.md'])
        if (existsSync(join(folder, name)))
          readme += `\n${await readFile(join(folder, name), 'utf8').catch(() => '')}`
    const modsFolders = modsFoldersOf(launcher, fill)
    for (const folder of [...modsFolders, join(root, 'mods')])
      if (existsSync(join(folder, 'README.txt')))
        readme += `\n${await readFile(join(folder, 'README.txt'), 'utf8').catch(() => '')}`
    const community: RecompCommunityMod[] = communityModsFromReadme(readme).map(
      (mod) => ({
        ...mod,
        installTo: modsFolders[0]
      })
    )
    const thunderstore = asObject(launcher?.mods).thunderstore
    if (typeof thunderstore === 'string' && /^[\w-]+$/.test(thunderstore))
      community.unshift({
        name: `Mods da comunidade ${thunderstore} no Thunderstore`,
        url: `https://thunderstore.io/c/${thunderstore}/`,
        site: 'Thunderstore',
        installTo: modsFolders[0]
      })
    const gamebanana = asObject(launcher?.mods).gamebanana
    if (typeof gamebanana === 'number' || typeof gamebanana === 'string')
      community.unshift({
        name: 'Mods do jogo no GameBanana',
        url: `https://gamebanana.com/games/${gamebanana}`,
        site: 'GameBanana'
      })
    return {
      id,
      dlss,
      modsFolders,
      community,
      ownManager: ownModManagerHint(readme),
      installed: installed.mods || []
    }
  }

  /**
   * Instala um mod que o usuário baixou: ele escolhe o arquivo (.zip/.7z/.rar), o Ghost anota SHA-256 e tamanho e
   * extrai numa pasta própria dentro da pasta de mods do recomp. Nada do pacote é executado.
   */
  async installMod(
    id: string,
    source?: string,
    folderIndex = 0
  ): Promise<RecompInstalledMod | undefined> {
    const installed = this.state.installed[id]
    if (!installed) throw new Error('Recomp não instalado.')
    const extras = await this.extras(id)
    const modsFolder = extras.modsFolders[folderIndex] || extras.modsFolders[0]
    if (!modsFolder)
      throw new Error('Este recomp não tem pasta de mods declarada.')
    const picked = await dialog.showOpenDialog({
      title: 'Escolha o arquivo do mod que você baixou',
      properties: ['openFile'],
      filters: [
        {
          name: 'Mod (.zip, .7z, .rar, .nrm)',
          extensions: ['zip', '7z', 'rar', 'nrm']
        }
      ]
    })
    const file = picked.filePaths[0]
    if (picked.canceled || !file) return undefined
    const size = (await stat(file)).size
    const sha256 = createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
    let folder = join(modsFolder, modFolderName(file))
    if (!inside(modsFolder, folder)) throw new Error('Nome de mod inválido.')
    await mkdir(modsFolder, { recursive: true })
    let names: string[] = []
    if (looseModFile(file)) {
      // Mod do N64Recomp (.nrm): vai solto na pasta de mods.
      folder = join(modsFolder, basename(file))
      await copyFile(file, folder)
      names = [basename(file)]
    } else {
      await mkdir(folder, { recursive: true })
      names = (await extractGame(file, folder)) || []
      // Pacote do Thunderstore com .nrm: os .nrm vão soltos na pasta de mods (é onde o recomp procura).
      const nrms = names.filter((name) => looseModFile(name))
      if (nrms.length) {
        for (const name of nrms) {
          const from = join(folder, name)
          const to = join(modsFolder, basename(name))
          if (existsSync(from) && inside(modsFolder, to)) await rename(from, to)
        }
        await rm(folder, { recursive: true, force: true })
        folder = join(modsFolder, basename(nrms[0]))
      }
    }
    // Pacote com uma pasta só dentro (o comum): sobe o conteúdo para não ficar mods/Mod/Mod/...
    const entries =
      existsSync(folder) && (await stat(folder)).isDirectory()
        ? await readdir(folder, { withFileTypes: true })
        : []
    if (entries.length === 1 && entries[0].isDirectory()) {
      const inner = join(folder, entries[0].name)
      for (const item of await readdir(inner))
        await rename(join(inner, item), join(folder, item))
      await rm(inner, { recursive: true, force: true })
    }
    const programs = programsIn(names)
    const record: RecompInstalledMod = {
      name: modFolderName(file),
      file: basename(file),
      sha256,
      size,
      folder,
      installedAt: new Date().toISOString(),
      source,
      programs: programs.length ? programs : undefined
    }
    installed.mods = [
      ...(installed.mods || []).filter((mod) => mod.folder !== folder),
      record
    ]
    this.save()
    this.emit()
    logInfo(
      `[Recomp] ${id}: mod instalado de ${file} (SHA-256 ${sha256}, ${size} bytes) em ${folder}${source ? `; origem ${source}` : ''}${programs.length ? `; contém programas (não executados): ${programs.join(', ')}` : ''}`,
      LogPrefix.Backend
    )
    return record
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
    if (!manifest) {
      if (isSm3dlInstallation(entry.id, directory))
        return { entry: applySm3dlRecipe(entry), root: directory }
      return { entry, root: directory }
    }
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
      fromManifest({ launcher }, local, entry.packageGameId)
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

  /** Programa do manifesto que já existe na pasta (sem adivinhar outro .exe). */
  private async listedProgram(
    directory: string,
    programs: string[]
  ): Promise<string | undefined> {
    for (const program of programs.filter(
      (item) => !/\.(sh|appimage)$/i.test(item) && !item.includes('.app/')
    )) {
      const path = resolve(directory, program)
      if (inside(directory, path) && existsSync(path)) return path
    }
    return undefined
  }

  /**
   * Instala a release que veio como instalador padrão: Inno/NSIS em modo silencioso com destino na pasta do
   * recomp; MSI por extração administrativa (msiexec /a), trazendo para cima a pasta do programa. Depois o
   * instalador vai para .ghost-installer (as buscas de .exe ignoram pastas com ponto), para nunca virar o
   * programa do card.
   */
  private async runReleaseInstaller(
    kind: InstallerKind,
    installer: string,
    directory: string,
    work: string,
    programs: string[],
    job: RecompJob,
    signal: AbortSignal
  ) {
    this.setJob(job, {
      status: 'extracting',
      message: `Instalando ${basename(installer)} em modo silencioso (sem janelas)…`
    })
    logInfo(
      `[Recomp] ${basename(directory)}: release é instalador ${kind}; rodando ${basename(installer)} em modo silencioso em ${directory}.`,
      LogPrefix.Backend
    )
    if (kind === 'msi') {
      const extracted = join(work, 'msi')
      await mkdir(extracted, { recursive: true })
      await runUnattended(kind, installer, extracted, signal)
      const folder = await msiProgramFolder(extracted, programs)
      if (!folder)
        throw new Error(
          `O pacote ${basename(installer)} foi extraído, mas não tem o programa do jogo.`
        )
      await cp(folder, directory, { recursive: true, force: true })
    } else await runUnattended(kind, installer, directory, signal)
    signal.throwIfAborted()
    const keep = join(directory, '.ghost-installer')
    await rm(keep, { recursive: true, force: true }).catch(() => undefined)
    await mkdir(keep, { recursive: true })
    await rename(installer, join(keep, basename(installer))).catch(
      () => undefined
    )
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
    // Kit de instalação (ex.: HWDER Setup.exe): o jogo só existe depois do setup, que vira o programa.
    if (!useful.length) return pickSetupProgram(directory, exes)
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
      title:
        userTitle(installed.appName) ||
        previous?.title ||
        (entry.packageId ? entry.game : entry.name),
      art_cover: previous?.art_cover || entry.cover || entry.hero || '',
      art_square: previous?.art_square || entry.cover || '',
      // Capas verticais de Recomp já possuem o título/logo na própria arte; nunca sobrepor art_logo no meio da capa.
      art_logo: undefined,
      art_background: previous?.art_background || entry.hero,
      art_icon: previous?.art_icon || entry.icon,
      description: previous?.description || entry.blurb,
      developer: entry.author || previous?.developer,
      install: {
        ...previous?.install,
        executable: installed.executable,
        install_path: installed.directory,
        platform: 'Windows',
        is_dlc: false,
        recompId: entry.id,
        recompName: entry.name,
        recompOrigin: entry.origin,
        recompOriginName: entry.originName,
        recompRepoUrl:
          entry.repoUrl ||
          (entry.repo ? `https://github.com/${entry.repo}` : undefined)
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

  /** `confirmed`: o usuário já confirmou no modal do Ghost; sem ele, pergunta na caixa do sistema (chamadas antigas). */
  async uninstall(id: string, confirmed = false): Promise<RecompState> {
    const installed = this.state.installed[id]
    if (!installed) return this.getState()
    if (confirmed) {
      await this.removeInstallation(id)
      return this.getState()
    }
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
    await this.removeInstallation(id)
    return this.getState()
  }

  /** Apaga a pasta (só com o marcador do Ghost), tira o card da Biblioteca e esquece a instalação. */
  private async removeInstallation(id: string) {
    const installed = this.state.installed[id]
    if (!installed) return
    const marker = join(installed.directory, MARKER)
    if (existsSync(marker)) {
      const data = JSON.parse(readFileSync(marker, 'utf8')) as { id?: string }
      if (data.id === id) {
        // Recomp que veio como instalador Inno/NSIS: tira o registro do Windows antes de apagar a pasta.
        await runSilentUninstaller(installed.directory)
        await rm(installed.directory, { recursive: true, force: true })
        for (const extraStage of asciiStageDirs(installed.directory, id))
          await rm(extraStage, { recursive: true, force: true }).catch(
            () => undefined
          )
      }
    }
    libraryStore.set(
      'games',
      libraryStore
        .get('games', [])
        .filter((game) => game.app_name !== installed.appName)
    )
    this.forgetInstallation(id)
    try {
      sendFrontendMessage('refreshLibrary', 'sideload')
    } catch {
      /* janela fechada */
    }
    this.emit()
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
    const program = entry
      ? (await this.findProgram(root, entry.programs, entry.name)) ||
        installed.executable
      : installed.executable
    // Kit de instalação (HWDER Setup.exe): abre o jogo compilado quando ele é da versão instalada; senão o setup.
    const executable =
      (isSetupProgram(program) && setupKitGame(id, installed.directory)) ||
      program
    if (!existsSync(executable))
      throw new Error(
        'O executável do recomp não foi encontrado. Reinstale pela aba Recomp.'
      )
    // O executável guardado na instalação pode ser de antes da preparação (o SPR ficou com bin\ninja.exe): o
    // programa que o recomp manda abrir vence, e o card da Biblioteca passa a mostrar o certo.
    if (
      catalogEntry &&
      resolve(executable).toLowerCase() !==
        resolve(installed.executable).toLowerCase()
    ) {
      installed.executable = executable
      this.registerInLibrary(catalogEntry, installed)
      this.save()
    }
    const env = { ...this.baseEnv(installed.directory) }
    for (const folder of [
      env.XDG_CACHE_HOME,
      env.LOCALAPPDATA,
      env.APPDATA,
      env.TEMP
    ])
      await mkdir(folder, { recursive: true })
    if (catalogEntry) await this.adoptUserData(installed, catalogEntry)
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
    if (rom?.incompatible) throw new Error(incompatibleRomMessage(entry, rom))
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
    // Disco 2 / outro jogo citado nos argumentos de abertura: o que o Ghost já achou, ou procura agora.
    const cited = new Set(
      [...entry.args, ...Object.values(entry.env)].flatMap((value) =>
        [...value.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)].map(
          (match) => match[1]
        )
      )
    )
    let inputs: Record<string, string> = {}
    if (entry.autoInputs?.some((input) => cited.has(input.id))) {
      const saved = installed.inputs || {}
      inputs = entry.autoInputs.every(
        (input) =>
          !cited.has(input.id) ||
          (saved[input.id] && existsSync(saved[input.id]))
      )
        ? saved
        : await this.autoInputValues(entry, rom?.path)
      installed.inputs = inputs
      this.save()
    }
    // Arquivos extras escolhidos pelo usuário (módulos do PS4, disco 2...): o que o Ghost achou sozinho vence.
    inputs = { ...this.manualInputValues(entry.id), ...inputs }
    const safe = await this.asciiSafeInputs(
      installed.directory,
      entry.id,
      romPath,
      inputs
    )
    const args = fillArgs(
      entry.args,
      root,
      safe.rom,
      env.RECOMPLAUNCHER_DATA,
      safe.inputs
    )
    if (entry.romHow === 'flag' && entry.romFlag && safe.rom)
      args.push(entry.romFlag, safe.rom)
    if (entry.romHow === 'self' && !args.length)
      args.push(...(await steelTempleSetupArgs(executable)))
    for (const [key, value] of Object.entries(entry.env))
      env[key as keyof typeof env] = fillPlaceholders(
        value,
        root,
        safe.rom,
        env.RECOMPLAUNCHER_DATA,
        safe.inputs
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
