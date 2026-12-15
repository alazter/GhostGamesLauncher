import { BrowserWindow, session } from 'electron'
import {
  ReleaseCatalog,
  ReleaseCollector,
  ReleaseProduct,
  ReleaseQuery,
  ReleaseRegion,
  RELEASE_CATEGORIES
} from 'common/types/releases'
import { exactDate, parseReleaseCatalog, parseReleaseProduct } from './parser'
import { getReleaseArchive } from './archive'
import {
  annualCalendarYear,
  calendarDay,
  frozenCalendarPage,
  historicalCalendarPage,
  mergeFrozenCalendar
} from './calendarCache'
import {
  catalogUpdateProblem,
  releaseUpdateProblem
} from 'common/releaseValidation'
import {
  parseResilient,
  obscuraReleasePage,
  scraplingReleasePage,
  isChallengeHtml
} from './engines'
import {
  collectReleasePage,
  sourceAccessBlocked,
  validateReleaseCollector
} from './collector'
import { showDrmAccessWindow } from './drmAccessWindow'

const ORIGIN = 'https://www.releases.com'
const ALLOWED_HOSTS = [
  'www.releases.com',
  'releases.com',
  'cdn.releases.com',
  'challenges.cloudflare.com',
  'cloudflare.com',
  'static.cloudflareinsights.com'
]

function checkChallengeHtml(html: unknown): boolean {
  if (
    typeof isChallengeHtml === 'function' &&
    isChallengeHtml !== (checkChallengeHtml as unknown)
  ) {
    try {
      return isChallengeHtml(html)
    } catch {}
  }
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

function detectSourceOutage(html: unknown): string | undefined {
  if (typeof html !== 'string' || !html) return undefined
  const head = html.slice(0, 40000)
  const codeMatch = head.match(
    /(?:Error code|Erro|releases\.com\s*\|\s*)(52[0-6]|50[234])\b/i
  )
  if (
    codeMatch ||
    /A timeout occurred|Web server is down|Origin is unreachable|Bad gateway|Service temporarily unavailable/i.test(
      head
    )
  ) {
    const code = codeMatch?.[1] || '524'
    return `O servidor do Releases.com está instável ou fora do ar no momento (Erro ${code}). Tente novamente em alguns minutos.`
  }
  return undefined
}

function isAllowedHost(hostname: string): boolean {
  return ALLOWED_HOSTS.some(
    (domain) => hostname === domain || hostname.endsWith('.' + domain)
  )
}
const months = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec'
]
/**
 * With app.name set, Electron's UA becomes "... GhostGamesLauncher/x Safari/537.36"
 * with no Chrome token. Tested by hand against the source's check: a UA without
 * Chrome, or a Chrome UA stripped of the Electron token, makes Cloudflare issue
 * cf_clearance and then refuse it on the next load, so the user is asked forever.
 * Electron's own default format (Chrome + Electron tokens) is accepted.
 */
