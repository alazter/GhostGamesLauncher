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
  if (query?.search) return searchSource(query)
  const normalizedUrl = url === ORIGIN ? `${ORIGIN}/` : url
  const run = async () => {
    const sourceWindow = await openSourceWindow(normalizedUrl, query)
    // Reading the loaded document must not hang forever either
    const deadline = setTimeout(() => {
      if (!sourceWindow.isDestroyed()) sourceWindow.destroy()
    }, 30_000)
    try {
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

/** Hidden window with the source document loaded (challenge waited, region
 * chosen). The caller owns the window and must destroy it. */
async function openSourceWindow(
  normalizedUrl: string,
  query?: ReleaseQuery
): Promise<BrowserWindow> {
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
  const guard = (event: Electron.Event, target: string, isMainFrame = true) => {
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
  }, 100_000)
  try {
    let loaded = false
    let lastLoadError: unknown = null
    // The source can take 30–50 s for its first byte: one patient load.
    // Only a quick failure (not a timeout) is retried; restarting a slow
    // request would just throw away the time already spent waiting.
    for (let attempt = 0; attempt < 3; attempt++) {
      const startedAt = Date.now()
      try {
        if (attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
        }
        if (sourceWindow.isDestroyed()) break
        await loadDocument(sourceWindow, normalizedUrl, 80_000)
        loaded = true
        break
      } catch (loadErr) {
        lastLoadError = loadErr
        if (sourceWindow.isDestroyed()) break
        const timedOut = /não respondeu a tempo/i.test(String(loadErr))
        if (timedOut || Date.now() - startedAt >= 10_000) break
      }
    }
    if (!loaded) {
      throw (lastLoadError as Error) || new Error('Janela da fonte fechada.')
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
      const changed = await sourceWindow.webContents.executeJavaScript(`(() => {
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
    if (sourceWindow.isDestroyed()) throw new Error('Janela da fonte fechada.')
    return sourceWindow
  } catch (error) {
    if (!sourceWindow.isDestroyed()) sourceWindow.destroy()
    throw error
  } finally {
    clearTimeout(deadline)
  }
}

/** "Testament (1983)" -> { term: "Testament", year: "1983" }: the site's
 * search does not match the year in parentheses, the title does. */
export function releaseSearchTerm(raw: string): {
  term: string
  year?: string
} {
  const trimmed = raw.trim().slice(0, 200)
  const match = /^(.*?)\s*[([]\s*((?:18|19|20)\d{2})\s*[)\]]\s*$/.exec(trimmed)
  if (match && match[1].trim()) return { term: match[1].trim(), year: match[2] }
  return { term: trimmed }
}

// One loaded source page per region is kept for searches: the site answers a
// search in about a second once its page is open, while loading the page can
// take 10–50 s. Closed after 10 minutes unused, on region change or while the
// user solves the source's check in the same partition.
const SEARCH_IDLE_MS = 10 * 60_000
const searchWindows = new Map<
  ReleaseRegion,
  { window: BrowserWindow; timer?: ReturnType<typeof setTimeout> }
>()
let searchQueue: Promise<unknown> = Promise.resolve()
let latestSearch = 0

export function closeSearchWindows(except?: ReleaseRegion) {
  for (const [region, entry] of searchWindows) {
    if (region === except) continue
    if (entry.timer) clearTimeout(entry.timer)
    if (!entry.window.isDestroyed()) entry.window.destroy()
    searchWindows.delete(region)
  }
}

async function warmSearchWindow(region: ReleaseRegion): Promise<BrowserWindow> {
  closeSearchWindows(region)
  const entry = searchWindows.get(region)
  if (entry && !entry.window.isDestroyed()) {
    if (entry.timer) clearTimeout(entry.timer)
    return entry.window
  }
  searchWindows.delete(region)
  const window = await openSourceWindow(`${ORIGIN}/`, {
    category: 'all',
    region
  })
  searchWindows.set(region, { window })
  // A hidden page must never keep the app alive after its windows are closed
  for (const other of BrowserWindow.getAllWindows?.() || []) {
    if (other !== window && other.isVisible?.())
      other.once?.('closed', () => closeSearchWindows())
  }
  return window
}

function releaseSearchWindowLater(region: ReleaseRegion) {
  const entry = searchWindows.get(region)
  if (!entry) return
  if (entry.timer) clearTimeout(entry.timer)
  entry.timer = setTimeout(() => {
    if (searchWindows.get(region) === entry) searchWindows.delete(region)
    if (!entry.window.isDestroyed()) entry.window.destroy()
  }, SEARCH_IDLE_MS)
}

type SearchOutcome =
  | { kind: 'results'; html: string }
  | { kind: 'empty' }
  | { kind: 'failed'; status: number }
  | { kind: 'unavailable' }
  | { kind: 'timeout' }

/** Types the term in the page's own search field and waits for the site's
 * answer (its XHR), not a fixed time: an empty list counts only when the site
 * really answered with nothing. */
async function runSiteSearch(
  window: BrowserWindow,
  term: string,
  timeoutMs = 60_000
): Promise<SearchOutcome> {
  const started = (await window.webContents.executeJavaScript(`(() => {
    const field = document.querySelector('.RWP-Search-SearchFieldView-Input');
    if (!field) return false;
    if (!window.__ghostSearchHook) {
      window.__ghostSearchHook = true;
      const open = XMLHttpRequest.prototype.open;
      const send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        this.__ghostSearch = /Search\\.SearchResult/i.test(String(url));
        return open.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function () {
        if (this.__ghostSearch) {
          const id = ++window.__ghostSearchSeq;
          this.addEventListener('loadend', () => {
            window.__ghostSearchDone = { id, status: this.status };
          });
        }
        return send.apply(this, arguments);
      };
    }
    window.__ghostSearchSeq = window.__ghostSearchSeq || 0;
    window.__ghostSearchFrom = window.__ghostSearchSeq;
    window.__ghostSearchDone = null;
    document.querySelectorAll('.RWP-Search-SearchResultView').forEach((node) => node.remove());
    field.value = ${JSON.stringify(term)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
    const button = document.querySelector('.RWP-Search-SearchFieldView-SearchButton');
    if (button) button.click();
    return true;
  })()`)) as boolean
  if (!started) return { kind: 'unavailable' }
  const deadline = Date.now() + timeoutMs
  let answeredAt = 0
  let listSeenAt = 0
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 200))
    if (window.isDestroyed()) return { kind: 'timeout' }
    const state = (await window.webContents
      .executeJavaScript(
        `(() => {
          const view = document.querySelector('.RWP-Search-SearchResultView');
          const done = window.__ghostSearchDone;
          return {
            html: view ? view.outerHTML : '',
            status: done && done.id > window.__ghostSearchFrom ? done.status : 0
          };
        })()`
      )
      .catch(() => ({ html: '', status: 0 }))) as {
      html: string
      status: number
    }
    // A list counts once this search's own request has finished (or, if the
    // page did not use the watched request, after a short grace period)
    if (state.html) {
      listSeenAt ||= Date.now()
      if (state.status >= 200 && state.status < 300)
        return { kind: 'results', html: state.html }
      if (!state.status && Date.now() - listSeenAt > 3000)
        return { kind: 'results', html: state.html }
    }
    if (state.status && (state.status < 200 || state.status >= 300))
      return { kind: 'failed', status: state.status }
    if (state.status) {
      // The site answered: give its script a moment to render the list
      answeredAt ||= Date.now()
      if (Date.now() - answeredAt > 1500) return { kind: 'empty' }
    }
  }
  return { kind: 'timeout' }
}

/** Opens the kept search page ahead of the first search (Lançamentos opened
 * or the search field focused). Runs in the search line, never in the
 * catalogue's, and never while the user is solving the source's check. */
export function warmReleaseSearch(
  region: ReleaseRegion = 'us'
): Promise<boolean> {
  const run = async () => {
    if (sourceVerificationInFlight) return false
    await warmSearchWindow(region)
    releaseSearchWindowLater(region)
    return true
  }
  const result = searchQueue.catch(() => undefined).then(run)
  searchQueue = result.catch(() => undefined)
  return result.catch(() => false)
}

async function searchSource(query: ReleaseQuery): Promise<string> {
  const region = query.region || 'us'
  const { term } = releaseSearchTerm(query.search || '')
  const ticket = ++latestSearch
  const run = async () => {
    // A newer search was typed meanwhile: do not spend time on this one
    if (ticket !== latestSearch)
      throw new Error('Busca substituída por uma mais recente.')
    for (let attempt = 0; attempt < 2; attempt++) {
      const window = await warmSearchWindow(region)
      try {
        const page = (await window.webContents
          .executeJavaScript('document.documentElement.outerHTML')
          .catch(() => '')) as string
        const outage = detectSourceOutage(page)
        if (outage) throw new Error(outage)
        if (checkChallengeHtml(page))
          throw new Error(
            'O Releases.com está exigindo verificação de acesso no site. Conclua a verificação na janela do Ghost.'
          )
        let outcome = await runSiteSearch(window, term)
        // The site sometimes answers a search with HTTP 500 once
        if (outcome.kind === 'failed' && ticket === latestSearch) {
          await new Promise((resolve) => setTimeout(resolve, 800))
          outcome = await runSiteSearch(window, term)
        }
        if (outcome.kind === 'results') return outcome.html
        // The site really answered with nothing to show: "no matches"
        if (outcome.kind === 'empty')
          return '<div class="RWP-Search-SearchResultView"></div>'
        if (outcome.kind === 'failed')
          throw new Error(
            `A busca do Releases.com falhou (HTTP ${outcome.status}). Tente novamente.`
          )
        if (outcome.kind === 'timeout')
          throw new Error(
            'A busca do Releases.com não respondeu a tempo. Tente novamente.'
          )
        // No search field: the kept page is no longer usable, open it again
        closeSearchWindows()
        if (attempt === 1)
          throw new Error('A busca da fonte está indisponível.')
      } catch (error) {
        closeSearchWindows()
        throw error
      } finally {
        releaseSearchWindowLater(region)
      }
    }
    throw new Error('A busca da fonte está indisponível.')
  }
  // Searches have their own line: they never wait behind a slow catalogue read
  const result = searchQueue.catch(() => undefined).then(run)
  searchQueue = result.catch(() => undefined)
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
    // The kept search page shares this partition: close it while the user verifies
    closeSearchWindows()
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

const foldTitle = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** Search results are never dropped by the active filter: the ones that
 * match it come first, the rest follow with a short note. A year typed in
 * parentheses puts the title of that year first. */
export function rankSearchResults(
  catalog: ReleaseCatalog,
  query: ReleaseQuery
): ReleaseCatalog {
  const { term, year } = releaseSearchTerm(query.search || '')
  const categories =
    query.category && query.category !== 'all' ? query.category.split('_') : []
  const legacy = RELEASE_CATEGORIES.find(
    (category) => category.id === query.category
  )?.platforms.find((platform) => platform.id === query.platform)
  const platforms = query.platforms?.length
    ? query.platforms
    : legacy
      ? [legacy.label]
      : []
  const inFilter = (product: ReleaseProduct) =>
    (!categories.length ||
      product.category === 'all' ||
      categories.includes(product.category)) &&
    (!platforms.length ||
      product.platforms.some((platform) => platforms.includes(platform)))
  const needle = foldTitle(term)
  const score = (product: ReleaseProduct) => {
    const title = foldTitle(product.title)
    let value = inFilter(product) ? 0 : 8
    if (
      year &&
      !product.title.includes(year) &&
      !product.releaseDate?.startsWith(year) &&
      !product.releases.some((row) => row.date?.startsWith(year))
    )
      value += 4
    if (title !== needle && title.replace(/ \d{4}$/, '') !== needle) value += 1
    if (!title.startsWith(needle)) value += 1
    return value
  }
  const products = catalog.products
    .map((product, index) => ({ product, index, score: score(product) }))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((row) => row.product)
  const others = products.filter((product) => !inFilter(product)).length
  const searchNote = !others
    ? undefined
    : others === products.length
      ? 'Nada no filtro atual. Mostrando o que foi encontrado em outras categorias e plataformas.'
      : 'Resultados de outras categorias e plataformas aparecem depois dos que batem com o filtro.'
  return { ...catalog, products, searchNote }
}

/** Titles already saved on this computer that match the search: shown at
 * once while the site is asked in the background. */
export async function localSearchResults(
  query: ReleaseQuery
): Promise<ReleaseCatalog | undefined> {
  const needle = foldTitle(releaseSearchTerm(query.search || '').term)
  if (needle.length < 2) return undefined
  const region = query.region || 'us'
  const data = await (await getReleaseArchive()).export().catch(() => undefined)
  if (!data) return undefined
  const found = new Map<string, ReleaseProduct>()
  for (const row of data.records) {
    const value = row.revisions[0]?.value
    if (!value) continue
    const items =
      row.kind === 'catalog'
        ? (value as ReleaseCatalog).products || []
        : [value as ReleaseProduct]
    for (const product of items) {
      if (!product?.id || !product.title || found.has(product.id)) continue
      if (product.region && product.region !== region) continue
      if (foldTitle(product.title).includes(needle))
        found.set(product.id, product)
    }
    if (found.size >= 60) break
  }
  if (!found.size) return undefined
  return rankSearchResults(
    {
      products: [...found.values()],
      filters: RELEASE_CATEGORIES,
      hasMore: false,
      fetchedAt: new Date().toISOString(),
      sourceUrl: ORIGIN,
      stale: false,
      updating: true
    },
    query
  )
}

/**
 * The site's own search index misses some products that do have a page
 * (e.g. "Soldiers: Arena" returns nothing, but /p/soldiers-arena exists).
 * When the search has no exact match, the product page for the typed title
 * is read through the same session and added to the results. That page is
 * read alongside the search and never holds the answer for long.
 */
export async function getReleaseCatalog(
  query: ReleaseQuery
): Promise<ReleaseCatalog> {
  if (!query?.search?.trim() || query.cursor) return catalogFromSource(query)
  if (!query.refresh) {
    const local = await localSearchResults(query).catch(() => undefined)
    if (local) return local
  }
  const slug = releaseSearchSlug(releaseSearchTerm(query.search).term)
  const productLookup = slug
    ? getReleaseDetails(slug, query.region || 'us', query.collector).catch(
        () => undefined
      )
    : Promise.resolve(undefined)
  let catalog: ReleaseCatalog | undefined
  let failure: unknown
  try {
    catalog = await catalogFromSource(query)
  } catch (error) {
    failure = error
  }
  const exact = catalog?.products.some(
    (product) =>
      product.id === slug || releaseSearchSlug(product.title) === slug
  )
  if (slug && !exact) {
    // Wait a little for the product page; later it is still saved for next time
    const product = await Promise.race([
      productLookup,
      new Promise<undefined>((resolve) =>
        setTimeout(() => resolve(undefined), catalog ? 4000 : 15_000)
      )
    ])
    if (product) {
      const base: ReleaseCatalog = catalog || {
        products: [],
        filters: RELEASE_CATEGORIES,
        hasMore: false,
        fetchedAt: new Date().toISOString(),
        sourceUrl: ORIGIN + '/p/' + slug,
        stale: false
      }
      return rankSearchResults(
        {
          ...base,
          products: [
            product,
            ...base.products.filter((item) => item.id !== product.id)
          ]
        },
        query
      )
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
  // The source can take 30–50 s to answer: show the confirmed data at once;
  // the page asks for a refresh in the background and swaps it in.
  if (
    !query.refresh &&
    !query.search &&
    !query.cursor &&
    !finalCheck &&
    saved
  ) {
    return { ...saved.value, updating: true }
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
            if (query.search) result = rankSearchResults(result, query)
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
    // collectReleasePage already read the integrated browser first and then the
    // chosen motor: running the integrated browser again here only doubled the wait.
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
          signal: AbortSignal.timeout(80000),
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
