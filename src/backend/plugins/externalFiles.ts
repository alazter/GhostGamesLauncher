import { createReadStream, existsSync } from 'fs'
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  statfs,
  writeFile
} from 'fs/promises'
import { createHash } from 'crypto'
import { basename, dirname, join, resolve, sep } from 'path'
import type { ExternalGamePlatform } from 'common/types/plugins'
import { isConsolePlatform } from 'common/externalPlatform'
import {
  listArchive,
  archiveCommand,
  archiveCommandWithProgress
} from './archiveReader'
export { resolve7zPath } from './archiveTools'
import { resolve7zPath } from './archiveTools'
import { archivePathIsSafe, inside } from './externalPolicy'

type ExtractZipType = (
  zipPath: string,
  opts: {
    dir: string
    defaultDirMode?: number
    defaultFileMode?: number
    onEntry?: (entry: any) => void
  }
) => Promise<void>

/**
 * Progresso de uma extração: quanto já foi (`done`) de quanto (`total`), na mesma unidade (bytes), e o arquivo da
 * vez. Num .zip a conta é sobre o próprio pacote (bytes comprimidos lidos), o que vale também para arquivos
 * gigantes (.vol de dezenas de GB): o tamanho que já foi escrito no disco entra na conta a cada segundo.
 */
export type ExtractProgress = (done: number, total: number, file?: string) => void

let cachedExtractZip: ExtractZipType | null = null

async function getExtractZip(): Promise<ExtractZipType | null> {
  if (cachedExtractZip) return cachedExtractZip
  try {
    const req = typeof require !== 'undefined' ? require : null
    if (req) {
      const mod = req('extract-zip')
      cachedExtractZip = ((mod && mod.default) || mod) as ExtractZipType
      if (typeof cachedExtractZip === 'function') return cachedExtractZip
    }
  } catch {}
  try {
    const mod = await import('extract-zip')
    cachedExtractZip = ((mod as any).default || mod) as ExtractZipType
    if (typeof cachedExtractZip === 'function') return cachedExtractZip
  } catch {}
  return null
}

async function extractWithArchiveTool(
  file: string,
  destination: string,
  password?: string,
  onProgress?: ExtractProgress
): Promise<void> {
  const { tool, entries, bytes } = await listArchive(file, password)
  const disk = await statfs(dirname(destination))
  if (bytes > disk.bavail * disk.bsize)
    throw new Error(
      'Espaço insuficiente para extrair o pacote. A instalação anterior foi preservada.'
    )
  for (const entry of entries)
    if (!inside(destination, join(destination, entry.name)))
      throw new Error(
        'O pacote contém caminho inseguro. Extração interrompida.'
      )
  const passwordArg = password ? `-p${password}` : '-p-'
  const args =
    tool.kind === '7zip'
      ? [
          'x',
          `-o${resolve(destination)}`,
          '-y',
          '-aoa',
          passwordArg,
          '--',
          resolve(file)
        ]
      : [
          'x',
          '-y',
          '-o+',
          '-idq',
          '-cfg-',
          '-scu',
          passwordArg,
          '--',
          resolve(file),
          resolve(destination) + sep
        ]
  if (!onProgress) {
    await archiveCommand(tool, args)
    return
  }
  const total = bytes || 0
  onProgress(0, total)
  await archiveCommandWithProgress(tool, args, (percent, current) =>
    onProgress(Math.round((percent / 100) * total), total, current)
  )
  onProgress(total, total)
}

export async function hashFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

export async function regularFiles(root: string): Promise<string[]> {
  if (!existsSync(root)) return []
  const paths: string[] = []
  async function walk(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isSymbolicLink())
        throw new Error(
          'A pasta contém um link simbólico. Selecione uma pasta de saves sem links.'
        )
      if (!inside(root, await realpath(path)))
        throw new Error('Arquivo fora da pasta selecionada.')
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) paths.push(path)
      else throw new Error('Tipo de arquivo não suportado.')
      if (paths.length > 100000)
        throw new Error('A pasta contém arquivos demais.')
    }
  }
  if ((await lstat(root)).isSymbolicLink())
    throw new Error('Links simbólicos não são permitidos.')
  await walk(root)
  return paths
}

