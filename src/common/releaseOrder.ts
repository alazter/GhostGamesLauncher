import { parseDateToIso } from './utils'
import type { GhostSearchResult } from './types/plugins'

type Release = Pick<
  GhostSearchResult,
  'version' | 'sourceDate' | 'uploadDate' | 'publicationDate'
>

/** Data de postagem da versão (AAAA-MM-DD), quando a fonte informa. */
export function releasePostedDate(source: Release): string | undefined {
  return (
    parseDateToIso(source.sourceDate) ||
    parseDateToIso(source.uploadDate) ||
    parseDateToIso(source.publicationDate)
  )
}

/** "Build 25093757", "B 25093757", "25093757" → 25093757 (IDs de build da Steam). */
export function releaseBuild(version?: string): number | undefined {
  const value = version?.trim() || ''
  const match =
    /^(?:build|b)\s*[.:#-]?\s*(\d{4,})$/i.exec(value) ||
    /\bbuild\s*[.:#-]?\s*(\d{4,})\b/i.exec(value) ||
    /^(\d{6,})$/.exec(value)
  return match ? Number(match[1]) : undefined
}

/** "v1.17.0.0", "1.1", "Version 2.0.3a" → [1, 17, 0, 0]. */
export function releaseSemver(version?: string): number[] | undefined {
  const value = version?.trim() || ''
  if (releaseBuild(value) !== undefined) return undefined
  const match =
    /^(?:v(?:ersion|er)?\.?\s*)?(\d+(?:\.\d+)+|\d{1,3})(?:[a-z])?$/i.exec(value)
  return match ? match[1].split('.').map(Number) : undefined
}

function compareParts(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] || 0) - (b[i] || 0)
    if (diff) return diff
  }
  return 0
}

/**
 * Ordem "mais recente primeiro" entre fontes de lojas diferentes:
 * 1. builds da Steam comparadas entre si (mesmo contador em todas as lojas);
 * 2. versões numéricas comparadas entre si;
 * 3. esquemas diferentes (build × versão × sem versão): data de postagem;
 * 4. sem data para desempatar: build > versão > só data > nada.
 */
export function compareReleasesNewestFirst(a: Release, b: Release): number {
  const buildA = releaseBuild(a.version)
  const buildB = releaseBuild(b.version)
  const semA = releaseSemver(a.version)
  const semB = releaseSemver(b.version)
  const dateA = releasePostedDate(a)
  const dateB = releasePostedDate(b)
  const byDate =
    dateA && dateB && dateA !== dateB ? (dateA < dateB ? 1 : -1) : 0
  if (buildA !== undefined && buildB !== undefined)
    return buildB - buildA || byDate
  if (semA && semB) return compareParts(semB, semA) || byDate
  if (byDate) return byDate
  const tier = (build?: number, sem?: number[], date?: string) =>
    build !== undefined ? 0 : sem ? 1 : date ? 2 : 3
  return tier(buildA, semA, dateA) - tier(buildB, semB, dateB)
}

/** Ordenação estável (empates mantêm a ordem original). */
export function sortReleasesNewestFirst<T extends Release>(sources: T[]): T[] {
  return sources
    .map((source, index) => ({ source, index }))
    .sort(
      (a, b) =>
        compareReleasesNewestFirst(a.source, b.source) || a.index - b.index
    )
    .map(({ source }) => source)
}