export function browserUserAgent(
  current: string,
  chrome = process.versions.chrome,
  electron = process.versions.electron
): string {
  const platform =
    /\(([^)]*)\)/.exec(current)?.[1] || 'Windows NT 10.0; Win64; x64'
  if (!chrome || !electron) return current
  return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Electron/${electron} Safari/537.36`
}

/**
 * loadURL only settles on did-finish-load, and never settles when the window is
 * destroyed first. A real page full of slow third-party resources used to keep it
 * pending past the window's deadline, so the catalogue request was dropped
 * ("reply was never sent"). The DOM is polled afterwards, so dom-ready is enough.
 */
function loadDocument(
  window: BrowserWindow,
  url: string,
  timeoutMs: number
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const contents = window.webContents
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      contents.removeListener?.('dom-ready', onReady)
      if (error) reject(error)
      else resolve()
    }
    const onReady = () => finish()
    const timer = setTimeout(
      () => finish(new Error('A fonte não respondeu a tempo.')),
      timeoutMs
    )
    contents.once?.('dom-ready', onReady)
    window.once?.('closed', () => finish(new Error('Janela da fonte fechada.')))
    window.loadURL(url).then(
      () => finish(),
      (error: unknown) => {
        // A challenge or a redirect aborts the first navigation (ERR_ABORTED)
        // while the next document keeps loading: wait for its dom-ready.
        if (!/ERR_ABORTED|\(-3\)/.test(String(error)))
          finish(error instanceof Error ? error : new Error(String(error)))
      }
    )
  })
}

function settleWithin<T>(promise: Promise<T>, ms: number, fallback: T) {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))
  ])
}

let queue: Promise<unknown> = Promise.resolve()
const sourceSessionsReady = new Set<ReleaseRegion>()
const interactiveVerificationRegions = new Set<ReleaseRegion>()
// While the user is solving the source's check, no hidden window may load the
// same partition: a second challenge rotates the pending tokens and the user is
// asked again right after confirming.
let sourceVerificationInFlight: Promise<boolean> | null = null
export function getSourceSession(region: ReleaseRegion = 'us') {
  const result = session.fromPartition(
    `persist:ghost-release-catalog-${region}`
  )
  if (!sourceSessionsReady.has(region)) {
    if (
      typeof result.getUserAgent === 'function' &&
      typeof result.setUserAgent === 'function'
    ) {
      result.setUserAgent(browserUserAgent(result.getUserAgent()))
    }
    // This partition only reads catalogue documents; ads, media playback, popups
    // and device permissions have no purpose in a data collector.
    result.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false)
    )
    result.webRequest.onBeforeRequest((details, callback) => {
      try {
        const url = new URL(details.url)
        // Workers, subframes e recursos internos de verificação dependem de blob:/data:/about:
        if (['about:', 'blob:', 'data:'].includes(url.protocol)) {
          callback({ cancel: false })
          return
        }
        const isCloudflare = [
          'challenges.cloudflare.com',
          'cloudflare.com',
          'static.cloudflareinsights.com'
        ].some(
          (domain) =>
            url.hostname === domain || url.hostname.endsWith('.' + domain)
        )
        const source = isAllowedHost(url.hostname)
        const isChallengePath =
          url.pathname.includes('/cdn-cgi/') ||
          url.pathname.includes('/challenge-platform/')
        if (interactiveVerificationRegions.has(region)) {
          const allowedInteractive =
            source ||
            isCloudflare ||
            url.hostname === 'ajax.aspnetcdn.com' ||
            url.hostname === 'fonts.googleapis.com' ||
            url.hostname === 'fonts.gstatic.com'
          callback({ cancel: !allowedInteractive })
          return
        }
        const jquery =
          url.origin === 'https://ajax.aspnetcdn.com' &&
          url.pathname === '/ajax/jQuery/jquery-3.7.1.min.js' &&
          details.resourceType === 'script'
        const isMediaOrFont =
          !isCloudflare &&
          !isChallengePath &&
          ['media', 'font'].includes(details.resourceType)
        const isBlockedImage =
          !isCloudflare &&
          !isChallengePath &&
          details.resourceType === 'image' &&
          !url.hostname.includes('cdn.releases.com')
        callback({
          cancel: (!source && !jquery) || isMediaOrFont || isBlockedImage
        })
      } catch {
        callback({ cancel: false })
      }
    })

    result.webRequest?.onBeforeSendHeaders?.((details, callback) => {
      try {
        const url = new URL(details.url)
        if (
          interactiveVerificationRegions.has(region) ||
          url.pathname.includes('/cdn-cgi/') ||
          url.pathname.includes('/challenge-platform/')
        ) {
          callback({ requestHeaders: details.requestHeaders })
          return
        }
        const requestHeaders = { ...details.requestHeaders }
        if (
          url.hostname === 'releases.com' ||
          url.hostname.endsWith('.releases.com')
        ) {
          if (details.method !== 'POST') {
            delete requestHeaders['Origin']
            delete requestHeaders['origin']
          } else if (!requestHeaders['Origin'] && !requestHeaders['origin']) {
            requestHeaders['Origin'] = 'https://www.releases.com'
          }
          delete requestHeaders['referer']
          delete requestHeaders['Referer']
          requestHeaders['Referer'] = 'https://www.releases.com/'
          requestHeaders['sec-ch-ua-platform'] = '"Windows"'
        }
        callback({ requestHeaders })
      } catch {
        callback({ requestHeaders: details.requestHeaders })
      }
    })

    sourceSessionsReady.add(region)
  }
  return result
}

export async function syncReleaseCookiesToDefaultSession(
  region: ReleaseRegion = 'us'
): Promise<void> {
  try {
    const sourceSes = getSourceSession(region)
    if (!sourceSes?.cookies?.get || !session?.defaultSession?.cookies?.set)
      return
    const cookies = await sourceSes.cookies.get({ domain: 'releases.com' })
    if (!cookies.length) return
    for (const c of cookies) {
      const domain = c.domain || 'releases.com'
      const cookieUrl = `https://${domain.startsWith('.') ? domain.slice(1) : domain}${c.path || '/'}`
      await session.defaultSession.cookies
        .set({
          url: cookieUrl,
          name: c.name,
          value: c.value,
          domain: c.domain,
          path: c.path,
          secure: c.secure,
          httpOnly: c.httpOnly,
          sameSite: c.sameSite
        })
        .catch(() => {})
    }
    await session.defaultSession.cookies.flushStore().catch(() => {})
  } catch (err) {
    console.warn('[Releases] Failed to sync session cookies:', err)
  }
}

