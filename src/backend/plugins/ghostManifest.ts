import {
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'graceful-fs'
import { join, dirname, resolve, relative } from 'path'

export const GHOST_MANIFEST_FILENAME = '.ghost-manifest.json'
export const GHOST_SIGNATURE = 'GHOST-VERIFIED-V1' as const

export interface GhostGameManifest {
  schemaVersion: 1
  ghostAppId: string
  title: string
  version?: string
  sourceDate?: string
  storeId?: string
  storeName?: string
  storePageUrl?: string
  executableRelPath?: string
  installedAt: string
  lastUpdateAt?: string
  downloadSource?: string
  transport?: string
  ghostSignature: typeof GHOST_SIGNATURE
  coverUrl?: string
  saveBackupId?: string
  originalInstallPath?: string
}

/**
 * Grava o manifesto oficial no diretório de instalação do jogo ou pasta de saves
 */
export function writeGhostManifest(
  targetDir: string,
  manifest: Omit<GhostGameManifest, 'schemaVersion' | 'ghostSignature'> & {
    schemaVersion?: 1
    ghostSignature?: typeof GHOST_SIGNATURE
  }
): boolean {
  try {
    if (!targetDir || !existsSync(targetDir)) return false
    const fullManifest: GhostGameManifest = {
      schemaVersion: 1,
      ghostSignature: GHOST_SIGNATURE,
      storeId: manifest.storeId || 'sideload',
      storeName: manifest.storeName || 'Sideload / Piratas',
      ...manifest
    }
    const manifestPath = join(targetDir, GHOST_MANIFEST_FILENAME)
    const content = JSON.stringify(fullManifest, null, 2)
    try {
      writeFileSync(`${manifestPath}.tmp`, content, 'utf8')
      renameSync(`${manifestPath}.tmp`, manifestPath)
    } catch {
      writeFileSync(manifestPath, content, 'utf8')
    }
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code !== 'EPERM' && code !== 'EACCES') {
      console.error(
        `[GhostManifest]: Erro ao gravar manifesto em "${targetDir}":`,
        err
      )
    }
    return false
  }
}

/**
 * Lê e valida o manifesto Ghost a partir de um diretório
 */
export function readGhostManifest(dir: string): GhostGameManifest | null {
  try {
    if (!dir || !existsSync(dir)) return null
    const manifestPath = join(dir, GHOST_MANIFEST_FILENAME)
    if (!existsSync(manifestPath)) return null

    const raw = readFileSync(manifestPath, 'utf8')
      .replace(/^\uFEFF/, '')
      .trim()
    const parsed = JSON.parse(raw) as GhostGameManifest

    if (
      parsed &&
      parsed.schemaVersion === 1 &&
      parsed.ghostSignature === GHOST_SIGNATURE &&
      typeof parsed.title === 'string' &&
      parsed.title.trim() &&
      typeof parsed.ghostAppId === 'string' &&
      parsed.ghostAppId &&
      (parsed.version === undefined || typeof parsed.version === 'string')
    ) {
      return parsed
    }
    return null
  } catch {
    return null
  }
}

/**
 * Um manifesto encontrado numa pasta acima só vale para `start` se o executável que ele registra
 * estiver na mesma subpasta de primeiro nível (ou direto na pasta do manifesto). Isso evita que o
 * manifesto de um jogo, gravado numa pasta que guarda vários jogos, seja aplicado aos vizinhos
 * (ex.: Recomps/.ghost-manifest.json do Mario Kart World "capturando" Recomps/Longshot/Longshot.exe).
 */
function manifestCovers(
  manifest: GhostGameManifest,
  manifestDir: string,
  start: string
): boolean {
  const target = (manifest.executableRelPath || '').replace(/\\/g, '/')
  if (!target) return true
  const targetParts = target.split('/').filter(Boolean)
  if (targetParts.length <= 1) return true
  const startTop = relative(manifestDir, start).split(/[\\/]/)[0] || ''
  return startTop.toLowerCase() === targetParts[0].toLowerCase()
}

/**
 * Procura o manifesto a partir do caminho de um executável ou diretório,
 * subindo até 4 níveis de diretórios pai (ex: Game/Binaries/Win64/game.exe -> Game/.ghost-manifest.json)
 */
export function findManifestForExecutable(
  executableOrDir: string
): { manifest: GhostGameManifest; manifestDir: string } | null {
  try {
    if (!executableOrDir) return null
    let currentDir =
      existsSync(executableOrDir) &&
      !executableOrDir.toLowerCase().endsWith('.exe')
        ? resolve(executableOrDir)
        : dirname(resolve(executableOrDir))

    const start = currentDir
    for (let depth = 0; depth < 5; depth++) {
      const manifest = readGhostManifest(currentDir)
      if (manifest) {
        if (depth === 0 || manifestCovers(manifest, currentDir, start)) {
          return { manifest, manifestDir: currentDir }
        }
        // Manifesto de OUTRO jogo numa pasta acima (ex.: pasta-raiz que guarda vários jogos):
        // não serve para este executável, e subir mais só acharia pastas ainda mais genéricas.
        return null
      }
      const parent = dirname(currentDir)
      if (!parent || parent === currentDir) break
      currentDir = parent
    }
    return null
  } catch {
    return null
  }
}
