/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call --
  pc-catalog.json é JSON externo sem tipo; cada campo é conferido antes de entrar em RecompEntry. */
/**
 * Catálogo de recomps do RecompLauncher (https://github.com/elripalda/RecompLauncher, GPL-3.0).
 *
 * O site do RecompLauncher publica `pc-catalog.json`, regerado a cada release dos recomps
 * listados. O Ghost baixa esse arquivo, guarda em cache e o reduz para o que precisa:
 * onde baixar o build Windows, como o jogo recebe a ROM e como iniciá-lo.
 * A lógica de leitura do `recomplauncher.json` de cada jogo foi adaptada da documentação
 * pública do projeto (docs/DEVELOPERS.md e docs/SETUP-INPUTS.md).
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'graceful-fs'
import { join } from 'path'
import type { RecompEntry, RecompRomHow } from 'common/types/recomp'
import { logWarning, LogPrefix } from 'backend/logger'

export const RECOMP_CATALOG_URL = 'https://recomplauncher.com/pc-catalog.json'
export const RECOMP_CATALOG_TTL_MS = 6 * 60 * 60 * 1000
const USER_AGENT = 'GhostGamesLauncher-Recomp/1.0'

/** Consoles sem ROM/imagem de disco (ports de PC, celular, outros) ficam de fora. */
const SKIPPED_ORIGINS = new Set(['pc', 'mobile', 'other'])

/** Extensões padrão quando o recomp não declara as suas. */
export const ORIGIN_EXTENSIONS: Record<string, string[]> = {
  n64: ['z64', 'n64', 'v64'],
  snes: ['sfc', 'smc'],
  nes: ['nes'],
  gb: ['gb'],
  gbc: ['gbc', 'gb'],
  gba: ['gba'],
  ds: ['nds'],
  '3ds': ['3ds', 'cci', 'cia'],
  vb: ['vb', 'vboy'],
  gc: ['iso', 'rvz', 'gcm', 'ciso', 'gcz'],
  wii: ['iso', 'rvz', 'wbfs', 'wia'],
  wiiu: ['wud', 'wux', 'rpx'],
  switch: ['nup', 'nsp', 'xci'],
  switch2: ['nup', 'nsp', 'xci'],
  ps1: ['chd', 'cue', 'bin', 'iso', 'pbp'],
  ps2: ['iso', 'chd'],
  ps3: ['iso', 'pkg'],
  ps4: ['pkg'],
  ps5: ['pkg'],
  psp: ['iso', 'cso'],
  vita: ['vpk'],
  xbox: ['iso', 'xiso'],
  x360: ['iso', 'xex'],
  xone: ['iso'],
  xseries: ['iso'],
  genesis: ['md', 'gen', 'bin', 'smd'],
  s32x: ['32x'],
  gg: ['gg'],
  saturn: ['chd', 'cue', 'iso'],
  dc: ['chd', 'gdi', 'cdi'],
  arcade: ['zip'],
  cdi: ['chd', 'cue', 'iso'],
  amiga: ['adf', 'lha', 'ipf'],
  pce: ['pce', 'chd', 'cue']
}

interface RawCatalog {
  updated?: string
  apps?: Array<Record<string, any>>
  origins?: Array<{ id: string; name: string }>
  /** Um por jogo: o recomp recomendado (`pick`) e o porquê (`why`, com a aprovação dos jogadores). */
  titles?: Record<string, { pick?: string; why?: string }>
  /**
   * Recomps que pedem uma versão mínima do RecompLauncher (ex.: Longshot, Hookshot, Rekarina).
   * `min: 99.0.0` é o jeito do RecompLauncher de esconder (Android, ainda não lançados).
   */
  apps_min?: Array<{ min?: string; apps?: Array<Record<string, any>> }>
  /** Id antigo → id novo, quando um projeto troca de id no catálogo. */
  replaced?: Record<string, string>
}

