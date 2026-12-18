import type { RecompJob } from 'common/types/recomp'
import {
  formatDuration,
  recompPercent,
  recompProgressInfo,
  STALL_SECONDS
} from '../recompProgress'

const GB = 1024 ** 3
const now = Date.parse('2026-12-16T22:00:00Z')
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString()

const job = (patch: Partial<RecompJob>): RecompJob => ({
  id: 'rygt--gt7',
  title: 'Gran Turismo 7',
  status: 'preparing',
  update: false,
  bytes: 0,
  total: 0,
  ...patch
})

describe('recompProgress', () => {
  test('extração da ROM mostra etapa, %, tamanho, velocidade e tempo restante', () => {
    const info = recompProgressInfo(
      job({
        step: 'Extraindo a ROM',
        bytes: 30 * GB,
        total: 121 * GB,
        rate: 200 * 1024 ** 2,
        eta: 466,
        stepStartedAt: ago(150),
        aliveAt: ago(1)
      }),
      now
    )
    expect(info.step).toBe('Extraindo a ROM')
    expect(info.percent).toBe(24)
    expect(info.size).toBe('30.0 GB / 121.0 GB')
    expect(info.speed).toBe('200 MB/s')
    expect(info.eta).toBe('~7 min restantes')
    expect(info.elapsed).toBe('há 2 min 30 s')
    expect(info.stalled).toBeUndefined()
  })

  test('preparo com fração (sem bytes de verdade) não mostra tamanho', () => {
    const info = recompProgressInfo(
      job({ bytes: 500, total: 1000, aliveAt: ago(0) }),
      now
    )
    expect(info.percent).toBe(50)
    expect(info.size).toBeUndefined()
    expect(info.step).toBe('Preparando')
  })

  test('sem sinal do backend por muito tempo avisa que pode ter travado', () => {
    const info = recompProgressInfo(
      job({ step: 'Extraindo a ROM', aliveAt: ago(STALL_SECONDS + 15) }),
      now
    )
    expect(info.stalled).toBe('sem sinal há 1 min')
  })

  test('job terminado não tem %', () => {
    expect(recompPercent(job({ bytes: 1, total: 2 }))).toBe(50)
    expect(
      recompProgressInfo(job({ status: 'done', bytes: 1, total: 2 }), now)
        .percent
    ).toBeUndefined()
  })

  test('formatDuration', () => {
    expect(formatDuration(42)).toBe('42 s')
    expect(formatDuration(600)).toBe('10 min')
    expect(formatDuration(3900)).toBe('1 h 05 min')
  })
})
