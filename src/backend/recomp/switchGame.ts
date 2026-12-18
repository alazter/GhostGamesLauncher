/**
 * Jogo de Switch para recomps que só aceitam a pasta extraída (exefs/ e romfs/).
 *
 * Lê a lista de arquivos de um .nsp (PFS0) ou da partição "secure" de um .xci (HFS0), tira as title keys dos
 * tickets, acha o prod.keys do usuário e a atualização do jogo na pasta de ROMs, e monta a pasta com o leitor
 * nativo do Ghost (switchNca.ts), que aplica a atualização e confere os hashes de cada bloco. O .nsp/.xci original
 * só é aberto para leitura; nada é escrito fora da pasta de destino.
 */
import { existsSync } from 'fs'
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  statfs,
  writeFile
} from 'fs/promises'
import { basename, dirname, join } from 'path'
import { homedir } from 'os'
import {
  FileStorage,
  NcaError,
  SubStorage,
  openNca,
  openSection,
  parseProdKeys,
  pfs0Files,
  romfsFiles,
  type FsFile,
  type FsSection,
  type Nca,
  type Storage,
  type SwitchKeys
} from './switchNca'

export interface PackageFile {
  name: string
  /** Posição absoluta dentro do .nsp/.xci. */
  offset: number
  size: number
}

export const SWITCH_PACKAGE = /\.(nsp|xci)$/i
export const SWITCH_COMPRESSED = /\.(nsz|xcz)$/i

async function readAt(path: string, position: number, length: number) {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, position)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Sistema de arquivos PFS0 (.nsp) ou HFS0 (partições do .xci) começando em `base`. */
async function readPartition(
  path: string,
  base: number
): Promise<PackageFile[]> {
  const head = await readAt(path, base, 0x10)
  const magic = head.toString('latin1', 0, 4)
  if (magic !== 'PFS0' && magic !== 'HFS0')
    throw new Error('Formato de pacote de Switch desconhecido.')
  const count = head.readUInt32LE(4)
  const stringsSize = head.readUInt32LE(8)
  const entrySize = magic === 'PFS0' ? 0x18 : 0x40
  if (count > 4096) throw new Error('Pacote de Switch corrompido.')
  const table = await readAt(path, base + 0x10, count * entrySize + stringsSize)
  const strings = table.subarray(count * entrySize)
  const dataStart = base + 0x10 + count * entrySize + stringsSize
  const files: PackageFile[] = []
  for (let index = 0; index < count; index++) {
    const entry = table.subarray(index * entrySize)
    const offset = Number(entry.readBigUInt64LE(0))
    const size = Number(entry.readBigUInt64LE(8))
    const nameOffset = entry.readUInt32LE(16)
    const end = strings.indexOf(0, nameOffset)
    files.push({
      name: strings.toString('utf8', nameOffset, end < 0 ? undefined : end),
      offset: dataStart + offset,
      size
    })
  }
  return files
}

/** Arquivos de conteúdo (.nca, .tik...) de um .nsp, ou da partição "secure" de um .xci. */
export async function packageFiles(path: string): Promise<PackageFile[]> {
  if (/\.nsp$/i.test(path)) return readPartition(path, 0)
  const header = await readAt(path, 0x100, 0x40)
  if (header.toString('latin1', 0, 4) !== 'HEAD')
    throw new Error(`${basename(path)} não é um .xci válido.`)
  const root = Number(header.readBigUInt64LE(0x30))
  const secure = (await readPartition(path, root)).find(
    (file) => file.name === 'secure'
  )
  if (!secure)
    throw new Error(`${basename(path)} não tem a partição do jogo (secure).`)
  return readPartition(path, secure.offset)
}

export interface TitleKey {
  rightsId: string
  /** Title key ainda criptografada com a titlekek (formato do title.keys). */
  key: string
}

/**
 * Title keys dos tickets (.tik) do pacote. Ticket "pessoal" (comprado na eShop e não convertido) usa a chave
 * RSA do console de origem: não dá para abrir só com o prod.keys.
 */
export async function packageTitleKeys(
  path: string,
  files: PackageFile[]
): Promise<TitleKey[]> {
  const keys: TitleKey[] = []
  for (const file of files.filter((item) => /\.tik$/i.test(item.name))) {
    const ticket = await readAt(path, file.offset, Math.min(file.size, 0x400))
    // Assinatura RSA-2048 (0x10004) ocupa 0x140 bytes até os dados do ticket; RSA-4096 (0x10003), 0x240.
    const type = ticket.readUInt32LE(0)
    const data =
      type === 0x10003 || type === 0x10000
        ? 0x240
        : type === 0x10005 || type === 0x10002
          ? 0x80
          : 0x140
    if (ticket.length < data + 0x170) continue
    const personalized = ticket[data + 0x141] === 1
    if (personalized)
      throw new Error(
        `O ticket de ${basename(path)} é pessoal (preso ao console onde foi comprado). Converta o dump para ticket comum (common ticket) e tente de novo.`
      )
    keys.push({
      rightsId: ticket.toString('hex', data + 0x160, data + 0x170),
      key: ticket.toString('hex', data + 0x40, data + 0x50)
    })
  }
  return keys
}