/** Grupo de `apps_min` liberado? Só o "99.0.0" (escondido) fica de fora. */
const visibleMinGroup = (min?: string) =>
  Number.parseInt(String(min || '0'), 10) < 99

/** Todos os recomps que o RecompLauncher mostra: `apps` e os grupos visíveis de `apps_min`. */
export function catalogApps(raw: RawCatalog): Array<Record<string, any>> {
  const groups = Array.isArray(raw.apps_min) ? raw.apps_min : []
  return [
    ...(Array.isArray(raw.apps) ? raw.apps : []),
    ...groups
      .filter((group) => visibleMinGroup(group?.min))
      .flatMap((group) => (Array.isArray(group.apps) ? group.apps : []))
  ]
}

/** Listas do catálogo que o Ghost conhece (lidas ou ignoradas de propósito). */
const KNOWN_KEYS = new Set([
  'catalogVersion',
  'platform',
  'updated',
  'apps',
  'apps_min',
  'origins',
  'developers',
  'titles',
  'banner',
  'bannerInfo',
  'banners',
  'labels',
  'replaced',
  'android'
])

/**
 * Proteção contra perder recomps em silêncio quando o RecompLauncher muda o catálogo:
 * todo projeto citado num jogo (`titles[].pc`) precisa estar numa lista que o Ghost lê, e
 * listas novas no topo do arquivo geram aviso.
 */
function coverageWarning(raw: RawCatalog): string | undefined {
  const { missing, unknownKeys } = catalogCoverage(raw)
  const parts = [
    missing.length
      ? `${missing.length} recomp(s) citados pelo RecompLauncher não estão em nenhuma lista que o Ghost lê (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''})`
      : '',
    unknownKeys.length
      ? `o catálogo tem listas novas que o Ghost ainda não conhece (${unknownKeys.join(', ')})`
      : ''
  ].filter(Boolean)
  if (!parts.length) return undefined
  const text = `Catálogo do RecompLauncher mudou: ${parts.join('; ')}. Atualize o Ghost ou avise o desenvolvedor.`
  logWarning([`[Recomp] ${text}`], LogPrefix.Backend)
  return text
}

export function catalogCoverage(raw: RawCatalog): {
  missing: string[]
  unknownKeys: string[]
} {
  const read = new Set(catalogApps(raw).map((app) => String(app?.id)))
  const hidden = new Set(
    (Array.isArray(raw.apps_min) ? raw.apps_min : [])
      .filter((group) => !visibleMinGroup(group?.min))
      .flatMap((group) => (Array.isArray(group.apps) ? group.apps : []))
      .map((app) => String(app?.id))
  )
  const replacedIds = new Set(Object.keys(raw.replaced || {}))
  const titles = Array.isArray(raw.titles)
    ? raw.titles
    : Object.values(raw.titles || {})
  const missing = [
    ...new Set(
      titles
        .flatMap((title: any) => (Array.isArray(title?.pc) ? title.pc : []))
        .map(String)
        .filter(
          (id: string) =>
            !read.has(id) && !hidden.has(id) && !replacedIds.has(id)
        )
    )
  ]
  // Só listas/objetos novos podem esconder recomps; chaves simples (ex.: `boot_all: true`) são ajustes do
  // app RecompLauncher e não mudam o que o Ghost lê.
  const unknownKeys = Object.entries(raw as Record<string, unknown>)
    .filter(
      ([key, value]) =>
        !KNOWN_KEYS.has(key) && value !== null && typeof value === 'object'
    )
    .map(([key]) => key)
  return { missing, unknownKeys }
}

/** Página e nome do site do projeto, conforme o host do catálogo. */
export function projectHost(
  app: Record<string, any>
): Pick<RecompEntry, 'host' | 'repoUrl' | 'hostName'> {
  const repo = String(app.repo || '')
  const host =
    app.host === 'gitlab'
      ? 'gitlab'
      : app.host === 'forgejo'
        ? 'forgejo'
        : 'github'
  if (host === 'gitlab')
    return { host, repoUrl: `https://gitlab.com/${repo}`, hostName: 'GitLab' }
  if (host === 'forgejo')
    return { host, repoUrl: `https://${repo}`, hostName: repo.split('/')[0] }
  return { host, repoUrl: `https://github.com/${repo}`, hostName: 'GitHub' }
}

