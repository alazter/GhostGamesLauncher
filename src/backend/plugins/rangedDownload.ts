import { open, rm, statfs, writeFile, rename } from 'fs/promises'
import { dirname } from 'path'
import { setTimeout as delay } from 'timers/promises'

type FetchRange = (
  headers: Record<string, string>,
  signal: AbortSignal
) => Promise<Response>

const MIB = 1024 * 1024
/** 8 MiB em pacotes pequenos; até 64 MiB em grandes (menos requisições novas). */
export function rangedPartSize(total: number): number {
  return Math.min(
    64 * MIB,
    Math.max(8 * MIB, Math.ceil(total / 64 / MIB) * MIB)
  )
}
const WRITE_BATCH = 1024 * 1024

/**
 * A bounded, validated range transfer. Never combine different file revisions.
 *
 * Hospedagens gratuitas limitam a velocidade de cada conexão. Por isso:
 * - os dados são gravados no disco à medida que chegam;
 * - uma parte interrompida continua do byte exato em que parou (nova
 *   requisição `bytes=<posição>-<fim>`), sem descartar o que já chegou;
 * - a conexão só é abortada quando fica parada (`idleTimeoutMs` sem receber
 *   nada), nunca por ser lenta;
 * - falhas só contam para desistir quando não houve progresso entre elas.
 */
