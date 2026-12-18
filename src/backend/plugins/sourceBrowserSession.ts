import { BrowserWindow, session } from 'electron'
import { builtinGameSources } from 'common/builtinGameSources'
import { isSourceUrl, sourceSettings } from './sourceSettings'

export class SourceVerificationRequiredError extends Error {
  public readonly verificationRequired = true
  public readonly sourceId: string

  constructor(sourceId: string, sourceName?: string) {
    super(
      sourceName
        ? `${sourceName} exige verificação de acesso no navegador.`
        : 'Esta fonte exige verificação de acesso no navegador.'
    )
    this.name = 'SourceVerificationRequiredError'
    this.sourceId = sourceId
  }
}

export function isSourceVerificationError(error: unknown): boolean {
  if (!error) return false
  if (
    typeof error === 'object' &&
    'verificationRequired' in error &&
    Boolean((error as { verificationRequired?: unknown }).verificationRequired)
  ) {
    return true
  }
  const msg = error instanceof Error ? error.message : String(error)
  return /exige verifica[cç][aã]o|Just a moment|cf-chl-|Checking your browser/i.test(
    msg
  )
}

export function sourceSessionPartition(sourceId: string): string {
  if (sourceId === 'com.ghost.steamrip-source') return 'persist:ghost-steamrip'
  if (sourceId === 'com.ghost.ankergames-source')
    return 'persist:ghost-ankergames'
  if (sourceId === 'com.ghost.online-fix-source')
    return 'persist:ghost-online-fix'
  return `persist:ghost-${sourceId}`
}

/**
 * Remove tokens de identidade do app/Electron ("GhostGamesLauncher/...", "ghost/...", "Electron/...")
 * que acionam o bloqueio WAF ("Sorry, you have been blocked") do Cloudflare em sites como dlpsgame.com,
 * mantendo a versão real do Chromium embutido para consistência com os headers Sec-CH-UA.
 */
export function cleanBrowserUserAgent(
  current: string,
  chrome = process.versions.chrome
): string {
  const platform =
    /\(([^)]*)\)/.exec(current)?.[1] || 'Windows NT 10.0; Win64; x64'
  if (chrome) {
    return `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`
  }
  return current
    .replace(
      /\s*(?:HeroicGamesLauncher|GhostGamesLauncher|ghost|Electron)\/[^\s]+/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim()
}

const DLPSGAME_SOURCE_ID = 'com.ghost.dlpsgame-source'

export function applyCleanSourceUserAgent(
  sourceSession: Electron.Session,
  sourceId: string
): void {
  // Escopado exclusivamente ao DLPSGame, cujo WAF Cloudflare bloqueia tokens Electron/Ghost.
  if (sourceId !== DLPSGAME_SOURCE_ID) return
  if (
    typeof sourceSession?.getUserAgent === 'function' &&
    typeof sourceSession?.setUserAgent === 'function'
  ) {
    const cleanUa = cleanBrowserUserAgent(sourceSession.getUserAgent())
    if (cleanUa && cleanUa !== sourceSession.getUserAgent()) {
      sourceSession.setUserAgent(cleanUa, 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7')
    }
  }
}

export function isCloudflareChallengeHtml(html: string): boolean {
  if (!html) return false
  const sample = html.slice(0, 60000)
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(sample)
  const title = titleMatch ? titleMatch[1] : ''
  if (
    /Just a moment|Um momento|Attention Required|Verify you are human|Verifique se voc|Checking your browser/i.test(
      title
    )
  ) {
    return true
  }
  const hasChallengeMarkers =
    /cf-chl-|_cf_chl_opt|challenges\.cloudflare\.com\/turnstile|Checking your browser|\/jsc-token/i.test(
      sample
    )
  if (!hasChallengeMarkers) return false
  const hasSiteContent =
    /<article\b/i.test(html) ||
    /<main\b[\s\S]*?<a\b/i.test(html) ||
    /class=["'][^"']*(?:post-title|entry-title|game-card|games-list|site-main)[^"']*["']/i.test(
      html
    )
  return !hasSiteContent
}

function isAllowedSourceNavigation(sourceId: string, rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (['about:', 'blob:', 'data:'].includes(parsed.protocol)) return true
    if (parsed.protocol !== 'https:') return false
    return (
      isSourceUrl(sourceId, parsed.href, true) ||
      parsed.hostname === 'challenges.cloudflare.com' ||
      parsed.hostname.endsWith('.cloudflare.com')
    )
  } catch {
    return false
  }
}