/** Marcador de pacote baixado em partes sem ETag forte: conferir CRC antes de instalar. */
export const UNVERIFIED_PACKAGE_SUFFIX = '.ghost-crc-check'

/**
 * RAR e 7Z já têm o CRC conferido pelo 7-Zip/UnRAR durante a extração; o
 * extract-zip não confere CRC de ZIP. Por isso ZIPs marcados passam por `7z t`.
 */
export async function verifyDownloadedPackage(file: string): Promise<void> {
  if (
    !existsSync(`${file}${UNVERIFIED_PACKAGE_SUFFIX}`) ||
    !/\.zip$/i.test(file)
  )
    return
  const sevenZip = await resolve7zPath()
  if (!sevenZip) return
  try {
    await archiveCommand({ kind: '7zip', path: sevenZip }, [
      't',
      '-p-',
      '--',
      resolve(file)
    ])
  } catch {
    throw new Error(
      'O pacote baixado falhou na verificação de integridade (CRC). Use Retomar para baixar novamente.'
    )
  }
}

export async function extractGame(
  file: string,
  destination: string,
  password?: string,
  platform: ExternalGamePlatform = 'windows',
  onProgress?: ExtractProgress
): Promise<string[]> {
  const isDirectConsoleRom =
    isConsolePlatform(platform) &&
    /\.(nsp|xci|nsz|xcz|nup|pkg|iso|cso|chd|3ds|cia|cci|nds|wua|wux|wud|wbfs|rvz|gcm|gcz|vpk|bin|cue|gba|gbc|gb|sfc|smc|nes|z64|n64|v64|md|gen|sms|gg|pce|gdi|cdi|xiso)$/i.test(
      file
    )
  if (isDirectConsoleRom) {
    await mkdir(destination, { recursive: true })
    const target = join(destination, basename(file))
    await copyFile(file, target)
    return [target]
  }
  await verifyDownloadedPackage(file)
  const isRarOr7z = /\.(rar|7z|tar|gz|bz2|xz|iso)$/i.test(file)

  if (isRarOr7z) {
    await extractWithArchiveTool(file, destination, password, onProgress)
  } else {
    // Para .zip, tenta o motor extract-zip com validação atômica; caso indisponível, usa 7-Zip
    const extract = await getExtractZip()
    if (extract) {
      try {
        let bytes = 0
        const disk = await statfs(dirname(destination))
        const available = disk.bavail * disk.bsize
        const seen = new Set<string>()
        // Progresso sobre o pacote: bytes comprimidos dos arquivos já extraídos, mais a parte do arquivo da vez
        // que já está no disco (conferida a cada segundo, para arquivos gigantes não parecerem travados).
        const archiveSize = onProgress
          ? await stat(file)
              .then((info) => info.size)
              .catch(() => 0)
          : 0
        let packedDone = 0
        let current:
          | { path: string; name: string; packed: number; size: number }
          | undefined
        const report = async () => {
          if (!onProgress || !archiveSize) return
          let partial = 0
          if (current && current.size > 0) {
            const written = await stat(current.path)
              .then((info) => info.size)
              .catch(() => 0)
            partial = current.packed * Math.min(1, written / current.size)
          }
          onProgress(
            Math.min(archiveSize, Math.round(packedDone + partial)),
            archiveSize,
            current?.name
          )
        }
        const ticker = onProgress
          ? setInterval(() => void report(), 1000)
          : undefined
        ticker?.unref?.()
        onProgress?.(0, archiveSize)
        try {
        await extract(file, {
          dir: resolve(destination),
          onEntry: (entry) => {
            if (current) packedDone += current.packed
            current = undefined
            const name = entry.fileName
            const type = (entry.externalFileAttributes >>> 16) & 0o170000
            if (
              !archivePathIsSafe(name) ||
              !inside(destination, join(destination, name)) ||
              (type && type !== 0o100000 && type !== 0o040000) ||
              entry.generalPurposeBitFlag & 1
            ) {
              throw new Error(
                'ZIP contém caminho inseguro, link ou arquivo criptografado. Extraia manualmente e confira o pacote.'
              )
            }
            const key = name.toLowerCase()
            if (seen.has(key))
              throw new Error('ZIP contém caminhos duplicados.')
            seen.add(key)
            bytes += entry.uncompressedSize
            if (bytes > available)
              throw new Error(
                'Espaço insuficiente para extrair o pacote. A instalação anterior foi preservada.'
              )
            if (bytes > 1024 ** 4 || seen.size > 200000)
              throw new Error('Limite de extração excedido.')
            if (onProgress && !name.endsWith('/'))
              current = {
                path: join(destination, name),
                name,
                packed: entry.compressedSize || 0,
                size: entry.uncompressedSize || 0
              }
            else if (onProgress) packedDone += entry.compressedSize || 0
          }
        })
        } finally {
          if (ticker) clearInterval(ticker)
        }
        if (archiveSize) onProgress?.(archiveSize, archiveSize)
      } catch (zipErr) {
        // Fallback para 7z se o zip tiver compressão estendida, criptografia ou recurso não suportado pelo extract-zip
        const errMsg = String(zipErr).toLowerCase()
        const isSecurityOrSpaceErr =
          errMsg.includes('caminho') ||
          errMsg.includes('inseguro') ||
          errMsg.includes('out of bound') ||
          errMsg.includes('traversal') ||
          errMsg.includes('espaço') ||
          errMsg.includes('insuficiente') ||
          errMsg.includes('duplicado') ||
          errMsg.includes('limite')

        const sevenZip = await resolve7zPath()
        if (
          password &&
          (errMsg.includes('encrypted') || errMsg.includes('criptografado'))
        ) {
          await extractWithArchiveTool(file, destination, password, onProgress)
        } else if (sevenZip && !isSecurityOrSpaceErr) {
          await extractWithArchiveTool(file, destination, password, onProgress)
        } else {
          throw zipErr
        }
      }
    } else {
      // Se extract-zip não estiver disponível no runtime, utiliza o 7-Zip diretamente
      await extractWithArchiveTool(file, destination, password, onProgress)
    }
  }

  const files = await regularFiles(destination)
  if (isConsolePlatform(platform)) {
    const roms = files.filter((item) =>
      /\.(nsp|xci|nsz|xcz|nup|pkg|iso|cso|chd|3ds|cia|cci|nds|wua|wux|wud|wbfs|rvz|gcm|gcz|vpk|bin|cue|tmd|gba|gbc|gb|sfc|smc|nes|z64|n64|v64|md|gen|sms|gg|pce|gdi|cdi|xiso)$/i.test(
        item
      )
    )
    return roms.length ? roms : files
  }
  return files.filter(
    (f) =>
      /\.exe$/i.test(f) &&
      !/(?:^|[/\\])(?:unins[^/\\]*|setup|install|vcredist[^/\\]*|dxsetup)\.exe$/i.test(
        f
      )
  )
}