let clearanceInFlight: Promise<void> | null = null
let lastForcedClearanceAt = 0

export async function ensureReleaseClearance(
  region: ReleaseRegion = 'us',
  force = false
): Promise<void> {
  if (clearanceInFlight) return clearanceInFlight
  clearanceInFlight = (async () => {
    try {
      if (sourceVerificationInFlight) return
      if (force) {
        if (Date.now() - lastForcedClearanceAt < 60_000) return
        lastForcedClearanceAt = Date.now()
        await readSource(ORIGIN + '/calendar', { category: 'all', region })
        await syncReleaseCookiesToDefaultSession(region)
        return
      }
      if (!session?.defaultSession?.cookies?.get) return
      const cookies = await session.defaultSession.cookies.get({
        domain: 'releases.com',
        name: 'cf_clearance'
      })
      if (!cookies.length) {
        await syncReleaseCookiesToDefaultSession(region)
        const afterSync = await session.defaultSession.cookies.get({
          domain: 'releases.com',
          name: 'cf_clearance'
        })
        if (!afterSync.length) {
          await readSource(ORIGIN + '/calendar', { category: 'all', region })
          await syncReleaseCookiesToDefaultSession(region)
        }
      }
    } catch (err) {
      console.warn('[Releases] Error ensuring release clearance:', err)
    } finally {
      clearanceInFlight = null
    }
  })()
  return clearanceInFlight
}

export function catalogUrl(query: ReleaseQuery): string {
  if (!query || typeof query !== 'object')
    throw new Error('Filtros de lançamentos inválidos.')
  validateReleaseCollector(query.collector)
  if (query.region && !['us', 'uk'].includes(query.region))
    throw new Error('Região inválida.')
  if (
    query.platforms !== undefined &&
    (!Array.isArray(query.platforms) ||
      query.platforms.length > 50 ||
      query.platforms.some(
        (value) =>
          typeof value !== 'string' ||
          !value.trim() ||
          value.length > 100 ||
          // eslint-disable-next-line no-control-regex -- matching control bytes on purpose
          /[\x00-\x1f]/.test(value)
      ))
  )
    throw new Error('Plataformas inválidas.')
  if (query.cursor) {
    const cursor = new URL(query.cursor, ORIGIN)
    if (
      cursor.origin !== ORIGIN ||
      cursor.pathname !== '/partial/Releases.Www.PL.Calendar.Group' ||
      cursor.username ||
      cursor.password ||
      cursor.href.length > 2500
    )
      throw new Error('Página de lançamentos inválida.')
    return cursor.href
  }
  const category = query.category || 'all'
  if (!/^[a-z0-9_-]{1,80}$/.test(category))
    throw new Error('Categoria inválida.')
  let categoryCode = category === 'all' ? '' : category
  if (query.platform && !query.platforms) {
    if (!/^[a-z0-9-]{1,80}$/.test(query.platform) || !categoryCode)
      throw new Error('Plataforma inválida.')
    categoryCode += `_${query.platform}`
  }
  const section = query.view === 'hot' ? 'hot' : 'calendar'
  let pathname = `/${section}${categoryCode ? `/${categoryCode}` : ''}`
  if (query.view === 'hot')
    pathname += `/${{ week: 'weekly', month: 'monthly', year: 'yearly', all: 'alltime' }[query.interval || 'week'] || 'weekly'}`
  else if (query.date) {
    if (!exactDate(query.date)) throw new Error('Data inválida.')
  }
  const url = new URL(pathname, ORIGIN)
  for (const platform of [...new Set(query.platforms || [])].sort())
    url.searchParams.append('f', `v:${platform}`)
  if (query.date && query.view !== 'hot') {
    const [year, month, day] = query.date.split('-')
    url.searchParams.set(
      'at',
      `${year}-${months[Number(month) - 1]}-${Number(day)}`
    )
  }
  if (query.tag) {
    if (query.tag.length > 100) throw new Error('Marcador inválido.')
    url.searchParams.append('f', `tags:${query.tag}`)
  }
  return url.href
}

