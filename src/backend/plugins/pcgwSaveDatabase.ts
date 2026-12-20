/**
 * Base de locais de save do PCGamingWiki, usada pelo GhostShield para achar a pasta de saves de milhares de jogos.
 *
 * O PCGamingWiki protege a própria API com uma verificação anti-robô (Cloudflare), então o Ghost não consulta o
 * site jogo a jogo. Ele usa o manifesto do Ludusavi, que é gerado todo dia a partir dos dados do PCGamingWiki e é
 * servido pelo GitHub (o próprio projeto documenta esse uso, com ETag). O Ghost baixa o manifesto em segundo
 * plano no máximo uma vez por semana, guarda só um índice compacto (locais de save no Windows) em
 * `<userData>/pcgamingwiki/` e funciona offline com o último índice baixado.
 *
 * Dados: PCGamingWiki (CC BY-NC-SA 3.0), compilados pelo projeto ludusavi-manifest (MIT).
 */
import { existsSync, statSync } from 'fs'
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join, resolve, sep } from 'path'

export const PCGW_MANIFEST_URL =
  'https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/refs/heads/data/data/manifest.yaml'

/** Uma semana: o manifesto muda todo dia, mas locais de save quase nunca. */
const REFRESH_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000
/** Depois de uma falha (sem internet, GitHub fora), espera um pouco antes de tentar de novo. */
const RETRY_AFTER_FAILURE_MS = 6 * 60 * 60 * 1000
const DOWNLOAD_TIMEOUT_MS = 120_000
const INDEX_VERSION = 1

export interface PcgwGameEntry {
  /** Nome da página do jogo no PCGamingWiki. */
  n: string
  /** AppIDs da Steam (principal e extras). */
  s?: number[]
  /** Nomes da pasta de instalação conhecidos. */
  d?: string[]
  /** Locais de save no Windows, com os marcadores do manifesto (<winAppData>, <base>...). */
  p: string[]
}

export interface PcgwSaveIndex {
  version: number
  builtAt: string
  games: PcgwGameEntry[]
}

interface PcgwMeta {
  etag?: string
  checkedAt?: number
  failedAt?: number
}

export interface PcgwLookupQuery {
  title: string
  steamAppId?: string
  directory?: string
}

export interface PcgwSaveDatabase {
  lookup(query: PcgwLookupQuery): Promise<PcgwGameEntry | undefined>
}

// ---------------------------------------------------------------------------
// Leitura do manifesto (YAML de estrutura fixa, lido linha a linha: rápido e sem carregar um parser YAML de 18 MB)
// ---------------------------------------------------------------------------

function unquote(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      return JSON.parse(value) as string
    } catch {
      return value.slice(1, -1)
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    return value.slice(1, -1).replace(/''/g, "'")
  return value
}

/** Separa `chave: valor` respeitando aspas na chave. */
function splitKey(text: string): { key: string; rest: string } | undefined {
  let end = -1
  if (text.startsWith('"')) {
    for (let i = 1; i < text.length; i++) {
      if (text[i] === '\\') i++
      else if (text[i] === '"') {
        end = i + 1
        break
      }
    }
  } else if (text.startsWith("'")) {
    for (let i = 1; i < text.length; i++) {
      if (text[i] === "'") {
        if (text[i + 1] === "'") i++
        else {
          end = i + 1
          break
        }
      }
    }
  } else {
    end = text.indexOf(':')
    if (end < 0) return undefined
    return { key: text.slice(0, end).trim(), rest: text.slice(end + 1).trim() }
  }
  if (end < 0 || text[end] !== ':') return undefined
  return { key: unquote(text.slice(0, end)), rest: text.slice(end + 1).trim() }
}

interface FileRule {
  path: string
  tags: string[]
  when: Array<{ os?: string }>
}

interface RawGame {
  name: string
  files: FileRule[]
  steam: number[]
  installDirs: string[]
  alias?: string
}

/** Vale para o Windows: sem restrição, ou com alguma regra que seja do Windows ou não diga o sistema. */
function appliesToWindows(rule: FileRule) {
  if (!rule.when.length) return true
  return rule.when.some((w) => !w.os || w.os === 'windows')
}

/** Só caminhos que fazem sentido no Windows e que o Ghost sabe resolver. */
function usableWindowsPath(path: string) {
  if (/<(xdgData|xdgConfig|root)>/.test(path)) return false
  if (/^<home>\/(\.|Library\/)/.test(path)) return false
  if (!path.startsWith('<')) return /^[A-Za-z]:[\\/]/.test(path)
  return true
}

