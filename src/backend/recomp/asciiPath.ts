/**
 * Compatibilidade de caminhos com caracteres não-ASCII (como `™`, `®`, `꞉`, acentos `é`/`ã`/`ç`,
 * caracteres CJK, etc.) para executáveis nativos de Recomp no Windows.
 *
 * Muitos programas de preparação/lançamento de recomps compilados com MinGW/MSVC usam
 * `main(int argc, char** argv)` sem manifesto UTF-8 (`activeCodePage=UTF-8`): o Windows converte
 * o caminho para a página de código ANSI (ex.: CP1252, onde `™` vira o byte `0x99`), mas o programa
 * interpreta `argv` como UTF-8 ao abrir o arquivo (`0x99` vira ``), falhando com "wasn't found"
 * mesmo com o arquivo existindo no disco (ex.: `ARMS™ [01009B500007C800][v1245184][5.5.1][UPD].nsp`).
 *
 * Este módulo oferece um caminho 100% ASCII persistente dentro de `recompdata/ascii-inputs/`
 * (ou `.ghost-recomp-inputs/<id>` ao lado da pasta caso o próprio nome da instalação tenha acento),
 * sem nunca tocar ou renomear os arquivos originais na pasta de ROMs:
 * 1. Pasta com nome não-ASCII (ou arquivo cujo basename já é ASCII em pasta não-ASCII):
 *    cria NTFS directory junction (funciona entre discos, sem admin e com 0 bytes extras).
 * 2. Arquivo com basename não-ASCII:
 *    tenta hard link (mesmo disco, 0 bytes), depois symlink (se Modo Desenvolvedor/admin ativo),
 *    e por fim cópia persistente em cache validada por `.ghost-source` (reaproveitada tanto na
 *    preparação quanto no `--play` quando o recomp lê dados diretamente do arquivo).
 */
import { createHash } from 'crypto'
import { existsSync } from 'graceful-fs'
import {
  copyFile,
  link,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile
} from 'fs/promises'
import { basename, dirname, extname, join, resolve } from 'path'

export type AsciiStageMethod =
  | 'hardlink'
  | 'symlink'
  | 'junction'
  | 'copy'
  | 'cached'

export interface AsciiPathResult {
  path: string
  staged: boolean
  method?: AsciiStageMethod
}

export interface AsciiPathOptions {
  installDirectory: string
  recompId?: string
  platform?: NodeJS.Platform
  onProgress?: (message: string) => void
  /** Injetável para testes unitários simularem EXDEV/EPERM sem depender de dois discos. */
  fsOps?: {
    link?: typeof link
    symlink?: typeof symlink
    copyFile?: typeof copyFile
  }
}

const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** Verdadeiro se o texto contém qualquer caractere fora do ASCII padrão (`0x00..0x7F`). */
export function hasNonAscii(value: string): boolean {
  // eslint-disable-next-line no-control-regex -- faixa ASCII intencional
  return /[^\x00-\x7f]/.test(value)
}

/**
 * Normaliza um nome de arquivo ou pasta para ASCII puro preservando extensão, Title IDs `[0100...]`,
 * versões `[5.5.1]` e letras sem acento (`é` → `e`, `™` removido sem poluir o nome).
 */
export function sanitizeAsciiFilename(
  name: string,
  fallbackStem = 'input'
): string {
  const rawExt = extname(name)
  const cleanExt = rawExt
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[<>:"/\\|?*]/g, '')
    .trim()
  const rawStem = rawExt ? name.slice(0, name.length - rawExt.length) : name
  let stem = rawStem
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140)
    .replace(/[. ]+$/g, '')
  if (
    !stem ||
    stem === '.' ||
    stem === '..' ||
    WINDOWS_RESERVED_NAME.test(stem)
  ) {
    stem = fallbackStem
  }
  return `${stem}${cleanExt}`
}

function safeAsciiSlug(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[^\x20-\x7e]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug || 'recomp'
}

/**
 * Pasta-base ASCII onde os links/cópias compatíveis de um recomp ficam guardados.
 * Prefere `recompdata/ascii-inputs` dentro da própria instalação; se o nome da instalação tiver
 * acentos (ex.: `Pokémon Scarlet`), usa `.ghost-recomp-inputs/<id>` na pasta pai se ela for ASCII.
 */
export function resolveAsciiStageRoot(
  installDirectory: string,
  recompId?: string
): string | undefined {
  const insideInstall = join(installDirectory, 'recompdata', 'ascii-inputs')
  if (!hasNonAscii(insideInstall)) return insideInstall
  const parent = dirname(installDirectory)
  if (!parent || parent === installDirectory) return undefined
  const sibling = join(
    parent,
    '.ghost-recomp-inputs',
    safeAsciiSlug(recompId || basename(installDirectory))
  )
  return hasNonAscii(sibling) ? undefined : sibling
}

/** Todas as possíveis pastas de staging ASCII de um recomp (para limpeza em reinstalação/desinstalação). */
export function asciiStageDirs(
  installDirectory: string,
  recompId?: string
): string[] {
  const dirs = [join(installDirectory, 'recompdata', 'ascii-inputs')]
  const parent = dirname(installDirectory)
  if (parent && parent !== installDirectory) {
    dirs.push(
      join(
        parent,
        '.ghost-recomp-inputs',
        safeAsciiSlug(recompId || basename(installDirectory))
      )
    )
  }
  return dirs
}