/** An isolated Chromium document reads the same public pages as the old webview.
 * No remote HTML or JavaScript is ever injected into the native renderer.
 * The source may refuse access; challenges are reported, never solved here.
 */
async function readSource(url: string, query?: ReleaseQuery): Promise<string> {
  const normalizedUrl = url === ORIGIN ? `${ORIGIN}/` : url
  const run = async () => {
    if (sourceVerificationInFlight)
      await settleWithin(sourceVerificationInFlight, 4 * 60_000, false)
    const sourceWindow = new BrowserWindow({
      show: false,
      width: 1280,
      height: 900,
      webPreferences: {
        session: getSourceSession(query?.region),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false
      }
    })
    sourceWindow.webContents.setAudioMuted(true)
    sourceWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const guard = (
      event: Electron.Event,
      target: string,
      isMainFrame = true
    ) => {
      // Subframes, ad partners or telemetry redirects must never cancel the main navigation
      if (!isMainFrame) return
      try {
        const targetUrl = new URL(target)
        if (!isAllowedHost(targetUrl.hostname)) {
          event.preventDefault()
        }
      } catch {
        event.preventDefault()
      }
    }
    sourceWindow.webContents.on('will-navigate', (event, target) => {
      guard(event, target, true)
    })
    sourceWindow.webContents.on(
      'will-redirect',
      (event, target, _isInPlace, isMainFrame) => {
        guard(event, target, isMainFrame)
      }
    )
    const deadline = setTimeout(() => {
      if (!sourceWindow.isDestroyed()) sourceWindow.destroy()
    }, 30000)
    try {
      let loaded = false
      let lastLoadError: unknown = null
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (attempt > 0) {
            await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
          }
          if (sourceWindow.isDestroyed()) break
          await loadDocument(sourceWindow, normalizedUrl, 25_000)
          loaded = true
          break
        } catch (loadErr) {
          lastLoadError = loadErr
          if (sourceWindow.isDestroyed()) break
        }
      }
      if (!loaded && lastLoadError) {
        throw lastLoadError as Error
      }
      for (let attempt = 0; attempt < 36; attempt++) {
        try {
          const status = (await sourceWindow.webContents.executeJavaScript(
            '(() => {' +
              'const title = document.title || "";' +
              'const html = document.documentElement?.outerHTML?.slice(0, 40000) || "";' +
              'const hasRealContent = Boolean(document.querySelector(".RWP-Calendar-Group, .RWPC-CalendarItems-CardControl, .RWPC-Nav-MainMenuView, .RWP-Search-SearchResultView, .RWP-Hot-Group, .RWPC-ProductDetail-Header"));' +
              'const isChallenge = /Just a moment|Um momento|Verify you are human|Verifique se voc|Checking your browser|Cloudflare|cf-chl|challenges\\.cloudflare\\.com|challenge-platform/i.test(title + " " + html);' +
              'return { hasRealContent, isChallenge };' +
              '})()'
          )) as { hasRealContent?: boolean; isChallenge?: boolean }
          if (!status || typeof status !== 'object') break
          const s = status
          if (s.hasRealContent) break
          if (!s.isChallenge && attempt >= 3) break
        } catch {
          if (sourceWindow.isDestroyed()) break
        }
        await new Promise((resolve) => setTimeout(resolve, 400))
      }
      await syncReleaseCookiesToDefaultSession(query?.region || 'us').catch(
        () => {}
      )
      if (query?.region && !query.cursor) {
        const changed = await sourceWindow.webContents
          .executeJavaScript(`(() => {
          const current = document.querySelector('.RWPC-Nav-MainMenuView-RegionButton.mad_active')?.getAttribute('data-region');
          if (current === ${JSON.stringify(query.region)}) return false;
          const button = document.querySelector('.RWPC-Nav-MainMenuView-RegionButton[data-region="${query.region}"]');
          if (!button) return false;
          button.click(); return true;
        })()`)
        if (changed) {
          for (let attempt = 0; attempt < 24; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            try {
              const region = await sourceWindow.webContents.executeJavaScript(
                `document.querySelector('[data-regionid]')?.getAttribute('data-regionid')`
              )
              if (region === query.region) break
            } catch (error) {
              if (sourceWindow.isDestroyed()) throw error
            }
          }
        }
      }
      if (query?.search) {
        const preSearchHtml = (await sourceWindow.webContents
          .executeJavaScript('document.documentElement.outerHTML')
          .catch(() => '')) as string
        const outage = detectSourceOutage(preSearchHtml)
        if (outage) throw new Error(outage)
        if (checkChallengeHtml(preSearchHtml)) {
          throw new Error(
            'O Releases.com está exigindo verificação de acesso no site. Conclua a verificação na janela do Ghost.'
          )
        }
        const term = query.search.trim().slice(0, 200)
        await sourceWindow.webContents.executeJavaScript(`(() => {
          const field = document.querySelector('.RWP-Search-SearchFieldView-Input');
          if (!field) throw new Error('A busca da fonte está indisponível.');
          field.value = ${JSON.stringify(term)};
          field.dispatchEvent(new Event('input', { bubbles: true }));
          field.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
          const button = document.querySelector('.RWP-Search-SearchFieldView-SearchButton');
          if (button) button.click();
        })()`)
        for (let attempt = 0; attempt < 40; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 250))
          const result = (await sourceWindow.webContents.executeJavaScript(
            `document.querySelector('.RWP-Search-SearchResultView')?.outerHTML || ''`
          )) as string
          if (result) return result
        }
        const afterSearch = (await sourceWindow.webContents
          .executeJavaScript('document.documentElement.outerHTML')
          .catch(() => '')) as string
        if (checkChallengeHtml(afterSearch))
          throw new Error(
            'O Releases.com está exigindo verificação de acesso no site. Conclua a verificação na janela do Ghost.'
          )
        if (!afterSearch)
          throw new Error(
            'A busca do Releases.com não respondeu. Tente novamente.'
          )
        // The site answered the search with nothing to show: it renders no
        // result view at all. That is "no matches", not an access block.
        return '<div class="RWP-Search-SearchResultView"></div>'
      }
      const html = (await sourceWindow.webContents.executeJavaScript(
        'document.documentElement.outerHTML'
      )) as string
      if (html.length > 8 * 1024 * 1024)
        throw new Error('A resposta da fonte excedeu o tamanho permitido.')
      const outage = detectSourceOutage(html)
      if (outage) throw new Error(outage)
      if (checkChallengeHtml(html))
        throw new Error(
          'O Releases.com está exigindo verificação no site. Seus monitorados continuam disponíveis.'
        )
      await syncReleaseCookiesToDefaultSession(query?.region || 'us').catch(
        () => {}
      )
      return html
    } finally {
      clearTimeout(deadline)
      if (!sourceWindow.isDestroyed()) sourceWindow.destroy()
    }
  }
  const result = queue.catch(() => undefined).then(run)
  queue = result.catch(() => undefined)
  return result
}

