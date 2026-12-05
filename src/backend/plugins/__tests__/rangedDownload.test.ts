import { mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { rangedDownload, rangedPartSize } from '../rangedDownload'
import { rangedResumeOffset } from '../rangedCheckpoint'

const total = 32 * 1024 * 1024
const etag = '"fixture"'
let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ghost-ranges-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function response(headers: Record<string, string>, corrupt = false) {
  const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range)!
  const start = Number(a),
    end = Number(b)
  const bytes = Buffer.alloc(
    end - start + 1,
    Math.floor(start / (8 * 1024 * 1024))
  )
  return new Response(bytes, {
    status: 206,
    headers: {
      'content-range': `bytes ${start}-${end}/${total}`,
      etag: corrupt ? '"changed"' : etag
    }
  })
}
function options(
  fetch: (
    headers: Record<string, string>,
    signal: AbortSignal
  ) => Promise<Response>
) {
  return {
    destination: join(root, 'package.zip'),
    total,
    etag,
    signal: new AbortController().signal,
    fetch,
    progress: jest.fn(),
    event: jest.fn()
  }
}

it('writes concurrent ranges in the right order without duplicating the package', async () => {
  let active = 0,
    maxActive = 0
  const args = options(async (headers) => {
    active++
    maxActive = Math.max(maxActive, active)
    await new Promise((resolve) => setTimeout(resolve, 5))
    active--
    expect(headers['If-Range']).toBe(etag)
    return response(headers)
  })
  args.event.mockImplementation(() => {
    throw new Error('Diagnostic sink unavailable')
  })
  expect(await rangedDownload(args)).toBe(true)
  const bytes = await readFile(args.destination)
  expect(bytes.length).toBe(total)
  for (let part = 0; part < 4; part++) {
    expect(
      bytes
        .subarray((part * total) / 4, ((part + 1) * total) / 4)
        .equals(Buffer.alloc(total / 4, part))
    ).toBe(true)
  }
  expect(maxActive).toBe(4)
  expect(args.progress).toHaveBeenLastCalledWith(total)
})

it('leaves the browser fallback untouched when a server ignores ranges', async () => {
  const args = options(async () => new Response('not a range'))
  expect(await rangedDownload(args)).toBe(false)
  expect(await readdir(root)).toEqual([])
})

it('retries an interrupted part and reduces concurrent requests', async () => {
  let failed = false
  const args = options(async (headers) => {
    if (headers.Range === `bytes=0-${total / 4 - 1}` && !failed) {
      failed = true
      throw new Error('connection reset')
    }
    return response(headers)
  })
  expect(await rangedDownload(args)).toBe(true)
  expect(args.event).toHaveBeenCalledWith('ranged-retry-single-connection')
  expect((await readFile(args.destination)).length).toBe(total)
})

it('rejects a changed file revision and removes the incomplete package', async () => {
  const args = options(async (headers) =>
    response(headers, headers.Range !== 'bytes=0-0')
  )
  await expect(rangedDownload(args)).rejects.toThrow()
  expect(await readdir(root)).toEqual([])
})

it('does not attempt segmentation without a strong file validator', async () => {
  const fetch = jest.fn()
  expect(await rangedDownload({ ...options(fetch), etag: 'W/"fixture"' })).toBe(
    false
  )
  expect(fetch).not.toHaveBeenCalled()
})

it('resumes a partial file without requesting its existing prefix again', async () => {
  const offset = total / 4
  const calls: string[] = []
  const args = options(async (headers) => {
    calls.push(headers.Range)
    return response(headers)
  })
  await writeFile(args.destination, Buffer.alloc(offset, 0))
  expect(await rangedDownload({ ...args, resumeFrom: offset })).toBe(true)
  expect(rangedResumeOffset(args.destination, total, etag)).toBe(total)
  expect(calls).not.toContain(`bytes=0-${offset - 1}`)
  const bytes = await readFile(args.destination)
  for (let part = 0; part < 4; part++)
    expect(
      bytes
        .subarray(part * offset, (part + 1) * offset)
        .equals(Buffer.alloc(offset, part))
    ).toBe(true)
})

it('truncates unfinished out-of-order parts and preserves the contiguous prefix on failure', async () => {
  const offset = total / 4
  const args = options(async (headers) => {
    if (headers.Range === `bytes=${2 * offset}-${3 * offset - 1}`)
      throw new Error('connection reset')
    return response(headers)
  })
  await writeFile(args.destination, Buffer.alloc(offset, 0))
  await expect(
    rangedDownload({ ...args, resumeFrom: offset, retryDelayMs: () => 0 })
  ).rejects.toThrow()
  const bytes = await readFile(args.destination)
  expect(bytes.length).toBe(2 * offset)
  expect(bytes.subarray(0, offset).equals(Buffer.alloc(offset, 0))).toBe(true)
  expect(bytes.subarray(offset).equals(Buffer.alloc(offset, 1))).toBe(true)
  expect(rangedResumeOffset(args.destination, total, etag)).toBe(bytes.length)
})

