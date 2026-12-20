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
import { applySm3dlRecipe, SM3DL_RECOMP_ID } from './sm3dl'
import { wantsPackageFolder } from './switchBundle'
import { versionsInLabel as versionsInText } from './switchGame'
import { isDlssInput } from './recompExtras'
import {
  contentFactsFromText,
  hasContentFacts
} from 'common/recompContentFacts'
import { RecompReadmeFacts } from './romReadme'
import { romFactsFromText } from 'common/recompRomFacts'
import { RECOMP_ORIGIN_BY_ID, sortRecompOrigins } from 'common/recompOrigins'

export const RECOMP_CATALOG_URL = 'https://recomplauncher.com/pc-catalog.json'
export const RECOMP_CATALOG_TTL_MS = 6 * 60 * 60 * 1000
const USER_AGENT = 'GhostGamesLauncher-Recomp/1.0'

/** Nomes dos sistemas do catálogo, para o aviso "Sem versão para Windows". */
const SYSTEM_NAMES: Record<string, string> = {
  linux: 'Linux',
  macos: 'macOS',
  android: 'Android'
}

/** Extensões padrão quando o recomp não declara as suas. */
export const ORIGIN_EXTENSIONS: Record<string, string[]> = {
  n64: ['z64', 'n64', 'v64'],
  snes: ['sfc', 'smc'],
  nes: ['nes', 'fds', 'unf', 'unif'],
  gb: ['gb'],
  gbc: ['gbc', 'gb'],
  gba: ['gba'],
  ds: ['nds'],
  '3ds': ['3ds', 'cci', 'cxi', 'cia', 'zcci', 'zcxi'],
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
  sms: ['sms'],
  s32x: ['32x', 'bin'],
  gg: ['gg'],
  saturn: ['chd', 'cue', 'iso'],
  dc: ['chd', 'gdi', 'cdi'],
  arcade: ['zip'],
  cdi: ['chd', 'cue', 'bin', 'iso'],
  amiga: ['adf', 'hdf', 'lha', 'ipf', 'dms'],
  atari2600: ['a26', 'bin'],
  pce: ['pce', 'chd', 'cue']
}

interface RawDeveloper {
  slug?: string
  name?: string
  verified?: boolean
  avatar?: string
}

interface RawTitle {
  id?: string
  name?: string
  origin?: string
  pick?: string
  why?: string
  pc?: string[]
}