/** ID do título do pacote pelo ticket (rights ID começa com ele) ou pelo nome do arquivo ([0100...]). */
export function titleIdOf(path: string, keys: TitleKey[] = []) {
  const fromTicket = keys[0]?.rightsId.slice(0, 16)
  if (fromTicket && /^0100/i.test(fromTicket)) return fromTicket.toLowerCase()
  return basename(path)
    .match(/\[(0100[0-9a-f]{12})\]/i)?.[1]
    ?.toLowerCase()
}

/** ID do jogo base: o update termina em 800, a DLC em 001.., o jogo em 000. */
export const baseTitleId = (id: string) =>
  (BigInt(`0x${id}`) & ~BigInt(0xfff)).toString(16).padStart(16, '0')

const versionOf = (path: string) =>
  Number(basename(path).match(/\[v(\d+)\]/i)?.[1] || 0)

/** Onde os emuladores de Switch guardam o prod.keys do usuário (Ryujinx, yuzu e derivados, RetroBat). */
function keyCandidates(romsDirectory?: string): string[] {
  const roaming = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  const emulators = [
    'yuzu',
    'suyu',
    'citron',
    'sudachi',
    'eden',
    'torzu',
    'Ryujinx'
  ]
  const list = [
    join(homedir(), '.switch', 'prod.keys'),
    join(roaming, 'Ryujinx', 'system', 'prod.keys'),
    ...emulators.map((name) => join(roaming, name, 'keys', 'prod.keys')),
    join(homedir(), '.local', 'share', 'yuzu', 'keys', 'prod.keys'),
    join(homedir(), '.config', 'Ryujinx', 'system', 'prod.keys')
  ]
  if (romsDirectory) {
    // RetroBat: <RetroBat>/roms e <RetroBat>/bios ou <RetroBat>/emulators/<emu>/...
    const retro = dirname(romsDirectory)
    list.push(
      join(romsDirectory, 'prod.keys'),
      join(retro, 'bios', 'prod.keys'),
      join(retro, 'bios', 'switch', 'prod.keys'),
      ...emulators.flatMap((name) => [
        join(
          retro,
          'emulators',
          name.toLowerCase(),
          'user',
          'keys',
          'prod.keys'
        ),
        join(retro, 'emulators', name.toLowerCase(), 'keys', 'prod.keys'),
        join(
          retro,
          'emulators',
          name.toLowerCase(),
          'portable',
          'system',
          'prod.keys'
        )
      ])
    )
  }
  return list
}

/**
 * prod.keys do usuário. Entre vários, fica o de firmware mais nova (mais master keys), que abre todos os
 * jogos que os outros abrem. O Ghost não distribui chaves: só usa as que o usuário já tem.
 */
export async function findProdKeys(
  romsDirectory?: string,
  /** Escolhido pelo usuário nas Pastas do Recomp: vale antes de qualquer outro, se for um prod.keys válido. */
  preferred?: string
): Promise<string | undefined> {
  const chosen = await userProdKeys(preferred)
  if (chosen) return chosen
  let best: { path: string; masters: number } | undefined
  for (const path of [...new Set(keyCandidates(romsDirectory))]) {
    const text = await readFile(path, 'utf8').catch(() => '')
    if (!/header_key\s*=/i.test(text)) continue
    const masters = text.match(/^\s*master_key_[0-9a-f]{2}\s*=/gim)?.length || 0
    if (!best || masters > best.masters) best = { path, masters }
  }
  return best?.path
}

/**
 * Atualizações deste jogo na pasta de ROMs (.nsp, e .nsz quando `compressed`), da versão mais alta para a mais
 * baixa.
 */
export async function findUpdates(
  romsDirectory: string,
  baseId: string,
  compressed = false
): Promise<string[]> {
  const updateId = (BigInt(`0x${baseId}`) | BigInt(0x800))
    .toString(16)
    .padStart(16, '0')
  const names: string[] = await readdir(romsDirectory, {
    recursive: true
  }).catch((): string[] => [])
  const found: string[] = []
  for (const name of names) {
    if (!(compressed ? /\.ns[pz]$/i : /\.nsp$/i).test(name)) continue
    const path = join(romsDirectory, name)
    const idInName = basename(name).match(/\[(0100[0-9a-f]{12})\]/i)?.[1]
    if (idInName) {
      if (idInName.toLowerCase() === updateId) found.push(path)
      continue
    }
    // Sem ID no nome: confere pelo ticket (a lista do pacote é lida só no cabeçalho).
    const files = await packageFiles(path).catch(() => [] as PackageFile[])
    if (files.some((file) => file.name.toLowerCase().startsWith(updateId)))
      found.push(path)
  }
  const sized = await Promise.all(
    found.map(async (path) => ({
      path,
      version: versionOf(path),
      size: (await stat(path).catch(() => undefined))?.size || 0
    }))
  )
  return sized
    .sort((a, b) => b.version - a.version || b.size - a.size)
    .map((item) => item.path)
}

/** .nsp da atualização deste jogo na pasta de ROMs (a de versão mais alta). */
export async function findUpdate(romsDirectory: string, baseId: string) {
  return (await findUpdates(romsDirectory, baseId))[0]
}

/** `id` é DLC do jogo `baseId`: as DLCs ficam em base + 0x1000, com o final 001…FFF. */
export function isDlcOf(baseId: string, id: string) {
  if (!/^[0-9a-f]{16}$/i.test(baseId) || !/^[0-9a-f]{16}$/i.test(id))
    return false
  const base = BigInt(`0x${baseId}`) & ~BigInt(0xfff)
  const value = BigInt(`0x${id}`)
  return (
    (value & ~BigInt(0xfff)) === base + BigInt(0x1000) &&
    (value & BigInt(0xfff)) !== BigInt(0)
  )
}