/**
 * Pastas que nunca são save: cache (de shaders, de driver, de pipeline), logs, relatórios de crash e temporários.
 * Vale para qualquer nível dentro da pasta de saves ("dkctf/shader-cache/…", "Saves/Logs/…").
 */
const NOT_SAVE_FOLDER =
  /^(?:cache|caches|[^/]*[-_ .]cache|cache[-_ ][^/]*|shadercache[^/]*|gpucache|glcache|dxcache|logs?|crash(?:es|dumps|reports|reportclient)?|crashpad|temp|tmp|webcache|blob_storage|com\.unity\.addressables)$/i

/**
 * Arquivos que nunca são save: logs e dumps, travas, programas e bibliotecas (.exe/.dll e objetos de compilação
 * de um recomp), shaders compilados e caches soltos ("pipeline-cache.bin", "shader-programs.bin").
 */
const NOT_SAVE_FILE =
  /(?:\.(?:log|dmp|mdmp|tmp|lock|pid|exe|dll|so|o|obj|pdb|lib|exp|ilk|spv)|\.exe\.map|^\.ninja_\w+|^build\.ninja)$|cache[^/]*\.bin$|^shader[-_][^/]*\.bin$/i

/** O caminho (relativo à pasta de saves, com "/") é lixo que não entra no backup? */
export function isNotSaveFile(relativePath: string) {
  const parts = relativePath.split(/[\\/]/).filter(Boolean)
  const name = parts.pop() || ''
  return (
    parts.some((part) => NOT_SAVE_FOLDER.test(part)) || NOT_SAVE_FILE.test(name)
  )
}

