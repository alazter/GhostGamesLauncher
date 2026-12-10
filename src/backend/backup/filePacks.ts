import { createHash } from 'crypto'
import { existsSync, lstatSync, readFileSync, readdirSync } from 'graceful-fs'
import { gt, valid } from 'semver'
import { join, resolve, sep } from 'path'
import { appFolder, gamesConfigPath, userDataPath } from '../constants/paths'
import type { SaveFile } from './saveArchive'
import { fileEntry, type ZipEntry } from './zipStream'

/**
 * Pastas inteiras que entram no backup ao lado dos saves, no mesmo formato
 * (.zip, sem limite de tamanho): capas personalizadas, configurações por jogo,
 * ajustes dos recomps, endereços das fontes e os plugins instalados.
 *
 * Na nuvem cada pacote é um .zip com o conteúdo no nome
 * (`files-<pacote>-<hash>.zip`): um pacote que não mudou não sobe de novo.
 */
interface PackSource {
  id: string
  folder: () => string
  /** Só estes arquivos da pasta; sem a lista, a pasta inteira. */
  only?: string[]
  /** Na restauração, não sobrescreve o que já existe (ex.: plugin instalado). */
  keepExisting?: boolean
}

const SOURCES: PackSource[] = [
  { id: 'custom-covers', folder: () => join(appFolder, 'custom-covers') },
  { id: 'games-config', folder: () => gamesConfigPath },
  {
    id: 'recomp',
    folder: () => join(userDataPath, 'recomp'),
    only: ['state.json']
  },
  {
    id: 'source-addresses',
    folder: () => userDataPath,
    only: ['source-addresses.json']
  },
  {
    id: 'plugins',
    folder: () => join(userDataPath, 'plugins'),
    keepExisting: true
  },
  {
    // Versão dos addons Nuvio e Ghost IPTV: sem isto, o Ghost voltava o
    // plugin restaurado para a versão que vem embutida nele.
    id: 'plugin-updates',
    folder: () => userDataPath,
    only: ['nuvio_addon_state.json', 'ghost_iptv_state.json']
  }
]

/** Temporários de gravação e de restauração, que não são conteúdo. */
const SKIPPED = /\.(tmp|part|ghost-restore)$|\.tmp-[0-9a-f]+$/i

export interface FilePack {
  id: string
  /** Nome do .zip na nuvem; muda quando qualquer arquivo muda. */
  zip: string
  files: SaveFile[]
  /** Plugins: versão de cada pasta, para não trocar um mais novo por um velho. */
  versions?: Record<string, string>
}

function source(id: string) {
  return SOURCES.find((item) => item.id === id)
}

export function filePackFolder(id: string) {
  return source(id)?.folder()
}

/** Lê só os tamanhos e datas: nada é carregado na memória. */
export function collectFilePacks(): FilePack[] {
  const packs: FilePack[] = []
  for (const item of SOURCES) {
    const root = item.folder()
    if (!existsSync(root)) continue
    const files: Array<SaveFile & { mtimeMs: number }> = []
    const add = (full: string, relative: string) => {
      let stat
      try {
        stat = lstatSync(full)
      } catch {
        return
      }
      if (stat.isSymbolicLink()) return
      if (stat.isDirectory()) {
        for (const name of readdirSync(full))
          add(join(full, name), `${relative}/${name}`)
      } else if (stat.isFile() && !SKIPPED.test(relative))
        files.push({
          relativePath: relative.slice(1),
          bytes: stat.size,
          mtimeMs: stat.mtimeMs
        })
    }
    try {
      if (item.only)
        for (const name of item.only) add(join(root, name), `/${name}`)
      else
        for (const name of readdirSync(root)) add(join(root, name), `/${name}`)
    } catch {
      continue
    }
    if (!files.length) continue
    files.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    const hash = createHash('sha256')
    for (const file of files)
      hash.update(`${file.relativePath}\0${file.bytes}\0${file.mtimeMs}\n`)
    const pack: FilePack = {
      id: item.id,
      zip: `files-${item.id}-${hash.digest('hex').slice(0, 16)}.zip`,
      files: files.map(({ relativePath, bytes }) => ({ relativePath, bytes }))
    }
    if (item.keepExisting) {
      pack.versions = {}
      for (const name of readdirSync(root)) {
        const version = folderVersion(join(root, name))
        if (version) pack.versions[name] = version
      }
    }
    packs.push(pack)
  }
  return packs
}

/** Versão declarada no plugin.json (ou manifest.json) de um plugin. */
function folderVersion(folder: string): string | undefined {
  for (const name of ['plugin.json', 'manifest.json']) {
    try {
      const file = join(folder, name)
      if (!existsSync(file)) continue
      const version = JSON.parse(
        readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
      )?.version
      if (typeof version === 'string' && valid(version)) return version
    } catch {}
  }
  return undefined
}

export function isKnownPack(pack: unknown): pack is FilePack {
  const value = pack as FilePack
  return (
    !!value &&
    typeof value.id === 'string' &&
    !!source(value.id) &&
    typeof value.zip === 'string' &&
    /^files-[a-z-]+-[0-9a-f]{16}\.zip$/.test(value.zip) &&
    Array.isArray(value.files)
  )
}

export async function packEntries(
  pack: FilePack,
  prefix = ''
): Promise<ZipEntry[]> {
  const root = filePackFolder(pack.id)
  if (!root) return []
  const entries: ZipEntry[] = []
  for (const file of pack.files)
    entries.push(
      await fileEntry(
        `${prefix}${file.relativePath}`,
        join(root, ...file.relativePath.split('/'))
      )
    )
  return entries
}

/**
 * Restaura um pacote com `extract(destino, pular)`. Um plugin que já está
 * instalado só é trocado quando o do backup é de versão mais nova; o que foi
 * trocado volta em `replaced`, para ser reiniciado.
 */
export async function restoreFilePack(
  pack: FilePack,
  extract: (
    target: string,
    skip?: (relativePath: string) => boolean
  ) => Promise<number>
) {
  const item = source(pack.id)
  if (!item) return { files: 0, replaced: [] as string[] }
  const root = resolve(item.folder())
  const allowed = item.only && new Set(item.only)
  // Decidido antes de extrair: o que este pacote cria no caminho não conta.
  const kept = new Set<string>()
  const replaced: string[] = []
  if (item.keepExisting && existsSync(root))
    for (const name of readdirSync(root)) {
      const backup = pack.versions?.[name]
      const installed = folderVersion(join(root, name))
      if (backup && installed && gt(backup, installed)) replaced.push(name)
      else kept.add(name)
    }
  const files = await extract(
    root,
    (relative) =>
      (!!allowed && !allowed.has(relative)) || kept.has(relative.split('/')[0])
  )
  return { files, replaced }
}

/** Caminho da capa personalizada neste PC (o backup traz o caminho do outro). */
export function relocateCustomCover(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const match = /[\\/]custom-covers[\\/]([^\\/]+)$/.exec(value)
  if (!match || /^https?:/i.test(value)) return value
  const local = join(appFolder, 'custom-covers', match[1])
  return local.startsWith(resolve(appFolder) + sep) ? local : value
}