export interface SwitchDlc {
  path: string
  titleId: string
  version: number
  size: number
}

/**
 * DLCs deste jogo na pasta de ROMs (uma por ID de título: a de versão mais alta, fora de pastas "old", a maior),
 * pelo ID no nome do arquivo ([01006F80023273E8]) ou, sem ID no nome, pelo ticket do .nsp.
 */
export async function findDlcs(
  romsDirectory: string,
  baseId: string,
  extensions: string[] = ['nsp'],
  /** Lista já lida da pasta de ROMs (relativa a ela): para conferir vários jogos com uma leitura só. */
  listing?: string[]
): Promise<SwitchDlc[]> {
  const wanted = new Set(extensions.map((ext) => ext.toLowerCase()))
  const names: string[] =
    listing ||
    (await readdir(romsDirectory, {
      recursive: true
    }).catch((): string[] => []))
  const best = new Map<string, SwitchDlc & { old: boolean }>()
  for (const name of names) {
    const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
    if (!ext || !wanted.has(ext)) continue
    const path = join(romsDirectory, name)
    const ids = [...basename(name).matchAll(/\[([0-9a-f]{16})\]/gi)].map(
      (match) => match[1].toLowerCase()
    )
    let titleId = ids.find((id) => isDlcOf(baseId, id))
    if (!titleId && !ids.length && ext === 'nsp') {
      const files = await packageFiles(path).catch(() => [] as PackageFile[])
      titleId = files
        .filter((file) => /\.tik$/i.test(file.name))
        .map((file) => file.name.slice(0, 16).toLowerCase())
        .find((id) => isDlcOf(baseId, id))
    }
    if (!titleId) continue
    const size = (await stat(path).catch(() => undefined))?.size || 0
    const item = {
      path,
      titleId,
      version: versionOf(path),
      size,
      old: /(^|[\\/])old[\\/]/i.test(name)
    }
    const current = best.get(titleId)
    if (
      !current ||
      item.version > current.version ||
      (item.version === current.version &&
        (Number(current.old) - Number(item.old) || item.size - current.size) >
          0)
    )
      best.set(titleId, item)
  }
  return [...best.values()]
    .sort((a, b) => a.titleId.localeCompare(b.titleId))
    .map(({ old: _old, ...dlc }) => dlc)
}

const dlcWords = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((word) => word.length >= 3)

/**
 * DLC para a entrada de DLC de um recomp de Switch: a que tem no nome do arquivo o nome citado pelo recomp
 * ("Happy Home Paradise", "Booster Course"); sem nome citado ou sem nenhuma que bata, a maior. Nada achado não é
 * erro: DLC é sempre opcional.
 */
export interface SwitchDlcQuery {
  rom: string
  romsDirectory: string
  /** ID do jogo quando o nome do arquivo não tem (ex.: .nup do Switch 2). */
  titleIds?: string[]
  name?: string
  extensions?: string[]
  used?: Set<string>
}

export async function chooseSwitchDlc(
  options: SwitchDlcQuery
): Promise<SwitchDlc | undefined> {
  return (await rankSwitchDlcs(options))[0]
}

/**
 * Todas as DLCs do jogo na pasta de ROMs, a citada pelo recomp primeiro (pelo nome) e depois da maior para a
 * menor. Para recomps que aceitam várias DLCs (`--dlc` repetido).
 */
export async function rankSwitchDlcs(
  options: SwitchDlcQuery
): Promise<SwitchDlc[]> {
  const { rom, romsDirectory } = options
  const fromName = [...basename(rom).matchAll(/\[([0-9a-f]{16})\]/gi)].map(
    (match) => match[1].toLowerCase()
  )
  let baseId = [...fromName, ...(options.titleIds || [])]
    .map((id) => id.toLowerCase())
    .find((id) => /^[0-9a-f]{16}$/.test(id))
  if (!baseId && SWITCH_PACKAGE.test(rom)) {
    const files = await packageFiles(rom).catch(() => [] as PackageFile[])
    const keys = await packageTitleKeys(rom, files).catch(
      () => [] as TitleKey[]
    )
    baseId = titleIdOf(rom, keys)
  }
  if (!baseId) return []
  const extensions = options.extensions?.length ? options.extensions : ['nsp']
  const candidates = (
    await findDlcs(romsDirectory, baseTitleId(baseId), extensions)
  ).filter((dlc) => !options.used?.has(dlc.path))
  const words = dlcWords(options.name || '')
  return candidates
    .map((dlc) => {
      const inName = new Set(dlcWords(basename(dlc.path)))
      return { dlc, score: words.filter((word) => inName.has(word)).length }
    })
    .sort((a, b) => b.score - a.score || b.dlc.size - a.dlc.size)
    .map((item) => item.dlc)
}

/** Nome curto da DLC pelo arquivo: "Jogo - Jogo - Happy Home Paradise [0100…][v0].nsp" → "Happy Home Paradise". */
export function dlcNameFromFile(path: string): string {
  const name = basename(path)
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/\[[^\]]*\]|\([^)]*nsw2u[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return (
    name
      .split(/\s[-–—]\s/)
      .pop()
      ?.trim() || name
  )
}

const MARKER = '.ghost-switch-source.json'