export function parseLudusaviManifest(text: string): PcgwSaveIndex {
  const games: RawGame[] = []
  let game: RawGame | undefined
  let section = ''
  let subsection = ''
  let rule: FileRule | undefined
  let ruleField = ''

  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    const body = line.trim()

    if (indent === 0) {
      const parsed = splitKey(body)
      if (!parsed) continue
      game = {
        name: parsed.key,
        files: [],
        steam: [],
        installDirs: []
      }
      games.push(game)
      section = subsection = ruleField = ''
      rule = undefined
      continue
    }
    if (!game) continue

    if (indent === 2) {
      const parsed = splitKey(body)
      if (!parsed) continue
      section = parsed.key
      subsection = ''
      rule = undefined
      if (section === 'alias' && parsed.rest) game.alias = unquote(parsed.rest)
      continue
    }

    if (section === 'files') {
      if (indent === 4) {
        const parsed = splitKey(body)
        if (!parsed) continue
        rule = { path: parsed.key, tags: [], when: [] }
        ruleField = ''
        game.files.push(rule)
      } else if (rule && indent === 6) {
        const parsed = splitKey(body)
        ruleField = parsed?.key || ''
      } else if (rule && indent >= 8) {
        if (ruleField === 'tags' && body.startsWith('- ')) {
          rule.tags.push(unquote(body.slice(2)))
        } else if (ruleField === 'when') {
          const item = body.startsWith('- ')
          const parsed = splitKey(item ? body.slice(2) : body)
          if (item) rule.when.push({})
          const last = rule.when[rule.when.length - 1]
          if (parsed && last && parsed.key === 'os') last.os = unquote(parsed.rest)
        }
      }
    } else if (section === 'steam') {
      if (indent === 4) {
        const parsed = splitKey(body)
        if (parsed?.key === 'id' && /^\d+$/.test(parsed.rest))
          game.steam.push(Number(parsed.rest))
      }
    } else if (section === 'id') {
      if (indent === 4) {
        const parsed = splitKey(body)
        subsection = parsed?.key || ''
      } else if (subsection === 'steamExtra' && body.startsWith('- ')) {
        const id = body.slice(2).trim()
        if (/^\d+$/.test(id)) game.steam.push(Number(id))
      }
    } else if (section === 'installDir' && indent === 4) {
      const parsed = splitKey(body)
      if (parsed?.key) game.installDirs.push(parsed.key)
    }
  }

  // Apelidos ("alias") apontam para outra entrada: herdam os saves dela.
  const byName = new Map(games.map((g) => [g.name, g]))
  const out: PcgwGameEntry[] = []
  for (const g of games) {
    const source = g.files.length ? g : g.alias ? byName.get(g.alias) : undefined
    if (!source) continue
    const paths = source.files
      .filter(
        (r) =>
          (r.tags.length === 0 || r.tags.includes('save')) &&
          appliesToWindows(r) &&
          usableWindowsPath(r.path)
      )
      // Saves marcados primeiro; regras sem etiqueta ficam por último.
      .sort((a, b) => Number(!a.tags.length) - Number(!b.tags.length))
      .map((r) => r.path)
    if (!paths.length) continue
    const entry: PcgwGameEntry = { n: g.name, p: [...new Set(paths)] }
    const steam = [...new Set([...g.steam, ...(source.steam || [])])]
    if (steam.length) entry.s = steam
    const dirs = [...new Set([...g.installDirs, ...source.installDirs])]
    if (dirs.length) entry.d = dirs
    out.push(entry)
  }
  return { version: INDEX_VERSION, builtAt: new Date().toISOString(), games: out }
}

// ---------------------------------------------------------------------------
// Busca do jogo no índice
// ---------------------------------------------------------------------------

export function normalizeGameTitle(title: string) {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '')
}

