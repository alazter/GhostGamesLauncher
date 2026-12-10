import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync
} from 'graceful-fs'
import { dirname, join, resolve, sep } from 'path'
import { pipeline } from 'stream/promises'
import { open, type Entry, type ZipFile } from 'yauzl'
import { fileEntry, type ZipEntry } from './zipStream'

/**
 * Saves dos jogos externos (GhostShield, inclusive os recomps) no backup.
 *
 * Antes os saves iam em base64 dentro do JSON, com teto de 5 MB por arquivo,
 * 10 MB por jogo e 64 MB no total: saves grandes ficavam de fora sem aviso.
 * Agora cada snapshot vai inteiro num .zip, lido do disco em fluxo.
 */

/** Arquivos que não são progresso de jogo: logs, dumps e binários. */
const SKIPPED_EXTENSIONS = /\.(log|dmp|mdmp|tmp|dll|exe|pdb|so|msi)$/i
/** Pastas de cache e de relatórios de travamento. */
const SKIPPED_FOLDERS = new Set([
  '.cache',
  'cache',
  'shadercache',
  'gpucache',
  'crashpad',
  'crashdumps',
  'crashes',
  'logs'
])

export interface SaveFile {
  relativePath: string
  bytes: number
}

export interface SaveSnapshot {
  backupId: string
  createdAt?: string
  files: SaveFile[]
}

export function savesDirectory(userDataPath: string) {
  return join(userDataPath, 'external-games', 'backups')
}

function isSafeId(id: string) {
  return /^[a-zA-Z0-9_-]+$/.test(id)
}

/**
 * O snapshot mais recente de cada jogo conhecido pelo GhostShield. Pastas
 * que o estado não conhece mais (snapshots antigos sem dono) ficam de fora:
 * depois de restaurar, nada apontaria para elas.
 */
export function collectLatestSnapshots(
  backupsDir: string,
  state: { backups?: unknown } | null | undefined
): SaveSnapshot[] {
  if (!existsSync(backupsDir) || !Array.isArray(state?.backups)) return []
  const onDisk = new Set(readdirSync(backupsDir))
  const latest = new Map<string, { id: string; at: number; raw?: string }>()
  for (const entry of state.backups as Array<Record<string, unknown>>) {
    const id = typeof entry?.id === 'string' ? entry.id : ''
    if (!id || !isSafeId(id) || !onDisk.has(id)) continue
    const key =
      typeof entry.installationId === 'string' ? entry.installationId : id
    const raw = typeof entry.createdAt === 'string' ? entry.createdAt : ''
    const at = Date.parse(raw) || 0
    const previous = latest.get(key)
    if (!previous || at >= previous.at) latest.set(key, { id, at, raw })
  }

  const snapshots: SaveSnapshot[] = []
  for (const { id, raw } of latest.values()) {
    const files: SaveFile[] = []
    const walk = (folder: string, prefix: string) => {
      for (const name of readdirSync(folder)) {
        const full = join(folder, name)
        const relative = prefix ? `${prefix}/${name}` : name
        let stat
        try {
          stat = lstatSync(full)
        } catch {
          continue
        }
        if (stat.isDirectory()) {
          if (!SKIPPED_FOLDERS.has(name.toLowerCase())) walk(full, relative)
        } else if (stat.isFile() && !SKIPPED_EXTENSIONS.test(name)) {
          files.push({ relativePath: relative, bytes: stat.size })
        }
      }
    }
    try {
      walk(join(backupsDir, id), '')
    } catch {
      continue
    }
    snapshots.push({ backupId: id, createdAt: raw, files })
  }
  return snapshots.sort((a, b) => a.backupId.localeCompare(b.backupId))
}

/** Entradas do .zip de um snapshot; `prefix` vazio no .zip por jogo da nuvem. */
export async function snapshotEntries(
  backupsDir: string,
  snapshot: SaveSnapshot,
  prefix = ''
): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = []
  for (const file of snapshot.files) {
    entries.push(
      await fileEntry(
        `${prefix}${file.relativePath}`,
        join(backupsDir, snapshot.backupId, ...file.relativePath.split('/'))
      )
    )
  }
  return entries
}

/** O arquivo começa com a assinatura de um .zip? */
export function looksLikeZip(head: Buffer) {
  return head.length >= 4 && head.readUInt32LE(0) === 0x04034b50
}

function openZip(path: string) {
  return new Promise<ZipFile>((done, fail) =>
    open(path, { lazyEntries: true, autoClose: false }, (error, zip) =>
      error || !zip
        ? fail(error || new Error('Backup .zip inválido.'))
        : done(zip)
    )
  )
}

function entryStream(zip: ZipFile, entry: Entry) {
  return new Promise<NodeJS.ReadableStream>((done, fail) =>
    zip.openReadStream(entry, (error, stream) =>
      error || !stream ? fail(error || new Error(entry.fileName)) : done(stream)
    )
  )
}

/** Percorre o .zip; `visit` devolve false para parar. */
async function eachEntry(
  path: string,
  visit: (zip: ZipFile, entry: Entry) => Promise<boolean | void>
) {
  const zip = await openZip(path)
  try {
    await new Promise<void>((done, fail) => {
      zip.on('error', fail)
      zip.on('end', () => done())
      zip.on('entry', (entry: Entry) => {
        visit(zip, entry)
          .then((more) => (more === false ? done() : zip.readEntry()))
          .catch(fail)
      })
      zip.readEntry()
    })
  } finally {
    zip.close()
  }
}

/** Lê um arquivo de texto do .zip (o backup.json). */
export async function readZipText(path: string, name: string) {
  let text: string | undefined
  await eachEntry(path, async (zip, entry) => {
    if (entry.fileName !== name) return true
    // Leitura por eventos: o fluxo do yauzl nem sempre termina um for-await.
    const stream = await entryStream(zip, entry)
    const parts: Buffer[] = []
    await new Promise<void>((done, fail) => {
      stream.on('data', (chunk: Buffer) => parts.push(chunk))
      stream.on('end', done)
      stream.on('error', fail)
    })
    text = Buffer.concat(parts).toString('utf8')
    return false
  })
  if (text === undefined) throw new Error(`O backup não tem ${name}.`)
  return text
}

/**
 * Extrai as entradas sob `prefix` para `target`, sem sair da pasta de
 * destino. Cada arquivo é gravado num temporário e renomeado no fim, para
 * um save nunca ficar pela metade se a extração parar.
 */
export async function extractZipFolder(
  path: string,
  prefix: string,
  target: string,
  skip?: (relativePath: string) => boolean
) {
  const root = resolve(target)
  let count = 0
  await eachEntry(path, async (zip, entry) => {
    if (!entry.fileName.startsWith(prefix) || entry.fileName.endsWith('/'))
      return true
    const relative = entry.fileName.slice(prefix.length)
    const destination = resolve(root, ...relative.split('/'))
    if (!relative || !destination.startsWith(root + sep) || skip?.(relative))
      return true
    mkdirSync(dirname(destination), { recursive: true })
    const temporary = `${destination}.ghost-restore`
    try {
      await pipeline(
        await entryStream(zip, entry),
        createWriteStream(temporary)
      )
      renameSync(temporary, destination)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
    count++
    return true
  })
  return count
}

export function isSafeBackupId(id: unknown): id is string {
  return typeof id === 'string' && isSafeId(id)
}