export async function rangedDownload(options: {
  destination: string
  total: number
  etag: string
  signal: AbortSignal
  fetch: FetchRange
  progress: (bytes: number) => void
  event: (name: string) => void
  /** Retain only the verified contiguous prefix on interruption (TorBox). */
  resumeFrom?: number
  /** Sem bytes por este tempo, a conexão é refeita (padrão 30 s). */
  idleTimeoutMs?: number
  /** Espera antes de repetir uma parte, por falha consecutiva sem progresso. */
  retryDelayMs?: (failure: number) => number
  /**
   * Permite segmentar hospedagens sem ETag forte (download direto). Exige
   * `Content-Range` exato e validadores (ETag fraco/Last-Modified/tamanho)
   * idênticos em todas as partes; a integridade final é conferida pelo CRC
   * do pacote antes da instalação. Nunca usado com `resumeFrom`.
   */
  allowWeakValidator?: boolean
  /** Conexões simultâneas iniciais (padrão 4). Reduz pela metade se a hospedagem recusar. */
  connections?: number
  /**
   * Chamado depois que a hospedagem confirmou o suporte a partes e antes de
   * iniciar a transferência. Retornar false desiste sem baixar nada.
   */
  onAccepted?: () => boolean
}): Promise<boolean> {
  const { destination, total, etag, signal } = options
  const offset = options.resumeFrom ?? 0
  const idleTimeoutMs = options.idleTimeoutMs ?? 30000
  const retryDelayMs =
    options.retryDelayMs ??
    ((failure: number) => Math.min(1000 * 2 ** (failure - 1), 8000))
  const MAX_FAILURES_WITHOUT_PROGRESS = 6
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= total)
    return false
  const event = (name: string) => {
    try {
      options.event(name)
    } catch {
      /* Telemetry must not restart a transfer. */
    }
  }
  const strong = /^"[^\r\n]+"$/.test(etag)
  if (
    !Number.isSafeInteger(total) ||
    total < 32 * 1024 * 1024 ||
    (!strong &&
      (!options.allowWeakValidator || options.resumeFrom !== undefined))
  )
    return false
  const connections = Math.max(
    1,
    Math.min(8, Math.floor(options.connections ?? 4))
  )
  // Sem ETag forte: os validadores da 1ª resposta precisam se repetir em todas.
  let expected: { etag: string | null; lastModified: string | null } | undefined
  const controller = new AbortController()
  const stopped = AbortSignal.any([signal, controller.signal])
  const request = async (
    start: number,
    end: number,
    requestSignal: AbortSignal
  ) => {
    const response = await options.fetch(
      {
        Range: `bytes=${start}-${end}`,
        ...(strong ? { 'If-Range': etag } : {}),
        'Accept-Encoding': 'identity'
      },
      requestSignal
    )
    const validators = {
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified')
    }
    if (!strong && response.status === 206 && !expected) expected = validators
    const sameRevision = strong
      ? validators.etag === etag
      : Boolean(expected) &&
        validators.etag === expected!.etag &&
        validators.lastModified === expected!.lastModified
    if (
      response.status !== 206 ||
      response.headers.get('content-range') !==
        `bytes ${start}-${end}/${total}` ||
      !sameRevision ||
      !response.body ||
      ![null, 'identity'].includes(response.headers.get('content-encoding'))
    ) {
      await response.body?.cancel()
      const error = new Error(
        'O servidor não confirmou as partes da mesma versão do arquivo.'
      ) as Error & { revision?: boolean }
      // 206 com outra versão do arquivo nunca é recuperável por repetição.
      error.revision = response.status === 206 && !sameRevision
      throw error
    }
    return response
  }
  // A one-byte probe avoids downloading a whole package when Range is ignored.
  // Hospedagens lentas podem demorar para responder: 15 s de tolerância.
  try {
    const probe = await request(
      0,
      0,
      AbortSignal.any([stopped, AbortSignal.timeout(15000)])
    )
    await probe.body!.cancel()
  } catch {
    signal.throwIfAborted()
    return false
  }
  if (options.onAccepted && !options.onAccepted()) return false
  const disk = await statfs(dirname(destination))
  if (disk.bavail * disk.bsize < total - offset) return false
  const file = await open(
    destination,
    options.resumeFrom === undefined ? 'wx' : offset ? 'r+' : 'w+'
  )
  if (offset && (await file.stat()).size !== offset) {
    await file.close()
    throw new Error(
      'O tamanho do arquivo parcial mudou. Tente retomar novamente.'
    )
  }
  let success = false
  let next = offset
  let completed = offset
  let contiguous = offset
  let checkpoint = Promise.resolve()
  let lastSavedPrefix = -1
  const saveCheckpoint = () => {
    if (options.resumeFrom === undefined) return Promise.resolve()
    const prefix = contiguous
    if (prefix === lastSavedPrefix) return checkpoint
    lastSavedPrefix = prefix
    checkpoint = checkpoint.then(async () => {
      await file.sync()
      const marker = `${destination}.resume.json`
      await writeFile(
        `${marker}.tmp`,
        JSON.stringify({ revision: 1, total, etag, offset: prefix })
      )
      await rename(`${marker}.tmp`, marker)
    })
    return checkpoint
  }
  const finished = new Map<number, number>()
  let limit = connections
  const pending = new Map<number, number>()
  const report = () =>
    options.progress(
      completed + [...pending.values()].reduce((a, b) => a + b, 0)
    )
  const writeAt = async (buffer: Buffer, position: number) => {
    let written = 0
    while (written < buffer.length) {
      const result = await file.write(
        buffer,
        written,
        buffer.length - written,
        position + written
      )
      if (!result.bytesWritten) throw new Error('Falha ao gravar o pacote.')
      written += result.bytesWritten
    }
  }
  const partSize = rangedPartSize(total)
  event('ranged-started')
  const transferPart = async (start: number, end: number) => {
    const size = end - start + 1
    let received = 0
    let failures = 0
    pending.set(start, 0)
    while (received < size) {
      stopped.throwIfAborted()
      const before = received
      const idle = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      const touch = () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(
          () => idle.abort(new Error('Conexão parada.')),
          idleTimeoutMs
        )
      }
      let batch: Buffer[] = []
      let batchBytes = 0
      let batchStart = start + received
      const flush = async () => {
        if (!batchBytes) return
        const data =
          batch.length === 1 ? batch[0] : Buffer.concat(batch, batchBytes)
        batch = []
        batchBytes = 0
        await writeAt(data, batchStart)
        batchStart += data.length
      }
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
      try {
        touch()
        const response = await request(
          start + received,
          end,
          AbortSignal.any([stopped, idle.signal])
        )
        touch()
        reader = response.body!.getReader()
        while (true) {
          const result = await reader.read()
          if (result.done) break
          touch()
          const chunk = Buffer.from(
            result.value.buffer,
            result.value.byteOffset,
            result.value.byteLength
          )
          if (received + batchBytes + chunk.length > size)
            throw new Error('Parte maior que o esperado.')
          batch.push(chunk)
          batchBytes += chunk.length
          pending.set(start, received + batchBytes)
          if (batchBytes >= WRITE_BATCH) {
            const flushed = batchBytes
            await flush()
            received += flushed
          }
          report()
        }
        const flushed = batchBytes
        await flush()
        received += flushed
        if (received !== size)
          throw new Error('Parte interrompida antes de concluir.')
      } catch (error) {
        if (timer) clearTimeout(timer)
        await reader?.cancel().catch(() => undefined)
        // Os bytes já recebidos são válidos: grava-os e continua dali.
        const flushed = batchBytes
        await flush()
        received += flushed
        pending.set(start, received)
        stopped.throwIfAborted()
        if (
          (error as NodeJS.ErrnoException).code === 'ENOSPC' ||
          (error as { revision?: boolean }).revision
        )
          throw error
        if (received > before) failures = 0
        else failures++
        if (failures > MAX_FAILURES_WITHOUT_PROGRESS) throw error
        if (limit > 1) {
          // Muitas hospedagens limitam conexões simultâneas por IP: reduz aos poucos.
          limit = Math.max(1, Math.floor(limit / 2))
          event('ranged-retry-single-connection')
        } else event('ranged-part-resumed')
        if (failures)
          await delay(retryDelayMs(failures), undefined, { signal: stopped })
        continue
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    completed += size
    pending.delete(start)
    finished.set(start, end + 1)
    while (finished.has(contiguous)) {
      const previous = contiguous
      contiguous = finished.get(previous)!
      finished.delete(previous)
    }
    await saveCheckpoint()
    report()
  }
  const worker = async (id: number) => {
    while (next < total && id < limit) {
      stopped.throwIfAborted()
      const start = next
      const end = Math.min(total - 1, start + partSize - 1)
      next = end + 1
      await transferPart(start, end)
    }
  }
  try {
    // Persist a zero/previous prefix before any out-of-order write is possible.
    await saveCheckpoint()
    const workers = Array.from({ length: connections }, (_, id) =>
      worker(id).catch((error) => {
        controller.abort()
        throw error
      })
    )
    const results = await Promise.allSettled(workers)
    const failure = results.find((result) => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    if (completed !== total) throw new Error('O pacote não foi concluído.')
    await file.sync()
    success = true
    event('ranged-completed')
    return true
  } finally {
    try {
      await checkpoint.catch(() => undefined)
      if (!success && options.resumeFrom !== undefined)
        await file.truncate(contiguous)
    } finally {
      await file.close()
    }
    if (!success && options.resumeFrom === undefined)
      await rm(destination, { force: true })
  }
}
