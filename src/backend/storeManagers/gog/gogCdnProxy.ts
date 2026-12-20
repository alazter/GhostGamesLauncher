import { resolve4 } from 'dns/promises'
import http from 'http'
import https from 'https'
import net from 'net'
import tls from 'tls'

export interface GogCdnProxyLogger {
  info?: (message: string) => void
  warn?: (message: string) => void
}

export interface EdgeProbeResult {
  /** Velocidade medida em bytes/segundo (0 se falhou/timeout). */
  bytesPerSec: number
  /** Latência total do probe em ms (null se falhou). */
  elapsedMs: number | null
}

export interface GogCdnProxyOptions {
  logger?: GogCdnProxyLogger
  /** Timeout de conexão TCP para um IP de borda CDN (ms). */
  connectTimeoutMs?: number
  /** Timeout para primeiro byte após envio de requisição HTTP no túnel (ms). */
  ttfbTimeoutMs?: number
  /** Janela de detecção de gotejamento lento (ms). */
  dripWindowMs?: number
  /** Limiar mínimo de bytes na janela para considerar fluxo saudável. */
  minBytesPerDripWindow?: number
  /** Tempo de penalidade para um IP lento/travado (ms). */
  penaltyMs?: number
  /** Desabilita consultas DoH (útil em testes unitários offline). */
  disableDoh?: boolean
  /** Resolvedor customizado de IPs para testes determinísticos. */
  resolveIpsImpl?: (hostname: string) => Promise<string[]>
  /** Sonda customizada de throughput/latência de borda para testes determinísticos. */
  probeEdgeImpl?: (
    hostname: string,
    ip: string,
    port: number
  ) => Promise<EdgeProbeResult>
  /** Permite portas/IPs locais apenas em testes unitários automatizados. */
  allowLoopbackForTests?: boolean
}

export interface GogCdnProxySession {
  proxyUrl: string
  noProxy: string
  port: number
  close: () => Promise<void>
  getStats: () => {
    connections: number
    stallsInterrupted: number
    penalizedIps: string[]
    selectedEdges: Record<string, string[]>
  }
}

const DEFAULT_CONNECT_TIMEOUT_MS = 3500
const DEFAULT_TTFB_TIMEOUT_MS = 12000
const DEFAULT_DRIP_WINDOW_MS = 15000
const DEFAULT_MIN_BYTES_PER_DRIP_WINDOW = 256 * 1024 // ~17 KB/s
const DEFAULT_PENALTY_MS = 10 * 60 * 1000
const EDGE_CACHE_TTL_MS = 5 * 60 * 1000
const PROBE_TIMEOUT_MS = 2800
const SLOW_EDGE_THRESHOLD_BPS = 256 * 1024 // < 0.25 MiB/s
const HEALTHY_EDGE_THRESHOLD_BPS = 512 * 1024 // >= 0.50 MiB/s

/**
 * Objeto público pequeno das dependências GOG (sem autenticação) disponível nos
 * CDNs oficiais (G-Core e Fastly) usado para medir throughput real de cada borda
 * (1 MiB via Range) — essencial porque edges congestionados podem ter ping TLS
 * baixo (40ms) mas entregar apenas ~10 KB/s na transferência de dados.
 */
const GOG_PUBLIC_PROBE_PATH =
  '/content-system/v2/dependencies/store/0b/c5/0bc5827e4dcb85ebe46358ecb667fc77'
const GOG_THROUGHPUT_PROBE_HOSTS = new Set([
  'gog-cdn.gcdn.co',
  'gog-cdn-fastly.gog.com',
  'gog-cdn-lhr.gog.com'
])

/**
 * Hosts de API/autenticação da GOG que não transferem grandes chunks e devem
 * ir direto sem passar pelo túnel local.
 */
export const GOG_CDN_NO_PROXY_HOSTS = [
  'localhost',
  '127.0.0.1',
  'api.gog.com',
  'auth.gog.com',
  'embed.gog.com',
  'gameplay.gog.com',
  'presence.gog.com',
  'content-system.gog.com'
].join(',')

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

const ALLOWED_GOG_CDN_SUFFIXES = [
  '.gog.com',
  '.gog-statics.com',
  '.gcdn.co',
  '.akamaized.net',
  '.fastly.net',
  '.cloudfront.net'
]