/** Sobe quando o formato normalizado muda: o cache antigo é baixado de novo, sem ETag. */
const CACHE_SCHEMA = 7

interface CatalogCache {
  schema?: number
  updated?: string
  fetchedAt: string
  etag?: string
  origins: Array<{ id: string; name: string }>
  entries: RecompEntry[]
  /** Id antigo → id novo (projetos que trocaram de id no RecompLauncher). */
  replaced?: Record<string, string>
  /** Aviso quando o catálogo cita recomps que o Ghost não achou ou traz listas novas. */
  warning?: string
}

const asArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === 'string' && item.length > 0
      )
    : typeof value === 'string' && value
      ? [value]
      : []

const asEnv = (value: unknown): Record<string, string> => {
  const env: Record<string, string> = {}
  if (value && typeof value === 'object' && !Array.isArray(value))
    for (const [key, raw] of Object.entries(value))
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof raw === 'string')
        env[key] = raw
  return env
}

const usesInput = (values: string[], id: string) =>
  values.some(
    (value) =>
      value.includes(`{input:${id}}`) ||
      (id === 'game' && value.includes('{game}'))
  )

const inputPlaceholders = (values: string[]) =>
  new Set(
    values.flatMap((value) =>
      [...value.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)].map((match) => match[1])
    )
  )

