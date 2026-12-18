import { useEffect, useState } from 'react'
import type { RecompJob } from 'common/types/recomp'

/**
 * Textos do progresso de um recomp (download, conferência, extração, preparo) para o card da Biblioteca, a página
 * Downloads e a barra lateral: etapa, %, tamanho, velocidade, tempo restante e o sinal de vida.
 */

const PHASES: Record<RecompJob['status'], string> = {
  queued: 'Na fila',
  downloading: 'Baixando',
  verifying: 'Conferindo',
  extracting: 'Instalando',
  preparing: 'Preparando',
  done: 'Concluído',
  error: 'Falhou'
}

/** Sem sinal do trabalho há mais que isso: o card avisa que pode ter travado. */
export const STALL_SECONDS = 45

export const recompJobBusy = (job?: RecompJob) =>
  Boolean(job && !['done', 'error'].includes(job.status))

/** Nome da etapa da vez: o rótulo que o backend deu (ex.: "Extraindo a ROM") ou o do status. */
export function recompStepLabel(job: RecompJob, phases = PHASES): string {
  if (job.step) return job.step
  if (job.status === 'downloading' && job.update) return 'Atualizando'
  return phases[job.status]
}

export function recompPercent(job?: RecompJob): number | undefined {
  if (!job || !(job.total > 0)) return undefined
  return Math.max(0, Math.min(100, Math.floor((job.bytes / job.total) * 100)))
}

/** Há bytes de verdade (download, conferência, extração), e não só a fração do preparo. */
const hasRealBytes = (job: RecompJob) =>
  job.total >= 1024 ** 2 &&
  (job.status !== 'preparing' || Boolean(job.step) || job.rate !== undefined)

export function formatBytes(value: number): string {
  if (value >= 1024 ** 4) return `${(value / 1024 ** 4).toFixed(2)} TB`
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`
  if (value >= 1024 ** 2) return `${Math.round(value / 1024 ** 2)} MB`
  return `${Math.max(0, Math.round(value / 1024))} KB`
}

export function formatRate(value: number): string {
  return `${formatBytes(value)}/s`
}

/** 75 → "1 min 15 s"; 3900 → "1 h 05 min". */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  if (total < 60) return `${total} s`
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (hours) return `${hours} h ${String(minutes).padStart(2, '0')} min`
  const rest = total % 60
  return minutes < 10 && rest ? `${minutes} min ${rest} s` : `${minutes} min`
}

const since = (iso: string | undefined, now: number) =>
  iso ? Math.max(0, (now - new Date(iso).getTime()) / 1000) : undefined

/** Segundos sem sinal do trabalho (só conta enquanto ele está rodando). */
export function recompSilence(job: RecompJob, now: number): number {
  if (!recompJobBusy(job) || job.status === 'queued') return 0
  return since(job.aliveAt, now) || 0
}

export interface RecompProgressInfo {
  /** "Extraindo a ROM" */
  step: string
  percent?: number
  /** "12,4 GB / 121 GB" */
  size?: string
  /** "180 MB/s" */
  speed?: string
  /** "~9 min restantes" */
  eta?: string
  /** "há 3 min" (tempo na etapa) */
  elapsed?: string
  /** "sem sinal há 50 s" quando o trabalho parou de responder. */
  stalled?: string
  /** Tudo junto, numa linha (tooltip e linha do card). */
  line: string
}

export function recompProgressInfo(
  job: RecompJob,
  now = Date.now()
): RecompProgressInfo {
  const step = recompStepLabel(job)
  const percent = recompJobBusy(job) ? recompPercent(job) : undefined
  const real = hasRealBytes(job)
  const size = real
    ? `${formatBytes(job.bytes)} / ${formatBytes(job.total)}`
    : undefined
  const speed =
    real && job.rate !== undefined
      ? job.rate > 0
        ? formatRate(job.rate)
        : '0 MB/s'
      : undefined
  const eta =
    job.eta !== undefined && job.eta > 0
      ? `~${formatDuration(job.eta)} restantes`
      : undefined
  const stepSeconds = since(job.stepStartedAt || job.startedAt, now)
  const elapsed =
    recompJobBusy(job) && job.status !== 'queued' && stepSeconds !== undefined
      ? `há ${formatDuration(stepSeconds)}`
      : undefined
  const silence = recompSilence(job, now)
  const stalled =
    silence >= STALL_SECONDS
      ? `sem sinal há ${formatDuration(silence)}`
      : undefined
  const line = [
    `${step}${percent !== undefined ? ` ${percent}%` : ''}`,
    size,
    speed,
    eta,
    elapsed,
    stalled
  ]
    .filter(Boolean)
    .join(' · ')
  return { step, percent, size, speed, eta, elapsed, stalled, line }
}

/** Relógio que anda a cada segundo enquanto `active` (o tempo decorrido e o sinal de vida contam sozinhos). */
export function useTicker(active: boolean, interval = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), interval)
    return () => clearInterval(timer)
  }, [active, interval])
  return now
}