/**
 * Garante um caminho 100% ASCII no Windows para um arquivo ou pasta existente que contenha
 * caracteres não-ASCII. Em outros sistemas ou caminhos já ASCII, retorna o caminho original sem I/O.
 */
export async function ensureAsciiPathForWindows(
  sourcePath: string,
  options: AsciiPathOptions
): Promise<AsciiPathResult> {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32' || !sourcePath || !hasNonAscii(sourcePath)) {
    return { path: sourcePath, staged: false }
  }
  const resolvedSource = resolve(sourcePath)
  const info = await stat(resolvedSource).catch(() => undefined)
  if (!info) return { path: sourcePath, staged: false }

  const stageRoot = resolveAsciiStageRoot(
    options.installDirectory,
    options.recompId
  )
  if (!stageRoot) return { path: sourcePath, staged: false }

  const linkFn = options.fsOps?.link ?? link
  const symlinkFn = options.fsOps?.symlink ?? symlink
  const copyFileFn = options.fsOps?.copyFile ?? copyFile

  const key = createHash('sha1')
    .update(resolvedSource.toLowerCase())
    .digest('hex')
    .slice(0, 12)
  const slotDir = join(stageRoot, key)
  const marker = join(slotDir, '.ghost-source')

  if (info.isDirectory()) {
    const target = join(
      slotDir,
      sanitizeAsciiFilename(basename(resolvedSource), 'dir')
    )
    const stamp = `dir|${resolvedSource}`
    if (
      (await readFile(marker, 'utf8').catch(() => '')) === stamp &&
      existsSync(target)
    ) {
      return { path: target, staged: true, method: 'cached' }
    }
    try {
      await rm(slotDir, { recursive: true, force: true }).catch(() => undefined)
      await mkdir(slotDir, { recursive: true })
      await symlinkFn(resolvedSource, target, 'junction')
      await writeFile(marker, stamp, 'utf8')
      return { path: target, staged: true, method: 'junction' }
    } catch {
      return { path: sourcePath, staged: false }
    }
  }

  if (!info.isFile()) return { path: sourcePath, staged: false }

  const baseName = basename(resolvedSource)
  // Se apenas uma pasta pai tem caractere não-ASCII e o nome do arquivo já é ASCII puro,
  // um directory junction da pasta pai resolve com 0 bytes copiados e sem precisar de admin.
  if (!hasNonAscii(baseName)) {
    const parentDir = dirname(resolvedSource)
    const junctionDir = join(slotDir, 'dir')
    const target = join(junctionDir, baseName)
    const stamp = `parent-junction|${parentDir}`
    if (
      (await readFile(marker, 'utf8').catch(() => '')) === stamp &&
      existsSync(target)
    ) {
      return { path: target, staged: true, method: 'cached' }
    }
    try {
      await rm(slotDir, { recursive: true, force: true }).catch(() => undefined)
      await mkdir(slotDir, { recursive: true })
      await symlinkFn(parentDir, junctionDir, 'junction')
      if (existsSync(target)) {
        await writeFile(marker, stamp, 'utf8')
        return { path: target, staged: true, method: 'junction' }
      }
    } catch {
      /* fallback para link/symlink/cópia do arquivo */
    }
  }

  const asciiName = sanitizeAsciiFilename(baseName)
  const target = join(slotDir, asciiName)
  const stamp = `file|${resolvedSource}|${info.size}|${info.mtimeMs}`

  if ((await readFile(marker, 'utf8').catch(() => '')) === stamp) {
    const existing = await stat(target).catch(() => undefined)
    if (existing?.isFile() && existing.size === info.size) {
      return { path: target, staged: true, method: 'cached' }
    }
  }

  await rm(slotDir, { recursive: true, force: true }).catch(() => undefined)
  await mkdir(slotDir, { recursive: true })

  // 1. Hard link (mesmo disco NTFS: instantâneo, 0 bytes, sem admin).
  try {
    await linkFn(resolvedSource, target)
    await writeFile(marker, stamp, 'utf8')
    return { path: target, staged: true, method: 'hardlink' }
  } catch {
    /* EXDEV (outro disco) ou FS sem hard link */
  }

  // 2. Symlink de arquivo (entre discos: instantâneo, 0 bytes quando Modo Desenvolvedor/admin está ativo).
  try {
    await symlinkFn(resolvedSource, target, 'file')
    await writeFile(marker, stamp, 'utf8')
    return { path: target, staged: true, method: 'symlink' }
  } catch {
    /* EPERM no Windows sem Modo Desenvolvedor ou elevação */
  }

  // 3. Cópia persistente em cache dentro da pasta do recomp (atômica via .part).
  options.onProgress?.(
    `Preparando cópia com nome compatível de ${baseName}…`
  )
  const partial = `${target}.part`
  try {
    await copyFileFn(resolvedSource, partial)
    await rename(partial, target)
    await writeFile(marker, stamp, 'utf8')
    return { path: target, staged: true, method: 'copy' }
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined)
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOSPC') {
      throw new Error(
        `Sem espaço em disco para criar a cópia com nome compatível de "${baseName}" (o nome original contém caracteres especiais que o recomp não consegue ler no Windows). Libere espaço em ${stageRoot} ou renomeie o arquivo removendo símbolos especiais.`
      )
    }
    return { path: sourcePath, staged: false }
  }
}