async function syncSourceCookiesToDefaultSession(
  sourceSession: Electron.Session,
  originUrl: string
): Promise<void> {
  try {
    const defaultSession = session?.defaultSession
    if (
      !defaultSession ||
      defaultSession === sourceSession ||
      !sourceSession.cookies?.get ||
      !defaultSession.cookies?.set
    ) {
      return
    }
    const parsed = new URL(originUrl)
    const cookies = await sourceSession.cookies.get({ url: parsed.origin })
    for (const cookie of cookies) {
      if (!cookie.name || !cookie.value) continue
      const scheme = cookie.secure ? 'https' : 'http'
      const host = (cookie.domain || parsed.hostname).replace(/^\./, '')
      const path = cookie.path || '/'
      await defaultSession.cookies
        .set({
          url: `${scheme}://${host}${path}`,
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          path,
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          expirationDate: cookie.expirationDate,
          sameSite: cookie.sameSite
        })
        .catch(() => {})
    }
  } catch {
    // Best-effort sync for cover images
  }
}

function loadWindowDocument(
  win: BrowserWindow,
  url: string,
  timeoutMs: number
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!win.isDestroyed()) {
        win.webContents.removeListener('did-finish-load', onLoad)
        win.webContents.removeListener('did-fail-load', onFail)
      }
      if (err) reject(err)
      else resolve()
    }
    const onLoad = () => finish()
    const onFail = (
      _event: Electron.Event,
      errorCode: number,
      errorDescription: string,
      _validatedUrl: string,
      isMainFrame: boolean
    ) => {
      if (!isMainFrame || errorCode === -3) return
      finish(new Error(`Falha ao carregar fonte (${errorDescription}).`))
    }
    const timer = setTimeout(() => {
      finish(new Error('Tempo esgotado ao carregar a fonte.'))
    }, timeoutMs)

    win.webContents.once('did-finish-load', onLoad)
    win.webContents.on('did-fail-load', onFail)
    win.loadURL(url).catch((err) => {
      const message = err instanceof Error ? err.message : String(err)
      if (/ERR_ABORTED|-3/i.test(message)) {
        finish()
      } else {
        finish(err instanceof Error ? err : new Error(message))
      }
    })
  })
}

const verificationInFlight = new Map<string, Promise<boolean>>()
const hiddenReadQueue = new Map<string, Promise<unknown>>()
const verificationRequiredUntil = new Map<string, number>()
const VERIFICATION_COOLDOWN_MS = 60_000

export function clearSourceVerificationCooldown(sourceId?: string): void {
  if (sourceId) verificationRequiredUntil.delete(sourceId)
  else verificationRequiredUntil.clear()
}

