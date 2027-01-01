import {
  isSourceUrl,
  sourceDomains,
  canonicalSourceUrl
} from './sourceSettings'
import { BrowserWindow, session, type DownloadItem } from 'electron'
import { mkdir, readFile, rm, writeFile } from 'fs/promises'
import { dirname } from 'path'
import { setTimeout as delay } from 'timers/promises'
import { torrentInfoHash } from './torrentMetadata'
import { loadAnkerPage, evaluateAnkerPage } from './ankerNavigation'
import { TRUSTED_GAME_MIRROR_DOMAINS, NetworkGuard } from './networkGuard'
import type { DirectDownloadWait, PluginManifest } from 'common/types/plugins'
import { romSource, romPageUrl, romManifest } from './romSources'
import { applyCleanSourceUserAgent } from './sourceBrowserSession'
import { pcSource, pcGameUrl, pcManifest } from './pcSources'
import {
  directDownloadRecovery,
  type DirectDownloadDiagnostic
} from './directDownloadRecovery'
import { rangedDownload } from './rangedDownload'
import { UNVERIFIED_PACKAGE_SUFFIX } from './externalFiles'
import { classifyIncomingDownload, finalizeArchive } from './packageSniff'
import { DIRECT_HOSTERS, directNonDownloadUrl } from './directHosters'
import { BrowserDownloadAutomation } from './browserDownloadAutomation'
import { DirectDownloadLearning } from './directDownloadLearning'
import { directDownloadLearningPreloadPath } from 'backend/constants/paths'
import {
  captureAnkerLogin,
  dropTemporaryAnkerSession,
  forgetAnkerLogin,
  rememberAnkerLoginScript,
  restoreAnkerLogin,
  savedAnkerLogin
} from 'backend/security/ankerLogin'

export const ANKER_SOURCE_ID = 'com.ghost.ankergames-source'
export const ANKER_TORRENT_ID = 'anker-official-torrent'
export const ANKER_DIRECT_ID = 'anker-browser-direct'
export const STEAMRIP_SOURCE_ID = 'com.ghost.steamrip-source'
export const STEAMRIP_DIRECT_ID = 'steamrip-browser-direct'
export function steamripGameUrl(value: string): string {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    !isSourceUrl(STEAMRIP_SOURCE_ID, value) ||
    url.username ||
    url.password ||
    url.pathname === '/'
  )
    throw new Error('Página de jogo SteamRIP inválida.')
  url.search = ''
  url.hash = ''
  return canonicalSourceUrl(STEAMRIP_SOURCE_ID, url.href)
}
const baseDirectManifest = {
  permissions: ['network', 'game-sources'],
  allowedDomains: [
    'ankergames.net',
    'steamrip.com',
    'challenges.cloudflare.com',
    ...TRUSTED_GAME_MIRROR_DOMAINS,
    ...Object.values(DIRECT_HOSTERS).flat()
  ]
} as PluginManifest
export function directDownloadManifest(steamrip: boolean): PluginManifest {
  return {
    ...baseDirectManifest,
    // Observed in the user's Download Now navigation on 2026-09-19.
    // Scope the exact relay host to Anker; do not trust all of dlproxy.uk.
    allowedDomains: [
      ...baseDirectManifest.allowedDomains!,
      ...sourceDomains(steamrip ? STEAMRIP_SOURCE_ID : ANKER_SOURCE_ID),
      // Observed in the user's BALL x PIT (FileDitch) and iRacing Arcade
      // (MegaDB) downloads. Scope these hosts to the SteamRIP session.
      ...(steamrip ? ['blehpooffileditch.org', 'fs4.megadb.xyz'] : [])
    ]
  }
}
/** ROMs e fontes Windows genéricas compartilham a mesma janela isolada por fonte. */
function siteSource(id: string) {
  return romSource(id) || pcSource(id)
}
function siteManifest(id: string): PluginManifest {
  return romSource(id) ? romManifest(id) : pcManifest(id)
}
export function ankerGameUrl(value: string): string {
  const url = new URL(value)
  if (
    !isSourceUrl(ANKER_SOURCE_ID, value) ||
    !/^\/game\/[^/]+\/?$/.test(url.pathname) ||
    url.username ||
    url.password
  )
    throw new Error('Página de jogo AnkerGames inválida.')
  url.hash = ''
  url.search = ''
  return canonicalSourceUrl(ANKER_SOURCE_ID, url.href)
}

