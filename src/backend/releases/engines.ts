export function isChallengeHtml(html: unknown): boolean {
  if (typeof html !== 'string' || !html) return false
  const head = html.slice(0, 40000)
  const isChallenged =
    /Checking your browser|Just a moment|Um momento|Verify you are human|Verifique se voc|cf-chl|challenges\.cloudflare\.com|challenge-platform/i.test(
      head
    )
  if (!isChallenged) return false
  const hasRealContent =
    html.includes('RWPC-CalendarItems') ||
    html.includes('RWP-Calendar-Group') ||
    html.includes('RWPC-Nav-MainMenuView') ||
    html.includes('RWP-Search-SearchResultView') ||
    html.includes('RWP-Product-MainInfoView') ||
    html.includes('RWP-Hot-Group')
  return !hasRealContent
}

import { createHash } from 'crypto'
import { withSourceEngine } from '../plugins/sourceEngines'
import { engineProcess } from '../plugins/engineProcess'
import { experimentalPage } from '../plugins/adaptiveSource'
import { engineProxy } from '../plugins/engineProxy'
import type { PluginManifest } from 'common/types/plugins'

const capabilities = new Map<string, boolean>()
const pageCapabilities = new Map<string, boolean>()

// Releases.com answers robots (Obscura, Scrapling) with the Cloudflare "Just a
// moment" page. Once an engine is refused, keep it enabled for every other site
// but skip it here for a while, so Lançamentos is not delayed by a refusal that
// is certain to repeat. The integrated browser keeps working meanwhile.
const ENGINE_BLOCK_COOLDOWN = 30 * 60 * 1000
// Any other failure is remembered briefly, so one load that falls back through
// several paths does not start the same motor twice in a row.
const ENGINE_FAILURE_COOLDOWN = 2 * 60 * 1000
const engineBlockedUntil = new Map<string, { until: number; message: string }>()

function engineRefusal(error: unknown): boolean {
  return /verificação|verification|403|429|captcha/i.test(String(error))
}

async function guardedEngine(
  name: 'obscura' | 'scrapling',
  run: () => Promise<string | undefined>
): Promise<string | undefined> {
  const blocked = engineBlockedUntil.get(name)
  if (blocked && blocked.until > Date.now()) throw new Error(blocked.message)
  try {
    return await run()
  } catch (error) {
    engineBlockedUntil.set(name, {
      until:
        Date.now() +
        (engineRefusal(error)
          ? ENGINE_BLOCK_COOLDOWN
          : ENGINE_FAILURE_COOLDOWN),
      message: error instanceof Error ? error.message : String(error)
    })
    throw error
  }
}

/** Test hook: forget engine refusals. */
export function resetReleaseEngineBlocks(): void {
  engineBlockedUntil.clear()
  learnedAt.clear()
}

// Learning selectors is a background chore: it must never hold up the page.
const LEARN_INTERVAL = 6 * 60 * 60 * 1000
const learnedAt = new Map<string, number>()
let learning = false
function learnInBackground(html: string, identity: string): void {
  const last = learnedAt.get(identity)
  if (learning || (last && Date.now() - last < LEARN_INTERVAL)) return
  learning = true
  learnedAt.set(identity, Date.now())
  if (learnedAt.size > 500) learnedAt.delete(learnedAt.keys().next().value!)
  void releaseSelectors(html, identity, 'learn')
    .catch((error) =>
      console.warn('[Releases] Falha ao salvar referências adaptativas:', error)
    )
    .finally(() => {
      learning = false
    })
}
const manifest: PluginManifest = {
  id: 'com.ghost.releases',
  name: 'Lançamentos',
  version: '1.0.0',
  author: 'Ghost',
  description: 'Catálogo público de lançamentos',
  type: 'metadata',
  permissions: ['network'],
  allowedDomains: [
    'www.releases.com',
    'releases.com',
    'cdn.releases.com',
    'ajax.aspnetcdn.com',
    'challenges.cloudflare.com',
    'cloudflare.com',
    'static.cloudflareinsights.com'
  ]
}