/** Lê o `recomplauncher.json` (campo `launcher` do catálogo) no formato atual ou no legado (`game`). */
export function fromManifest(app: Record<string, any>, entry: RecompEntry) {
  const manifest = app.launcher as Record<string, any>
  const start = manifest.start || {}
  const prepare = manifest.prepare
  entry.programs = asArray(start.program)
  entry.args = asArray(start.args)
  entry.env = asEnv(start.env)
  if (prepare && asArray(prepare.program).length)
    entry.prepare = {
      programs: asArray(prepare.program),
      args: asArray(prepare.args),
      env: asEnv(prepare.env),
      label: typeof prepare.label === 'string' ? prepare.label : undefined,
      done: asArray(prepare.done)
    }

  let inputs: Array<Record<string, any>> = Array.isArray(manifest.inputs)
    ? manifest.inputs
    : []
  if (!inputs.length && manifest.game && typeof manifest.game === 'object') {
    const legacy = manifest.game
    const kind = String(legacy.kind || '')
    inputs = [
      {
        id: 'game',
        label: legacy.label,
        check: legacy.check,
        dumps: legacy.dumps,
        into: legacy.into,
        name: legacy.name,
        formats: [
          ...(kind === 'folder' ? [] : [{ type: 'file' }]),
          ...(kind === 'folder' || kind === 'iso_or_folder'
            ? [{ type: 'folder' }]
            : [])
        ]
      }
    ]
  }
  const game =
    inputs.find((input) => input.id === 'game') ||
    inputs.find((input) => input.role === 'game') ||
    inputs.find((input) => input.id === 'rom') ||
    inputs.find((input) => input.role === 'disc')
  const commandLine = [
    ...entry.args,
    ...Object.values(entry.env),
    ...(entry.prepare?.args || []),
    ...Object.values(entry.prepare?.env || {})
  ]

  if (game) {
    const formats: Array<Record<string, any>> = Array.isArray(game.formats)
      ? game.formats
      : [{ type: 'file' }]
    // Formatos que exigem chaves (xci/nsp) ficam de fora: o .nup não pede nada além da ROM.
    const plain = formats.filter((format) => !asArray(format.requires).length)
    const usable = plain.length ? plain : formats
    entry.romExtensions = [
      ...new Set(
        usable.flatMap((format) =>
          asArray(format.extensions).map((ext) => ext.toLowerCase())
        )
      )
    ]
    entry.romAcceptsFolder = usable.some((format) => format.type === 'folder')
    entry.romLabel =
      typeof game.label === 'string' ? game.label : entry.romLabel
    const check = game.check || {}
    const ids = [
      ...asArray(check.ids),
      ...asArray(check.iso9660),
      ...asArray(check.n64_id)
    ]
    if (ids.length) entry.romIds = ids
    // Só pasta, e a pasta é a do jogo de Switch extraído (exefs/romfs): o Ghost extrai o .nsp/.xci numa cópia.
    const onlyFolder =
      formats.length > 0 && formats.every((format) => format.type === 'folder')
    const switchFs =
      /^(exefs|romfs)\//i.test(String(check.file || '')) ||
      typeof check.nup_build_id === 'string' ||
      /\bexefs\b/i.test(String(game.label || ''))
    if (onlyFolder && switchFs)
      entry.romSwitchFs = {
        buildIds: asArray(check.nup_build_id).map((id) => id.toLowerCase())
      }
    if (Array.isArray(game.dumps))
      entry.romDumps = game.dumps
        .filter(
          (dump: any) =>
            dump &&
            (typeof dump.size === 'number' || typeof dump.crc32 === 'string')
        )
        .map((dump: any) => ({
          name: dump.name,
          size: dump.size,
          crc32: dump.crc32?.toLowerCase()
        }))
    if (usesInput(commandLine, game.id)) entry.romHow = 'args'
    else if (typeof game.into === 'string') {
      entry.romHow = 'folder'
      entry.romFolder = game.into
      entry.romName = typeof game.name === 'string' ? game.name : undefined
    } else entry.romHow = 'self'
  } else entry.romHow = 'none'

  // Jogo de Switch: o prod.keys e a atualização o Ghost acha sozinho (pastas dos emuladores e pasta de ROMs).
  const switchGame =
    !!game &&
    (Array.isArray(game.formats) ? game.formats : []).some((format: any) =>
      asArray(format.extensions).some((ext) => /^(nsp|xci|nsz|xcz)$/i.test(ext))
    )
  const autoInputs = inputs.flatMap(
    (input): NonNullable<RecompEntry['autoInputs']> => {
      if (input === game || typeof input.id !== 'string') return []
      const label = typeof input.label === 'string' ? input.label : undefined
      if (
        input.role === 'key' &&
        (input.shared === 'switch.prod-keys' || /prod\.keys/i.test(label || ''))
      )
        return [{ id: input.id, kind: 'switch-keys' as const, label }]
      if (input.role === 'update' && switchGame)
        return [
          {
            id: input.id,
            kind: 'switch-update' as const,
            label,
            versions: [...new Set(label?.match(/\b\d+\.\d+\.\d+\b/g) || [])],
            ...(input.optional ? { optional: true } : {})
          }
        ]
      return []
    }
  )
  if (autoInputs.length) entry.autoInputs = autoInputs
  const automatic = new Set(autoInputs.map((input) => input.id))

  // Outros arquivos que o jogo exige e o Ghost não consegue escolher sozinho.
  const requiredByFormat = new Set(
    inputs.flatMap((input) =>
      (Array.isArray(input.formats) ? input.formats : []).flatMap(
        (format: any) => asArray(format.requires)
      )
    )
  )
  const referenced = inputPlaceholders(commandLine)
  entry.extraInputs = inputs
    .filter(
      (input) =>
        input !== game &&
        !input.optional &&
        !automatic.has(input.id) &&
        !requiredByFormat.has(input.id) &&
        input.role !== 'dlc'
    )
    .filter(
      (input) =>
        referenced.has(input.id) ||
        input.role === 'disc' ||
        input.role === 'key' ||
        input.into
    )
    .map((input) => String(input.label || input.id))
  if (game?.id) referenced.delete(game.id)
  for (const id of automatic) referenced.delete(id)
  for (const input of inputs)
    if (input.optional || requiredByFormat.has(input.id))
      referenced.delete(input.id)
  if (entry.extraInputs.length || referenced.size) {
    entry.supported = false
    entry.unsupportedReason = entry.extraInputs.length
      ? `Pede arquivos extras além da ROM: ${entry.extraInputs.join('; ')}`
      : 'Pede arquivos extras além da ROM.'
  }
}

