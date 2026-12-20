import net from 'net'
import {
  isAllowedGogCdnHost,
  isPublicIpv4,
  startGogCdnProxy
} from '../gogCdnProxy'

function startLocalTcpServer(
  onConnection: (socket: net.Socket) => void
): Promise<{ server: net.Server; port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((sock) => {
      sock.on('error', () => {})
      onConnection(sock)
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('No address'))
        return
      }
      resolve({
        server,
        port: addr.port,
        close: () => new Promise<void>((r) => server.close(() => r()))
      })
    })
  })
}

function openConnectTunnel(
  proxyPort: number,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: '127.0.0.1', port: proxyPort }, () => {
      sock.write(
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`
      )
    })
    let buf = ''
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8')
      if (buf.includes('\r\n\r\n')) {
        sock.off('data', onData)
        sock.off('error', reject)
        sock.on('error', () => {})
        if (buf.startsWith('HTTP/1.1 200')) {
          resolve(sock)
        } else {
          sock.destroy()
          reject(new Error(`Unexpected CONNECT response: ${buf}`))
        }
      }
    }
    sock.on('data', onData)
    sock.once('error', reject)
  })
}

describe('gogCdnProxy', () => {
  test('ranks fastest edge first, penalizes timed-out edges, and tunnels cleanly', async () => {
    const fastServer = await startLocalTcpServer((sock) => {
      sock.on('data', (chunk) => {
        sock.write(Buffer.concat([Buffer.from('FAST:'), chunk]))
      })
    })

    const proxy = await startGogCdnProxy({
      disableDoh: true,
      allowLoopbackForTests: true,
      resolveIpsImpl: () => Promise.resolve(['127.0.0.2', '127.0.0.1']),
      probeEdgeImpl: (_host, ip) =>
        Promise.resolve(
          ip === '127.0.0.1'
            ? { bytesPerSec: 12 * 1024 * 1024, elapsedMs: 120 }
            : { bytesPerSec: 10 * 1024, elapsedMs: 40 }
        )
    })

    try {
      const tunnel = await openConnectTunnel(
        proxy.port,
        'gog-cdn.gcdn.co',
        fastServer.port
      )
      const reply = await new Promise<string>((resolve, reject) => {
        tunnel.once('data', (d) => resolve(d.toString('utf8')))
        tunnel.once('error', reject)
        tunnel.write('PING')
      })
      expect(reply).toBe('FAST:PING')
      tunnel.destroy()

      const stats = proxy.getStats()
      expect(stats.connections).toBe(1)
      expect(stats.penalizedIps).toContain('127.0.0.2')
      expect(stats.selectedEdges['gog-cdn.gcdn.co'][0]).toBe('127.0.0.1')
    } finally {
      await proxy.close()
      await fastServer.close()
    }
  })

  test('interrupts slow-drip stalled tunnels and penalizes the stalling edge IP', async () => {
    let dripTimer: NodeJS.Timeout | undefined
    const drippingServer = await startLocalTcpServer((sock) => {
      sock.once('data', () => {
        // Simula gotejamento muito lento (10 bytes a cada 80ms)
        dripTimer = setInterval(() => {
          if (!sock.destroyed) sock.write(Buffer.alloc(10, 65))
        }, 80)
      })
      sock.once('close', () => {
        if (dripTimer) clearInterval(dripTimer)
      })
    })

    const proxy = await startGogCdnProxy({
      disableDoh: true,
      allowLoopbackForTests: true,
      dripWindowMs: 400,
      minBytesPerDripWindow: 1024 * 64,
      ttfbTimeoutMs: 5000,
      resolveIpsImpl: () => Promise.resolve(['127.0.0.1', '127.0.0.2']),
      probeEdgeImpl: (_host, ip) =>
        Promise.resolve(
          ip === '127.0.0.1'
            ? { bytesPerSec: 8 * 1024 * 1024, elapsedMs: 100 }
            : { bytesPerSec: 2 * 1024 * 1024, elapsedMs: 300 }
        )
    })

    try {
      const tunnel = await openConnectTunnel(
        proxy.port,
        'gog-cdn.gcdn.co',
        drippingServer.port
      )
      const closedPromise = new Promise<void>((resolve) => {
        tunnel.once('close', () => resolve())
      })
      tunnel.write('GET /chunk HTTP/1.1\r\n\r\n')
      await closedPromise

      const stats = proxy.getStats()
      expect(stats.stallsInterrupted).toBeGreaterThanOrEqual(1)
      expect(stats.penalizedIps).toContain('127.0.0.1')
    } finally {
      if (dripTimer) clearInterval(dripTimer)
      await proxy.close()
      await drippingServer.close()
    }
  })

  test('interrupts TTFB-hung tunnels without hurting idle keep-alive sockets', async () => {
    const hungSockets = new Set<net.Socket>()
    const hungServer = await startLocalTcpServer((sock) => {
      hungSockets.add(sock)
      sock.resume()
      sock.once('close', () => hungSockets.delete(sock))
      // Aceita conexão mas nunca responde bytes (TTFB infinito)
    })

    const proxy = await startGogCdnProxy({
      disableDoh: true,
      allowLoopbackForTests: true,
      ttfbTimeoutMs: 350,
      dripWindowMs: 400,
      resolveIpsImpl: () => Promise.resolve(['127.0.0.1', '127.0.0.2']),
      probeEdgeImpl: (_host, ip) =>
        Promise.resolve(
          ip === '127.0.0.1'
            ? { bytesPerSec: 8 * 1024 * 1024, elapsedMs: 100 }
            : { bytesPerSec: 2 * 1024 * 1024, elapsedMs: 300 }
        )
    })

    try {
      const tunnel = await openConnectTunnel(
        proxy.port,
        'gog-cdn.gcdn.co',
        hungServer.port
      )
      const closedPromise = new Promise<void>((resolve) => {
        tunnel.once('close', () => resolve())
      })
      tunnel.write('GET /stalled HTTP/1.1\r\n\r\n')
      await closedPromise

      const stats = proxy.getStats()
      expect(stats.stallsInterrupted).toBeGreaterThanOrEqual(1)
      expect(stats.penalizedIps).toContain('127.0.0.1')
    } finally {
      for (const s of hungSockets) s.destroy()
      await proxy.close()
      await hungServer.close()
    }
  })

  test('does not falsely penalize small fast responses followed by idle keep-alive', async () => {
    const smallServer = await startLocalTcpServer((sock) => {
      sock.on('data', () => {
        sock.write(Buffer.alloc(4096, 66))
      })
    })

    const proxy = await startGogCdnProxy({
      disableDoh: true,
      allowLoopbackForTests: true,
      dripWindowMs: 400,
      minBytesPerDripWindow: 64 * 1024,
      ttfbTimeoutMs: 5000,
      resolveIpsImpl: () => Promise.resolve(['127.0.0.1', '127.0.0.2']),
      probeEdgeImpl: (_host, ip) =>
        Promise.resolve(
          ip === '127.0.0.1'
            ? { bytesPerSec: 8 * 1024 * 1024, elapsedMs: 100 }
            : { bytesPerSec: 2 * 1024 * 1024, elapsedMs: 300 }
        )
    })

    try {
      const tunnel = await openConnectTunnel(
        proxy.port,
        'gog-cdn.gcdn.co',
        smallServer.port
      )
      await new Promise<void>((resolve) => {
        tunnel.once('data', () => resolve())
        tunnel.write('GET /tiny.json HTTP/1.1\r\n\r\n')
      })
      // Mantém keep-alive ocioso por mais de 1 janela de gotejamento
      await new Promise((r) => setTimeout(r, 600))

      const stats = proxy.getStats()
      expect(stats.stallsInterrupted).toBe(0)
      expect(stats.penalizedIps).toEqual([])
      expect(tunnel.destroyed).toBe(false)
      tunnel.destroy()
    } finally {
      await proxy.close()
      await smallServer.close()
    }
  })

  test('rejects non-GOG hosts, non-443 ports, and private IPs strictly', async () => {
    expect(isAllowedGogCdnHost('gog-cdn.gcdn.co')).toBe(true)
    expect(isAllowedGogCdnHost('gog-cdn-fastly.gog.com')).toBe(true)
    expect(isAllowedGogCdnHost('evil.example.com')).toBe(false)
    expect(isAllowedGogCdnHost('127.0.0.1')).toBe(false)

    expect(isPublicIpv4('81.28.14.13')).toBe(true)
    expect(isPublicIpv4('127.0.0.1')).toBe(false)
    expect(isPublicIpv4('192.168.1.1')).toBe(false)
    expect(isPublicIpv4('10.0.0.1')).toBe(false)
    expect(isPublicIpv4('169.254.169.254')).toBe(false)

    const proxy = await startGogCdnProxy({ disableDoh: true })
    try {
      await expect(
        openConnectTunnel(proxy.port, 'evil.example.com', 443)
      ).rejects.toThrow(/403 Forbidden/i)
      await expect(
        openConnectTunnel(proxy.port, 'gog-cdn.gcdn.co', 80)
      ).rejects.toThrow(/403 Forbidden/i)
    } finally {
      await proxy.close()
    }
  })
})