export function isAllowedGogCdnHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase()
  if (!lower || isValidIpv4(lower)) return false
  if (lower === 'gog.com' || lower === 'gog-statics.com') return true
  return ALLOWED_GOG_CDN_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

function isValidIpv4(ip: string): boolean {
  if (!IPV4_RE.test(ip)) return false
  return ip.split('.').every((octet) => {
    const num = Number(octet)
    return num >= 0 && num <= 255
  })
}

export function isPublicIpv4(ip: string): boolean {
  if (!isValidIpv4(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a >= 224) return false
  return true
}

async function queryDohIpv4(url: string, hostname: string): Promise<string[]> {
  try {
    const response = await fetch(
      `${url}?name=${encodeURIComponent(hostname)}&type=A`,
      {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(1800)
      }
    )
    if (!response.ok) return []
    const payload = (await response.json()) as {
      Answer?: Array<{ type?: number; data?: string }>
    }
    if (!Array.isArray(payload.Answer)) return []
    return payload.Answer.filter(
      (ans) =>
        ans.type === 1 && typeof ans.data === 'string' && isPublicIpv4(ans.data)
    ).map((ans) => ans.data as string)
  } catch {
    return []
  }
}

/**
 * Descobre todos os IPs IPv4 de borda CDN combinando DNS do sistema +
 * Cloudflare DoH (1.1.1.1) + Google DoH (8.8.8.8) + Quad9 DoH, evitando
 * ficar preso em um único edge congestionado retornado por um único DNS.
 */
export async function discoverCdnEdgeIps(
  hostname: string,
  disableDoh = false
): Promise<string[]> {
  if (isValidIpv4(hostname)) return [hostname]

  const queries: Array<Promise<string[]>> = [
    resolve4(hostname).catch(() => [])
  ]
  if (!disableDoh) {
    queries.push(
      queryDohIpv4('https://1.1.1.1/dns-query', hostname),
      queryDohIpv4('https://8.8.8.8/resolve', hostname),
      queryDohIpv4('https://dns.quad9.net:5053/dns-query', hostname)
    )
  }

  const results = await Promise.all(queries)
  const unique = new Set<string>()
  for (const list of results) {
    for (const ip of list) {
      if (isPublicIpv4(ip)) unique.add(ip)
    }
  }
  return Array.from(unique)
}

function probeTlsEdgeOnly(
  hostname: string,
  ip: string,
  port: number,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<EdgeProbeResult> {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    let settled = false
    const finish = (elapsedMs: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        socket.destroy()
      } catch {
        // ignore
      }
      resolve({
        bytesPerSec:
          elapsedMs !== null
            ? Math.round((10 * 1024 * 1024) / Math.max(elapsedMs / 1000, 0.05))
            : 0,
        elapsedMs
      })
    }

    const socket = tls.connect(
      {
        host: ip,
        port,
        servername: hostname,
        rejectUnauthorized: true
      },
      () => {
        finish(Date.now() - startedAt)
      }
    )

    const timer = setTimeout(() => finish(null), timeoutMs)
    socket.on('error', () => finish(null))
  })
}

/**
 * Mede a velocidade real de transferência (1 MiB via Range) de um IP de borda
 * dos CDNs da GOG. Se o host não suportar o objeto público de probe, cai
 * automaticamente para probe TLS.
 */
export function probeCdnEdgeThroughput(
  hostname: string,
  ip: string,
  port: number,
  timeoutMs = PROBE_TIMEOUT_MS
): Promise<EdgeProbeResult> {
  if (port !== 443 || !GOG_THROUGHPUT_PROBE_HOSTS.has(hostname.toLowerCase())) {
    return probeTlsEdgeOnly(hostname, ip, port, timeoutMs)
  }

  return new Promise((resolve) => {
    const startedAt = Date.now()
    let bytes = 0
    let settled = false

    const finish = (result: EdgeProbeResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const req = https.get(
      {
        host: ip,
        port,
        servername: hostname,
        path: GOG_PUBLIC_PROBE_PATH,
        headers: {
          Host: hostname,
          Range: 'bytes=0-1048575',
          'User-Agent': 'GhostGamesLauncher-GOG-CDN/1.0'
        }
      },
      (res) => {
        const status = res.statusCode || 0
        if (status !== 200 && status !== 206) {
          res.resume()
          // Fallback caso a GOG mude o caminho público de dependências
          void probeTlsEdgeOnly(hostname, ip, port, timeoutMs).then(finish)
          return
        }
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length
        })
        res.on('end', () => {
          const elapsedMs = Math.max(1, Date.now() - startedAt)
          finish({
            bytesPerSec: Math.round((bytes * 1000) / elapsedMs),
            elapsedMs
          })
        })
      }
    )

    const timer = setTimeout(() => {
      req.destroy()
      const elapsedMs = Math.max(1, Date.now() - startedAt)
      finish({
        bytesPerSec: Math.round((bytes * 1000) / elapsedMs),
        elapsedMs: bytes > 0 ? elapsedMs : null
      })
    }, timeoutMs)

    req.on('error', () => {
      finish({ bytesPerSec: 0, elapsedMs: null })
    })
  })
}