/**
 * As versões x.y.z citadas no texto do recomp ("version 1.9.0", "1.0.0 or 4.0.0", "v1.2.0 or v1.3.1"). O "v" colado
 * na versão (SuperNova1: "Super Mario Galaxy v1.2.0") também vale: sem ele o Ghost achava que o recomp aceitava
 * qualquer versão e montava a mais nova (1.3.1), que o recomp recusava.
 */
export function versionsInLabel(label?: string): string[] {
  return [
    ...new Set(
      [...(label || '').matchAll(/(?<![\w.])v?(\d+\.\d+\.\d+)\b/gi)].map(
        (match) => match[1]
      )
    )
  ]
}

const sameSource = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  [
    'rom',
    'romSize',
    'romModified',
    'update',
    'updateSize',
    'updateModified',
    'version'
  ].every((key) => a[key] === b[key])

async function sourceStamp(rom: string, update?: string) {
  const romInfo = await stat(rom)
  const updateInfo = update ? await stat(update) : undefined
  return {
    rom,
    romSize: romInfo.size,
    romModified: Math.round(romInfo.mtimeMs),
    update,
    updateSize: updateInfo?.size,
    updateModified: updateInfo ? Math.round(updateInfo.mtimeMs) : undefined
  }
}

// ---------------------------------------------------------------------------------------------------------
// Montagem da pasta exefs/romfs com o leitor nativo.
// ---------------------------------------------------------------------------------------------------------

const APPLICATION = 0x80
const PATCH = 0x81
const ADD_ON = 0x82

/** Título listado num pacote: o jogo, a atualização ou uma DLC, com o programa já aberto. */
interface Title {
  titleId: string
  kind: number
  version: number
  /** Versão exibida pelo jogo (control.nacp), ex.: 1.9.0. */
  display?: string
  source: string
  program?: Nca
  /** Conteúdo de dados (romfs) de uma DLC. */
  data?: Nca
}

export interface SwitchBuildOptions {
  rom: string
  romsDirectory?: string
  /** Pasta final (exefs/ e romfs/ dentro). */
  target: string
  keysFile: string
  /** Versões aceitas pelo recomp (ex.: ['1.9.0']); vazio = a mais nova que o usuário tiver. */
  wantedVersions: string[]
  /** Build ID exigido do exefs/main (prefixo em hex). */
  buildIds: string[]
  /** Monta também as DLCs da pasta de ROMs em pastas aoc1, aoc2… ao lado de exefs/romfs. */
  dlcFolders?: boolean
  progress: (message: string, bytes?: number, total?: number) => void
}

export interface SwitchBuildResult {
  version?: string
  update?: string
  /** Pastas de DLC montadas (aoc1, aoc2…). */
  dlcs?: string[]
  /** DLCs achadas que não deu para abrir (ticket pessoal, chave faltando...). */
  dlcErrors?: string[]
}

async function freeBytes(folder: string) {
  const info = await statfs(folder).catch(() => undefined)
  return info ? info.bavail * info.bsize : undefined
}

function parseCnmt(data: Buffer) {
  const titleId = data.readBigUInt64LE(0).toString(16).padStart(16, '0')
  const version = data.readUInt32LE(8)
  const kind = data[0x0c]
  const extended = data.readUInt16LE(0x0e)
  const count = data.readUInt16LE(0x10)
  const contents: Array<{ id: string; type: number }> = []
  for (let index = 0; index < count; index++) {
    const start = 0x20 + extended + index * 0x38
    if (start + 0x38 > data.length) break
    contents.push({
      id: data.toString('hex', start + 0x20, start + 0x30),
      type: data[start + 0x36]
    })
  }
  return { titleId, version, kind, contents }
}

async function readFsFile(storage: Storage, file: FsFile) {
  return storage.read(file.offset, file.size)
}

/** Pasta do pacote aberta: os .nca (só leitura) e os títulos que ele traz. */
class OpenPackage {
  titles: Title[] = []
  private constructor(
    public path: string,
    private file: FileStorage
  ) {}

  static async open(
    path: string,
    keys: SwitchKeys,
    titleKeys: Map<string, Buffer>
  ) {
    const files = await packageFiles(path)
    for (const key of await packageTitleKeys(path, files))
      titleKeys.set(key.rightsId, Buffer.from(key.key, 'hex'))
    const pack = new OpenPackage(path, await FileStorage.open(path))
    try {
      const label = basename(path)
      const ncaOf = (id: string) => {
        const entry = files.find((item) => item.name === `${id}.nca`)
        return (
          entry &&
          openNca(
            new SubStorage(pack.file, entry.offset, entry.size),
            keys,
            titleKeys,
            label
          )
        )
      }
      for (const entry of files.filter((item) =>
        /\.cnmt\.nca$/i.test(item.name)
      )) {
        const meta = await openNca(
          new SubStorage(pack.file, entry.offset, entry.size),
          keys,
          titleKeys,
          label
        )
        const section = meta.sections[0]
        if (!section) continue
        const fs = await openSection(meta, section)
        const cnmt = (await pfs0Files(fs)).find((item) =>
          /\.cnmt$/i.test(item.path)
        )
        if (!cnmt) continue
        const info = parseCnmt(await readFsFile(fs, cnmt))
        const title: Title = {
          titleId: info.titleId,
          kind: info.kind,
          version: info.version,
          source: path
        }
        const programId = info.contents.find((item) => item.type === 1)?.id
        const controlId = info.contents.find((item) => item.type === 3)?.id
        if (programId) title.program = await ncaOf(programId)
        const dataId = info.contents.find((item) => item.type === 2)?.id
        if (info.kind === ADD_ON && dataId) title.data = await ncaOf(dataId)
        const control = controlId ? await ncaOf(controlId) : undefined
        if (control?.sections[0]) {
          const romfs = await openSection(control, control.sections[0]).catch(
            () => undefined
          )
          const nacp =
            romfs &&
            (await romfsFiles(romfs)
              .then((list) => list.find((item) => item.path === 'control.nacp'))
              .catch(() => undefined))
          if (romfs && nacp && nacp.size >= 0x3070) {
            const data = await readFsFile(romfs, nacp)
            title.display = data.toString('utf8', 0x3060, 0x3070).split('\0')[0]
          }
        }
        pack.titles.push(title)
      }
      if (!pack.titles.length)
        throw new Error(`${label} não tem o índice do jogo (.cnmt.nca).`)
      return pack
    } catch (error) {
      await pack.close()
      throw error
    }
  }