export async function releaseSelectors(
  html: string,
  identity: string,
  mode: 'learn' | 'repair'
): Promise<string | undefined> {
  if (html.length > 8 * 1024 * 1024)
    throw new Error('Documento adaptativo muito grande.')
  return withSourceEngine('scrapling', async (executable, storage) => {
    if (!capabilities.has(executable)) {
      const info = JSON.parse(
        await engineProcess(executable, ['--self-test'])
      ) as { ok?: unknown; capabilities?: unknown }
      capabilities.set(
        executable,
        info.ok === true &&
          Array.isArray(info.capabilities) &&
          info.capabilities.includes('release-selectors-v1')
      )
    }
    // Existing protocol-1 bundles without this capability remain valid for other sources.
    if (!capabilities.get(executable)) return undefined
    const result = JSON.parse(
      await engineProcess(
        executable,
        [],
        JSON.stringify({
          protocol: 1,
          operation: 'release-selectors-v1',
          mode,
          html,
          base: 'https://www.releases.com',
          storage,
          scope: createHash('sha256').update(identity).digest('hex')
        })
      )
    )
    if (result.capability !== 'release-selectors-v1')
      throw new Error('Resposta incompatível do motor adaptativo.')
    if (mode === 'learn') return undefined
    if (
      typeof result.html !== 'string' ||
      result.html.length > 8 * 1024 * 1024 ||
      !Number.isInteger(result.recovered)
    )
      throw new Error('Resposta adaptativa inválida.')
    return result.recovered > 0 ? result.html : undefined
  })
}

export async function obscuraReleasePage(
  url: string
): Promise<string | undefined> {
  const target = releasePageUrl(url)
  return guardedEngine('obscura', async () => {
    // Honors the existing disabled-by-default Obscura setting and domain-limited proxy.
    const html = await experimentalPage(target.href, manifest)
    if (html && isChallengeHtml(html)) {
      throw new Error('A fonte exige verificação no navegador.')
    }
    return html
  })
}

function releasePageUrl(url: string): URL {
  const target = new URL(url)
  if (
    (target.origin !== 'https://www.releases.com' &&
      target.origin !== 'https://releases.com') ||
    target.username ||
    target.password ||
    !(
      target.pathname === '/' ||
      target.pathname === '' ||
      /^\/(?:calendar(?:\/|$)|hot(?:\/|$)|partial\/Releases\.Www\.PL\.(?:Product\.Index|Calendar\.Group)$)/.test(
        target.pathname
      )
    )
  )
    throw new Error('Endereço não permitido para o coletor alternativo.')
  if (target.hash) throw new Error('Fragmento inválido para o coletor.')
  return target
}

export async function scraplingReleasePage(
  url: string
): Promise<string | undefined> {
  const target = releasePageUrl(url)
  return guardedEngine('scrapling', () => scraplingPage(target))
}

async function scraplingPage(target: URL): Promise<string | undefined> {
  return withSourceEngine('scrapling', async (executable) => {
    if (!pageCapabilities.has(executable)) {
      const info = JSON.parse(
        await engineProcess(executable, ['--self-test'])
      ) as { ok?: unknown; capabilities?: unknown }
      pageCapabilities.set(
        executable,
        info.ok === true &&
          Array.isArray(info.capabilities) &&
          info.capabilities.includes('release-page-v1')
      )
    }
    if (!pageCapabilities.get(executable)) return undefined
    const proxy = await engineProxy(manifest)
    try {
      const result = JSON.parse(
        await engineProcess(
          executable,
          [],
          JSON.stringify({
            protocol: 1,
            operation: 'release-page-v1',
            url: target.href,
            proxy: proxy.url
          }),
          22000
        )
      ) as {
        capability?: unknown
        status?: unknown
        url?: unknown
        html?: unknown
      }
      if (
        result.capability !== 'release-page-v1' ||
        typeof result.status !== 'number' ||
        !Number.isInteger(result.status)
      )
        throw new Error('Resposta incompatível do coletor Scrapling.')
      if (result.status < 200 || result.status >= 300)
        throw new Error(`A fonte recusou a consulta (HTTP ${result.status}).`)
      if (
        result.url !== target.href ||
        typeof result.html !== 'string' ||
        result.html.length > 8 * 1024 * 1024
      )
        throw new Error('Documento inválido do coletor Scrapling.')
      if (isChallengeHtml(result.html))
        throw new Error('A fonte exige verificação no navegador.')
      return result.html
    } finally {
      proxy.close()
    }
  })
}

/** Only successfully validated native parses train references; recovered data must be revalidated. */
export async function parseResilient<T>(
  html: string,
  identity: string,
  parse: (html: string) => T
): Promise<T> {
  if (isChallengeHtml(html))
    throw new Error(
      'A fonte exige verificação; os dados salvos foram preservados.'
    )
  let original: unknown
  try {
    const value = parse(html)
    learnInBackground(html, identity)
    return value
  } catch (error) {
    original = error
  }
  let recovered: string | undefined
  try {
    recovered = await releaseSelectors(html, identity, 'repair')
  } catch (error) {
    console.warn('[Releases] Recuperação adaptativa indisponível:', error)
  }
  if (recovered) return parse(recovered)
  throw original
}