export class AnkerAccount {
  private static busy = false
  private static connected = false
  private static rejected = false
  private static families = new WeakMap<BrowserWindow, Set<BrowserWindow>>()
  private static getSession(
    direct = false,
    steamrip = false,
    onBlocked?: (host: string, resourceType?: string) => void,
    romProvider?: string
  ) {
    const directManifest = romProvider
      ? siteManifest(romProvider)
      : directDownloadManifest(steamrip)
    const isolated = session.fromPartition(
      romProvider
        ? `persist:ghost-${romProvider}`
        : steamrip
          ? 'persist:ghost-steamrip'
          : 'persist:ghost-ankergames'
    )
    if (romProvider) applyCleanSourceUserAgent(isolated, romProvider)
    isolated.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false)
    )
    isolated.setPermissionCheckHandler(() => false)
    isolated.webRequest.onBeforeRequest((details, callback) => {
      try {
        const url = new URL(details.url)
        const currentSourceId = steamrip
          ? STEAMRIP_SOURCE_ID
          : romProvider || ANKER_SOURCE_ID
        const allowed =
          (!direct || !directNonDownloadUrl(details.url)) &&
          ((url.protocol === 'blob:' &&
            isSourceUrl(currentSourceId, url.origin)) ||
            (url.protocol === 'https:' &&
              (isSourceUrl(currentSourceId, url.href, true) ||
                url.hostname === 'challenges.cloudflare.com' ||
                url.hostname.endsWith('.cloudflare.com') ||
                (direct &&
                  NetworkGuard.validateUrl(url.href, directManifest).allowed))))
        if (!allowed)
          onBlocked?.(url.hostname || url.protocol, details.resourceType)
        callback({ cancel: !allowed })
      } catch {
        callback({ cancel: true })
      }
    })
    return isolated
  }
  private static window(
    show: boolean,
    direct = false,
    steamrip = false,
    onBlocked?: (host: string, resourceType?: string) => void,
    romProvider?: string,
    onNavigation?: (
      event: string,
      url: string,
      meta?: { webContentsId: number; status?: number; errorCode?: number }
    ) => void
  ) {
    const directManifest = romProvider
      ? siteManifest(romProvider)
      : directDownloadManifest(steamrip)
    const window = new BrowserWindow({
      width: 1000,
      height: 760,
      show,
      title: romProvider
        ? `Ghost — Download ${siteSource(romProvider)!.name}`
        : steamrip
          ? 'Ghost — Download SteamRIP'
          : 'Ghost — Conta AnkerGames',
      autoHideMenuBar: true,
      webPreferences: {
        session: this.getSession(direct, steamrip, onBlocked, romProvider),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        backgroundThrottling: false,
        ...(direct ? { preload: directDownloadLearningPreloadPath } : {})
      }
    })
    const family = new Set<BrowserWindow>([window])
    this.families.set(window, family)
    const currentSourceId = steamrip
      ? STEAMRIP_SOURCE_ID
      : romProvider || ANKER_SOURCE_ID
    const guard = (event: Electron.Event, target: string) => {
      try {
        if (
          (direct && directNonDownloadUrl(target)) ||
          (!isSourceUrl(currentSourceId, target) &&
            !(
              direct &&
              new URL(target).protocol === 'https:' &&
              NetworkGuard.validateUrl(target, directManifest).allowed
            ))
        ) {
          onBlocked?.(new URL(target).hostname, 'navigation')
          event.preventDefault()
        }
      } catch {
        event.preventDefault()
      }
    }
    const configure = (member: BrowserWindow) => {
      member.webContents.setWindowOpenHandler(({ url }) => {
        if (
          direct &&
          NetworkGuard.validateUrl(url, directManifest).allowed &&
          new URL(url).protocol === 'https:' &&
          !directNonDownloadUrl(url)
        ) {
          // Let Chromium preserve the opener, POST body and referrer. Replacing
          // this with loadURL in the parent converts the request into a GET.
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              show: false,
              autoHideMenuBar: true,
              webPreferences: {
                session: window.webContents.session,
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                webviewTag: false,
                backgroundThrottling: false,
                preload: directDownloadLearningPreloadPath
              }
            }
          }
        }
        if (direct) {
          try {
            onBlocked?.(new URL(url).hostname || new URL(url).protocol, 'popup')
          } catch {
            /* Remains blocked. */
          }
        }
        return { action: 'deny' }
      })
      member.webContents.on('will-navigate', guard)
      member.webContents.on('will-redirect', guard)
      member.webContents.on('did-navigate', (_event, url, status) => {
        onNavigation?.(`navigation-status-${status}`, url, {
          webContentsId: member.webContents.id,
          status
        })
      })
      member.webContents.on(
        'did-fail-load',
        (_event, code, _description, url, mainFrame) => {
          // ERR_ABORTED is normal when a navigation becomes a native download.
          if (code !== -3)
            onNavigation?.(
              `navigation-failed-${mainFrame ? 'main' : 'frame'}-${code}`,
              url,
              mainFrame
                ? { webContentsId: member.webContents.id, errorCode: code }
                : undefined
            )
        }
      )
      member.webContents.on('did-create-window', (child) => {
        family.add(child)
        configure(child)
      })
    }
    configure(window)
    return window
  }
  private static async load(window: BrowserWindow, url: string) {
    await loadAnkerPage(window, url)
  }
  private static async evaluate(
    window: BrowserWindow,
    script: string
  ): Promise<unknown> {
    return evaluateAnkerPage(window, script)
  }
  static status(): boolean {
    return this.connected || (!this.rejected && savedAnkerLogin().length > 0)
  }
  /** Reconecta com o login do cofre, ao abrir o Ghost ou restaurar o backup. */
  static async restore(): Promise<void> {
    this.rejected = false
    await restoreAnkerLogin(session.fromPartition('persist:ghost-ankergames'))
  }
  static async direct(
    page: string,
    directory: string,
    signal: AbortSignal,
    progress: (bytes: number, total: number, archive: string) => void,
    provider: string = 'anker',
    diagnostic: (value: DirectDownloadDiagnostic) => void = () => undefined,
    wait: (state: DirectDownloadWait | undefined) => void = () => undefined
  ): Promise<string> {
    // Registro de velocidade a cada 30 s (diagnóstico de oscilação/limites).
    {
      const report = progress
      let loggedAt = 0
      let loggedBytes = 0
      progress = (bytes, total, archive) => {
        report(bytes, total, archive)
        const now = Date.now()
        if (!loggedAt) {
          loggedAt = now
          loggedBytes = bytes
          return
        }
        if (now - loggedAt < 30000) return
        const speed = Math.max(
          0,
          Math.round(((bytes - loggedBytes) * 1000) / (now - loggedAt))
        )
        loggedAt = now
        loggedBytes = bytes
        try {
          diagnostic({
            event: `transfer-progress-${speed}Bps-${archive.includes('package-ranged') ? 'segmented' : 'native'}`,
            host: transferHost,
            bytes,
            total,
            canResume: false,
            attempts: 0,
            at: new Date().toISOString()
          })
        } catch {
          /* Diagnóstico nunca interrompe a transferência. */
        }
      }
    }
    const rom = romSource(provider)
    const pc = pcSource(provider)
    const site = rom || pc
    if (!site && !['anker', 'steamrip'].includes(provider))
      throw new Error('Fonte de download inválida.')
    const directManifest = site
      ? siteManifest(provider)
      : directDownloadManifest(provider === 'steamrip')
    const url = rom
      ? romPageUrl(provider, page)
      : pc
        ? pcGameUrl(provider, page)
        : provider === 'steamrip'
          ? steamripGameUrl(page)
          : ankerGameUrl(page)
    if (this.busy)
      throw new Error('Conclua a janela de download aberta antes de continuar.')
    await mkdir(directory, { recursive: true })
    let blockedHost = ''
    let transferHost = ''
    const reported = new Set<string>()
    let observing = true
    const reportNavigation = (event: string, host: string) => {
      if (!observing || !/^[a-z0-9.:-]{1,253}$/i.test(host)) return
      const key = `${event}:${host}`
      if (reported.has(key) || reported.size >= 40) return
      reported.add(key)
      try {
        diagnostic({
          event,
          host,
          bytes: 0,
          total: 0,
          canResume: false,
          attempts: 0,
          at: new Date().toISOString()
        })
      } catch {
        /* Diagnostics must not interrupt browser requests. */
      }
    }
    const automationRef: { current?: BrowserDownloadAutomation } = {}
    const window = this.window(
      false,
      true,
      provider === 'steamrip',
      (host, resourceType) => {
        // Keep waiting: rejected popups may be ads, not the chosen file host.
        if (
          (!resourceType ||
            ['mainFrame', 'navigation', 'popup'].includes(resourceType)) &&
          /^[a-z0-9.-]{1,253}$/i.test(host)
        )
          blockedHost = host
        reportNavigation(`request-blocked-${resourceType || 'unknown'}`, host)
      },
      site ? provider : undefined,
      (event, target, meta) => {
        try {
          reportNavigation(event, new URL(target).hostname)
        } catch {
          /* Invalid URL. */
        }
        if (meta && typeof meta.status === 'number') {
          automationRef.current?.recordNavigationStatus(
            meta.webContentsId,
            target,
            meta.status
          )
        } else if (meta?.errorCode) {
          automationRef.current?.recordNavigationFailure(
            meta.webContentsId,
            target,
            meta.errorCode
          )
        }
      }
    )
    this.busy = true
    const isolated = window.webContents.session
    const family = this.families.get(window)!
    let item: DownloadItem | undefined
    let archive: string | undefined
    let completed = false
    let accelerating = false
    let acceleration: Promise<void> | undefined
    const accelerationController = new AbortController()
    let recovery: ReturnType<typeof directDownloadRecovery> | undefined
    let rejectOperation: (error: Error) => void = () => undefined
    const abort = () =>
      rejectOperation(
        new Error(
          'Download direto interrompido. Use Retomar para abrir o site novamente.'
        )
      )
    const waitingError = () =>
      new Error(
        blockedHost
          ? `O arquivo não foi recebido. Uma navegação para ${blockedHost} foi bloqueada; ela pode ser uma hospedagem ou publicidade. Informe qual botão de download você escolheu.`
          : 'A janela foi fechada antes de o Ghost receber um arquivo. Escolha a hospedagem e confirme o download do pacote antes de fechar a janela.'
      )
    let rejectedDownload = ''
    const closed = () => {
      if (!item)
        rejectOperation(
          rejectedDownload ? new Error(rejectedDownload) : waitingError()
        )
    }
    const learning = new DirectDownloadLearning(
      site?.id ||
        (provider === 'steamrip' ? STEAMRIP_SOURCE_ID : ANKER_SOURCE_ID),
      (link) =>
        NetworkGuard.validateUrl(link, directManifest).allowed &&
        !directNonDownloadUrl(link),
      directManifest.allowedDomains || []
    )
    learning.watch(window)
    const automation = new BrowserDownloadAutomation({
      window,
      family,
      sourceId:
        site?.id ||
        (provider === 'steamrip' ? STEAMRIP_SOURCE_ID : ANKER_SOURCE_ID),
      sourceName:
        site?.name || (provider === 'steamrip' ? 'SteamRIP' : 'AnkerGames'),
      manifest: directManifest,
      done: () => Boolean(item) || !observing,
      learning,
      gamePage: url,
      fail: (error) => rejectOperation(error),
      wait: (state) => {
        wait(state)
        if (state) {
          try {
            const current = [...family]
              .reverse()
              .find(
                (member) =>
                  !member.isDestroyed() &&
                  member.webContents.getURL().startsWith('https://')
              )
            if (current)
              reportNavigation(
                `automation-${state.phase}`,
                new URL(current.webContents.getURL()).hostname
              )
          } catch {
            /* Diagnostics must not interrupt capture or expose signed URLs. */
          }
        }
      }
    })
    automationRef.current = automation
    let onDownload: (
      event: Electron.Event,
      download: DownloadItem,
      contents: Electron.WebContents
    ) => void = () => undefined
    try {
      return await new Promise<string>((resolve, reject) => {
        rejectOperation = reject
        onDownload = (_event, download, contents) => {
          if (
            !contents ||
            ![...family].some(
              (member) =>
                !member.isDestroyed() && contents.id === member.webContents.id
            )
          )
            return
          const link = download.getURLChain?.().at(-1) || download.getURL()
          if (item) {
            download.cancel()
            return
          }
          // Nome sem extensão (comum em hospedagens) é aceito pelo tipo do
          // arquivo e conferido pela assinatura ao terminar (packageSniff).
          const incoming = classifyIncomingDownload(
            download.getFilename(),
            download.getMimeType?.() || '',
            download.getTotalBytes(),
            Boolean(rom)
          )
          let host = ''
          try {
            host = new URL(link).hostname
          } catch {
            /* inválido */
          }
          const reason =
            'reason' in incoming
              ? incoming.reason
              : !link.startsWith('https://')
                ? 'not-https'
                : !NetworkGuard.validateUrl(link, directManifest).allowed
                  ? 'host-not-allowed'
                  : directNonDownloadUrl(link)
                    ? 'non-download-link'
                    : ''
          if (reason) {
            download.cancel()
            // Um arquivo errado (propaganda, instalador, página) não encerra a
            // operação: a janela continua aguardando o pacote certo.
            rejectedDownload = rom
              ? 'Escolha uma ROM NSP/XCI/NSZ/XCZ ou um pacote ZIP/RAR/7Z/TAR. Torrents não são aceitos nesta opção.'
              : `O arquivo recebido de ${host || 'uma hospedagem'} não é um pacote ZIP, RAR, 7Z ou TAR (${reason}); esta opção não recebe torrents nem instaladores.`
            reportNavigation(`download-rejected-${reason}`, host || 'unknown')
            return
          }
          const extension = (incoming as { extension: string }).extension
          item = download
          try {
            transferHost = new URL(link).hostname
          } catch {
            /* sem host */
          }
          automation.stop()
          archive = `${directory}/package.${extension}`
          download.setSavePath(archive)
          const report = () =>
            progress(
              download.getReceivedBytes(),
              download.getTotalBytes(),
              archive!
            )
          report()
          recovery = directDownloadRecovery(download, reject, diagnostic)
          download.on('updated', (_event, state) => {
            if (accelerating) return
            report()
            recovery?.updated(state)
          })
          download.once('done', (_event, state) => {
            if (accelerating) return
            recovery?.done(state)
            if (state === 'completed') {
              completed = true
              report()
              void learning
                .complete(archive!, download.getTotalBytes())
                .then(() => finalizeArchive(archive!))
                .then((path) => {
                  archive = path
                  resolve(path)
                }, reject)
            } else
              reject(
                new Error(
                  'A transferência terminou sem concluir e não permite recuperação nesta conexão. Use Retomar para confirmar outro link no site; o download será reiniciado. O navegador não informou a causa.'
                )
              )
          })
          // Keep Chromium's authenticated transfer paused as a safe fallback.
          // Only eligible large files with a strong validator use our range path.
          // Pacotes grandes: até 8 conexões. Hospedagens sem ETag forte também
          // são segmentadas (Content-Range exato + validadores constantes + CRC
          // conferido antes da instalação). O download nativo continua até a
          // hospedagem confirmar o suporte a partes: pausar antes poderia
          // derrubar uma conexão que não permite retomada (ex.: Filez).
          if (download.getTotalBytes() >= 32 * 1024 * 1024) {
            const nativeArchive = archive
            const segmentedArchive = `${directory}/package-ranged.${extension}`
            const transferSignal = AbortSignal.any([
              signal,
              accelerationController.signal
            ])
            const strongValidator = /^"[^\r\n]+"$/.test(download.getETag())
            acceleration = (async () => {
              try {
                const transferred = await rangedDownload({
                  destination: segmentedArchive,
                  total: download.getTotalBytes(),
                  etag: download.getETag(),
                  allowWeakValidator: true,
                  connections: 8,
                  onAccepted: () => {
                    if (completed || download.getState() !== 'progressing')
                      return false
                    accelerating = true
                    download.pause()
                    return true
                  },
                  signal: transferSignal,
                  fetch: async (headers, requestSignal) => {
                    if (!NetworkGuard.validateUrl(link, directManifest).allowed)
                      throw new Error('Servidor de download não permitido.')
                    return isolated.fetch(link, {
                      headers,
                      signal: requestSignal,
                      credentials: 'include',
                      redirect: 'error',
                      referrer: contents.getURL(),
                      referrerPolicy: 'strict-origin-when-cross-origin'
                    })
                  },
                  progress: (bytes) => {
                    archive = segmentedArchive
                    progress(bytes, download.getTotalBytes(), segmentedArchive)
                  },
                  event: (event) =>
                    diagnostic({
                      event,
                      host: new URL(link).hostname,
                      bytes: 0,
                      total: download.getTotalBytes(),
                      canResume: download.canResume(),
                      attempts: 0,
                      at: new Date().toISOString()
                    })
                })
                transferSignal.throwIfAborted()
                if (transferred) {
                  completed = true
                  archive = segmentedArchive
                  if (!strongValidator)
                    await writeFile(
                      `${segmentedArchive}${UNVERIFIED_PACKAGE_SUFFIX}`,
                      'crc-check-required'
                    ).catch(() => undefined)
                  await learning.complete(
                    segmentedArchive,
                    download.getTotalBytes()
                  )
                  recovery?.stop()
                  // The package is complete. A disposed browser item must not
                  // send us into the fallback and start another transfer.
                  try {
                    download.cancel()
                  } catch {
                    /* Already closed. */
                  }
                  try {
                    archive = await finalizeArchive(segmentedArchive)
                    resolve(archive)
                  } catch (error) {
                    reject(error instanceof Error ? error : new Error(String(error)))
                  }
                  return
                }
              } catch {
                if (transferSignal.aborted) return
                diagnostic({
                  event: 'ranged-fallback',
                  host: new URL(link).hostname,
                  bytes: download.getReceivedBytes(),
                  total: download.getTotalBytes(),
                  canResume: download.canResume(),
                  attempts: 0,
                  at: new Date().toISOString()
                })
              }
              if (!accelerating) return // A hospedagem recusou partes: o nativo nunca parou.
              archive = nativeArchive
              accelerating = false
              report()
              download.resume()
            })().catch(reject)
          }
          for (const member of family) if (!member.isDestroyed()) member.hide()
        }
        isolated.on('will-download', onDownload)
        signal.addEventListener('abort', abort, { once: true })
        window.on('closed', closed)
        if (signal.aborted) {
          abort()
          return
        }
        automation.start()
        void loadAnkerPage(
          window,
          url,
          new URL(url).origin,
          site?.name || (provider === 'steamrip' ? 'SteamRIP' : 'AnkerGames')
        ).catch(() => automation.navigationFailed())
      })
    } finally {
      observing = false
      accelerationController.abort()
      await acceleration?.catch(() => undefined)
      recovery?.stop()
      automation.stop()
      learning.dispose(!signal.aborted && !item)
      isolated.removeListener('will-download', onDownload)
      signal.removeEventListener('abort', abort)
      window.removeListener('closed', closed)
      if (!completed) item?.cancel()
      for (const member of family) if (!member.isDestroyed()) member.destroy()
      this.families.delete(window)
      this.busy = false
      if (!completed && archive)
        await rm(archive, { force: true }).catch(() => undefined)
    }
  }
  static async disconnect(): Promise<void> {
    if (this.busy)
      throw new Error(
        'Feche ou conclua a operação AnkerGames antes de desconectar.'
      )
    forgetAnkerLogin()
    await this.getSession().clearStorageData()
    this.connected = false
  }
  static async connect(): Promise<void> {
    if (this.busy)
      throw new Error('Já existe uma operação de conexão com o AnkerGames.')
    const window = this.window(true)
    this.busy = true
    try {
      const isolated = window.webContents.session
      await dropTemporaryAnkerSession(isolated)
      await this.load(window, 'https://ankergames.net/login')
      const until = Date.now() + 180000
      while (!window.isDestroyed() && Date.now() < until) {
        const authenticated = (await this.evaluate(
          window,
          `Boolean(document.querySelector('form[action*="/logout"], a[href*="/logout"]'))`
        )) as boolean
        if (authenticated) {
          this.connected = true
          this.rejected = false
          await captureAnkerLogin(isolated).catch(async (error: unknown) => {
            const { logWarning, LogPrefix } = await import('backend/logger')
            logWarning(
              ['AnkerGames: login não foi guardado no cofre:', error],
              LogPrefix.Backend
            )
          })
          return
        }
        await this.evaluate(window, rememberAnkerLoginScript)
        await delay(700)
      }
      throw new Error(
        'Conexão não confirmada. Entre na conta pela janela oficial do AnkerGames.'
      )
    } finally {
      if (!window.isDestroyed()) window.destroy()
      this.busy = false
    }
  }

  static async torrent(
    page: string,
    destination: string,
    signal: AbortSignal
  ): Promise<Buffer> {
    const url = ankerGameUrl(page)
    if (this.busy)
      throw new Error('Conclua a conexão com o AnkerGames e tente novamente.')
    const window = this.window(false)
    this.busy = true
    let item: DownloadItem | undefined
    let failure: Error | undefined
    let complete = false
    let verified = false
    const abort = () => {
      item?.cancel()
      if (!window.isDestroyed()) window.destroy()
    }
    const onDownload = (
      _event: Electron.Event,
      download: DownloadItem,
      contents: Electron.WebContents
    ) => {
      if (
        !contents ||
        window.isDestroyed() ||
        contents.id !== window.webContents.id
      )
        return
      if (
        item ||
        !/\.torrent$/i.test(download.getFilename()) ||
        download.getTotalBytes() > 16 * 1024 * 1024
      ) {
        download.cancel()
        failure = new Error(
          'O botão oficial não retornou um arquivo .torrent válido.'
        )
        return
      }
      item = download
      download.setSavePath(destination)
      download.on('updated', () => {
        if (download.getReceivedBytes() > 16 * 1024 * 1024) {
          failure = new Error('Arquivo torrent excedeu o limite permitido.')
          download.cancel()
        }
      })
      download.once('done', (_e, state) => {
        if (state === 'completed') complete = true
        else failure = new Error('O download do torrent foi interrompido.')
      })
    }
    const isolated = window.webContents.session
    // Keep the automatic path, but expose pending site interaction instead of
    // leaving an invisible window until the operation times out.
    const reveal = setTimeout(() => {
      if (!complete && !window.isDestroyed()) window.show()
    }, 8000)
    isolated.on('will-download', onDownload)
    signal.addEventListener('abort', abort, { once: true })
    try {
      signal.throwIfAborted()
      await mkdir(dirname(destination), { recursive: true })
      await this.load(window, url)
      const deadline = Date.now() + 90000
      let openedAt = 0,
        clicked = false,
        fileClicked = false
      while (!complete && Date.now() < deadline) {
        signal.throwIfAborted()
        if (failure) throw failure
        if (window.isDestroyed())
          throw new Error('A janela do AnkerGames foi fechada.')
        if (!fileClicked && !item) {
          fileClicked = (await this.evaluate(
            window,
            `(() => {
            const link = [...document.querySelectorAll('a[href]')].find(el =>
              el.getClientRects().length && el.origin === location.origin &&
              el.pathname.startsWith('/torrent-file/'));
            if (!link) return false;
            link.click(); return true;
          })()`
          )) as boolean
        }
        if (!clicked) {
          const result = (await this.evaluate(
            window,
            `(() => {
            const visible = el => el.getClientRects().length > 0;
            const buttons = [...document.querySelectorAll('button, a')].filter(visible);
            const torrent = buttons.find(el => /Download\\s*\\.torrent\\s*File/i.test(el.textContent || ''));
            if (torrent) {
              const area = torrent.closest('[role="dialog"], dialog') || torrent.parentElement?.parentElement;
              if (/sign in required/i.test(area?.innerText || '') || torrent.disabled) return 'login';
              torrent.click(); return 'torrent';
            }
            if (${Date.now() - openedAt > 2000}) {
              const download = buttons.find(el => el.textContent?.trim() === 'Download');
              if (download) { download.click(); return 'opened'; }
            }
            if (/Just a moment|Verify you are human/i.test(document.title + document.body.innerText.slice(0, 600))) return 'challenge';
            if (location.pathname === '/login') return 'login';
            return 'wait';
          })()`
          )) as string
          if (result === 'login') {
            this.connected = false
            this.rejected = true
            throw new Error(
              'Conecte sua conta AnkerGames em Configurações → Integrações de downloads.'
            )
          }
          if (result === 'challenge' && !window.isVisible()) window.show()
          if (result === 'opened') openedAt = Date.now()
          if (result === 'torrent') clicked = true
        }
        await delay(400, undefined, { signal })
      }
      if (!complete)
        throw new Error(
          'O AnkerGames não entregou o torrent em 90 segundos. Use Retomar e conclua o download ou a verificação na janela do site que o Ghost abrirá.'
        )
      const file = await readFile(destination)
      torrentInfoHash(file)
      verified = true
      this.connected = true
      return file
    } finally {
      clearTimeout(reveal)
      isolated.removeListener('will-download', onDownload)
      signal.removeEventListener('abort', abort)
      if (!complete) item?.cancel()
      if (!window.isDestroyed()) window.destroy()
      this.busy = false
      if (!verified)
        await rm(destination, { force: true }).catch(() => undefined)
    }
  }
}
