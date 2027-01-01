import type { Release } from 'common/types'

const REPO_PATH = '/alazter/GhostGamesLauncher'
export const RELEASES_PAGE = `https://github.com${REPO_PATH}/releases`

type TextFetcher = (url: string) => Promise<string>

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

/** Lê o feed público de releases, ignorando as que não são do launcher (ex.: `engines-*`). */
export function parseReleasesFeed(feed: string): Release[] {
  const releases: Release[] = []
  for (const [, entry] of feed.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const link = entry.match(/href="([^"]+\/releases\/tag\/([^"]+))"/)
    if (!link) continue
    const tag = decodeURIComponent(link[2])
    if (!/^v\d+\.\d+\.\d+/.test(tag)) continue
    const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? tag
    const body = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1] ?? ''
    releases.push({
      type: 'stable',
      id: 0,
      tag_name: tag,
      name: decodeEntities(title),
      html_url: `${RELEASES_PAGE}/tag/${encodeURIComponent(tag)}`,
      published_at: entry.match(/<updated>([^<]+)<\/updated>/)?.[1] ?? '',
      prerelease: false,
      body: decodeEntities(body)
    })
  }
  return releases
}

/** Extrai os executáveis da lista de arquivos da release (fragmento HTML do GitHub). */
export function parseReleaseAssets(
  html: string
): NonNullable<Release['assets']> {
  const prefix = `${REPO_PATH}/releases/download/`
  const paths = [...html.matchAll(/href="([^"]+\.exe)"/gi)]
    .map(([, href]) => decodeEntities(href))
    .filter((href) => href.startsWith(prefix))
  return [...new Set(paths)].map((href) => ({
    name: decodeURIComponent(href.split('/').pop() ?? ''),
    browser_download_url: `https://github.com${href}`,
    size: 0
  }))
}

/**
 * Plano B da busca de atualização: as páginas públicas do GitHub não entram no
 * limite de 60 consultas por hora (por IP) da API, que ao estourar responde 403.
 */
export async function fetchReleasesFromWeb(
  fetchText: TextFetcher
): Promise<Release[]> {
  return parseReleasesFeed(await fetchText(`${RELEASES_PAGE}.atom`))
}

export async function fetchReleaseAssetsFromWeb(
  tag: string,
  fetchText: TextFetcher
): Promise<NonNullable<Release['assets']>> {
  return parseReleaseAssets(
    await fetchText(
      `${RELEASES_PAGE}/expanded_assets/${encodeURIComponent(tag)}`
    )
  )
}