export async function readSourcePageInSession(
  sourceId: string,
  url: string,
  signal?: AbortSignal
): Promise<{ html?: string; verificationRequired?: boolean }> {
  if (!builtinGameSources.some((s) => s.id === sourceId)) return {}
  if (!isSourceUrl(sourceId, url, true)) return {}
  if (
    typeof session?.fromPartition !== 'function' ||
    typeof BrowserWindow !== 'function'
  ) {
    return {}
  }

  signal?.throwIfAborted()
  if (verificationInFlight.has(sourceId)) {
    return { verificationRequired: true }
  }
  const sourceSession = session.fromPartition(sourceSessionPartition(sourceId))
  applyCleanSourceUserAgent(sourceSession, sourceId)

  // 1. Caminho rápido: reutiliza os cookies (ex.: cf_clearance) já salvos na sessão via session.fetch
  if (typeof sourceSession.fetch === 'function') {
    try {
      const fetchSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(6000)])
        : AbortSignal.timeout(6000)
      const response = await sourceSession.fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: fetchSignal
      })
      if (response.ok) {
        const html = await response.text()
        if (
          html &&
          html.length <= 8 * 1024 * 1024 &&
          !isCloudflareChallengeHtml(html)
        ) {
          verificationRequiredUntil.delete(sourceId)
          await syncSourceCookiesToDefaultSession(sourceSession, url)
          return { html }
        }
      }
    } catch {
      // Segue para leitura via janela oculta na mesma sessão
    }
  }

  // Se acabamos de confirmar que a fonte exige verificação interativa, evita abrir
  // várias janelas ocultas seguidas e estourar o timeout da busca.
  const cooldownUntil = verificationRequiredUntil.get(sourceId) || 0
  if (Date.now() < cooldownUntil) {
    return { verificationRequired: true }
  }

  signal?.throwIfAborted()

  // 2. Janela oculta na sessão isolada (executa JS da página sem burlar CAPTCHA interativo)
  const runHidden = async (): Promise<{
    html?: string
    verificationRequired?: boolean
  }> => {
    if (signal?.aborted) return {}
    const win = new BrowserWindow({
      width: 1180,
      height: 820,
      show: false,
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
    win.webContents.setAudioMuted(true)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-attach-webview', (event) => event.preventDefault())
    win.webContents.on('will-navigate', (event, target) => {
      if (!isAllowedSourceNavigation(sourceId, target)) {
        event.preventDefault()
      }
    })

    const onAbort = () => {
      if (!win.isDestroyed()) win.destroy()
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    try {
      await loadWindowDocument(win, url, 7_000).catch(() => {})
      // Aguarda brevemente caso a página finalize carregamento de conteúdo/JS
      for (let attempt = 0; attempt < 6; attempt++) {
        if (win.isDestroyed() || signal?.aborted) break
        const html = (await win.webContents
          .executeJavaScript('document.documentElement?.outerHTML || ""')
          .catch(() => '')) as string
        if (html && !isCloudflareChallengeHtml(html)) {
          const hasContent =
            /<article\b/i.test(html) ||
            /<main\b[\s\S]*?<a\b/i.test(html) ||
            /<a\b[^>]*href=/i.test(html)
          if (hasContent || attempt >= 2) {
            if (html.length <= 8 * 1024 * 1024) {
              verificationRequiredUntil.delete(sourceId)
              await sourceSession.cookies?.flushStore?.().catch(() => {})
              await syncSourceCookiesToDefaultSession(sourceSession, url)
              return { html }
            }
            break
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 350))
      }

      if (!win.isDestroyed()) {
        const finalHtml = (await win.webContents
          .executeJavaScript('document.documentElement?.outerHTML || ""')
          .catch(() => '')) as string
        if (isCloudflareChallengeHtml(finalHtml)) {
          verificationRequiredUntil.set(
            sourceId,
            Date.now() + VERIFICATION_COOLDOWN_MS
          )
          return { verificationRequired: true }
        }
        if (finalHtml && finalHtml.length <= 8 * 1024 * 1024) {
          verificationRequiredUntil.delete(sourceId)
          await sourceSession.cookies?.flushStore?.().catch(() => {})
          await syncSourceCookiesToDefaultSession(sourceSession, url)
          return { html: finalHtml }
        }
      }
      verificationRequiredUntil.set(
        sourceId,
        Date.now() + VERIFICATION_COOLDOWN_MS
      )
      return { verificationRequired: true }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      if (!win.isDestroyed()) win.destroy()
    }
  }

  const prev = hiddenReadQueue.get(sourceId) || Promise.resolve()
  const next = prev.catch(() => undefined).then(runHidden)
  hiddenReadQueue.set(sourceId, next)
  try {
    return await next
  } finally {
    if (hiddenReadQueue.get(sourceId) === next) {
      hiddenReadQueue.delete(sourceId)
    }
  }
}

/**
 * Abre uma janela visível da fonte na sessão isolada para que o próprio usuário
 * conclua a verificação de acesso (ex.: Cloudflare) e salve os cookies na sessão.
 */
export function verifySourceAccess(
  sourceId: string,
  targetUrl?: string
): Promise<boolean> {
  const source = builtinGameSources.find((item) => item.id === sourceId)
  if (!source) return Promise.resolve(false)
  if (
    typeof session?.fromPartition !== 'function' ||
    typeof BrowserWindow !== 'function'
  ) {
    return Promise.resolve(false)
  }

  const existing = verificationInFlight.get(sourceId)
  if (existing) return existing

  const task = (async () => {
    const startUrl =
      targetUrl && isSourceUrl(sourceId, targetUrl, true)
        ? targetUrl
        : sourceSettings(sourceId).preferred
    const sourceSession = session.fromPartition(sourceSessionPartition(sourceId))
    applyCleanSourceUserAgent(sourceSession, sourceId)
    const verifyWindow = new BrowserWindow({
      width: 1050,
      height: 760,
      show: true,
      backgroundColor: '#0d0b22',
      title: `Ghost · Verificação de acesso — ${source.name}`,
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
      if (!isAllowedSourceNavigation(sourceId, target)) {
        event.preventDefault()
      }
    })
    verifyWindow.focus()

    try {
      await loadWindowDocument(verifyWindow, startUrl, 60_000).catch(() => {})
      const deadline = Date.now() + 3 * 60_000
      while (!verifyWindow.isDestroyed() && Date.now() < deadline) {
        const html = (await verifyWindow.webContents
          .executeJavaScript('document.documentElement?.outerHTML || ""')
          .catch(() => '')) as string
        if (html && !isCloudflareChallengeHtml(html)) {
          const hasRealContent =
            /<article\b/i.test(html) ||
            /<main\b[\s\S]*?<a\b/i.test(html) ||
            (html.match(/<a\b[^>]*href=["']https?:\/\//gi)?.length || 0) >= 8
          if (hasRealContent) {
            verificationRequiredUntil.delete(sourceId)
            await sourceSession.cookies?.flushStore?.().catch(() => {})
            await syncSourceCookiesToDefaultSession(sourceSession, startUrl)
            if (!verifyWindow.isDestroyed()) verifyWindow.destroy()
            return true
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      if (!verifyWindow.isDestroyed()) verifyWindow.destroy()
      return false
    } catch {
      if (!verifyWindow.isDestroyed()) verifyWindow.destroy()
      return false
    } finally {
      verificationInFlight.delete(sourceId)
    }
  })()

  verificationInFlight.set(sourceId, task)
  return task
}
