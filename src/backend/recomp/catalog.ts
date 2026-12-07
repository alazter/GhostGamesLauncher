/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return --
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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'graceful-fs'
import { join } from 'path'
import type { RecompEntry, RecompRomHow } from 'common/types/recomp'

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
}

interface CatalogCache {
  updated?: string
  fetchedAt: string
  etag?: string
  origins: Array<{ id: string; name: string }>
  entries: RecompEntry[]
}

const asArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : typeof value === 'string' && value
      ? [value]
      : []

const asEnv = (value: unknown): Record<string, string> => {
  const env: Record<string, string> = {}
  if (value && typeof value === 'object' && !Array.isArray(value))
    for (const [key, raw] of Object.entries(value))
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof raw === 'string') env[key] = raw
  return env
}

const usesInput = (values: string[], id: string) =>
  values.some((value) =>
    value.includes(`{input:${id}}`) || (id === 'game' && value.includes('{game}'))
  )

const inputPlaceholders = (values: string[]) =>
  new Set(
    values.flatMap((value) => [...value.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)].map((match) => match[1]))
  )

/** Lê o `recomplauncher.json` (campo `launcher` do catálogo) no formato atual ou no legado (`game`). */
function fromManifest(app: Record<string, any>, entry: RecompEntry) {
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

  let inputs: Array<Record<string, any>> = Array.isArray(manifest.inputs) ? manifest.inputs : []
  if (!inputs.length && manifest.game && typeof manifest.game === 'object') {
    const legacy = manifest.game
    const kind = String(legacy.kind || '')
    inputs = [{
      id: 'game',
      label: legacy.label,
      check: legacy.check,
      dumps: legacy.dumps,
      into: legacy.into,
      name: legacy.name,
      formats: [
        ...(kind === 'folder' ? [] : [{ type: 'file' }]),
        ...(kind === 'folder' || kind === 'iso_or_folder' ? [{ type: 'folder' }] : [])
      ]
    }]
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
    const formats: Array<Record<string, any>> = Array.isArray(game.formats) ? game.formats : [{ type: 'file' }]
    // Formatos que exigem chaves (xci/nsp) ficam de fora: o .nup não pede nada além da ROM.
    const plain = formats.filter((format) => !asArray(format.requires).length)
    const usable = plain.length ? plain : formats
    entry.romExtensions = [
      ...new Set(usable.flatMap((format) => asArray(format.extensions).map((ext) => ext.toLowerCase())))
    ]
    entry.romAcceptsFolder = usable.some((format) => format.type === 'folder')
    entry.romLabel = typeof game.label === 'string' ? game.label : entry.romLabel
    const check = game.check || {}
    const ids = [...asArray(check.ids), ...asArray(check.iso9660), ...asArray(check.n64_id)]
    if (ids.length) entry.romIds = ids
    if (Array.isArray(game.dumps))
      entry.romDumps = game.dumps
        .filter((dump: any) => dump && (typeof dump.size === 'number' || typeof dump.crc32 === 'string'))
        .map((dump: any) => ({ name: dump.name, size: dump.size, crc32: dump.crc32?.toLowerCase() }))
    if (usesInput(commandLine, game.id)) entry.romHow = 'args'
    else if (typeof game.into === 'string') {
      entry.romHow = 'folder'
      entry.romFolder = game.into
      entry.romName = typeof game.name === 'string' ? game.name : undefined
    } else entry.romHow = 'self'
  } else entry.romHow = 'none'

  // Outros arquivos que o jogo exige e o Ghost não consegue escolher sozinho.
  const requiredByFormat = new Set(
    inputs.flatMap((input) =>
      (Array.isArray(input.formats) ? input.formats : []).flatMap((format: any) => asArray(format.requires))
    )
  )
  const referenced = inputPlaceholders(commandLine)
  entry.extraInputs = inputs
    .filter((input) => input !== game && !input.optional && !requiredByFormat.has(input.id) && input.role !== 'dlc')
    .filter((input) => referenced.has(input.id) || input.role === 'disc' || input.role === 'key' || input.into)
    .map((input) => String(input.label || input.id))
  if (game?.id) referenced.delete(game.id)
  for (const input of inputs)
    if (input.optional || requiredByFormat.has(input.id)) referenced.delete(input.id)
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
    entry.unsupportedReason = 'O recomp é distribuído como instalador; instale pelo próprio instalador.'
  }
}

