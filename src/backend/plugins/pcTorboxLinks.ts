/**
 * Espelhos (links de hospedagens) da página de um jogo, para o TorBox Web
 * Download. O TorBox baixa da hospedagem na nuvem e o Ghost transfere do CDN
 * do TorBox — sem captcha, contagem regressiva ou limite por conexão.
 */
import type { PluginManifest } from 'common/types/plugins'
import { NetworkGuard } from './networkGuard'
import { pcManifest, pcSource } from './pcSources'
import { directNonDownloadUrl } from './directHosters'

/** Ordem de preferência (hospedagens mais estáveis no TorBox primeiro). */
const PREFERRED = [
  'gofile.io',
  'pixeldrain.com',
  '1fichier.com',
  'mediafire.com',
  'mega.nz',
  'datanodes.to',
  'buzzheavier.com',
  'bzzhr.to',
  'krakenfiles.com',
  'send.cm',
  'megaup.net',
  'rapidgator.net',
  'vikingfile.com',
  'vik1ngfile.site',
  'vik1ngf1le.online',
  'filesyard.com',
  'fileditchfiles.me',
  'fileditchfiles.st',
  'fileditch.com',
  'fileq.net',
  'filez.stream',
  'mocha.my',
  'qiwi.gg'
]
const hostOf = (value: string) => {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}
const matches = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`)

/** `/api/dl/<slug>/<base64url>` do GameBounty → URL real da hospedagem. */
export function decodeGameBountyMirror(href: string): string | undefined {
  const encoded = /\/api\/dl\/[^/]+\/([A-Za-z0-9_-]+={0,2})/.exec(href)?.[1]
  if (!encoded) return undefined
  try {
    const url = Buffer.from(
      encoded.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8')
    return /^https:\/\/[^\s"'<>]+$/.test(url) ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * Espelhos alternativos de uma hospedagem que o TorBox aceita só pelo domínio
 * principal (lista pública webdl/hosters, 30/11/2026): mesmo ID de arquivo.
 */
// ts-prune-ignore-next
export function canonicalMirror(link: string): string {
  try {
    const url = new URL(link)
    if (
      /^(?:www\.)?(?:vik1ngf1le\.online|vik1ngfile\.site)$/i.test(
        url.hostname
      ) &&
      /^\/f\/[A-Za-z0-9]+\/?$/.test(url.pathname)
    )
      return `https://vikingfile.com${url.pathname.replace(/\/$/, '')}`
  } catch {
    /* link inválido */
  }
  return link
}

export function extractMirrorLinks(html: string, base: string): string[] {
  const links: string[] = []
  for (const match of html.matchAll(/\bhref\s*=\s*["']([^"']+)["']/gi)) {
    const raw = match[1].replace(/&amp;/g, '&')
    const decoded = decodeGameBountyMirror(raw)
    if (decoded) {
      links.push(canonicalMirror(decoded))
      continue
    }
    try {
      const url = new URL(raw, base)
      if (url.protocol === 'https:') links.push(canonicalMirror(url.href))
    } catch {
      /* link inválido */
    }
  }
  return [...new Set(links)]
}

/**
 * Ordena os espelhos que podem ir ao TorBox. Com a lista oficial de
 * hospedagens da conta, usa só as suportadas; sem ela, usa as hospedagens
 * conhecidas (o TorBox recusa as não suportadas e o Ghost tenta a próxima).
 */
export function rankMirrors(
  links: string[],
  siteDomain: string,
  supported?: string[]
): string[] {
  const known = supported?.length ? supported : PREFERRED
  const rank = (host: string) => {
    const index = PREFERRED.findIndex((domain) => matches(host, domain))
    return index === -1 ? PREFERRED.length : index
  }
  return links
    .filter((link) => {
      const host = hostOf(link)
      return (
        host &&
        !matches(host, siteDomain) &&
        !directNonDownloadUrl(link) &&
        known.some((domain) => matches(host, domain))
      )
    })
    .sort((a, b) => rank(hostOf(a)) - rank(hostOf(b)))
}

async function readPage(
  url: string,
  manifest: PluginManifest,
  signal: AbortSignal
): Promise<string> {
  const response = await NetworkGuard.fetchResponse(
    url,
    manifest,
    AbortSignal.any([signal, AbortSignal.timeout(15000)])
  )
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error(`A página do jogo respondeu HTTP ${response.status}.`)
  }
  const text = await response.text()
  if (/Just a moment|cf-chl-|Checking your browser/i.test(text))
    throw new Error(
      'A página do jogo exige verificação no navegador; use o download direto.'
    )
  return text
}

/**
 * No ZeiGames (fórum Invision), restringe a extração ao primeiro post do tópico
 * (data-role="commentContent"), evitando links postados em comentários de usuários.
 */
export function scopeSourceHtml(html: string, siteDomain: string): string {
  if (siteDomain !== 'zeigames.com') return html
  const match = /data-role\s*=\s*["']commentContent["']/i.exec(html)
  if (!match) return html
  const start = match.index
  const end = html.indexOf('</article>', start)
  return end > start ? html.slice(start, end) : html.slice(start)
}

export async function pcMirrorLinks(
  sourceId: string,
  page: string,
  signal: AbortSignal,
  supported?: string[]
): Promise<string[]> {
  const source = pcSource(sourceId)
  if (!source) throw new Error('Fonte não reconhecida para o TorBox.')
  const manifest = pcManifest(sourceId)
  const html = scopeSourceHtml(
    await readPage(page, manifest, signal),
    source.domain
  )
  let links = extractMirrorLinks(html, page)
  // ZeiGames: os espelhos ficam no agregador ZeiLink (zeilink.net/c/<id>).
  const aggregators = links
    .filter((link) => matches(hostOf(link), 'zeilink.net'))
    .slice(0, 3)
  for (const aggregator of aggregators) {
    try {
      links = links.concat(
        extractMirrorLinks(
          await readPage(aggregator, manifest, signal),
          aggregator
        )
      )
    } catch {
      /* segue com os demais */
    }
  }
  return rankMirrors([...new Set(links)], source.domain, supported)
}