/** Arquivos de save da pasta, sem o lixo (ver `isNotSaveFile`). */
export async function saveFiles(root: string): Promise<string[]> {
  const base = resolve(root)
  return (await regularFiles(root)).filter(
    (file) => !isNotSaveFile(file.slice(base.length + 1))
  )
}

export interface SaveManifest {
  files: Array<{ path: string; sha256: string; bytes: number }>
}

export async function copySaveSnapshot(
  source: string,
  destination: string
): Promise<SaveManifest> {
  if (
    inside(source, destination) ||
    inside(destination, source) ||
    resolve(source) === resolve(destination)
  ) {
    throw new Error('O backup deve ficar fora da pasta de saves.')
  }
  // Só arquivos de save: cache, logs, executáveis e afins ficam de fora (o Paralives tinha 439 MB de .log).
  const files = await saveFiles(source)
  await mkdir(destination, { recursive: true })
  if (!files.length) {
    const manifest: SaveManifest = { files: [] }
    await writeFile(
      join(destination, '.ghost-save-manifest.json'),
      JSON.stringify(manifest)
    )
    return manifest
  }
  const manifest: SaveManifest = { files: [] }
  for (const file of files) {
    const path = file.slice(resolve(source).length + 1).replace(/\\/g, '/')
    if (!archivePathIsSafe(path)) throw new Error('Caminho de save inválido.')
    const target = join(destination, path)
    await mkdir(dirname(target), { recursive: true })
    await cp(file, target, {
      dereference: false,
      errorOnExist: true,
      force: false
    })
    const sha256 = await hashFile(file)
    if (sha256 !== (await hashFile(target)))
      throw new Error(
        'O save mudou durante o backup. Feche o jogo e tente novamente.'
      )
    manifest.files.push({ path, sha256, bytes: (await lstat(target)).size })
  }
  await writeFile(
    join(destination, '.ghost-save-manifest.json'),
    JSON.stringify(manifest)
  )
  return manifest
}

export async function restoreSaveSnapshot(
  snapshot: string,
  destination: string
): Promise<void> {
  const manifest = JSON.parse(
    await readFile(join(snapshot, '.ghost-save-manifest.json'), 'utf8')
  ) as SaveManifest
  // Validate the entire snapshot before writing any live save.
  for (const file of manifest.files) {
    if (
      !archivePathIsSafe(file.path) ||
      !inside(snapshot, join(snapshot, file.path)) ||
      (await hashFile(join(snapshot, file.path))) !== file.sha256
    )
      throw new Error('Backup inválido ou corrompido.')
  }
  await mkdir(destination, { recursive: true })
  await regularFiles(destination)
  for (const file of manifest.files) {
    const target = join(destination, file.path)
    if (!inside(destination, target))
      throw new Error('Destino de save inválido.')
    await mkdir(dirname(target), { recursive: true })
    await cp(join(snapshot, file.path), target)
  }
}