/** Jogos sem `recomplauncher.json`: usa o resumo `boot` que o catálogo monta. */
function fromBoot(app: Record<string, any>, entry: RecompEntry) {
  const boot = app.boot as Record<string, any>
  entry.programs = asArray(boot.start)
  entry.args = asArray(boot.args)
  const files = boot.files || {}
  entry.romLabel = typeof files.what === 'string' ? files.what : entry.romLabel
  entry.romAcceptsFolder = files.accepts === 'folder'
  switch (files.how) {
    case 'flag':
      entry.romHow = 'flag'
      entry.romFlag = typeof files.flag === 'string' ? files.flag : undefined
      if (!entry.romFlag) entry.romHow = 'self'
      break
    case 'folder':
      entry.romHow = 'folder'
      entry.romFolder = typeof files.folder === 'string' ? files.folder : '.'
      break
    case 'none':
      entry.romHow = 'none'
      break
    default:
      entry.romHow = 'self'
  }
  if (boot.kind === 'installer') {
    entry.supported = false
    entry.unsupportedReason =
      'O recomp é distribuído como instalador; instale pelo próprio instalador.'
  }
}

const optionalNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined
const optionalText = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/** Avaliações e ficha do projeto, para o card de detalhes no padrão das outras lojas. */
function projectDetails(
  app: Record<string, any>,
  why?: string
): Partial<RecompEntry> {
  const about =
    app.about && typeof app.about === 'object' ? app.about : undefined
  const approval = why ? /(\d{1,3})%\s*from players/i.exec(why) : null
  const handheld =
    app.handheld && typeof app.handheld === 'object' ? app.handheld : undefined
  return {
    recommended: why !== undefined,
    firstReleasedAt: optionalText(app.first),
    releaseCount: optionalNumber(app.releases),
    issues: optionalNumber(app.issues),
    players: optionalNumber(app.players),
    playersApproval: approval ? Number(approval[1]) : undefined,
    highlights: why
      ? why
          .split('·')
          .map((part) => part.trim())
          .filter((part) => part && !/from players/i.test(part))
      : undefined,
    handheld: handheld
      ? {
          ok: Boolean(handheld.ok),
          devices: asArray(handheld.devices),
          reports: optionalNumber(handheld.n)
        }
      : undefined,
    features: asArray(app.features).slice(0, 12),
    description: optionalText(app.description),
    adds: optionalText(app.adds),
    credits: optionalText(app.credits),
    links: (Array.isArray(app.media) ? app.media : [])
      .filter(
        (media: any) =>
          media?.type === 'link' &&
          typeof media.url === 'string' &&
          /^https:\/\//i.test(media.url)
      )
      .slice(0, 6)
      .map((media: any) => ({
        url: String(media.url),
        host: String(
          media.host || media.url.replace(/^https:\/\/([^/]+).*$/i, '$1')
        )
      })),
    setupSteps: asArray(app.setup_steps).slice(0, 8),
    about: about
      ? {
          released: optionalText(about.released),
          developer: optionalText(about.developer),
          publisher: optionalText(about.publisher),
          genres: asArray(about.genres),
          modes: asArray(about.modes),
          series: optionalText(about.series),
          rating: optionalNumber(about.rating),
          summary: optionalText(about.summary),
          url: optionalText(about.url)
        }
      : undefined
  }
}