it('recovers only the synced prefix after an abrupt exit with out-of-order data on disk', async () => {
  const destination = join(root, 'crashed.zip')
  await writeFile(destination, Buffer.alloc(total)) // Size alone cannot prove completion.
  await writeFile(
    destination + '.resume.json',
    JSON.stringify({ revision: 1, total, etag, offset: total / 4 })
  )
  expect(rangedResumeOffset(destination, total, etag)).toBe(total / 4)
  expect(rangedResumeOffset(destination, total, '"another-file"')).toBe(0)
  expect(rangedResumeOffset(destination, total + 1, etag)).toBe(0)
  await writeFile(
    destination + '.resume.json',
    JSON.stringify({ revision: 1, total, etag, offset: total + 1 })
  )
  expect(rangedResumeOffset(destination, total, etag)).toBe(0)
})

describe('hospedagens lentas ou instáveis', () => {
  it('não aborta uma conexão lenta que continua recebendo dados', async () => {
    // Antes: tempo-limite fixo de 45 s por parte matava conexões lentas.
    const args = options(async (headers, signal) => {
      const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range)!
      const start = Number(a),
        end = Number(b)
      const size = end - start + 1
      const fill = Math.floor(start / (8 * 1024 * 1024))
      let sent = 0
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (signal.aborted) return controller.error(signal.reason)
          await new Promise((resolve) => setTimeout(resolve, 2))
          const piece = Math.min(1024 * 1024, size - sent)
          controller.enqueue(Buffer.alloc(piece, fill))
          sent += piece
          if (sent >= size) controller.close()
        }
      })
      return new Response(body, {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${total}`, etag }
      })
    })
    // Ociosidade curta: só falharia se a conexão ficasse realmente parada.
    expect(await rangedDownload({ ...args, idleTimeoutMs: 200 })).toBe(true)
    expect(args.event).not.toHaveBeenCalledWith(
      'ranged-retry-single-connection'
    )
    expect((await readFile(args.destination)).length).toBe(total)
  })

  it('continua uma parte interrompida do byte exato, sem baixar de novo o que chegou', async () => {
    const ranges: string[] = []
    let cut = false
    const args = options(async (headers) => {
      ranges.push(headers.Range)
      const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range)!
      const start = Number(a),
        end = Number(b)
      const partFill = (position: number) =>
        Math.floor(position / (8 * 1024 * 1024))
      if (start === 0 && end === 8 * 1024 * 1024 - 1 && !cut) {
        cut = true
        // Envia 3 MiB e derruba a conexão.
        let sent = false
        const body = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) return controller.error(new Error('connection reset'))
            sent = true
            controller.enqueue(Buffer.alloc(3 * 1024 * 1024, partFill(0)))
          }
        })
        return new Response(body, {
          status: 206,
          headers: { 'content-range': `bytes ${start}-${end}/${total}`, etag }
        })
      }
      return new Response(Buffer.alloc(end - start + 1, partFill(start)), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${total}`, etag }
      })
    })
    const progress: number[] = []
    args.progress.mockImplementation((bytes: number) => progress.push(bytes))
    expect(await rangedDownload({ ...args, retryDelayMs: () => 0 })).toBe(true)
    // Retoma em 3 MiB, não em 0.
    expect(ranges).toContain(`bytes=${3 * 1024 * 1024}-${8 * 1024 * 1024 - 1}`)
    expect(
      ranges.filter((range) => range === `bytes=0-${8 * 1024 * 1024 - 1}`)
    ).toHaveLength(1)
    // O progresso nunca anda para trás.
    for (let i = 1; i < progress.length; i++)
      expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1])
    const bytes = await readFile(args.destination)
    for (let part = 0; part < 4; part++)
      expect(
        bytes
          .subarray((part * total) / 4, ((part + 1) * total) / 4)
          .equals(Buffer.alloc(total / 4, part))
      ).toBe(true)
  })

  it('refaz a conexão que fica parada sem receber dados', async () => {
    let stalled = false
    const args = options(async (headers, signal) => {
      const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range)!
      const start = Number(a),
        end = Number(b)
      if (start === 8 * 1024 * 1024 && !stalled) {
        stalled = true
        const body = new ReadableStream<Uint8Array>({
          pull: () =>
            new Promise((_, reject) =>
              signal.addEventListener('abort', () =>
                reject(signal.reason as Error)
              )
            )
        })
        return new Response(body, {
          status: 206,
          headers: { 'content-range': `bytes ${start}-${end}/${total}`, etag }
        })
      }
      return response(headers)
    })
    expect(
      await rangedDownload({
        ...args,
        idleTimeoutMs: 100,
        retryDelayMs: () => 0
      })
    ).toBe(true)
    expect((await readFile(args.destination)).length).toBe(total)
  })

  it('usa partes maiores em pacotes grandes', () => {
    expect(rangedPartSize(32 * 1024 * 1024)).toBe(8 * 1024 * 1024)
    expect(rangedPartSize(2 * 1024 ** 3)).toBe(32 * 1024 * 1024)
    expect(rangedPartSize(10 * 1024 ** 3)).toBe(64 * 1024 * 1024)
  })
})

