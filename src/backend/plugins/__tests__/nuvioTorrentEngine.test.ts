import { EventEmitter } from 'events'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  buildMagnet,
  startTorrentStream,
  stopTorrentStream,
  syncTorrentEngine,
  torrentMemoryBytes,
  verifiedEnginePaths
} from '../nuvioTorrentEngine'
import { secureDownloadFetch, secureFetch } from '../secureDns'

jest.mock('backend/logger', () => ({
  logInfo: jest.fn(),
  logWarning: jest.fn(),
  LogPrefix: { Backend: 'Backend' }
}))
jest.mock('../secureDns', () => ({
  secureFetch: jest.fn(),
  secureDownloadFetch: jest.fn()
}))
jest.mock('electron', () => ({
  app: { isPackaged: false, getPath: jest.fn(), getAppPath: jest.fn() },
  utilityProcess: { fork: jest.fn() }
}))

const HASH = 'c301b175cae6ae4870076bd478680b6e3fc13743'
const URL_A = `http://127.0.0.1:5000/stream/${'a'.repeat(64)}`
const sha = (data: string) => createHash('sha256').update(data).digest('hex')

class FakeHost extends EventEmitter {
  sent: Array<Record<string, unknown>> = []
  constructor(private reply: (host: FakeHost, type: string) => void) {
    super()
  }
  postMessage(message: Record<string, unknown>) {
    this.sent.push(message)
    if (message.type === 'shutdown') setImmediate(() => this.emit('exit', 0))
    else setImmediate(() => this.reply(this, String(message.type)))
  }
  kill() {
    setImmediate(() => this.emit('exit', 0))
    return true
  }
}

