import type { ReleaseQuery } from 'common/types/releases'
import { obscuraReleasePage, scraplingReleasePage } from './engines'

export function validateReleaseCollector(value: unknown): void {
  if (
    value !== undefined &&
    (typeof value !== 'string' ||
      !['electron', 'scrapling', 'obscura'].includes(value))
  )
    throw new Error('Motor de coleta de lançamentos inválido.')
}

export function sourceAccessBlocked(error: unknown): boolean {
  return /verificação|verification|403|429|captcha|ERR_BLOCKED/i.test(
    String(error)
  )
}

/**
 * Lançamentos always starts with the integrated browser (Electron): Releases.com
 * answers Obscura and Scrapling with the Cloudflare challenge, and trying them
 * first only delayed the first load. The chosen motor stays enabled and is
 * still used, but only after the integrated browser could not deliver valid
 * data. Both documents must pass the same parser.
 */
export async function collectReleasePage<T>(
  url: string,
  query: Pick<ReleaseQuery, 'collector' | 'region' | 'search'>,
  parse: (html: string) => Promise<T>,
  readDefault: () => Promise<string>
): Promise<{ value: T; warning?: string }> {
  validateReleaseCollector(query.collector)
  if (!query.collector || query.collector === 'electron')
    return { value: await parse(await readDefault()) }
  let defaultError: unknown
  try {
    return { value: await parse(await readDefault()) }
  } catch (error) {
    defaultError = error
  }
  // Search and region switching depend on the source's browser session.
  // Do not label a default US response as UK or invent a search endpoint.
  if (query.search || query.region === 'uk') throw defaultError
  const name = query.collector === 'scrapling' ? 'Scrapling' : 'Obscura'
  try {
    const html = await (query.collector === 'scrapling'
      ? scraplingReleasePage(url)
      : obscuraReleasePage(url))
    if (html !== undefined)
      return {
        value: await parse(html),
        warning: `Navegador integrado indisponível nesta consulta. Dados obtidos via ${name}.`
      }
  } catch (error) {
    console.warn(`[Releases] ${name}:`, error)
  }
  throw defaultError
}