  close() {
    return this.file.close().catch(() => undefined)
  }
}

interface ProgramFs {
  exefs: { storage: Storage; files: FsFile[] }
  romfs: { storage: Storage; files: FsFile[] }
}

/** exefs e romfs do programa, com a atualização aplicada sobre o jogo base quando `patch` vem. */
async function programFs(base: Nca, patch?: Nca): Promise<ProgramFs> {
  const program = patch || base
  const open = async (section: FsSection) => {
    const original = patch
      ? base.sections.find((item) => item.index === section.index)
      : undefined
    return openSection(
      program,
      section,
      original && { nca: base, section: original },
      { verify: true }
    )
  }
  let exefs: ProgramFs['exefs'] | undefined
  let romfs: ProgramFs['romfs'] | undefined
  for (const section of program.sections) {
    if (section.fsType === 1 && !exefs) {
      const storage = await open(section)
      const files = await pfs0Files(storage)
      if (files.some((file) => file.path === 'main.npdm'))
        exefs = { storage, files }
    } else if (section.fsType === 0 && !romfs) {
      const storage = await open(section)
      romfs = { storage, files: await romfsFiles(storage) }
    }
  }
  if (!exefs) throw new Error('O programa do jogo não tem o exefs.')
  if (!romfs) throw new Error('O programa do jogo não tem o romfs.')
  return { exefs, romfs }
}

/** Build ID do executável principal (NSO): 32 bytes a partir de 0x40. */
async function mainBuildId(fs: ProgramFs) {
  const main = fs.exefs.files.find((file) => file.path === 'main')
  if (!main) return undefined
  const head = await fs.exefs.storage.read(main.offset, 0x60)
  if (head.toString('latin1', 0, 4) !== 'NSO0') return undefined
  return head.toString('hex', 0x40, 0x60)
}

const CHUNK = 8 * 1024 * 1024

/** Nome de arquivo do jogo seguro para o disco: sem subir pasta nem caminho absoluto. */
function safeRelative(path: string) {
  const parts = path.split('/').filter((part) => part && part !== '.')
  if (
    !parts.length ||
    parts.some((part) => part === '..' || /[:\\]/.test(part))
  )
    throw new Error(`Nome de arquivo inválido dentro do jogo: ${path}`)
  return join(...parts)
}

async function writeTree(
  storage: Storage,
  files: FsFile[],
  folder: string,
  onBytes: (bytes: number) => void
) {
  const folders = new Set<string>()
  for (const file of files) {
    const destination = join(folder, safeRelative(file.path))
    const parent = dirname(destination)
    if (!folders.has(parent)) {
      await mkdir(parent, { recursive: true })
      folders.add(parent)
    }
    const handle = await open(destination, 'w')
    try {
      for (let at = 0; at < file.size; at += CHUNK) {
        const data = await storage.read(
          file.offset + at,
          Math.min(CHUNK, file.size - at)
        )
        if (data.length !== Math.min(CHUNK, file.size - at))
          throw new Error(
            `O conteúdo de ${file.path} terminou antes do esperado.`
          )
        await handle.write(data, 0, data.length)
        onBytes(data.length)
      }
    } finally {
      await handle.close()
    }
  }
}

/** Mensagem em PT para o usuário quando o leitor nativo recusa o conteúdo. */
function readable(error: unknown, label: string) {
  if (error instanceof NcaError) return new Error(`${label}: ${error.message}`)
  return error instanceof Error ? error : new Error(String(error))
}

const dlcStamp = async (dlcs: SwitchDlc[]) =>
  Promise.all(
    dlcs.map(async (dlc) => {
      const info = await stat(dlc.path).catch(() => undefined)
      return {
        path: dlc.path,
        size: info?.size,
        modified: info ? Math.round(info.mtimeMs) : undefined
      }
    })
  )

/**
 * DLCs do jogo em pastas aoc1, aoc2… (o número é o final do ID da DLC) dentro de `folder`: o romfs de cada DLC
 * vai direto na pasta, como o Savage Wind lê (aoc1/System/AocVersion.txt). DLC que não abre não trava nada: vira
 * aviso em `errors`.
 */