describe('Servidor de torrent do Nuvio', () => {
  const { platform: realPlatform, arch: realArch } = process
  let root: string
  let bundled: string
  const { app, utilityProcess } = jest.requireMock('electron')

  function writeEngine(dir: string, version = '0.1.45-beta') {
    fs.mkdirSync(path.join(dir, 'win32-x64'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'host.cjs'), '//')
    fs.writeFileSync(path.join(dir, 'win32-x64', 'koffi.node'), 'koffi')
    fs.writeFileSync(path.join(dir, 'win32-x64', 'nuvio_engine.dll'), 'old')
    fs.writeFileSync(
      path.join(dir, 'engine.json'),
      JSON.stringify({
        nuvioVersion: version,
        files: {
          'win32-x64/koffi.node': sha('koffi'),
          'win32-x64/nuvio_engine.dll': sha('old')
        }
      })
    )
  }

  function useHost(reply: (host: FakeHost, type: string) => void) {
    const hosts: FakeHost[] = []
    utilityProcess.fork.mockImplementation(() => {
      const host = new FakeHost(reply)
      hosts.push(host)
      return host
    })
    return hosts
  }

  beforeEach(() => {
    jest.clearAllMocks()
    Object.defineProperty(process, 'platform', { value: 'win32' })
    Object.defineProperty(process, 'arch', { value: 'x64' })
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nuvio-engine-test-'))
    app.getPath.mockReturnValue(path.join(root, 'user'))
    app.getAppPath.mockReturnValue(root)
    bundled = path.join(root, 'plugins', 'nuvio-player-addon', 'torrent-engine')
    writeEngine(bundled)
  })

  afterEach(async () => {
    await stopTorrentStream()
    Object.defineProperty(process, 'platform', { value: realPlatform })
    Object.defineProperty(process, 'arch', { value: realArch })
    fs.rmSync(root, { recursive: true, force: true })
  })

  test('monta o magnet com os trackers do addon e recusa hash inválido', () => {
    const magnet = buildMagnet(HASH.toUpperCase(), [
      'tracker:udp://meu.tracker:80/announce',
      `dht:${HASH}`,
      'file:///etc/passwd'
    ])
    expect(magnet.startsWith(`magnet:?xt=urn:btih:${HASH}&tr=`)).toBe(true)
    expect(magnet).toContain(
      encodeURIComponent('udp://meu.tracker:80/announce')
    )
    expect(magnet).not.toContain('dht')
    expect(magnet).not.toContain('passwd')
    expect(() => buildMagnet('../../x')).toThrow()
  })

  test('usa um oitavo da memória, entre 256 MB e 1 GB', () => {
    const mib = 1024 * 1024
    expect(torrentMemoryBytes(1024 * mib)).toBe(256 * mib)
    expect(torrentMemoryBytes(4096 * mib)).toBe(512 * mib)
    expect(torrentMemoryBytes(65536 * mib)).toBe(1024 * mib)
  })

  test('ignora motor com arquivo alterado', () => {
    expect(verifiedEnginePaths(bundled)).toBeDefined()
    fs.writeFileSync(
      path.join(bundled, 'win32-x64', 'nuvio_engine.dll'),
      'adulterado'
    )
    expect(verifiedEnginePaths(bundled)).toBeUndefined()
  })

  test('abre ao assistir, não repassa segredos e limpa tudo ao parar', async () => {
    const hosts = useHost((host) =>
      host.emit('message', { type: 'ready', url: URL_A })
    )
    await expect(
      startTorrentStream({ infoHash: HASH, fileIdx: 2 })
    ).resolves.toBe(URL_A)
    const start = hosts[0].sent[0]
    expect(start.fileIndex).toBe(2)
    expect(fs.existsSync(String(start.dataDirectory))).toBe(true)
    const env = utilityProcess.fork.mock.calls[0][2].env
    expect(
      Object.keys(env).every((key) =>
        ['SystemRoot', 'windir', 'TEMP', 'TMP', 'PATH'].includes(key)
      )
    ).toBe(true)

    await stopTorrentStream('http://127.0.0.1:1/outro')
    expect(hosts[0].sent).toHaveLength(1)
    await stopTorrentStream(URL_A)
    expect(hosts[0].sent[1]).toEqual({ type: 'shutdown' })
    expect(fs.existsSync(String(start.dataDirectory))).toBe(false)
  })

  test('cancelar enquanto conecta encerra o motor', async () => {
    const hosts = useHost(() => undefined)
    const pending = startTorrentStream({ infoHash: HASH })
    const outcome = expect(pending).rejects.toThrow('Reprodução cancelada.')
    await stopTorrentStream()
    await outcome
    expect(hosts[0].sent.map((item) => item.type)).toEqual([
      'start',
      'shutdown'
    ])
  })

  test('um novo vídeo encerra o anterior', async () => {
    const hosts = useHost((host) =>
      host.emit('message', { type: 'ready', url: URL_A })
    )
    await startTorrentStream({ infoHash: HASH })
    await startTorrentStream({ infoHash: HASH, fileIdx: 1 })
    expect(hosts).toHaveLength(2)
    expect(hosts[0].sent[1]).toEqual({ type: 'shutdown' })
  })

  function mockGitHub(content: string, blobOf = content) {
    ;(secureFetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => [
        {
          name: 'nuvio_engine.dll',
          size: content.length,
          sha: createHash('sha1')
            .update(`blob ${blobOf.length}\0${blobOf}`)
            .digest('hex')
        }
      ]
    })
    ;(secureDownloadFetch as jest.Mock).mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array(Buffer.from(content)).buffer
    })
  }
  const pluginDir = () => path.dirname(bundled)
  const libraryText = () =>
    fs.readFileSync(path.join(bundled, 'win32-x64', 'nuvio_engine.dll'), 'utf8')

  test('atualiza o motor junto com a versão do plugin', async () => {
    useHost((host) => host.emit('message', { type: 'probe', version: '1' }))
    mockGitHub('new')
    await syncTorrentEngine('NuvioMedia/NuvioDesktop', '0.1.46-beta', [
      pluginDir()
    ])
    expect(libraryText()).toBe('new')
    expect(verifiedEnginePaths(bundled)).toBeDefined()

    // Mesma versão: nada é baixado de novo.
    ;(secureFetch as jest.Mock).mockClear()
    await syncTorrentEngine('NuvioMedia/NuvioDesktop', '0.1.46-beta', [
      pluginDir()
    ])
    expect(secureFetch).not.toHaveBeenCalled()
  })

  test('mantém o motor atual se o download não confere ou não abre', async () => {
    useHost((host) => host.emit('message', { type: 'error', message: 'API' }))
    mockGitHub('new', 'old')
    const sync = async () =>
      syncTorrentEngine('NuvioMedia/NuvioDesktop', '0.1.46-beta', [pluginDir()])
    await expect(sync()).rejects.toThrow('não confere')
    mockGitHub('new')
    await expect(sync()).rejects.toThrow('API')
    expect(libraryText()).toBe('old')
    expect(verifiedEnginePaths(bundled)).toBeDefined()
  })
})
