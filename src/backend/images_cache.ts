import {
  promises as fsPromises,
  createReadStream,
  existsSync,
  writeFile,
  mkdirSync,
  readdirSync
} from 'graceful-fs'
import { createHash } from 'crypto'
import { join } from 'path'
import { Readable } from 'stream'
import { protocol, net } from 'electron'
import { addHandler } from 'backend/ipc'
import { appFolder } from './constants/paths'
import { isAnimatedImageBuffer } from './animatedImageDetector'

const imagesCachePath = join(appFolder, 'images-cache')
const cachedHashes = new Set<string>()
const failedUrls = new Set<string>()

interface MemoryCacheEntry {
  buffer: Buffer
  mime: string
  animated: boolean
}

const createImageHeaders = (mime: string, animated: boolean): Headers => {
  const headers = new Headers()
  headers.set('Content-Type', mime)
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('Access-Control-Allow-Origin', '*')
  headers.set('Access-Control-Expose-Headers', 'X-Ghost-Animated')
  headers.set('X-Ghost-Animated', animated ? '1' : '0')
  return headers
}

const createImageResponse = (
  buffer: Buffer,
  mime: string,
  animated: boolean,
  isHead: boolean
): Response =>
  // O Response já faz a própria cópia dos bytes: não é preciso copiar antes.
  new Response(isHead ? null : (buffer as unknown as BodyInit), {
    status: 200,
    headers: createImageHeaders(mime, animated)
  })

const memoryCache = new Map<string, MemoryCacheEntry>()
const MAX_MEMORY_CACHE = 250
const MAX_SINGLE_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_MEMORY_BYTES = 64 * 1024 * 1024
let currentMemoryBytes = 0

export const invalidateLocalImage = (path: string) => {
  for (const key of memoryCache.keys()) {
    if (key === path || key.startsWith(`${path}?v=`)) {
      const entry = memoryCache.get(key)
      if (entry)
        currentMemoryBytes = Math.max(
          0,
          currentMemoryBytes - entry.buffer.byteLength
        )
      memoryCache.delete(key)
    }
  }
  failedUrls.delete(path)
}

const setMemoryCache = (key: string, entry: MemoryCacheEntry) => {
  if (entry.buffer.byteLength > MAX_SINGLE_IMAGE_BYTES) return
  const existing = memoryCache.get(key)
  if (existing) {
    currentMemoryBytes = Math.max(
      0,
      currentMemoryBytes - existing.buffer.byteLength
    )
    memoryCache.delete(key)
  }
  while (
    (memoryCache.size >= MAX_MEMORY_CACHE ||
      currentMemoryBytes + entry.buffer.byteLength > MAX_MEMORY_BYTES) &&
    memoryCache.size > 0
  ) {
    const oldest = memoryCache.keys().next().value
    if (!oldest) break
    const oldEntry = memoryCache.get(oldest)
    if (oldEntry)
      currentMemoryBytes = Math.max(
        0,
        currentMemoryBytes - oldEntry.buffer.byteLength
      )
    memoryCache.delete(oldest)
  }
  memoryCache.set(key, entry)
  currentMemoryBytes += entry.buffer.byteLength
}

/** Esvazia a cache de capas em RAM; a do disco continua, e é dela que as capas voltam. */
export const clearImageMemoryCache = () => {
  memoryCache.clear()
  currentMemoryBytes = 0
}

export const initImagesCache = () => {
  if (!existsSync(imagesCachePath)) {
    mkdirSync(imagesCachePath, { recursive: true })
  } else {
    try {
      const files = readdirSync(imagesCachePath)
      for (const file of files) {
        cachedHashes.add(file)
      }
    } catch (err) {
      console.error('[ImagesCache] Error indexing cache directory:', err)
    }
  }

  protocol.handle('imagecache', async (request) => {
    return getImageFromCache(request)
  })

  addHandler('clearImageCacheNegative', () => {
    failedUrls.clear()
    return true
  })
}

const detectMimeType = (url: string, buffer?: Buffer): string => {
  if (buffer && buffer.length >= 8) {
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return 'image/png'
    }
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg'
    }
    if (
      buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
      buffer.subarray(8, 12).toString('latin1') === 'WEBP'
    ) {
      return 'image/webp'
    }
    if (
      buffer.length >= 6 &&
      (buffer.subarray(0, 6).toString('latin1') === 'GIF89a' ||
        buffer.subarray(0, 6).toString('latin1') === 'GIF87a')
    ) {
      return 'image/gif'
    }
    if (
      buffer.subarray(0, 4).toString('utf8') === '<svg' ||
      buffer.subarray(0, 5).toString('utf8') === '<?xml'
    ) {
      return 'image/svg+xml'
    }
  }

  const lower = url.toLowerCase().split('?')[0]
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.ico')) return 'image/x-icon'

  return 'image/png'
}