async function writeDlcFolders(options: {
  folder: string
  dlcs: SwitchDlc[]
  baseId: string
  openPackage: (path: string) => Promise<OpenPackage>
  progress: SwitchBuildOptions['progress']
}): Promise<{ written: string[]; errors: string[] }> {
  const written: string[] = []
  const errors: string[] = []
  for (const name of await readdir(options.folder).catch((): string[] => []))
    if (/^aoc\d+(\.partial)?$/i.test(name))
      await rm(join(options.folder, name), { recursive: true, force: true })
  for (const dlc of options.dlcs) {
    const index = Number(BigInt(`0x${dlc.titleId}`) & BigInt(0xfff))
    const destination = join(options.folder, `aoc${index}`)
    const staging = `${destination}.partial`
    try {
      const pack = await options.openPackage(dlc.path)
      const title = pack.titles.find(
        (item) =>
          item.kind === ADD_ON &&
          isDlcOf(options.baseId, item.titleId) &&
          item.data
      )
      const section = title?.data?.sections.find((item) => item.fsType === 0)
      if (!title?.data || !section)
        throw new Error('o pacote não tem o conteúdo da DLC (romfs).')
      const storage = await openSection(title.data, section, undefined, {
        verify: true
      })
      const files = await romfsFiles(storage)
      const total = files.reduce((sum, file) => sum + file.size, 0)
      const message = `Montando a DLC ${basename(dlc.path)} (aoc${index})…`
      let done = 0
      let last = 0
      options.progress(message, 0, total)
      await rm(staging, { recursive: true, force: true })
      await writeTree(storage, files, staging, (bytes) => {
        done += bytes
        const now = Date.now()
        if (now - last > 500) {
          last = now
          options.progress(message, done, total)
        }
      })
      await rename(staging, destination)
      written.push(`aoc${index}`)
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      errors.push(
        `${basename(dlc.path)}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
  return { written, errors }
}

/**
 * Monta (ou reaproveita) a pasta do jogo de Switch extraído em `target`, a partir do .nsp/.xci do usuário e da
 * atualização que estiver na pasta de ROMs. Os pacotes só são lidos; a pasta é montada em `target.partial` e só
 * substitui a anterior quando tudo saiu inteiro e conferido.
 */
export async function buildSwitchGameFolder(
  options: SwitchBuildOptions
): Promise<SwitchBuildResult> {
  const { rom, target, progress } = options
  const romsDirectory = options.romsDirectory || dirname(dirname(rom))
  if (SWITCH_COMPRESSED.test(rom))
    throw new Error(
      `${basename(rom)} está comprimido (.nsz/.xcz), formato que o Ghost ainda não lê. Descomprima para .nsp/.xci (por exemplo com o NSZ) e associe esse arquivo.`
    )
  if (!SWITCH_PACKAGE.test(rom))
    throw new Error(`${basename(rom)} não é um pacote de Switch (.nsp/.xci).`)

  let keys: SwitchKeys
  try {
    keys = parseProdKeys(await readFile(options.keysFile, 'utf8'))
  } catch (error) {
    throw readable(error, `prod.keys em ${options.keysFile}`)
  }
  const titleKeys = new Map<string, Buffer>()
  const staging = `${target}.partial`
  const packages: OpenPackage[] = []
  const openPackage = async (path: string) => {
    try {
      const pack = await OpenPackage.open(path, keys, titleKeys)
      packages.push(pack)
      return pack
    } catch (error) {
      throw readable(error, basename(path))
    }
  }

  try {
    progress('Lendo o pacote do jogo…')
    const local = await openPackage(rom)
    const base = local.titles.find((title) => title.kind === APPLICATION)
    if (!base?.program)
      throw new Error(
        `${basename(rom)} não é o jogo base (é uma atualização ou DLC). Associe o .nsp/.xci do jogo.`
      )
    const updateId = (BigInt(`0x${base.titleId}`) | BigInt(0x800))
      .toString(16)
      .padStart(16, '0')
    const isPatch = (title: Title) =>
      title.kind === PATCH && title.titleId === updateId && title.program
    const patches = local.titles.filter(isPatch)
    const updateFile =
      options.romsDirectory &&
      (await findUpdate(options.romsDirectory, base.titleId))
    if (updateFile && updateFile !== rom) {
      progress('Lendo a atualização do jogo…')
      patches.push(...(await openPackage(updateFile)).titles.filter(isPatch))
    }
    patches.sort((a, b) => b.version - a.version)

    // Ordem de preferência: as versões pedidas pelo recomp; sem pedido, a mais nova.
    const candidates: Array<Title | undefined> = [...patches, undefined]
    const versionOf = (patch?: Title) => (patch ? patch.display : base.display)
    const wanted = options.wantedVersions
    let ordered = wanted.length
      ? candidates.filter((patch) => wanted.includes(versionOf(patch) || ''))
      : candidates
    if (options.buildIds.length && !wanted.length)
      ordered = [undefined, ...patches] // build ID costuma ser do jogo sem atualização
    const have = [
      ...new Set(candidates.map((patch) => versionOf(patch)).filter(Boolean))
    ]
    if (!ordered.length)
      throw new Error(
        `Este recomp pede o jogo na versão ${wanted.join(' ou ')}, e você tem ${have.join(' e ') || 'outra versão'}. Coloque a atualização ${wanted.join(' ou ')} (.nsp, Title ID ${updateId.toUpperCase()}) em qualquer lugar dentro da pasta de ROMs${options.romsDirectory ? ` (${options.romsDirectory})` : ''} e tente de novo.`
      )

    const previous = await readFile(join(target, MARKER), 'utf8')
      .then((text) => JSON.parse(text) as Record<string, unknown>)
      .catch(() => undefined)
    for (const patch of ordered) {
      const stamp = {
        ...(await sourceStamp(rom, patch?.source)),
        version: versionOf(patch)
      }
      if (
        previous &&
        sameSource(previous, stamp) &&
        existsSync(join(target, 'exefs', 'main'))
      ) {
        if (!options.dlcFolders)
          return { version: stamp.version, update: patch?.source }
        // Jogo já montado: só (re)monta as pastas de DLC quando a lista de DLCs mudou.
        const dlcsNow = await findDlcs(romsDirectory, base.titleId, [
          'nsp',
          'xci'
        ])
        const signature = await dlcStamp(dlcsNow)
        if (JSON.stringify(previous.dlcs || []) === JSON.stringify(signature))
          return {
            version: stamp.version,
            update: patch?.source,
            dlcs: Array.isArray(previous.dlcFolders)
              ? (previous.dlcFolders as string[])
              : []
          }
        const { written, errors } = await writeDlcFolders({
          folder: target,
          dlcs: dlcsNow,
          baseId: base.titleId,
          openPackage,
          progress
        })
        await writeFile(
          join(target, MARKER),
          JSON.stringify(
            { ...previous, dlcs: signature, dlcFolders: written },
            null,
            2
          )
        )
        return {
          version: stamp.version,
          update: patch?.source,
          dlcs: written,
          dlcErrors: errors
        }
      }
    }

    for (const patch of ordered) {
      const version = versionOf(patch)
      let fs: ProgramFs
      try {
        fs = await programFs(base.program, patch?.program)
      } catch (error) {
        throw readable(error, basename(patch?.source || rom))
      }
      if (options.buildIds.length) {
        const id = await mainBuildId(fs)
        if (
          !id ||
          !options.buildIds.some((wantedId) => id.startsWith(wantedId))
        )
          continue
      }

      const total = [...fs.exefs.files, ...fs.romfs.files].reduce(
        (sum, file) => sum + file.size,
        0
      )
      await mkdir(dirname(target), { recursive: true })
      const free = await freeBytes(dirname(target))
      if (free !== undefined && free < total + 512 * 1024 ** 2)
        throw new Error(
          `Falta espaço em ${dirname(target)}: o jogo extraído ocupa uns ${Math.ceil(total / 1024 ** 3)} GB.`
        )

      await rm(staging, { recursive: true, force: true })
      const message = `Extraindo e conferindo o jogo${version ? ` (versão ${version})` : ''}…`
      let written = 0
      let last = 0
      const onBytes = (bytes: number) => {
        written += bytes
        const now = Date.now()
        if (now - last > 500) {
          last = now
          progress(message, written, total)
        }
      }
      progress(message, 0, total)
      try {
        await writeTree(
          fs.exefs.storage,
          fs.exefs.files,
          join(staging, 'exefs'),
          onBytes
        )
        await writeTree(
          fs.romfs.storage,
          fs.romfs.files,
          join(staging, 'romfs'),
          onBytes
        )
      } catch (error) {
        throw readable(error, basename(patch?.source || rom))
      }
      progress(message, total, total)

      let dlcResult: { written: string[]; errors: string[] } | undefined
      let dlcSignature: Awaited<ReturnType<typeof dlcStamp>> | undefined
      if (options.dlcFolders) {
        const dlcs = await findDlcs(romsDirectory, base.titleId, ['nsp', 'xci'])
        dlcSignature = await dlcStamp(dlcs)
        dlcResult = await writeDlcFolders({
          folder: staging,
          dlcs,
          baseId: base.titleId,
          openPackage,
          progress
        })
      }

      const stamp = {
        ...(await sourceStamp(rom, patch?.source)),
        version,
        titleId: base.titleId,
        files: fs.exefs.files.length + fs.romfs.files.length,
        bytes: total,
        ...(dlcResult
          ? { dlcs: dlcSignature, dlcFolders: dlcResult.written }
          : {})
      }
      await writeFile(join(staging, MARKER), JSON.stringify(stamp, null, 2))
      await rm(target, { recursive: true, force: true })
      await rename(staging, target)
      return {
        version,
        update: patch?.source,
        ...(dlcResult
          ? { dlcs: dlcResult.written, dlcErrors: dlcResult.errors }
          : {})
      }
    }
    throw new Error(
      `Nenhuma versão do jogo que você tem (${have.join(', ')}) tem o executável que este recomp exige. Confira a versão pedida na página do recomp.`
    )
  } finally {
    await Promise.all(packages.map((pack) => pack.close()))
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Escolhe a atualização do jogo de Switch para um recomp que pede o .nsp da atualização junto com o jogo: a
 * de versão aceita (pelo texto do recomp) mais alta que estiver na pasta de ROMs. A versão é lida do próprio
 * pacote (control.nacp); sem dar para ler, vale o número [vN] do nome.
 */
export async function chooseSwitchUpdate(options: {
  rom: string
  romsDirectory: string
  keysFile?: string
  versions: string[]
}): Promise<{ path: string; version?: string }> {
  const { rom, romsDirectory, versions } = options
  const files = await packageFiles(rom).catch(() => [] as PackageFile[])
  const keys = await packageTitleKeys(rom, files).catch(() => [] as TitleKey[])
  const id = titleIdOf(rom, keys)
  if (!id)
    throw new Error(
      `Não consegui identificar o jogo de ${basename(rom)} para achar a atualização. Use um nome com o ID do título, como [0100F2C0115B6000].`
    )
  const candidates = await findUpdates(romsDirectory, baseTitleId(id), true)
  if (!candidates.length)
    throw new Error(
      `Este recomp pede a atualização do jogo${versions.length ? ` (versão ${versions.join(', ')})` : ''} em .nsp ou .nsz, e não achei nenhuma do ${basename(rom)} na pasta de ROMs (${romsDirectory}). Coloque o arquivo da atualização em qualquer lugar dentro dessa pasta (pode ser numa subpasta, como "switch updates e dlcs"): o Ghost acha sozinho e prepara de novo.`
    )
  let switchKeys: SwitchKeys | undefined
  if (options.keysFile)
    switchKeys = parseProdKeys(await readFile(options.keysFile, 'utf8'))
  const found: Array<{ path: string; version?: string }> = []
  for (const path of candidates) {
    let version: string | undefined
    if (switchKeys) {
      const pack = await OpenPackage.open(path, switchKeys, new Map()).catch(
        () => undefined
      )
      version = pack?.titles.find((title) => title.kind === PATCH)?.display
      await pack?.close()
    }
    found.push({ path, version })
    if (!versions.length) return { path, version }
    if (version && versions.includes(version)) return { path, version }
  }
  const have = found
    .map((item) => item.version || basename(item.path))
    .join(', ')
  throw new Error(
    `Este recomp aceita a atualização ${versions.join(', ')} do jogo, e a que está na pasta de ROMs é a ${have}. Coloque uma das versões aceitas (.nsp ou .nsz) em qualquer lugar dentro da pasta de ROMs (pode ser numa subpasta, como "switch updates e dlcs"): o Ghost acha sozinho e prepara de novo.`
  )
}

/**
 * Pasta já montada para este .nsp/.xci: usada ao abrir o jogo. A atualização usada na
 * montagem precisa continuar no mesmo lugar e do mesmo tamanho.
 */
export async function readySwitchFolder(
  target: string,
  rom: string
): Promise<string | undefined> {
  const marker = await readFile(join(target, MARKER), 'utf8')
    .then((text) => JSON.parse(text) as Record<string, unknown>)
    .catch(() => undefined)
  if (!marker || !existsSync(join(target, 'exefs', 'main'))) return undefined
  const update = typeof marker.update === 'string' ? marker.update : undefined
  const current = await sourceStamp(rom, update).catch(() => undefined)
  return current && sameSource(marker, current) ? target : undefined
}

/**
 * prod.keys escolhido pelo usuário: o próprio arquivo, ou uma pasta que tenha o prod.keys (ex.: a pasta keys do
 * emulador). Só vale se tiver as chaves de verdade (header_key).
 */
export async function userProdKeys(path?: string): Promise<string | undefined> {
  const chosen = path?.trim()
  if (!chosen) return undefined
  const info = await stat(chosen).catch(() => undefined)
  if (!info) return undefined
  const file = info.isDirectory() ? join(chosen, 'prod.keys') : chosen
  const text = await readFile(file, 'utf8').catch(() => '')
  return /header_key\s*=/i.test(text) ? file : undefined
}

/** Quantos .nca de sistema a pasta de firmware tem (0 se não existir). */
export async function firmwareNcaCount(path?: string): Promise<number> {
  const chosen = path?.trim()
  if (!chosen) return 0
  const names = await readdir(chosen).catch((): string[] => [])
  return names.filter((name) => /\.nca$/i.test(name)).length
}

/**
 * Firmware do Switch (pasta com os .nca do sistema) que um emulador já instalou: yuzu e derivados guardam em
 * `nand/system/Contents/registered`. Também vale uma pasta "firmware" na bios do RetroBat, ou um .zip de
 * firmware na pasta de ROMs (quando o recomp aceita .zip).
 */
export async function findSwitchFirmware(
  romsDirectory?: string,
  acceptsZip = false,
  /** Escolhida pelo usuário nas Pastas do Recomp: vale antes de qualquer outra, se tiver os .nca. */
  preferred?: string
): Promise<string | undefined> {
  if (preferred && (await firmwareNcaCount(preferred)) > 0) return preferred
  const roaming = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  const emulators = ['citron', 'eden', 'sudachi', 'yuzu', 'suyu', 'torzu']
  const registered = join('nand', 'system', 'Contents', 'registered')
  const folders = [
    ...emulators.map((name) => join(roaming, name, registered)),
    join(homedir(), '.local', 'share', 'yuzu', registered)
  ]
  if (romsDirectory) {
    const retro = dirname(romsDirectory)
    folders.push(
      join(retro, 'bios', 'switch', 'firmware'),
      join(retro, 'bios', 'firmware'),
      ...emulators.flatMap((name) => [
        join(retro, 'emulators', name, 'user', registered),
        join(retro, 'emulators', name, registered)
      ])
    )
  }
  for (const folder of folders) {
    const names = await readdir(folder).catch((): string[] => [])
    // Um firmware completo tem centenas de .nca; poucos arquivos é sobra de instalação incompleta.
    if (names.filter((name) => /\.nca$/i.test(name)).length >= 50) return folder
  }
  if (acceptsZip && romsDirectory) {
    const names: string[] = await readdir(romsDirectory, {
      recursive: true
    }).catch((): string[] => [])
    const zip = names
      .filter((name) => /firmware[^\\/]*\.zip$/i.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]
    if (zip) return join(romsDirectory, zip)
  }
  return undefined
}