/** Tira o que costuma vir no nome de pacotes e edições (versão, grupo, "Deluxe Edition"...). */
function strippedTitles(title: string): string[] {
  const out = new Set<string>()
  out.add(title.trim())
  let t = title
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(
      /[\s.][-–]\s?(P2P|GOG|CODEX|RUNE|TENOKE|FLT|EMPRESS|DODI|FitGirl|ElAmigos|InsaneRamZes|Steam\s?Rip)\b.*$/i,
      ''
    )
    .replace(/(^|[\s._])v?\d+(\.\d+)+[a-z0-9._-]*/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  out.add(t)
  const noEdition = t
    .replace(
      /\b(ultimate|deluxe|digital deluxe|complete|definitive|enhanced|gold|premium|special|collector'?s|anniversary|remastered|goty|game of the year)(\s+edition)?\s*$/i,
      ''
    )
    .replace(/\bedition\s*$/i, '')
    .trim()
  out.add(noEdition)
  return [...out].filter(Boolean)
}

export function findGameInIndex(
  index: PcgwSaveIndex,
  query: PcgwLookupQuery
): PcgwGameEntry | undefined {
  const steamId = query.steamAppId ? Number(query.steamAppId) : NaN
  if (Number.isFinite(steamId) && steamId > 0) {
    const bySteam = index.games.find((g) => g.s?.includes(steamId))
    if (bySteam) return bySteam
  }
  const titles = strippedTitles(query.title).map(normalizeGameTitle).filter(Boolean)
  for (const t of titles) {
    const found = index.games.find((g) => normalizeGameTitle(g.n) === t)
    if (found) return found
  }
  const folder = query.directory
    ? normalizeGameTitle(query.directory.split(/[\\/]/).filter(Boolean).pop() || '')
    : ''
  if (folder.length >= 4) {
    const found = index.games.find((g) =>
      g.d?.some((d) => normalizeGameTitle(d) === folder)
    )
    if (found) return found
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Caminhos: marcadores do manifesto -> pastas reais do Windows
// ---------------------------------------------------------------------------

export interface PcgwPathEnv {
  home: string
  appData: string
  localAppData: string
  localLow: string
  /** Pastas "Documentos" possíveis (normal e OneDrive). */
  documents: string[]
  publicDir: string
  programData: string
  winDir: string
  userName: string
  gameDir?: string
}

const WILDCARD = /[*?[]/

/**
 * Pastas candidatas para um caminho do manifesto. O caminho é cortado no primeiro curinga: em
 * `Profiles/<storeUserId>` ou `Saves/<storeUserId>/(curingas)` fica a pasta de cima, que guarda todos os perfis e
 * arquivos de save.
 */
export function resolvePcgwPath(pattern: string, env: PcgwPathEnv): string[] {
  let p = pattern
    .replace(/<storeUserId>|<storeGameId>/g, '*')
    .replace(/<osUserName>/g, env.userName)
  const roots: Array<[RegExp, string[]]> = [
    [/^<base>/, env.gameDir ? [env.gameDir] : []],
    [/^<game>/, env.gameDir ? [env.gameDir] : []],
    [/^<winLocalAppDataLow>/, [env.localLow]],
    [/^<winLocalAppData>/, [env.localAppData]],
    [/^<winAppData>/, [env.appData]],
    [/^<winDocuments>/, env.documents],
    [/^<winPublic>/, [env.publicDir]],
    [/^<winProgramData>/, [env.programData]],
    [/^<winDir>/, [env.winDir]],
    [/^<home>/, [env.home]]
  ]
  let bases: string[] | undefined
  for (const [re, values] of roots) {
    if (re.test(p)) {
      bases = values
      p = p.replace(re, '')
      break
    }
  }
  if (!bases) {
    if (/^[A-Za-z]:[\\/]/.test(p)) {
      bases = [p.slice(0, 3)]
      p = p.slice(3)
    } else return []
  }
  // Marcador desconhecido logo depois da raiz (ex.: "<winLocalAppData>Path"): caminho mal escrito na wiki.
  if (/<[a-zA-Z]+>/.test(p) || (p && !/^[\\/]/.test(p))) return []
  const segments: string[] = []
  for (const segment of p.split(/[\\/]+/)) {
    if (!segment || segment === '.') continue
    if (segment === '..') return []
    if (WILDCARD.test(segment)) break
    segments.push(segment)
  }
  return [...new Set(bases.map((base) => resolve(join(base, ...segments))))]
}

/** Pastas que nunca podem virar "pasta de saves" (fariam backup de coisa demais). */
export function isTooBroadForSaves(path: string, env: PcgwPathEnv) {
  const target = resolve(path).toLowerCase()
  const blocked = [
    env.home,
    env.appData,
    env.localAppData,
    env.localLow,
    ...env.documents,
    join(env.home, 'Saved Games'),
    env.publicDir,
    join(env.publicDir, 'Documents'),
    env.programData,
    env.winDir,
    env.gameDir,
    env.gameDir ? dirname(env.gameDir) : undefined
  ]
    .filter((p): p is string => Boolean(p))
    .map((p) => resolve(p).toLowerCase())
  if (blocked.includes(target)) return true
  // Raiz de um disco.
  return /^[a-z]:\\?$/.test(target) || target === sep
}

/**
 * Converte os locais de um jogo em pastas: uma regra que aponta para um arquivo usa a pasta dele, desde que não
 * seja ampla demais (ex.: a pasta do jogo inteira).
 */
export function pcgwFolderCandidates(entry: PcgwGameEntry, env: PcgwPathEnv): string[] {
  const out: string[] = []
  // Caminhos com "save" no nome vêm antes de perfis e configurações marcados como save.
  const patterns = [...entry.p].sort(
    (a, b) => Number(!/save/i.test(a)) - Number(!/save/i.test(b))
  )
  for (const pattern of patterns) {
    for (const path of resolvePcgwPath(pattern, env)) {
      let folder = path
      try {
        if (existsSync(path) && !statSync(path).isDirectory()) folder = dirname(path)
        else if (!existsSync(path) && /\.[a-z0-9]{2,5}$/i.test(path))
          folder = dirname(path)
      } catch {}
      if (!isTooBroadForSaves(folder, env)) out.push(folder)
    }
  }
  return [...new Set(out)]
}

// ---------------------------------------------------------------------------
// Cache local + atualização em segundo plano
// ---------------------------------------------------------------------------

type Fetcher = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<{
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
}>

export class PcgwSaveDatabaseStore implements PcgwSaveDatabase {
  private index?: PcgwSaveIndex
  private loading?: Promise<PcgwSaveIndex | undefined>
  private refreshing?: Promise<void>

  constructor(
    private readonly folder: string,
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
    private readonly now: () => number = Date.now
  ) {}

  private get indexFile() {
    return join(this.folder, 'save-index.json')
  }

  private get metaFile() {
    return join(this.folder, 'meta.json')
  }

  private async readMeta(): Promise<PcgwMeta> {
    try {
      return JSON.parse(await readFile(this.metaFile, 'utf8')) as PcgwMeta
    } catch {
      return {}
    }
  }

  /** Grava em arquivo temporário e troca: um índice pela metade nunca fica no disco. */
  private async writeAtomic(file: string, content: string) {
    await mkdir(this.folder, { recursive: true })
    const tmp = `${file}.tmp`
    await writeFile(tmp, content, 'utf8')
    await rename(tmp, file)
  }

  private async loadFromDisk(): Promise<PcgwSaveIndex | undefined> {
    try {
      const parsed = JSON.parse(await readFile(this.indexFile, 'utf8')) as PcgwSaveIndex
      if (parsed?.version === INDEX_VERSION && Array.isArray(parsed.games)) return parsed
    } catch {}
    return undefined
  }

  /** Baixa o manifesto só se mudou (ETag) e se já passou uma semana desde a última conferência. */
  public refresh(force = false): Promise<void> {
    if (this.refreshing) return this.refreshing
    this.refreshing = (async () => {
      const meta = await this.readMeta()
      const now = this.now()
      if (!force) {
        if (meta.failedAt && now - meta.failedAt < RETRY_AFTER_FAILURE_MS) return
        if (
          meta.checkedAt &&
          now - meta.checkedAt < REFRESH_INTERVAL_MS &&
          existsSync(this.indexFile)
        )
          return
      }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
      try {
        const headers: Record<string, string> = {
          'User-Agent': 'GhostGamesLauncher'
        }
        if (meta.etag && existsSync(this.indexFile)) headers['If-None-Match'] = meta.etag
        const response = await this.fetcher(PCGW_MANIFEST_URL, {
          headers,
          signal: controller.signal
        })
        if (response.status === 304) {
          await this.writeAtomic(
            this.metaFile,
            JSON.stringify({ etag: meta.etag, checkedAt: now })
          )
          return
        }
        if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
        const index = parseLudusaviManifest(await response.text())
        if (index.games.length < 1000)
          throw new Error('Manifesto incompleto: poucos jogos.')
        await this.writeAtomic(this.indexFile, JSON.stringify(index))
        await this.writeAtomic(
          this.metaFile,
          JSON.stringify({
            etag: response.headers.get('etag') || undefined,
            checkedAt: now
          })
        )
        this.index = index
      } catch (error) {
        console.warn('[GhostShield] Base do PCGamingWiki não atualizou:', error)
        await this.writeAtomic(
          this.metaFile,
          JSON.stringify({ ...meta, failedAt: now })
        ).catch(() => undefined)
      } finally {
        clearTimeout(timer)
      }
    })().finally(() => {
      this.refreshing = undefined
    })
    return this.refreshing
  }

  /**
   * Índice pronto para busca. Sem nada no disco (primeiro uso), espera o download por até `waitMs`; com índice
   * antigo, usa ele na hora e atualiza em segundo plano.
   */
  public async getIndex(waitMs = 30_000): Promise<PcgwSaveIndex | undefined> {
    if (!this.index) {
      this.loading ??= this.loadFromDisk().finally(() => {
        this.loading = undefined
      })
      this.index ??= await this.loading
    }
    const refresh = this.refresh()
    if (!this.index) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        refresh,
        new Promise((resolveWait) => {
          timer = setTimeout(resolveWait, waitMs)
        })
      ])
      clearTimeout(timer)
    }
    return this.index
  }

  public async lookup(query: PcgwLookupQuery) {
    const index = await this.getIndex()
    return index ? findGameInIndex(index, query) : undefined
  }
}