export function normalizeCatalog(raw: RawCatalog): { entries: RecompEntry[]; origins: Array<{ id: string; name: string }> } {
  const origins = Array.isArray(raw.origins) ? raw.origins.filter((origin) => origin?.id && origin?.name) : []
  const originName = new Map(origins.map((origin) => [origin.id, origin.name]))
  const entries: RecompEntry[] = []
  for (const app of Array.isArray(raw.apps) ? raw.apps : []) {
    if (!app || typeof app.id !== 'string' || typeof app.repo !== 'string') continue
    const origin = String(app.origin || '')
    if (SKIPPED_ORIGINS.has(origin) || app.soon || app.archived) continue
    const systems = asArray(app.systems)
    const pattern = app.assets?.windows
    if (!systems.includes('windows') || typeof pattern !== 'string') continue
    if (app.boot?.kind === 'not-a-game' || app.boot?.kind === 'source') continue
    const windowsFile = app.files?.windows
    const entry: RecompEntry = {
      id: app.id,
      name: String(app.name || app.id),
      game: String(app.game || app.about?.name || app.name || app.id),
      origin,
      originName: originName.get(origin) || origin.toUpperCase(),
      repo: app.repo,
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
      assetName: typeof windowsFile?.name === 'string' ? windowsFile.name : undefined,
      assetPattern: pattern,
      sha256: typeof windowsFile?.sha256 === 'string' ? windowsFile.sha256.toLowerCase() : undefined,
      romHow: 'self',
      romExtensions: [],
      romAcceptsFolder: false,
      programs: [],
      args: [],
      env: {},
      extraInputs: [],
      supported: true
    }
    if (app.launcher && typeof app.launcher === 'object') fromManifest(app, entry)
    else if (app.boot && typeof app.boot === 'object') fromBoot(app, entry)
    if (!entry.romExtensions.length) entry.romExtensions = ORIGIN_EXTENSIONS[origin] || []
    if (!entry.tag) {
      entry.supported = false
      entry.unsupportedReason = 'O recomp ainda não tem uma release publicada.'
    }
    if (windowsFile?.scan === 'red') {
      entry.supported = false
      entry.unsupportedReason = 'O arquivo Windows desta versão foi marcado como suspeito pela verificação do RecompLauncher.'
    }
    if (entry.supported && !/\.(zip|7z|rar|tar\.gz|tgz|tar\.xz|exe)$/i.test(entry.assetName || pattern)) {
      entry.supported = false
      entry.unsupportedReason = 'Formato de download ainda não suportado pelo Ghost.'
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
    return !current || Date.now() - Date.parse(current.fetchedAt) > RECOMP_CATALOG_TTL_MS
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
          ...(previous?.etag ? { 'If-None-Match': previous.etag } : {})
        },
        signal: AbortSignal.timeout(90000)
      })
      if (response.status === 304 && previous) {
        const next = { ...previous, fetchedAt: new Date().toISOString() }
        this.writeDisk(next)
        return next
      }
      if (!response.ok) throw new Error(`Catálogo do RecompLauncher respondeu ${response.status}.`)
      const raw = (await response.json()) as RawCatalog
      const { entries, origins } = normalizeCatalog(raw)
      if (!entries.length) throw new Error('O catálogo do RecompLauncher veio vazio.')
      const next: CatalogCache = {
        updated: raw.updated,
        fetchedAt: new Date().toISOString(),
        etag: response.headers.get('etag') || undefined,
        origins,
        entries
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
    return this.entries().find((entry) => entry.id === id)
  }
}

export type { RecompRomHow }