const getForwardHeaders = (request: Request): Record<string, string> => {
  const headers: Record<string, string> = {}
  if (typeof request.headers.forEach === 'function') {
    request.headers.forEach((value, key) => {
      const lowerKey = key.toLowerCase()
      if (
        !['host', 'origin', 'referer', 'user-agent', 'content-length'].includes(
          lowerKey
        )
      ) {
        headers[lowerKey] = value
      }
    })
  } else if (request.headers) {
    for (const key of Object.keys(request.headers)) {
      const lowerKey = key.toLowerCase()
      if (
        !['host', 'origin', 'referer', 'user-agent', 'content-length'].includes(
          lowerKey
        )
      ) {
        headers[lowerKey] = (request.headers as any)[key]
      }
    }
  }

  return headers
}

const HEAD_BYTES = 1024 * 1024

/**
 * Imagem grande demais para a memória cache (capas animadas chegam a 40 MB): vai do disco para a tela em pedaços,
 * em vez de ficar inteira, e duplicada, na memória do processo principal. Devolve undefined quando o arquivo é
 * pequeno, ou quando só o arquivo inteiro diz se ele é animado (GIF com o segundo quadro longe do começo).
 */
const streamLargeImage = async (
  path: string,
  nameForMime: string,
  isHead: boolean
): Promise<Response | undefined> => {
  const { size } = await fsPromises.stat(path)
  if (size <= MAX_SINGLE_IMAGE_BYTES) return undefined

  const head = Buffer.alloc(HEAD_BYTES)
  const file = await fsPromises.open(path, 'r')
  try {
    await file.read(head, 0, HEAD_BYTES, 0)
  } finally {
    await file.close()
  }
  const mime = detectMimeType(nameForMime, head)
  const animated = isAnimatedImageBuffer(head, mime)
  if (mime === 'image/gif' && !animated) return undefined

  const headers = createImageHeaders(mime, animated)
  headers.set('Content-Length', String(size))
  if (isHead) return new Response(null, { status: 200, headers })
  const body = Readable.toWeb(
    createReadStream(path, { highWaterMark: HEAD_BYTES })
  )
  return new Response(body as unknown as BodyInit, { status: 200, headers })
}