export function normalizeCatalog(raw: RawCatalog): {
  entries: RecompEntry[]
  origins: Array<{ id: string; name: string }>
} {
  const origins = Array.isArray(raw.origins)
    ? raw.origins.filter((origin) => origin?.id && origin?.name)
    : []
  const originName = new Map(origins.map((origin) => [origin.id, origin.name]))
  const entries: RecompEntry[] = []
  // Aprovação dos jogadores e destaques do RecompLauncher ("Easy Setup · Most downloaded · 94% from players").
  const verdicts = new Map<string, string>()
  for (const title of Object.values(raw.titles || {}))
    if (typeof title?.pick === 'string' && typeof title.why === 'string')
      verdicts.set(title.pick.replace(/^pc:/, ''), title.why)
  const seen = new Set<string>()
  for (const app of catalogApps(raw)) {
    if (!app || seen.has(app.id)) continue
    seen.add(app.id)
    if (!app || typeof app.id !== 'string' || typeof app.repo !== 'string')
      continue
    const origin = String(app.origin || '')
    // Arquivados e "em breve" continuam visíveis (o RecompLauncher também lista e às vezes recomenda).
    if (SKIPPED_ORIGINS.has(origin)) continue
    const systems = asArray(app.systems)
    const pattern = app.assets?.windows
    if (!systems.includes('windows') || typeof pattern !== 'string') continue

    const windowsFile = app.files?.windows
    const entry: RecompEntry = {
      id: app.id,
      name: String(app.name || app.id),
      game: String(app.game || app.about?.name || app.name || app.id),
      systems: systems.map(String),
      origin,
      originName: originName.get(origin) || origin.toUpperCase(),
      repo: app.repo,
      ...projectHost(app),
      tag: String(app.tag || ''),
      version: String(app.version || app.tag || ''),
      releasedAt: app.released_at || app.released,
      size: app.size,
      blurb: app.blurb || app.description || undefined,
      needs: app.needs || undefined,
      author: app.author || undefined,
      license: app.license || undefined,
      cover: app.cover || app.project_cover || undefined,
      hero: app.hero || app.project_hero || undefined,
      icon: app.icon || undefined,
      logo: app.logo || undefined,
      stars: typeof app.stars === 'number' ? app.stars : undefined,
      downloads: typeof app.downloads === 'number' ? app.downloads : undefined,
      tags: asArray(app.tags),
      ...projectDetails(app, verdicts.get(app.id)),
      assetName:
        typeof windowsFile?.name === 'string' ? windowsFile.name : undefined,
      assetPattern: pattern,
      sha256:
        typeof windowsFile?.sha256 === 'string'
          ? windowsFile.sha256.toLowerCase()
          : undefined,
      scan: ['green', 'yellow', 'pending', 'red'].includes(windowsFile?.scan)
        ? windowsFile.scan
        : undefined,
      romHow: 'self',
      romExtensions: [],
      romAcceptsFolder: false,
      programs: [],
      args: [],
      env: {},
      extraInputs: [],
      supported: true
    }
    if (app.launcher && typeof app.launcher === 'object')
      fromManifest(app, entry)
    else if (app.boot && typeof app.boot === 'object') fromBoot(app, entry)
    if (!entry.romExtensions.length)
      entry.romExtensions = ORIGIN_EXTENSIONS[origin] || []
    if (!entry.tag) {
      entry.supported = false
      entry.unsupportedReason = 'O recomp ainda não tem uma release publicada.'
    }
    if (windowsFile?.scan === 'red') {
      entry.supported = false
      entry.unsupportedReason =
        'O arquivo Windows desta versão foi marcado como suspeito pela verificação do RecompLauncher.'
    }
    // Mesmos avisos do RecompLauncher: projeto parado, ainda não lançado, só código-fonte, não é um jogo.
    if (app.archived) entry.archived = true
    if (app.soon) {
      entry.supported = false
      entry.unsupportedReason =
        'Ainda não lançado: o RecompLauncher lista este recomp como "em breve".'
    }
    if (app.boot?.kind === 'source') {
      entry.supported = false
      entry.unsupportedReason = `Só código-fonte: precisa ser compilado pelo próprio usuário.${app.boot.player_note ? ` ${String(app.boot.player_note)}` : ''}`
    }
    if (app.boot?.kind === 'not-a-game') {
      entry.supported = false
      entry.unsupportedReason =
        'Não é um jogo: é um complemento ou ferramenta para outro recomp/jogo.'
    }
    if (
      entry.supported &&
      !/\.(zip|7z|rar|tar\.gz|tgz|tar\.xz|exe)$/i.test(
        entry.assetName || pattern
      )
    ) {
      entry.supported = false
      entry.unsupportedReason =
        'Formato de download ainda não suportado pelo Ghost.'
    }
    entries.push(entry)
  }
  return { entries, origins }
}