describe('hospedagens sem ETag forte (download direto)', () => {
  const weak = (
    headers: Record<string, string>,
    lastModified = 'Mon, 30 Nov 2026 06:00:00 GMT'
  ) => {
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range)!
    const start = Number(a),
      end = Number(b)
    return new Response(
      Buffer.alloc(end - start + 1, Math.floor(start / (8 * 1024 * 1024))),
      {
        status: 206,
        headers: {
          'content-range': `bytes ${start}-${end}/${total}`,
          'last-modified': lastModified
        }
      }
    )
  }

  it('só segmenta sem ETag quando autorizado, e sem If-Range', async () => {
    const fetch = jest.fn(async (headers: Record<string, string>) => {
      expect(headers['If-Range']).toBeUndefined()
      return weak(headers)
    })
    expect(await rangedDownload({ ...options(fetch), etag: '' })).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
    const accepted = jest.fn(() => true)
    const args = options(fetch)
    expect(
      await rangedDownload({
        ...args,
        etag: '',
        allowWeakValidator: true,
        connections: 8,
        onAccepted: accepted
      })
    ).toBe(true)
    expect(accepted).toHaveBeenCalledTimes(1)
    const bytes = await readFile(args.destination)
    for (let part = 0; part < 4; part++)
      expect(
        bytes
          .subarray((part * total) / 4, ((part + 1) * total) / 4)
          .equals(Buffer.alloc(total / 4, part))
      ).toBe(true)
  })

  it('rejeita partes de outra versão do arquivo (Last-Modified mudou)', async () => {
    const args = options(async (headers) =>
      weak(
        headers,
        headers.Range === 'bytes=0-0'
          ? 'Mon, 30 Nov 2026 06:00:00 GMT'
          : 'Tue, 01 Dec 2026 06:00:00 GMT'
      )
    )
    await expect(
      rangedDownload({ ...args, etag: '', allowWeakValidator: true })
    ).rejects.toThrow()
    expect(await readdir(root)).toEqual([])
  })

  it('não baixa nada se o chamador desistir após a confirmação de partes', async () => {
    const fetch = jest.fn(async (headers: Record<string, string>) =>
      weak(headers)
    )
    expect(
      await rangedDownload({
        ...options(fetch),
        etag: '',
        allowWeakValidator: true,
        onAccepted: () => false
      })
    ).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1) // só a sonda de 1 byte
    expect(await readdir(root)).toEqual([])
  })

  it('reduz conexões pela metade quando a hospedagem recusa, sem cair direto para 1', async () => {
    let active = 0,
      peak = 0,
      refusals = 0,
      afterRefusal = 0
    const args = options(async (headers) => {
      if (headers.Range === 'bytes=0-0') return response(headers)
      active++
      peak = Math.max(peak, active)
      try {
        // Recusa apenas a 1ª vez que passar de 4 conexões simultâneas.
        if (active > 4 && !refusals) {
          refusals++
          throw new Error('429 too many connections')
        }
        if (refusals) afterRefusal = Math.max(afterRefusal, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        return response(headers)
      } finally {
        active--
      }
    })
    const big = 64 * 1024 * 1024
    const bigArgs = {
      ...args,
      total: big,
      fetch: async (headers: Record<string, string>, signal: AbortSignal) => {
        const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range)!
        const res = await args.fetch(headers, signal)
        await res.body?.cancel()
        return new Response(Buffer.alloc(Number(b) - Number(a) + 1, 7), {
          status: 206,
          headers: { 'content-range': `bytes ${a}-${b}/${big}`, etag }
        })
      }
    }
    expect(
      await rangedDownload({
        ...bigArgs,
        connections: 8,
        retryDelayMs: () => 0
      })
    ).toBe(true)
    expect(peak).toBeGreaterThan(4)
    expect(refusals).toBe(1)
    expect(args.event).toHaveBeenCalledWith('ranged-retry-single-connection')
    expect((await readFile(args.destination)).length).toBe(big)
  })
})