/**
 * Abre uma janela visível do Releases.com usando a sessão isolada da região
 * para que o próprio usuário conclua a verificação de acesso exigida pela fonte.
 */
export function verifyReleaseSourceAccess(
  region: ReleaseRegion = 'us'
): Promise<boolean> {
  if (sourceVerificationInFlight) return sourceVerificationInFlight
  const task = (async () => {
    interactiveVerificationRegions.add(region)
    const sourceSession = getSourceSession(region)
    const verifyWindow = new BrowserWindow({
      width: 1050,
      height: 760,
      show: false,
      backgroundColor: '#0d0b22',
      title: 'Ghost · Verificação de acesso ao Releases.com',
      autoHideMenuBar: true,
      webPreferences: {
        session: sourceSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false
      }
    })
    verifyWindow.webContents.setAudioMuted(true)
    verifyWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    verifyWindow.webContents.on('will-attach-webview', (event) =>
      event.preventDefault()
    )
    verifyWindow.webContents.on('will-navigate', (event, target) => {
      try {
        const targetUrl = new URL(target)
        if (
          !['about:', 'blob:', 'data:'].includes(targetUrl.protocol) &&
          !isAllowedHost(targetUrl.hostname)
        ) {
          event.preventDefault()
        }
      } catch {
        event.preventDefault()
      }
    })

    showDrmAccessWindow(
      verifyWindow,
      'Ghost · Verificação de acesso ao Releases.com'
    )

    try {
      await loadDocument(verifyWindow, `${ORIGIN}/calendar`, 60_000).catch(
        (err) => {
          console.warn('[Releases] Interactive verification loadURL:', err)
        }
      )
      const deadline = Date.now() + 3 * 60_000
      while (!verifyWindow.isDestroyed() && Date.now() < deadline) {
        const status = (await verifyWindow.webContents
          .executeJavaScript(
            '(() => {' +
              'const title = document.title || "";' +
              'const html = document.documentElement?.outerHTML?.slice(0, 40000) || "";' +
              'const hasRealContent = Boolean(document.querySelector(".RWP-Calendar-Group, .RWPC-CalendarItems-CardControl, .RWPC-Nav-MainMenuView, .RWP-Search-SearchResultView, .RWP-Hot-Group, .RWPC-ProductDetail-Header"));' +
              'const isChallenge = /Just a moment|Um momento|Verify you are human|Verifique se voc|Checking your browser|cf-chl|challenges\\.cloudflare\\.com|challenge-platform/i.test(title + " " + html);' +
              'return { hasRealContent, isChallenge };' +
              '})()'
          )
          .catch(() => null)) as {
          hasRealContent?: boolean
          isChallenge?: boolean
        } | null

        // Cloudflare keeps its challenge-platform script on the real pages
        // after clearance, so only the site's own content marks success.
        if (status?.hasRealContent) {
          await syncReleaseCookiesToDefaultSession(region).catch(() => {})
          await sourceSession.cookies?.flushStore?.().catch(() => {})
          if (!verifyWindow.isDestroyed()) verifyWindow.destroy()
          return true
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      if (!verifyWindow.isDestroyed()) verifyWindow.destroy()
      return false
    } catch {
      if (!verifyWindow.isDestroyed()) verifyWindow.destroy()
      return false
    } finally {
      interactiveVerificationRegions.delete(region)
    }
  })()

  sourceVerificationInFlight = task
  void task
    .finally(() => {
      sourceVerificationInFlight = null
    })
    .catch(() => undefined)
  return task
}

function savedWarning(at: number, error: unknown): string {
  return (
    'Atualização suspensa. Exibindo dados confirmados em ' +
    new Date(at).toLocaleString('pt-BR') +
    '. ' +
    (error instanceof Error ? error.message : 'A fonte não respondeu.')
  )
}

async function sourceOrAlternative(
  url: string,
  query?: ReleaseQuery
): Promise<string> {
  try {
    return await readSource(url, query)
  } catch (error) {
    if (query?.search) throw error
    const alternative =
      (await obscuraReleasePage(url).catch(() => undefined)) ||
      (await Promise.resolve(scraplingReleasePage?.(url)).catch(
        () => undefined
      ))
    if (alternative && !checkChallengeHtml(alternative)) return alternative
    throw error
  }
}

/** Releases.com product slug for a typed title: "Soldiers: Arena" -> "soldiers-arena". */
export function releaseSearchSlug(term: string): string | undefined {
  const slug = term
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return /^[a-z0-9][a-z0-9-]{1,120}$/.test(slug) ? slug : undefined
}

/**
 * The site's own search index misses some products that do have a page
 * (e.g. "Soldiers: Arena" returns nothing, but /p/soldiers-arena exists).
 * When the search has no exact match, the product page for the typed title
 * is read through the same session and added to the results.
 */
export async function getReleaseCatalog(
  query: ReleaseQuery
): Promise<ReleaseCatalog> {
  if (!query?.search?.trim() || query.cursor) return catalogFromSource(query)
  let catalog: ReleaseCatalog | undefined
  let failure: unknown
  try {
    catalog = await catalogFromSource(query)
  } catch (error) {
    failure = error
  }
  const slug = releaseSearchSlug(query.search)
  const exact = catalog?.products.some(
    (product) =>
      product.id === slug || releaseSearchSlug(product.title) === slug
  )
  if (slug && !exact) {
    const product = await getReleaseDetails(
      slug,
      query.region || 'us',
      query.collector
    ).catch(() => undefined)
    const category = query.category || 'all'
    if (
      product &&
      (category === 'all' ||
        product.category === 'all' ||
        category.split('_').includes(product.category))
    ) {
      const base: ReleaseCatalog = catalog || {
        products: [],
        filters: RELEASE_CATEGORIES,
        hasMore: false,
        fetchedAt: new Date().toISOString(),
        sourceUrl: ORIGIN + '/p/' + slug,
        stale: false
      }
      return {
        ...base,
        products: [
          product,
          ...base.products.filter((item) => item.id !== product.id)
        ]
      }
    }
  }
  if (catalog) return catalog
  throw failure
}

async function catalogFromSource(query: ReleaseQuery): Promise<ReleaseCatalog> {
  syncReleaseCookiesToDefaultSession(query.region || 'us').catch(() => {})
  const sourceUrl = catalogUrl(query)
  const key = JSON.stringify([
    sourceUrl,
    query.search || '',
    query.region || 'us'
  ])
  const archive = await getReleaseArchive()
  const today = calendarDay()
  const year = annualCalendarYear(query, today)
  const annual =
    year === undefined
      ? undefined
      : await archive.calendar.page(year, key, query, sourceUrl)
  const saved = annual || (await archive.get<ReleaseCatalog>('catalog', key))
  if (year !== undefined && saved && frozenCalendarPage(saved, query, today)) {
    if (!annual) await archive.calendar.save(year, key, query, saved)
    ensureReleaseClearance(query.region || 'us').catch(() => {})
    return saved.value
  }
  const finalCheck =
    year !== undefined &&
    saved &&
    historicalCalendarPage(saved.value, query, today)
  if (
    !query.refresh &&
    !finalCheck &&
    saved &&
    Date.now() - saved.at < 5 * 60 * 1000
  ) {
    ensureReleaseClearance(query.region || 'us').catch(() => {})
    return saved.value
  }
  try {
    const { value: result, warning: collectionWarning } =
      await collectReleasePage(
        query.search ? ORIGIN : sourceUrl,
        query,
        (html) =>
          parseResilient(html, 'catalog:' + key, (html) => {
            let result = parseReleaseCatalog(html, query, sourceUrl)
            if (query.search) {
              result.products = result.products.map((product) => ({
                ...product,
                region: query.region || 'us',
                releases: [],
                releaseDate: undefined,
                dateLabel: 'Ver datas por plataforma'
              }))
            } else if (
              query.region &&
              result.products.some((product) => product.region !== query.region)
            ) {
              throw new Error('A fonte retornou datas de outra região.')
            }
            if (query.search && query.category && query.category !== 'all')
              result.products = result.products.filter((product) =>
                query.category!.split('_').includes(product.category)
              )
            if (query.search && (query.platform || query.platforms?.length)) {
              const legacy = RELEASE_CATEGORIES.find(
                (category) => category.id === query.category
              )?.platforms.find((platform) => platform.id === query.platform)
              const platforms =
                query.platforms || (legacy ? [legacy.label] : [])
              if (platforms.length)
                result.products = result.products.filter((product) =>
                  product.platforms.some((platform) =>
                    platforms.includes(platform)
                  )
                )
            }
            if (year !== undefined)
              result = mergeFrozenCalendar(saved, result, today)
            const problem = catalogUpdateProblem(result, saved?.value)
            if (problem) throw new Error(problem)
            return result
          }),
        () => sourceOrAlternative(query.search ? ORIGIN : sourceUrl, query)
      )
    await archive.put('catalog', key, result)
    if (year !== undefined)
      await archive.calendar.save(year, key, query, {
        at: Date.now(),
        value: result
      })
    return collectionWarning ? { ...result, collectionWarning } : result
  } catch (error) {
    if (query.collector && query.collector !== 'electron') {
      try {
        const fallbackCatalog = await catalogFromSource({
          ...query,
          collector: 'electron'
        })
        // The integrated browser already answered: keep its own warning (a real
        // pending check, or stale data) and report the motor only as a collection
        // note, which never opens the verification window by itself.
        return {
          ...fallbackCatalog,
          collectionWarning:
            (query.collector === 'scrapling' ? 'Scrapling' : 'Obscura') +
            ' foi barrado pela proteção da fonte. Lançamentos carregados via navegador integrado.'
        }
      } catch {}
    }
    if (saved)
      return {
        ...saved.value,
        stale: true,
        warning: savedWarning(saved.at, error)
      }
    if (!query.search) {
      const requiresVerification = sourceAccessBlocked(error)
      const fallbackWarning = requiresVerification
        ? 'A fonte exige verificação de acesso. Exibindo lançamentos salvos anteriormente.'
        : 'Não foi possível conectar ao Releases.com no momento (servidor instável ou fora do ar). Exibindo lançamentos salvos anteriormente.'
      const fallbackSaved =
        (await archive.get<ReleaseCatalog>(
          'catalog',
          JSON.stringify([ORIGIN + '/calendar', '', query.region || 'us'])
        )) ||
        (await archive.get<ReleaseCatalog>(
          'catalog',
          JSON.stringify([
            catalogUrl({ ...query, search: undefined }),
            '',
            query.region || 'us'
          ])
        ))
      if (fallbackSaved) {
        return {
          ...fallbackSaved.value,
          stale: true,
          warning: fallbackWarning
        }
      }
      try {
        const anyCatalog = (await archive.export()).records
          .filter((r) => r.kind === 'catalog' && r.revisions?.length)
          .sort((a, b) => b.revisions[0].at - a.revisions[0].at)[0]
        if (anyCatalog) {
          const fallback = anyCatalog.revisions[0]
          return {
            ...(fallback.value as ReleaseCatalog),
            stale: true,
            warning: fallbackWarning
          }
        }
      } catch {}
    }
    const cleanError =
      error instanceof Error
        ? error.message
            .replace(
              /ERR_FAILED \(-2\) loading .*/,
              'Falha de conexão com a fonte (ERR_FAILED). Tente novamente.'
            )
            .replace(/^Error:\s*/, '')
        : 'A fonte não respondeu.'
    throw new Error(cleanError)
  }
}

export async function getReleaseDetails(
  id: string,
  region: ReleaseRegion = 'us',
  collector?: ReleaseCollector
): Promise<ReleaseProduct> {
  validateReleaseCollector(collector)
  syncReleaseCookiesToDefaultSession(region).catch(() => {})
  if (
    typeof id !== 'string' ||
    !/^[a-z0-9][a-z0-9._~-]{0,200}$/i.test(id) ||
    !['us', 'uk'].includes(region)
  )
    throw new Error('Lançamento inválido.')
  const key = region + ':' + id
  const archive = await getReleaseArchive()
  const saved = await archive.get<ReleaseProduct>('product', key)
  if (saved && Date.now() - saved.at < 15 * 60 * 1000) return saved.value
  const url =
    ORIGIN +
    '/partial/Releases.Www.PL.Product.Index?ProductSlug=' +
    encodeURIComponent(id) +
    '&RegionId=' +
    region
  try {
    const readDefault = async () => {
      try {
        const response = await getSourceSession(region).fetch(url, {
          signal: AbortSignal.timeout(20000),
          redirect: 'error'
        })
        if (!response.ok)
          throw new Error(
            'A fonte recusou os detalhes (HTTP ' + response.status + ').'
          )
        return await response.text()
      } catch (error) {
        try {
          const domHtml = await readSource(url)
          if (domHtml) return domHtml
        } catch {}
        const alternative =
          (await obscuraReleasePage(url).catch(() => undefined)) ||
          (await Promise.resolve(scraplingReleasePage?.(url)).catch(
            () => undefined
          ))
        if (alternative && !checkChallengeHtml(alternative)) return alternative
        throw error
      }
    }
    const { value: product } = await collectReleasePage(
      url,
      { collector },
      async (html) => {
        if (html.length > 8 * 1024 * 1024)
          throw new Error('Resposta da fonte muito grande.')
        return parseResilient(html, 'product:' + key, (html) => {
          const product = parseReleaseProduct(html, id, region)
          product.releases = product.releases.filter(
            (row) => row.region === region
          )
          if (!product.releases.length)
            throw new Error(
              'A fonte não informou datas por plataforma; a atualização foi suspensa.'
            )
          const problem = releaseUpdateProblem(product, saved?.value)
          if (problem) throw new Error(problem)
          return product
        })
      },
      readDefault
    )
    product.verifiedAt = new Date().toISOString()
    await archive.put('product', key, product)
    return product
  } catch (error) {
    if (saved)
      return {
        ...saved.value,
        stale: true,
        warning: savedWarning(saved.at, error)
      }
    throw error
  }
}