export class RecompCatalog {
  private cache?: CatalogCache
  private loading?: Promise<CatalogCache>
  lastError?: string
  lastCheckedAt?: string

  constructor(private readonly directory: string) {}

  private get file() {
    return join(this.directory, 'catalog.json')
  }

  private readDisk(): CatalogCache | undefined {
    try {
      if (!existsSync(this.file)) return undefined
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as CatalogCache
      return Array.isArray(data.entries) ? data : undefined
    } catch {
      return undefined
    }
  }

  private writeDisk(data: CatalogCache) {
    mkdirSync(this.directory, { recursive: true })
    const temp = `${this.file}.tmp`
    writeFileSync(temp, JSON.stringify(data))
    renameSync(temp, this.file)
  }

  current(): CatalogCache | undefined {
    if (!this.cache) this.cache = this.readDisk()
    return this.cache
  }

  isStale(): boolean {
    const current = this.current()
    return (
      !current ||
      current.schema !== CACHE_SCHEMA ||
      Date.now() - Date.parse(current.fetchedAt) > RECOMP_CATALOG_TTL_MS
    )
  }

  /** Busca a versão online quando o cache está velho (ou quando `force`). Em falha, mantém o cache. */
  async refresh(force = false): Promise<CatalogCache | undefined> {
    if (!force && !this.isStale()) return this.current()
    if (this.loading) return this.loading
    this.loading = (async () => {
      const previous = this.current()
      this.lastCheckedAt = new Date().toISOString()
      const response = await fetch(RECOMP_CATALOG_URL, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json',
          ...(previous?.etag && previous.schema === CACHE_SCHEMA
            ? { 'If-None-Match': previous.etag }
            : {})
        },
        signal: AbortSignal.timeout(90000)
      })
      if (response.status === 304 && previous) {
        const next = { ...previous, fetchedAt: new Date().toISOString() }
        this.writeDisk(next)
        return next
      }
      if (!response.ok)
        throw new Error(
          `Catálogo do RecompLauncher respondeu ${response.status}.`
        )
      const raw = (await response.json()) as RawCatalog
      const { entries, origins } = normalizeCatalog(raw)
      if (!entries.length)
        throw new Error('O catálogo do RecompLauncher veio vazio.')
      const next: CatalogCache = {
        schema: CACHE_SCHEMA,
        updated: raw.updated,
        fetchedAt: new Date().toISOString(),
        etag: response.headers.get('etag') || undefined,
        origins,
        entries,
        replaced:
          raw.replaced && typeof raw.replaced === 'object'
            ? raw.replaced
            : undefined,
        warning: coverageWarning(raw)
      }
      this.writeDisk(next)
      return next
    })()
    try {
      this.cache = await this.loading
      this.lastError = undefined
      return this.cache
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      return this.current()
    } finally {
      this.loading = undefined
    }
  }

  entries(): RecompEntry[] {
    return this.current()?.entries || []
  }

  entry(id: string): RecompEntry | undefined {
    const entries = this.entries()
    const found = entries.find((entry) => entry.id === id)
    if (found) return found
    // Projeto que trocou de id no catálogo (ex.: pokopia-recomp-2 → recompia).
    const next = this.current()?.replaced?.[id]
    return next ? entries.find((entry) => entry.id === next) : undefined
  }
}

export type { RecompRomHow }