const getImageFromCache = async (request: Request): Promise<Response> => {
  const isHead = (request.method || 'GET').toUpperCase() === 'HEAD'
  const url = request.url
  let cleanUrl = url
  if (cleanUrl.startsWith('imagecache://localhost/')) {
    cleanUrl = cleanUrl.replace('imagecache://localhost/', '')
  } else if (cleanUrl.startsWith('imagecache://')) {
    cleanUrl = cleanUrl.replace('imagecache://', '')
  }
  const revision = cleanUrl.match(/\?v=(\d+)$/)?.[1]
  const rawUrl = decodeURIComponent(cleanUrl.replace(/\?v=\d+$/, ''))
  // Strip any ?reconnect=N or &reconnect=N query params added by the reconnect engine
  const realUrl = rawUrl
    .replace(/[?&](?:reconnect|retry)=\d+/, '')
    .replace(/\?$/, '')
  const memoryKey = revision ? `${realUrl}?v=${revision}` : realUrl

  // 1. Instant negative cache check (0ms for known 404s)
  if (failedUrls.has(realUrl)) {
    return new Response(isHead ? null : 'File not found', {
      status: 404,
      headers: {
        'Cache-Control': 'public, max-age=86400',
        'Access-Control-Allow-Origin': '*'
      }
    })
  }

  // 2. Check ultra-fast in-memory RAM cache (0ms latency)
  const memHit = memoryCache.get(memoryKey)
  if (memHit) {
    return createImageResponse(
      memHit.buffer,
      memHit.mime,
      memHit.animated,
      isHead
    )
  }

  // 3. Local file path on disk
  if (!realUrl.startsWith('http://') && !realUrl.startsWith('https://')) {
    let localPath = realUrl
    if (localPath.startsWith('file:///')) {
      localPath = decodeURIComponent(localPath.slice(8))
    } else if (localPath.startsWith('file://')) {
      localPath = decodeURIComponent(localPath.slice(7))
    }

    let resolvedPath = localPath
    if (/^\/([a-zA-Z]:[\\/])/.test(resolvedPath)) {
      resolvedPath = resolvedPath.slice(1)
    }
    if (!existsSync(resolvedPath)) {
      const winPath = resolvedPath.replace(/\//g, '\\')
      if (existsSync(winPath)) {
        resolvedPath = winPath
      }
    }

    if (existsSync(resolvedPath)) {
      try {
        const large = await streamLargeImage(resolvedPath, resolvedPath, isHead)
        if (large) return large
        const buffer = await fsPromises.readFile(resolvedPath)
        const mime = detectMimeType(resolvedPath, buffer)
        const animated = isAnimatedImageBuffer(buffer, mime)
        setMemoryCache(memoryKey, { buffer, mime, animated })

        return createImageResponse(buffer, mime, animated, isHead)
      } catch {
        return new Response(isHead ? null : 'File read error', {
          status: 500,
          headers: { 'Access-Control-Allow-Origin': '*' }
        })
      }
    }
    if (failedUrls.size >= 2000) {
      const oldestFailed = failedUrls.values().next().value
      if (oldestFailed) failedUrls.delete(oldestFailed)
    }
    failedUrls.add(realUrl)
    return new Response(isHead ? null : 'File not found', {
      status: 404,
      headers: { 'Access-Control-Allow-Origin': '*' }
    })
  }

  // 4. Remote HTTP/HTTPS URL
  const digest = createHash('sha256').update(realUrl).digest('hex')
  const cachePath = join(imagesCachePath, digest)

  // 4.1 Check memory cache by digest
  const digestMemHit = memoryCache.get(digest)
  if (digestMemHit) {
    return createImageResponse(
      digestMemHit.buffer,
      digestMemHit.mime,
      digestMemHit.animated,
      isHead
    )
  }

  // 4.2 Hit from disk cache (asynchronous non-blocking read + populate memory cache)
  if (cachedHashes.has(digest) || existsSync(cachePath)) {
    cachedHashes.add(digest)
    try {
      const large = await streamLargeImage(cachePath, realUrl, isHead)
      if (large) return large
      const buffer = await fsPromises.readFile(cachePath)
      const mime = detectMimeType(realUrl, buffer)
      const animated = isAnimatedImageBuffer(buffer, mime)
      setMemoryCache(digest, { buffer, mime, animated })

      return createImageResponse(buffer, mime, animated, isHead)
    } catch {
      // If reading cache failed, proceed to fetch
    }
  }

  // Probes HEAD nunca devem disparar downloads remotos se a imagem ainda não está em cache
  if (isHead) {
    return new Response(null, {
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'X-Ghost-Animated',
        'X-Ghost-Animated': '0',
        'Cache-Control': 'no-cache'
      }
    })
  }

  // 4.3 Remote download with 15s network timeout and safe negative caching
  try {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)

    const forwardHeaders = getForwardHeaders(request)
    const isReleases =
      realUrl.includes('releases.com') || realUrl.includes('cdn.releases.com')
    if (isReleases) {
      delete forwardHeaders['Origin']
      delete forwardHeaders['origin']
      forwardHeaders['referer'] = 'https://www.releases.com/'
      forwardHeaders['sec-ch-ua-platform'] = '"Windows"'
      try {
        const { getSourceSession } = await import('./releases/catalog')
        const ses = getSourceSession('us')
        const cookies = await ses.cookies.get({ domain: 'releases.com' })
        if (cookies.length) {
          forwardHeaders['cookie'] = cookies
            .map((c) => `${c.name}=${c.value}`)
            .join('; ')
          // cf_clearance only holds for the User-Agent that earned it.
          if (typeof ses.getUserAgent === 'function')
            forwardHeaders['user-agent'] = ses.getUserAgent()
        }
      } catch {}
    }

    let response = await net
      .fetch(realUrl, {
        headers: forwardHeaders,
        method: request.method,
        signal: controller.signal
      })
      .finally(() => clearTimeout(timeout))

    if (!response.ok && response.status === 403 && isReleases) {
      try {
        const { ensureReleaseClearance, getSourceSession } =
          await import('./releases/catalog')
        await ensureReleaseClearance('us', true)
        const ses = getSourceSession('us')
        const cookies = await ses.cookies.get({ domain: 'releases.com' })
        if (cookies.length) {
          forwardHeaders['cookie'] = cookies
            .map((c) => `${c.name}=${c.value}`)
            .join('; ')
        }
        delete forwardHeaders['Origin']
        delete forwardHeaders['origin']
        forwardHeaders['referer'] = 'https://www.releases.com/'
        forwardHeaders['sec-ch-ua-platform'] = '"Windows"'
        response = await net.fetch(realUrl, {
          headers: forwardHeaders,
          method: request.method
        })
      } catch {}
    }

    if (response.ok) {
      const arrayBuf = await response.arrayBuffer()
      const buffer = Buffer.from(arrayBuf)
      const mime = detectMimeType(realUrl, buffer)
      const animated = isAnimatedImageBuffer(buffer, mime)
      setMemoryCache(digest, { buffer, mime, animated })

      // Save to disk cache asynchronously without blocking
      writeFile(cachePath, buffer, (err) => {
        if (!err) {
          cachedHashes.add(digest)
        }
      })

      return createImageResponse(buffer, mime, animated, isHead)
    }

    // Only cache genuine 404 so subsequent requests respond in 0ms!
    if (response.status === 404 && !isReleases) {
      if (failedUrls.size >= 2000) {
        const oldestFailed = failedUrls.values().next().value
        if (oldestFailed) failedUrls.delete(oldestFailed)
      }
      failedUrls.add(realUrl)
    }
    return new Response('Not found', {
      status: response.status || 404,
      headers: {
        'Cache-Control':
          response.status === 404 ? 'public, max-age=86400' : 'no-cache'
      }
    })
  } catch {
    // DO NOT blacklist transient timeouts or network interruptions in failedUrls!
    return new Response('Not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-cache' }
    })
  }
}