interface RawCatalog {
  updated?: string
  apps?: Array<Record<string, any>>
  origins?: Array<{ id: string; name: string }>
  /** Perfis de desenvolvedores do RecompLauncher (`slug` → nome de exibição oficial). */
  developers?: RawDeveloper[] | Record<string, RawDeveloper>
  /** Um por jogo: nome oficial agrupado (`name`), recomp recomendado (`pick`) e o porquê (`why`). */
  titles?: RawTitle[] | Record<string, RawTitle>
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
const CACHE_SCHEMA = 29 // 29: executável da pasta do jogo de PC instalado (romFolderFile, ReSettlered IV: Exe/S4_Main.exe); 28: paridade completa das 38 plataformas do RecompLauncher (ordenação A→Z, extensões completas 32X/NES/Amiga/CD-i/SMS e registro unificado); 27: inclui origens pc/mobile/other (ex.: ReSettlered IV / The Settlers IV) + preserva about.name e officialTitles (titles[].name) para busca pelo nome oficial do jogo; 26: marca noWindowsBuild (fila manual à espera da versão Windows); 25: recomps sem build Windows (Tomodachi LTD Recomp e outros) aparecem como não suportados em vez de sumir; 24: versões escritas com "v" ("v1.2.0", SuperNova1) entram nas versões pedidas; 23: arquivo que marca a pasta do jogo (romCheckFile, eboot.bin do PS4) e versão exigida pela atualização (romVersions); 22: atualização/DLC/addons citados no texto (contentFacts); 21: NVIDIA DLSS (nvidia-dlss) preenchido pelo Ghost; 20: arquivos extras escolhidos pelo usuário (manualInputs) em vez de bloquear o Instalar; 19: pasta com os pacotes do Switch (Age of Calamity, Cadence); 18: firmware do Switch opcional também é procurado (SMM2 DX); 17: bros35 (.nsp → pasta)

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

/**
 * Nome do jogo citado no texto de uma entrada extra: "Your Sneak King disc image." → "Sneak King";
 * "Your dump of Parasite Eve II (USA), disc 2 (…)" → "Parasite Eve II"; "Title Update 2 for Angry Birds
 * Trilogy." → "Angry Birds Trilogy". Texto genérico ("Disc 2") dá vazio: vale o nome do jogo principal.
 */
/**
 * Executável do jogo instalado citado no texto da entrada ("the folder that holds Exe/S4_Main.exe"), sem o instalador
 * (setup_*.exe) nem o desinstalador. Volta com "/" entre as pastas.
 */
export function folderFileFromText(text: string): string | undefined {
  for (const [, found] of text.matchAll(
    /(?:^|[\s"'`(])((?:[A-Za-z0-9_.-]+[\\/])*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.exe)\b/gi
  )) {
    const path = found.replace(/\\/g, '/').replace(/^\.\//, '')
    const name = path.split('/').pop() || ''
    if (/^(setup|install|unins|vc_?redist|dxsetup)/i.test(name)) continue
    return path
  }
  return undefined
}

export function nameFromLabel(label?: string): string | undefined {
  if (!label) return undefined
  let text = label
    .replace(
      /^.*?\b(?:for|package of|update of|copy of|rom of|dump of)\s+(?=[a-z0-9])/i,
      ''
    )
    .replace(/^\s*(?:your|the)\s+(?:own\s+)?/i, '')
    .split(
      /\s*(?:\(|,|;|(?<!\b(?:Bros|Mr|Mrs|Dr|St|Vol|No|Jr|Sr|vs|Ltd|Inc))\.(?:\s|$)|\s[–—-]\s|�|\b(?:disc|disk)\s+image\b|\brom\b|\bimage\b)/i
    )[0]
  text = text
    .replace(
      /\b(disc|disk|image|rom|iso|zip|folder|package|dump|file|update|title|system|copy)\b/gi,
      ' '
    )
    .replace(/\bv?\d+(?:\.\d+)+\b/g, ' ')
    // Nome de arquivo citado ("UP0082-…-PE.pkg") vai em `fileName`, não no nome do jogo.
    .replace(/\S+\.[a-z0-9]{2,4}\b/gi, ' ')
    .replace(/^[^a-z0-9]+|[^a-z0-9)!?']+$/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length >= 5 ? text : undefined
}

/**
 * Nome da DLC citado no texto da entrada: "Happy Home Paradise: your own add-on's .nsp (…)" → "Happy Home
 * Paradise"; "Booster Course Pass (optional NSP/NSZ)" → "Booster Course Pass". Texto genérico ("Your DLC dump
 * (.nup), if you have it") dá vazio: qualquer DLC do jogo serve.
 */
export function dlcNameFromLabel(label?: string): string | undefined {
  if (!label) return undefined
  const text = label
    .split(/\s*(?:[(:;,]|\s[–—-]\s|\.(?:\s|$))/)[0]
    .replace(
      /\b(?:your|own|the|its|an?|optional|dlc|add-?on'?s?|dump|file|nsp|nsz|xci|nup|copy|content|if|you|have|it)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim()
  return text.length >= 4 ? text : undefined
}

/** Remove argumentos de `prepare.args` que só citam entradas de outros jogos do mesmo pacote multi-jogos. */
function filterSiblingInputArgs(
  args: string[],
  siblingInputIds: Set<string>
): string[] {
  if (!siblingInputIds.size) return args
  const refsSibling = (value: string) =>
    [...value.matchAll(/\{input:([a-z0-9_.-]+)\}/gi)].some(([, id]) =>
      siblingInputIds.has(id)
    )
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (refsSibling(arg)) {
      if (
        out.length > 0 &&
        /^--?[a-z0-9_.-]+$/i.test(out[out.length - 1]) &&
        !out[out.length - 1].includes('=') &&
        !arg.startsWith('-')
      ) {
        out.pop()
      }
      continue
    }
    out.push(arg)
  }
  return out
}

/** Normaliza `{input:<primaryId>}` para `{input:game}` em sub-jogos cujo input principal tem id próprio. */
function rewritePrimaryInputPlaceholder(
  values: string[],
  primaryId: string
): string[] {
  if (!primaryId || primaryId === 'game') return values
  const token = `{input:${primaryId}}`
  return values.map((value) =>
    value.includes(token) ? value.split(token).join('{input:game}') : value
  )
}

function rewritePrimaryInputEnv(
  env: Record<string, string>,
  primaryId: string
): Record<string, string> {
  if (!primaryId || primaryId === 'game') return env
  const token = `{input:${primaryId}}`
  return Object.fromEntries(
    Object.entries(env).map(([key, value]) => [
      key,
      value.includes(token) ? value.split(token).join('{input:game}') : value
    ])
  )
}

/** Lê o `recomplauncher.json` (campo `launcher` do catálogo) no formato atual ou no legado (`game`). */
export function fromManifest(
  app: Record<string, any>,
  entry: RecompEntry,
  packageGameId?: string,
  subGame?: Record<string, any>
) {
  const manifest = app.launcher as Record<string, any>
  const start = manifest.start || {}
  const prepare = manifest.prepare
  const manifestGames: Array<Record<string, any>> = Array.isArray(
    manifest.games
  )
    ? manifest.games
    : []
  const manifestGame = packageGameId
    ? manifestGames.find((item) => item?.id === packageGameId)
    : undefined
  const subArgs = packageGameId
    ? asArray(manifestGame?.args).length
      ? asArray(manifestGame?.args)
      : asArray(subGame?.args)
    : []
  const subInputIds = packageGameId
    ? new Set([...asArray(manifestGame?.inputs), ...asArray(subGame?.inputs)])
    : new Set<string>()
  const siblingInputIds = new Set<string>()
  if (packageGameId && manifestGames.length) {
    for (const other of manifestGames) {
      if (!other || other.id === packageGameId) continue
      for (const inputId of asArray(other.inputs)) {
        if (!subInputIds.has(inputId)) siblingInputIds.add(inputId)
      }
    }
  }

  entry.programs = asArray(start.program)
  entry.args = [...asArray(start.args), ...subArgs]
  entry.env = asEnv(start.env)
  if (prepare && asArray(prepare.program).length)
    entry.prepare = {
      programs: asArray(prepare.program),
      args: filterSiblingInputArgs(asArray(prepare.args), siblingInputIds),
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
  // BIOS não é o jogo (Baroque marca a BIOS do Saturn como role "game" e o disco como "disc").
  const notBios = (input: Record<string, any>) =>
    !/\bbios\b/i.test(String(input.label || ''))
  const subInputs = subInputIds.size
    ? inputs.filter((input) => subInputIds.has(String(input.id || '')))
    : []
  const game =
    (subInputs.length
      ? subInputs.find((input) => input.role === 'game' && notBios(input)) ||
        subInputs.find((input) => input.role === 'disc' && notBios(input)) ||
        subInputs.find(
          (input) =>
            input.role !== 'update' &&
            input.role !== 'dlc' &&
            input.role !== 'key' &&
            notBios(input)
        ) ||
        subInputs[0]
      : undefined) ||
    inputs.find((input) => input.id === 'game') ||
    inputs.find((input) => input.role === 'game' && notBios(input)) ||
    inputs.find((input) => input.id === 'rom') ||
    inputs.find((input) => input.role === 'disc')

  // O jogo entra como `{input:game}` (a ROM associada): o recomp que dá outro id à entrada do jogo (Age of
  // Decomp usa "nup") também recebe o caminho, em vez de ficar com `--game` sem valor.
  const effectiveGameId =
    typeof game?.id === 'string' && game.id !== 'game'
      ? 'game'
      : typeof game?.id === 'string'
        ? game.id
        : undefined
  if (typeof game?.id === 'string' && game.id !== 'game') {
    entry.args = rewritePrimaryInputPlaceholder(entry.args, game.id)
    entry.env = rewritePrimaryInputEnv(entry.env, game.id)
    if (entry.prepare) {
      entry.prepare.args = rewritePrimaryInputPlaceholder(
        entry.prepare.args,
        game.id
      )
      entry.prepare.env = rewritePrimaryInputEnv(entry.prepare.env, game.id)
    }
  }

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
    // .3ds e .cci são exatamente o mesmo formato binário NCSD: quem aceita um aceita o outro.
    if (
      entry.romExtensions.includes('3ds') &&
      !entry.romExtensions.includes('cci')
    )
      entry.romExtensions.push('cci')
    if (
      entry.romExtensions.includes('cci') &&
      !entry.romExtensions.includes('3ds')
    )
      entry.romExtensions.push('3ds')
    entry.romAcceptsFolder = usable.some((format) => format.type === 'folder')
    entry.romLabel =
      typeof game.label === 'string' ? game.label : entry.romLabel
    // O texto só vale como outro nome quando não cita o jogo do recomp: aí ele pede outro jogo (Wondershot pede o
    // Mario Wonder do Switch 2). Citando o jogo, o resto do texto ("…for Switch") só atrapalharia.
    const words = (text: string) =>
      text
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(' ')
        .filter((word) => word.length > 2)
    const labelWords = new Set(words(entry.romLabel || ''))
    const citesGame = words(entry.game).every((word) => labelWords.has(word))
    // E só quando o "jogo" do catálogo é o próprio nome do recomp ("Wondershot"): com um jogo de verdade no
    // catálogo, um texto que cita outro jogo é engano de cadastro (Bros35 pede "Metroid Prime Remastered").
    const nameWords = new Set(words(entry.name))
    const gameIsRecompName = words(entry.game).every((word) =>
      nameWords.has(word)
    )
    const titles = [
      /\(([^)]{5,})\)\s*$/.exec(entry.name)?.[1],
      citesGame || !gameIsRecompName ? undefined : nameFromLabel(entry.romLabel)
    ].filter((title): title is string => !!title && title !== entry.game)
    if (titles.length) entry.romTitles = [...new Set(titles)]
    const check = game.check || {}
    // Arquivo que marca a pasta do jogo (eboot.bin do PS4): com ele o Ghost acha a pasta certa dentro de um .zip/.7z.
    const checkFile = optionalText(check.file)
    if (checkFile && !/[\\/]/.test(checkFile)) entry.romCheckFile = checkFile
    // Jogo de PC instalado (pasta): o texto cita o executável de dentro dela ("the folder that holds Exe/S4_Main.exe").
    if (entry.romAcceptsFolder) {
      const folderFile = folderFileFromText(
        `${optionalText(game.help) || ''} ${entry.romLabel || ''}`
      )
      if (folderFile) entry.romFolderFile = folderFile
    }
    const subTitleId =
      optionalText(manifestGame?.title_id) || optionalText(subGame?.title_id)
    const ids = [
      ...(subTitleId ? [subTitleId] : []),
      ...asArray(check.ids),
      ...asArray(check.iso9660),
      ...asArray(check.n64_id)
    ]
    if (ids.length) entry.romIds = [...new Set(ids)]
    const nupBuildIds = asArray(check.nup_build_id).map((id) =>
      id.toLowerCase()
    )
    if (nupBuildIds.length) entry.romNupBuildIds = nupBuildIds
    // Só pasta, e a pasta é a do jogo de Switch extraído (exefs/romfs): o Ghost extrai o .nsp/.xci numa cópia.
    // "O .nup ou a pasta exefs + romfs" (bros35) conta igual: o .nsp/.xci não é aceito direto, então o
    // Ghost extrai o jogo (com a atualização) na pasta; quem tem o .nup continua usando o .nup.
    const isNupFile = (format: Record<string, any>) =>
      format.type === 'file' &&
      asArray(format.extensions).length > 0 &&
      asArray(format.extensions).every((ext) => ext.toLowerCase() === 'nup')
    // Só para jogos de Switch 1: os de Switch 2 só existem em .nup, não em .nsp/.xci.
    const onlyFolder =
      formats.length > 0 &&
      formats.some((format) => format.type === 'folder') &&
      formats.every(
        (format) =>
          format.type === 'folder' ||
          (app.origin === 'switch' && isNupFile(format))
      )
    const switchFs =
      /^(exefs|romfs)\//i.test(String(check.file || '')) ||
      nupBuildIds.length > 0 ||
      /\bexefs\b/i.test(String(game.label || ''))
    // Só pasta, e a pasta é a dos PACOTES (.nsp do jogo + atualização + prod.keys, Age of Calamity e Cadence): o Ghost
    // casa o .nsp do jogo (não uma pasta) e monta a pasta com os pacotes na instalação (switchBundle.ts).
    if (
      onlyFolder &&
      !switchFs &&
      app.origin === 'switch' &&
      wantsPackageFolder(String(game.label || ''))
    ) {
      entry.romSwitchBundle = true
      entry.romAcceptsFolder = false
    }
    if (onlyFolder && switchFs)
      entry.romSwitchFs = {
        buildIds: nupBuildIds,
        // "the DLC folders aoc1 and aoc2, if you have them" (Savage Wind): as DLCs vão em pastas aocN da pasta do jogo.
        ...(/\baoc\d*\b/i.test(String(game.label || ''))
          ? { dlcFolders: true }
          : {})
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
    if (effectiveGameId && usesInput(commandLine, effectiveGameId))
      entry.romHow = 'args'
    else if (typeof game.into === 'string') {
      entry.romHow = 'folder'
      entry.romFolder = game.into
      entry.romName = typeof game.name === 'string' ? game.name : undefined
    } else entry.romHow = 'self'
  } else {
    entry.romHow = 'none'
    const subTitleId =
      optionalText(manifestGame?.title_id) || optionalText(subGame?.title_id)
    if (subTitleId) entry.romIds = [subTitleId]
  }

  // Jogo de Switch: o prod.keys e a atualização o Ghost acha sozinho (pastas dos emuladores e pasta de ROMs).
  const switchGame =
    !!game &&
    (Array.isArray(game.formats) ? game.formats : []).some((format: any) =>
      asArray(format.extensions).some((ext) => /^(nsp|xci|nsz|xcz)$/i.test(ext))
    )
  const cited = inputPlaceholders(commandLine)
  const neededByFormat = new Set(
    inputs.flatMap((input) =>
      (Array.isArray(input.formats) ? input.formats : []).flatMap(
        (format: any) => asArray(format.requires)
      )
    )
  )
  const activeInputs = siblingInputIds.size
    ? inputs.filter((input) => !siblingInputIds.has(String(input.id || '')))
    : inputs
  const autoInputs = activeInputs.flatMap(
    (input): NonNullable<RecompEntry['autoInputs']> => {
      if (input === game || typeof input.id !== 'string') return []
      const label = typeof input.label === 'string' ? input.label : undefined
      // NVIDIA DLSS: o Ghost baixa do GitHub da NVIDIA (placa RTX, opção ligada) e passa o arquivo (recompExtras/dlss).
      if (isDlssInput(input))
        return [
          {
            id: input.id,
            kind: 'nvidia-dlss' as const,
            label,
            destination:
              typeof input.destination === 'string'
                ? input.destination
                : undefined,
            optional: true
          }
        ]
      const keysFile = (Array.isArray(input.formats) ? input.formats : []).some(
        (format: any) => asArray(format.extensions).includes('keys')
      )
      if (
        (input.role === 'key' || keysFile) &&
        (input.shared === 'switch.prod-keys' || /prod\.keys/i.test(label || ''))
      )
        return [{ id: input.id, kind: 'switch-keys' as const, label }]
      if (input.role === 'update' && switchGame)
        return [
          {
            id: input.id,
            kind: 'switch-update' as const,
            label,
            versions: versionsInText(label),
            ...(input.optional ? { optional: true } : {})
          }
        ]
      // DLC de Switch/Switch 2: o Ghost procura pelo ID do título; sempre opcional (sem ela o argumento sai).
      if (
        input.role === 'dlc' &&
        (switchGame || app.origin === 'switch' || app.origin === 'switch2') &&
        cited.has(input.id)
      ) {
        const extensions = [
          ...new Set(
            (Array.isArray(input.formats) ? input.formats : [])
              .filter((format: any) => format.type !== 'folder')
              .flatMap((format: any) =>
                asArray(format.extensions).map((ext) => ext.toLowerCase())
              )
          )
        ]
        if (!extensions.length) return [] // só pasta extraída: sem como montar sozinho
        return [
          {
            id: input.id,
            kind: 'switch-dlc' as const,
            label,
            extensions,
            name: dlcNameFromLabel(label),
            optional: true
          }
        ]
      }
      // Firmware do Switch citado nos argumentos, mesmo opcional ("if setup can't find one from an emulator",
      // SMM2 DX): o setup do recomp nem sempre acha o do citron/Ryujinx, e sem ele a preparação para. O Ghost
      // procura (findSwitchFirmware); se não achar, o argumento sai como em qualquer entrada opcional.
      if (
        input.optional &&
        cited.has(input.id) &&
        /\bfirmware\b/i.test(label || '') &&
        (switchGame || app.origin === 'switch')
      )
        return [
          {
            id: input.id,
            kind: 'switch-firmware' as const,
            label,
            extensions: [
              ...new Set(
                (Array.isArray(input.formats) ? input.formats : [])
                  .filter((format: any) => format.type !== 'folder')
                  .flatMap((format: any) =>
                    asArray(format.extensions).map((ext) => ext.toLowerCase())
                  )
              )
            ],
            optional: true
          }
        ]
      // Só o que trava a instalação: citado nos argumentos (ou disco), não opcional e não exigido só por um formato.
      if (
        input.optional ||
        input.role === 'dlc' ||
        input.into ||
        neededByFormat.has(input.id) ||
        !(cited.has(input.id) || input.role === 'disc')
      )
        return []
      const formats: Array<Record<string, any>> = Array.isArray(input.formats)
        ? input.formats
        : [{ type: 'file' }]
      const files = formats.filter((format) => format.type !== 'folder')
      const acceptsFolder = formats.some((format) => format.type === 'folder')
      const extensions = [
        ...new Set(
          files.flatMap((format) =>
            asArray(format.extensions).map((ext) => ext.toLowerCase())
          )
        )
      ]
      if (
        /\bfirmware\b/i.test(label || '') &&
        (switchGame || app.origin === 'switch')
      )
        return [
          { id: input.id, kind: 'switch-firmware' as const, label, extensions }
        ]
      if (!files.length) return [] // só pasta (ex.: pasta de update do PS3): sem como achar sozinho
      if (/\bbios\b/i.test(label || ''))
        return [{ id: input.id, kind: 'bios' as const, label, extensions }]
      const check = input.check || {}
      const disc =
        Number(
          /\bdis[ck]\s*(\d)\b/i.exec(label || '')?.[1] ||
            /^disc(\d)$/i.exec(input.id)?.[1]
        ) || undefined
      const fileName =
        /\b([\w.-]+\.(?:pkg|iso|nsp|xci|bin|cue|chd|img|zip|elf|pup))\b/i.exec(
          label || ''
        )?.[1] ||
        /\b(TU_[0-9A-F]+_[0-9A-F]+\.[0-9A-Z]+)\b/i.exec(label || '')?.[1]
      return [
        {
          id: input.id,
          kind: 'rom' as const,
          label,
          extensions,
          acceptsFolder,
          ids: [...asArray(check.ids), ...asArray(check.iso9660)],
          dumps: Array.isArray(input.dumps)
            ? input.dumps.filter(
                (dump: any) =>
                  dump &&
                  (typeof dump.size === 'number' ||
                    typeof dump.crc32 === 'string')
              )
            : undefined,
          disc,
          // "Disc 2" sem outro nome: é o disco 2 do próprio jogo.
          name:
            disc && /\bdis[ck]\s*\d/i.test(label || '')
              ? undefined
              : nameFromLabel(label),
          fileName,
          update: input.role === 'update' || undefined
        }
      ]
    }
  )
  if (autoInputs.length) entry.autoInputs = autoInputs
  // Versão exigida do jogo, dita pela entrada da atualização ("Your GT7 update 1.71 folder"): vai para o card.
  const romVersions = [
    ...new Set(
      activeInputs
        .filter((input) => input !== game && input.role === 'update')
        .flatMap(
          (input) => romFactsFromText(String(input.label || '')).versions
        )
    )
  ]
  if (romVersions.length) entry.romVersions = romVersions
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
  entry.extraInputs = activeInputs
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
  if (effectiveGameId) referenced.delete(effectiveGameId)
  if (game?.id) referenced.delete(game.id)
  for (const id of automatic) referenced.delete(id)
  for (const input of activeInputs)
    if (input.optional || requiredByFormat.has(input.id))
      referenced.delete(input.id)
  if (entry.extraInputs.length || referenced.size) {
    // Antes o recomp ficava sem "Instalar". Agora o Ghost pede cada arquivo extra (pasta de módulos do PS4, disco
    // 2, atualização extraída...) antes de instalar e passa o caminho escolhido ao recomp (`{input:id}`).
    const manualIds = [
      ...new Set([
        ...activeInputs
          .filter(
            (input) =>
              typeof input.id === 'string' &&
              entry.extraInputs.includes(String(input.label || input.id))
          )
          .map((input) => String(input.id)),
        ...referenced
      ])
    ]
    entry.manualInputs = manualIds.map((id) => {
      const input = inputs.find((item) => item.id === id) || {}
      const formats: Array<Record<string, any>> = Array.isArray(input.formats)
        ? input.formats
        : []
      const extensions = [
        ...new Set(
          formats
            .filter((format) => format.type !== 'folder')
            .flatMap((format) =>
              asArray(format.extensions).map((ext) =>
                ext.toLowerCase().replace(/^\./, '')
              )
            )
        )
      ]
      const acceptsFolder =
        formats.some((format) => format.type === 'folder') ||
        (!formats.length && /\bfolder\b/i.test(String(input.label || '')))
      return {
        id,
        label: String(input.label || id),
        extensions,
        acceptsFolder,
        acceptsFile: !formats.length
          ? !acceptsFolder
          : formats.some((format) => format.type !== 'folder'),
        ...(input.optional ? { optional: true } : {})
      }
    })
  }
  // O que o recomp aceita ou pede além do jogo base: jogo (ID e versão), atualização, DLCs, chaves e qualquer outra
  // entrada do recomplauncher.json. Nada é descartado em silêncio: o que o Ghost não preenche vira "não conferido".
  {
    const versionsOf = versionsInText
    const isSwitch =
      switchGame ||
      !!entry.romSwitchFs ||
      app.origin === 'switch' ||
      app.origin === 'switch2'
    const baseId = (entry.romIds || [])
      .map((id) => id.toUpperCase())
      .find((id) => /^0[14]00[0-9A-F]{12}$/.test(id))
    const idPlus = (id: string, add: number, or = 0) =>
      (((BigInt(`0x${id}`) & ~BigInt(0xfff)) + BigInt(add)) | BigInt(or))
        .toString(16)
        .toUpperCase()
        .padStart(16, '0')
    const extensionsOf = (input: Record<string, any>) => [
      ...new Set(
        (Array.isArray(input.formats) ? input.formats : [])
          .filter((format: any) => format.type !== 'folder')
          .flatMap((format: any) =>
            asArray(format.extensions).map((ext) => ext.toLowerCase())
          )
      )
    ]
    const foldersOf = (input: Record<string, any>) =>
      (Array.isArray(input.formats) ? input.formats : []).some(
        (format: any) => format.type === 'folder'
      )
    const needs: NonNullable<RecompEntry['contentNeeds']> = []
    if (game && isSwitch) {
      const gameVersions = versionsOf(entry.romLabel)
      needs.push({
        kind: 'game',
        id: typeof game.id === 'string' ? game.id : 'game',
        name: entry.game,
        label: entry.romLabel,
        titleId: baseId,
        versions: gameVersions,
        extensions: extensionsOf(game),
        acceptsFolder: foldersOf(game),
        optional: false
      })
    }
    for (const input of activeInputs) {
      if (input === game || typeof input.id !== 'string') continue
      const label = typeof input.label === 'string' ? input.label : undefined
      const extensions = extensionsOf(input)
      const acceptsFolder = foldersOf(input)
      const keysFile = input.role === 'key' || extensions.includes('keys')
      if (input.role === 'update')
        needs.push({
          kind: 'update',
          id: input.id,
          label,
          titleId: baseId ? idPlus(baseId, 0, 0x800) : undefined,
          versions: versionsOf(label),
          extensions,
          acceptsFolder,
          optional: !!input.optional
        })
      else if (input.role === 'dlc')
        needs.push({
          kind: 'dlc',
          id: input.id,
          label,
          name: dlcNameFromLabel(label),
          titleId: baseId
            ? `${idPlus(baseId, 0x1000).slice(0, 13)}…`
            : undefined,
          extensions,
          acceptsFolder,
          optional: true
        })
      else if (keysFile)
        needs.push({
          kind: 'keys',
          id: input.id,
          label,
          name: /title\.?keys/i.test(label || '')
            ? 'title.keys'
            : /prod\.?keys/i.test(label || '') ||
                input.shared === 'switch.prod-keys'
              ? 'prod.keys'
              : label,
          extensions,
          optional: !!input.optional
        })
      else if (
        !automatic.has(input.id) &&
        !entry.extraInputs.includes(String(input.label || input.id))
      )
        // Entrada que o Ghost não preenche sozinho (DLSS, firmware opcional, pasta de update...): aparece no aviso.
        needs.push({
          kind: 'other',
          id: input.id,
          label: label || input.id,
          extensions,
          acceptsFolder,
          optional: !!input.optional
        })
    }
    if (entry.romSwitchFs?.dlcFolders)
      needs.push({
        kind: 'dlc',
        id: 'aoc',
        label: 'DLCs do jogo (montadas nas pastas aoc1, aoc2…)',
        titleId: baseId ? `${idPlus(baseId, 0x1000).slice(0, 13)}…` : undefined,
        extensions: ['nsp', 'xci'],
        optional: true
      })
    if (needs.length) entry.contentNeeds = needs
    // Atualização, DLCs e addons citados no texto do catálogo (needs + rótulos das entradas), só por regras de texto.
    const facts = contentFactsFromText(
      [
        entry.needs,
        ...inputs
          .filter((input) => input !== game)
          .map((input) => (typeof input.label === 'string' ? input.label : ''))
      ]
        .filter(Boolean)
        .join('\n'),
      baseId,
      [entry.version, entry.tag].filter((value): value is string => !!value)
    )
    if (hasContentFacts(facts)) entry.contentFacts = facts
    else delete entry.contentFacts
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

function parseAbout(rawAbout: unknown): RecompEntry['about'] {
  if (!rawAbout || typeof rawAbout !== 'object') return undefined
  const about = rawAbout as Record<string, any>
  return {
    name: optionalText(about.name),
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
}

/** Avaliações e ficha do projeto, para o card de detalhes no padrão das outras lojas. */
function projectDetails(
  app: Record<string, any>,
  why?: string
): Partial<RecompEntry> {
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
    about: parseAbout(app.about)
  }
}

// Windows-1252 nos bytes 0x80–0x9F (o resto coincide com o Latin-1).
const CP1252 = new Map(
  [...'€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'].map(
    (char, index) => [char, 0x80 + index]
  )
)

/**
 * Desfaz texto UTF-8 lido como Windows-1252 ("Wonder â€“ Nintendo" → "Wonder – Nintendo"), como vem em parte
 * do catálogo. Só troca quando o resultado é UTF-8 válido.
 */
export function fixMojibake(text: string): string {
  if (!/[ÂÃâ][\u0080-\u00bf€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/.test(text)) return text
  const bytes: number[] = []
  for (const char of text) {
    const code = char.codePointAt(0)!
    const byte = code < 0x100 ? code : CP1252.get(char)
    if (byte === undefined) return text
    bytes.push(byte)
  }
  const fixed = Buffer.from(bytes).toString('utf8')
  return fixed.includes('\ufffd') ? text : fixed
}

function fixTextEncoding<T>(value: T): T {
  if (typeof value === 'string') return fixMojibake(value) as T
  if (Array.isArray(value)) return value.map(fixTextEncoding) as T
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, fixTextEncoding(item)])
    ) as T
  return value
}

/**
 * Indexa `raw.developers` por `slug` (case-insensitive) para resolver o nome oficial de exibição
 * do desenvolvedor no RecompLauncher (ex.: `dev: "fulixts"` → `"Gabriel Fuli Valcarce"`),
 * em vez de exibir o handle bruto do repositório (`app.author: "Fulixts"`).
 */
function buildDeveloperNameMap(raw: RawCatalog): Map<string, string> {
  const map = new Map<string, string>()
  const add = (slugRaw: unknown, nameRaw: unknown) => {
    const slug = typeof slugRaw === 'string' ? slugRaw.trim().toLowerCase() : ''
    const name = typeof nameRaw === 'string' ? fixMojibake(nameRaw).trim() : ''
    if (slug && name) map.set(slug, name)
  }
  if (Array.isArray(raw.developers)) {
    for (const dev of raw.developers) {
      if (dev && typeof dev === 'object') add(dev.slug, dev.name)
    }
  } else if (raw.developers && typeof raw.developers === 'object') {
    for (const [key, dev] of Object.entries(raw.developers)) {
      if (dev && typeof dev === 'object') add(dev.slug || key, dev.name)
    }
  }
  return map
}

export function normalizeCatalog(raw: RawCatalog): {
  entries: RecompEntry[]
  origins: Array<{ id: string; name: string }>
} {
  const origins = Array.isArray(raw.origins)
    ? raw.origins.filter((origin) => origin?.id && origin?.name)
    : []
  const originName = new Map(origins.map((origin) => [origin.id, origin.name]))
  const developerName = buildDeveloperNameMap(raw)
  const verifiedDevelopers = new Set(
    (Array.isArray(raw.developers)
      ? raw.developers
      : Object.values(raw.developers || {})
    )
      .filter((dev: any) => dev && dev.verified === true)
      .map((dev: any) =>
        String(dev.slug || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean)
  )
  const entries: RecompEntry[] = []
  // Aprovação dos jogadores, destaques e nomes canônicos do RecompLauncher (`raw.titles`).
  const verdicts = new Map<string, string>()
  const titleNameById = new Map<string, string>()
  const titleNameByAppId = new Map<string, string>()
  const rawTitles = Array.isArray(raw.titles)
    ? raw.titles
    : Object.values(raw.titles || {})
  for (const title of rawTitles) {
    if (!title || typeof title !== 'object') continue
    if (typeof title.pick === 'string' && typeof title.why === 'string')
      verdicts.set(title.pick.replace(/^pc:/, ''), title.why)
    const canonicalName =
      typeof title.name === 'string' ? fixMojibake(title.name).trim() : ''
    if (!canonicalName) continue
    if (typeof title.id === 'string' && title.id.trim())
      titleNameById.set(title.id.trim(), canonicalName)
    if (typeof title.pick === 'string' && title.pick.trim())
      titleNameByAppId.set(title.pick.replace(/^pc:/, ''), canonicalName)
    if (Array.isArray(title.pc)) {
      for (const appId of title.pc) {
        if (typeof appId === 'string' && appId.trim())
          titleNameByAppId.set(appId.replace(/^pc:/, ''), canonicalName)
      }
    }
  }
  const seen = new Set<string>()
  for (const original of catalogApps(raw)) {
    const app = fixTextEncoding(original)
    if (!app || seen.has(app.id)) continue
    seen.add(app.id)
    if (!app || typeof app.id !== 'string' || typeof app.repo !== 'string')
      continue
    const origin = String(app.origin || '')
    const systems = asArray(app.systems)
    const rawPattern = app.assets?.windows
    // Sem build para Windows (só Linux/macOS/Android ou só código-fonte, ex.: Tomodachi LTD Recomp): o recomp
    // continua na loja e na busca, como "não suportado", com o link do projeto; só não pode ser instalado.
    const noWindowsBuild =
      !systems.includes('windows') || typeof rawPattern !== 'string'
    const pattern: string | undefined = noWindowsBuild ? undefined : rawPattern

    const windowsFile = app.files?.windows
    const devSlug =
      typeof app.dev === 'string' ? app.dev.trim().toLowerCase() : ''
    const resolvedAuthor =
      (devSlug ? developerName.get(devSlug) : undefined) ||
      optionalText(app.author)
    const rawSubGames: Array<Record<string, any>> =
      Array.isArray(app.games) && app.games.length > 1
        ? app.games
        : Array.isArray(app.launcher?.games) && app.launcher.games.length > 1
          ? app.launcher.games
          : []
    const validSubGames = rawSubGames.filter(
      (sub): sub is Record<string, any> =>
        Boolean(
          sub &&
          typeof sub === 'object' &&
          typeof sub.id === 'string' &&
          sub.id.trim() &&
          typeof sub.name === 'string' &&
          sub.name.trim()
        )
    )
    const expandTargets: Array<Record<string, any> | undefined> =
      validSubGames.length > 1 ? validSubGames : [undefined]

    for (const subGame of expandTargets) {
      const subId = subGame ? String(subGame.id).trim() : undefined
      const subOriginRaw =
        subGame && typeof subGame.origin === 'string'
          ? subGame.origin.trim()
          : ''
      const entryOrigin = subOriginRaw || origin
      const entryId = subId ? `${app.id}--${subId}` : app.id
      const details = projectDetails(app, verdicts.get(app.id))
      const subAbout = subGame?.about ? parseAbout(subGame.about) : undefined
      const effectiveAbout = subAbout || details.about
      const gameName = subGame
        ? String(subGame.name).trim()
        : String(app.game || app.about?.name || app.name || app.id)
      const catalogTitleName = !subId
        ? (typeof app.title === 'string'
            ? titleNameById.get(app.title.trim())
            : undefined) || titleNameByAppId.get(app.id)
        : undefined
      const officialTitles = [
        ...new Set(
          [effectiveAbout?.name, catalogTitleName].filter(
            (title): title is string =>
              Boolean(title && title.toLowerCase() !== gameName.toLowerCase())
          )
        )
      ]
      const entry: RecompEntry = {
        id: entryId,
        name: String(app.name || app.id),
        game: gameName,
        ...(officialTitles.length ? { officialTitles } : {}),
        systems: systems.map(String),
        origin: entryOrigin,
        originName:
          originName.get(entryOrigin) ||
          RECOMP_ORIGIN_BY_ID[entryOrigin]?.name ||
          entryOrigin.toUpperCase(),
        repo: app.repo,
        ...projectHost(app),
        tag: String(app.tag || ''),
        version: String(app.version || app.tag || ''),
        releasedAt: app.released_at || app.released,
        size: app.size,
        blurb: app.blurb || app.description || undefined,
        needs: app.needs || undefined,
        author: resolvedAuthor,
        license: app.license || undefined,
        cover: subGame?.cover || app.cover || app.project_cover || undefined,
        hero: subGame?.hero || app.hero || app.project_hero || undefined,
        icon: subGame?.icon || app.icon || undefined,
        logo: subGame?.logo || app.logo || undefined,
        stars: typeof app.stars === 'number' ? app.stars : undefined,
        downloads:
          typeof app.downloads === 'number' ? app.downloads : undefined,
        tags: asArray(app.tags),
        ...details,
        ...(subAbout ? { about: subAbout } : {}),
        ...(subId
          ? {
              packageId: app.id,
              packageName: String(app.name || app.id),
              packageGameId: subId,
              packageGameCount: validSubGames.length
            }
          : {}),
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
        fromManifest(app, entry, subId, subGame)
      else if (app.boot && typeof app.boot === 'object') {
        fromBoot(app, entry)
        if (subGame) entry.args = [...entry.args, ...asArray(subGame.args)]
      } else if (subGame) {
        entry.args = asArray(subGame.args)
        const subTitleId = optionalText(subGame.title_id)
        if (subTitleId) entry.romIds = [subTitleId]
      }
      // Title ID do jogo no topo do catálogo (ex.: Battlefield 1943, 5841097E): ajuda a achar e a informar a ROM.
      const appTitleId = optionalText(app.title_id)
      if (appTitleId && !entry.romIds?.length) entry.romIds = [appTitleId]
      if (!entry.romExtensions.length)
        entry.romExtensions = ORIGIN_EXTENSIONS[entryOrigin] || []
      if (!entry.tag) {
        entry.supported = false
        entry.unsupportedReason =
          'O recomp ainda não tem uma release publicada.'
      }
      if (windowsFile?.scan === 'red') {
        entry.supported = false
        entry.unsupportedReason =
          'O arquivo Windows desta versão foi marcado como suspeito pela verificação do RecompLauncher.'
      }
      if (noWindowsBuild) {
        entry.supported = false
        entry.noWindowsBuild = true
        const others = systems
          .map((system) => SYSTEM_NAMES[String(system)] || String(system))
          .join(', ')
        entry.unsupportedReason = others
          ? `Sem versão para Windows: o projeto só publica para ${others}. Veja a página do projeto.`
          : 'Sem versão para Windows: o projeto não publica um programa pronto (só o código ou um instalador que compila o jogo). Veja a página do projeto.'
      }
      // Mesmos avisos do RecompLauncher: projeto parado, ainda não lançado, só código-fonte, não é um jogo.
      if (app.archived) entry.archived = true
      if (['ended', 'paused', 'complete'].includes(app.status))
        entry.projectStatus = app.status
      if (typeof app.status_note === 'string' && app.status_note.trim())
        entry.projectStatusNote = app.status_note.trim()
      // Indicações do RecompLauncher: "Configuração fácil/necessária" e "Desenvolvedor verificado".
      if (app.support?.easy_setup) entry.easySetup = true
      else if (app.setup_required === true) entry.setupRequired = true
      if (
        typeof app.dev === 'string' &&
        verifiedDevelopers.has(app.dev.trim().toLowerCase())
      )
        entry.developerVerified = true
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
        !/\.(zip|7z|rar|tar\.gz|tgz|tar\.xz|exe|msi)$/i.test(
          entry.assetName || pattern || ''
        )
      ) {
        entry.supported = false
        entry.unsupportedReason =
          'Formato de download ainda não suportado pelo Ghost.'
      }
      if (entry.id === SM3DL_RECOMP_ID && !entry.prepare) {
        Object.assign(entry, applySm3dlRecipe(entry))
      }
      entries.push(entry)
    }
  }
  reconcileMisnamedGameEntries(entries)
  const originListMap = new Map<string, { id: string; name: string }>()
  for (const origin of origins) {
    originListMap.set(origin.id, {
      id: origin.id,
      name: fixMojibake(origin.name).trim() || origin.id
    })
  }
  for (const entry of entries) {
    if (entry.origin && !originListMap.has(entry.origin)) {
      originListMap.set(entry.origin, {
        id: entry.origin,
        name:
          RECOMP_ORIGIN_BY_ID[entry.origin]?.name ||
          entry.originName ||
          entry.origin.toUpperCase()
      })
    }
  }
  return { entries, origins: sortRecompOrigins([...originListMap.values()]) }
}

/** Chave normalizada de título de jogo (ignora acentos, pontuação e sufixos de edição como "Nintendo Switch 2 Edition"). */
function normalizedGameTitleKey(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(
      /\b(?:nintendo\s+)?switch\s*2\s*edition\b|\b(?:hd|remastered|definitive\s+edition)\b/g,
      ' '
    )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Corrige entradas em que o catálogo usou o nome do projeto recomp como nome do jogo (sem ficha IGDB)
 * e puxou a arte de um jogo homônimo errado (ex.: "Wondershot" → jogo indie de arco e flecha em vez de
 * "Super Mario Bros. Wonder"). Quando o nome real aparece em `romTitles` e coincide com outro recomp
 * do mesmo jogo no catálogo (ex.: `superwonders`), herda o nome do jogo e a arte oficial dele.
 */
function reconcileMisnamedGameEntries(entries: RecompEntry[]) {
  const isProjectNamed = (entry: RecompEntry) => {
    const gameKey = normalizedGameTitleKey(entry.game)
    if (!gameKey) return false
    const idKey = normalizedGameTitleKey(entry.id)
    const baseName = entry.name.replace(/\s*\([^)]*\)\s*$/, '')
    const baseKey = normalizedGameTitleKey(baseName)
    return gameKey === idKey || gameKey === baseKey
  }

  // Mapa de entradas confiáveis (com capa e cujo `game` não colide sem ficha IGDB com o nome do projeto).
  const donors = new Map<string, RecompEntry>()
  for (const entry of entries) {
    if (!entry.cover) continue
    if (!entry.about && isProjectNamed(entry) && entry.romTitles?.length)
      continue
    const key = normalizedGameTitleKey(entry.game)
    if (!key) continue
    const prev = donors.get(key)
    if (
      !prev ||
      (entry.about && !prev.about) ||
      (entry.recommended && !prev.recommended)
    ) {
      donors.set(key, entry)
    }
  }

  for (const entry of entries) {
    if (entry.about || !entry.romTitles?.length || !isProjectNamed(entry))
      continue
    const gameKey = normalizedGameTitleKey(entry.game)
    for (const candidateTitle of entry.romTitles) {
      const candidateKey = normalizedGameTitleKey(candidateTitle)
      if (!candidateKey || candidateKey === gameKey) continue
      const donor = donors.get(candidateKey)
      if (!donor || donor.id === entry.id) continue
      entry.game = donor.game
      if (donor.cover) entry.cover = donor.cover
      if (donor.hero) entry.hero = donor.hero
      if (donor.icon) entry.icon = donor.icon
      if (donor.logo) entry.logo = donor.logo
      if (donor.about && !entry.about) entry.about = donor.about
      break
    }
  }
}

export class RecompCatalog {
  private cache?: CatalogCache
  private loading?: Promise<CatalogCache>
  lastError?: string
  lastCheckedAt?: string

  /** Fatos da ROM lidos no README dos projetos com catálogo vago ("Your own copy of X"). */
  readonly readme: RecompReadmeFacts
  private readmeCheckedAt = 0

  constructor(private readonly directory: string) {
    this.readme = new RecompReadmeFacts(directory)
  }

  private get file() {
    return join(this.directory, 'catalog.json')
  }

  /** Lê em segundo plano os READMEs que faltam (no máximo uma varredura por hora). */
  enrichFromReadmes(
    onChange?: () => void,
    onDone?: (found: number) => void
  ): void {
    const entries = this.current()?.entries
    if (!entries?.length || Date.now() - this.readmeCheckedAt < 60 * 60 * 1000)
      return
    this.readmeCheckedAt = Date.now()
    void this.readme
      .enrich(entries, onChange)
      .then((found) => onDone?.(found))
      .catch(() => undefined)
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
    if (!this.cache) {
      this.cache = this.readDisk()
      if (this.cache) this.readme.apply(this.cache.entries)
    }
    return this.cache
  }

  needsSchemaUpgrade(): boolean {
    const current = this.current()
    return Boolean(current && current.schema !== CACHE_SCHEMA)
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
      this.readme.apply(entries)
      // Catálogo novo (projetos ou releases novas): a próxima varredura dos READMEs roda já, sem esperar 1 hora.
      this.readmeCheckedAt = 0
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
    if (next) return entries.find((entry) => entry.id === next)
    // Compatibilidade com instalações antigas de pacotes multi-jogos pelo id-pai (ex.: `country-box`).
    return entries.find((entry) => entry.packageId === id)
  }
}

export type { RecompRomHow }