interface HostEdgeRanking {
  ips: string[]
  throughputBps: Record<string, number>
  updatedAt: number
}

/**
 * Proxy HTTP CONNECT efêmero em `127.0.0.1` exclusivo para comandos de download/update/repair
 * do `gogdl`:
 * 1. Mantém 100% do TLS fim-a-fim da GOG (zero MITM);
 * 2. Descobre múltiplos IPs de borda via DNS local + DoH (1.1.1.1 / 8.8.8.8 / Quad9) e ranqueia
 *    pelo throughput real de transferência (1 MiB), eliminando imediatamente edges com ping baixo
 *    mas banda travada (como IPs que gotejam a ~10 KB/s);
 * 3. Watchdog conservador anti-travamento em túneis ativos para evitar congelamentos de minutos
 *    no buffer de memória compartilhada do `gogdl` sem causar falsos positivos nem retentativas indevidas.
 */
export async function startGogCdnProxy(
  options: GogCdnProxyOptions = {}
): Promise<GogCdnProxySession> {
  const connectTimeoutMs =
    options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS
  const ttfbTimeoutMs = options.ttfbTimeoutMs ?? DEFAULT_TTFB_TIMEOUT_MS
  const dripWindowMs = options.dripWindowMs ?? DEFAULT_DRIP_WINDOW_MS
  const minBytesPerDripWindow =
    options.minBytesPerDripWindow ?? DEFAULT_MIN_BYTES_PER_DRIP_WINDOW
  const penaltyMs = options.penaltyMs ?? DEFAULT_PENALTY_MS

  const resolveIps =
    options.resolveIpsImpl ||
    ((host: string) => discoverCdnEdgeIps(host, Boolean(options.disableDoh)))
  const probeEdge =
    options.probeEdgeImpl ||
    ((host: string, ip: string, port: number) =>
      probeCdnEdgeThroughput(host, ip, port))

  const rankings = new Map<string, HostEdgeRanking>()
  const inflightRankings = new Map<string, Promise<string[]>>()
  const penalizedUntil = new Map<string, number>()
  const ipRecentGoodBytes = new Map<string, { bytes: number; at: number }>()
  const ipStallCount = new Map<string, number>()
  const roundRobinCursor = new Map<string, number>()
  const activeSockets = new Set<net.Socket>()

  let totalConnections = 0
  let stallsInterrupted = 0
  let recentHealthyThroughputAt = 0
  let sessionWindowBytes = 0
  let sessionWindowStartedAt = Date.now()

  function recordIpBytes(ip: string, count: number): void {
    const now = Date.now()
    const prev = ipRecentGoodBytes.get(ip)
    if (!prev || now - prev.at > 30_000) {
      ipRecentGoodBytes.set(ip, { bytes: count, at: now })
    } else {
      prev.bytes += count
      prev.at = now
    }
  }

  function recordSessionBytes(ip: string, count: number): void {
    recordIpBytes(ip, count)
    const now = Date.now()
    sessionWindowBytes += count
    const elapsed = now - sessionWindowStartedAt
    if (elapsed >= 2000) {
      const bytesPerSec = (sessionWindowBytes * 1000) / elapsed
      if (bytesPerSec >= 512 * 1024) {
        recentHealthyThroughputAt = now
      }
      sessionWindowBytes = 0
      sessionWindowStartedAt = now
    }
  }

  function isIpPenalized(ip: string): boolean {
    const until = penalizedUntil.get(ip)
    if (!until) return false
    if (Date.now() >= until) {
      penalizedUntil.delete(ip)
      return false
    }
    return true
  }

  function penalizeIp(
    hostname: string,
    ip: string,
    reason: string,
    force = false
  ): void {
    const now = Date.now()
    const recent = ipRecentGoodBytes.get(ip)
    const isProvenHealthy =
      !force &&
      recent !== undefined &&
      now - recent.at < 30_000 &&
      recent.bytes >= 16 * 1024 * 1024
    const count = (ipStallCount.get(ip) ?? 0) + 1
    ipStallCount.set(ip, count)
    if (isProvenHealthy && count < 2) {
      options.logger?.warn?.(
        `[GOG-CDN] Túnel lento reiniciado em ${hostname} (${ip}): ${reason}`
      )
      return
    }
    penalizedUntil.set(ip, now + penaltyMs)
    options.logger?.warn?.(
      `[GOG-CDN] Penalizando edge lento/travado ${hostname} (${ip}) por ${Math.round(penaltyMs / 60000)} min: ${reason}`
    )
  }

  async function getRankedIps(hostname: string, port: number): Promise<string[]> {
    const cached = rankings.get(hostname)
    if (cached && Date.now() - cached.updatedAt < EDGE_CACHE_TTL_MS) {
      return cached.ips
    }

    const existing = inflightRankings.get(hostname)
    if (existing) return existing

    const task = (async () => {
      const discovered = await resolveIps(hostname)
      if (discovered.length <= 1) {
        const ips = discovered.length ? discovered : [hostname]
        rankings.set(hostname, { ips, throughputBps: {}, updatedAt: Date.now() })
        return ips
      }

      const probes = await Promise.all(
        discovered.map(async (ip) => ({
          ip,
          ...(await probeEdge(hostname, ip, port))
        }))
      )

      const sorted = [...probes].sort((a, b) => {
        if (b.bytesPerSec !== a.bytesPerSec) return b.bytesPerSec - a.bytesPerSec
        const la = a.elapsedMs ?? Number.MAX_SAFE_INTEGER
        const lb = b.elapsedMs ?? Number.MAX_SAFE_INTEGER
        return la - lb
      })

      const bestBps = sorted[0]?.bytesPerSec ?? 0
      const throughputBps: Record<string, number> = {}
      const fastList: string[] = []
      const slowList: string[] = []

      for (const entry of sorted) {
        throughputBps[entry.ip] = entry.bytesPerSec
        const isClearlyBroken =
          entry.bytesPerSec === 0 ||
          (bestBps >= HEALTHY_EDGE_THRESHOLD_BPS &&
            entry.bytesPerSec < SLOW_EDGE_THRESHOLD_BPS)
        if (isClearlyBroken && bestBps > 0) {
          slowList.push(entry.ip)
          penalizeIp(
            hostname,
            entry.ip,
            `probe real de banda muito lento (${(entry.bytesPerSec / 1048576).toFixed(2)} MiB/s vs melhor ${(bestBps / 1048576).toFixed(2)} MiB/s)`,
            true
          )
        } else {
          fastList.push(entry.ip)
        }
      }

      const ordered = sorted.map((s) => s.ip)
      rankings.set(hostname, {
        ips: ordered,
        throughputBps,
        updatedAt: Date.now()
      })

      const summary = sorted
        .map(
          (s) =>
            `${s.ip} (${(s.bytesPerSec / 1048576).toFixed(2)} MiB/s${s.elapsedMs !== null ? `, ${s.elapsedMs}ms` : ', timeout'})`
        )
        .join(', ')
      options.logger?.info?.(
        `[GOG-CDN] Edges ranqueados para ${hostname}: ${summary}${slowList.length ? ` | bloqueados: ${slowList.join(', ')}` : ''}`
      )
      return fastList.length > 0 ? ordered : ordered
    })()

    inflightRankings.set(hostname, task)
    try {
      return await task
    } finally {
      inflightRankings.delete(hostname)
    }
  }

  function pickCandidateOrder(hostname: string, rankedIps: string[]): string[] {
    const healthy = rankedIps.filter((ip) => !isIpPenalized(ip))
    const pool = healthy.length > 0 ? healthy : rankedIps
    if (pool.length <= 1) return pool

    const throughput = rankings.get(hostname)?.throughputBps || {}
    const bestBps = throughput[pool[0]] ?? 0
    let preferredPool = pool
    if (bestBps > 0) {
      const fast = pool.filter((ip) => (throughput[ip] ?? 0) >= bestBps * 0.5)
      if (fast.length > 0) preferredPool = fast
    }

    const topCount = Math.min(2, preferredPool.length)
    const idx = (roundRobinCursor.get(hostname) ?? 0) % topCount
    roundRobinCursor.set(hostname, idx + 1)
    const chosen = preferredPool[idx]
    return [chosen, ...pool.filter((ip) => ip !== chosen)]
  }

  function connectUpstreamWithFailover(
    hostname: string,
    port: number,
    candidates: string[]
  ): Promise<{ socket: net.Socket; ip: string }> {
    return new Promise((resolve, reject) => {
      let attemptIdx = 0

      const tryNext = () => {
        if (attemptIdx >= candidates.length) {
          reject(
            new Error(
              `Não foi possível conectar a nenhum edge CDN de ${hostname}.`
            )
          )
          return
        }
        const ip = candidates[attemptIdx++]
        const sock = net.connect({ host: ip, port })
        let done = false

        const timer = setTimeout(() => {
          if (done) return
          done = true
          sock.destroy()
          if (candidates.length > 1) {
            penalizeIp(hostname, ip, `timeout TCP > ${connectTimeoutMs}ms`)
          }
          tryNext()
        }, connectTimeoutMs)

        sock.once('connect', () => {
          if (done) return
          done = true
          clearTimeout(timer)
          sock.setNoDelay(true)
          resolve({ socket: sock, ip })
        })

        sock.once('error', () => {
          if (done) return
          done = true
          clearTimeout(timer)
          sock.destroy()
          if (candidates.length > 1) {
            penalizeIp(hostname, ip, 'erro de conexão TCP')
          }
          tryNext()
        })
      }

      tryNext()
    })
  }

  const server = http.createServer((_req, res) => {
    res.writeHead(405)
    res.end()
  })

  server.on('connect', (req, clientSocket: net.Socket, head: Buffer) => {
    totalConnections++
    activeSockets.add(clientSocket)
    clientSocket.setNoDelay(true)

    const target = req.url || ''
    const lastColon = target.lastIndexOf(':')
    const hostname = lastColon > 0 ? target.slice(0, lastColon) : target
    const port =
      lastColon > 0
        ? Number.parseInt(target.slice(lastColon + 1), 10) || 443
        : 443

    const allowNonStandardPort = Boolean(options.allowLoopbackForTests)
    if (
      !isAllowedGogCdnHost(hostname) ||
      (!allowNonStandardPort && port !== 443)
    ) {
      activeSockets.delete(clientSocket)
      clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      clientSocket.destroy()
      return
    }

    void (async () => {
      let upstream: net.Socket | undefined
      let watchdog: NodeJS.Timeout | undefined

      const cleanup = () => {
        if (watchdog) {
          clearInterval(watchdog)
          watchdog = undefined
        }
        activeSockets.delete(clientSocket)
        if (upstream) activeSockets.delete(upstream)
      }

      try {
        const ranked = await getRankedIps(hostname, port)
        const candidates = pickCandidateOrder(hostname, ranked)
        const connected = await connectUpstreamWithFailover(
          hostname,
          port,
          candidates
        )
        upstream = connected.socket
        const edgeIp = connected.ip
        activeSockets.add(upstream)

        if (clientSocket.destroyed) {
          upstream.destroy()
          cleanup()
          return
        }

        clientSocket.write(
          'HTTP/1.1 200 Connection Established\r\nProxy-Agent: Ghost-GOG-CDN\r\n\r\n'
        )
        if (head && head.length > 0) {
          upstream.write(head)
        }

        let awaitingFirstByteSince = head && head.length > 0 ? Date.now() : 0
        let lastUpstreamDataAt = 0
        let firstUpstreamInWindowAt = 0
        let lastUpstreamInWindowAt = 0
        let windowBytes = 0
        let windowStartedAt = Date.now()
        let activeResponse = false

        clientSocket.on('data', (chunk: Buffer) => {
          const now = Date.now()
          if (
            chunk.length > 0 &&
            (!activeResponse || now - lastUpstreamDataAt > 100)
          ) {
            awaitingFirstByteSince = now
            firstUpstreamInWindowAt = 0
            lastUpstreamInWindowAt = 0
            windowBytes = 0
            windowStartedAt = now
            activeResponse = false
          }
        })

        upstream.on('data', (chunk: Buffer) => {
          if (chunk.length > 0) {
            const now = Date.now()
            lastUpstreamDataAt = now
            if (!firstUpstreamInWindowAt) firstUpstreamInWindowAt = now
            lastUpstreamInWindowAt = now
            awaitingFirstByteSince = 0
            activeResponse = true
            windowBytes += chunk.length
            recordSessionBytes(edgeIp, chunk.length)
          }
        })

        const checkIntervalMs = Math.max(
          250,
          Math.min(2000, Math.floor(dripWindowMs / 4))
        )
        const minDripSpreadMs = Math.min(4000, Math.floor(dripWindowMs * 0.45))
        watchdog = setInterval(() => {
          const now = Date.now()
          const hasAlternative =
            ranked.filter((ip) => ip !== edgeIp && !isIpPenalized(ip)).length >
            0
          const sessionLooksFast =
            now - recentHealthyThroughputAt < 60_000 || hasAlternative

          if (
            awaitingFirstByteSince > 0 &&
            now - awaitingFirstByteSince >= ttfbTimeoutMs &&
            sessionLooksFast
          ) {
            stallsInterrupted++
            if (ranked.length > 1) {
              penalizeIp(
                hostname,
                edgeIp,
                `TTFB travado por ${Math.round((now - awaitingFirstByteSince) / 1000)}s`
              )
            }
            upstream?.destroy()
            clientSocket.destroy()
            return
          }

          const elapsed = now - windowStartedAt
          if (elapsed >= dripWindowMs) {
            const packetSpreadMs =
              firstUpstreamInWindowAt > 0
                ? lastUpstreamInWindowAt - firstUpstreamInWindowAt
                : 0
            if (
              activeResponse &&
              windowBytes > 0 &&
              windowBytes < minBytesPerDripWindow &&
              packetSpreadMs >= minDripSpreadMs &&
              sessionLooksFast
            ) {
              stallsInterrupted++
              const kbps = Math.round(windowBytes / 1024 / (elapsed / 1000))
              if (ranked.length > 1) {
                penalizeIp(
                  hostname,
                  edgeIp,
                  `gotejamento detectado (${kbps} KB/s em ${Math.round(elapsed / 1000)}s)`
                )
              }
              upstream?.destroy()
              clientSocket.destroy()
              return
            }
            if (windowBytes === 0) {
              activeResponse = false
            }
            firstUpstreamInWindowAt = 0
            lastUpstreamInWindowAt = 0
            windowBytes = 0
            windowStartedAt = now
          }
        }, checkIntervalMs)
        watchdog.unref?.()

        upstream.pipe(clientSocket)
        clientSocket.pipe(upstream)

        const closeBoth = () => {
          cleanup()
          if (!clientSocket.destroyed) clientSocket.destroy()
          if (upstream && !upstream.destroyed) upstream.destroy()
        }

        upstream.once('close', closeBoth)
        upstream.once('error', closeBoth)
        clientSocket.once('close', closeBoth)
        clientSocket.once('error', closeBoth)
      } catch {
        cleanup()
        if (!clientSocket.destroyed) {
          clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
          clientSocket.destroy()
        }
      }
    })()
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })

  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('Não foi possível obter porta local do proxy GOG CDN.')
  }

  const port = address.port

  return {
    proxyUrl: `http://127.0.0.1:${port}`,
    noProxy: GOG_CDN_NO_PROXY_HOSTS,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const sock of activeSockets) {
          try {
            sock.destroy()
          } catch {
            // ignore
          }
        }
        activeSockets.clear()
        server.close(() => resolve())
      }),
    getStats: () => ({
      connections: totalConnections,
      stallsInterrupted,
      penalizedIps: Array.from(penalizedUntil.keys()).filter((ip) =>
        isIpPenalized(ip)
      ),
      selectedEdges: Object.fromEntries(
        Array.from(rankings.entries()).map(([host, info]) => [host, info.ips])
      )
    })
  }
}
