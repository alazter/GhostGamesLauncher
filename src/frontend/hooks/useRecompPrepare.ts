import { useContext, useEffect, useRef, useState } from 'react'
import ContextProvider from 'frontend/state/ContextProvider'
import type { RecompState } from 'common/types/recomp'
import {
  recompProgressInfo,
  recompStepLabel,
  useTicker
} from 'frontend/helpers/recompProgress'

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

/**
 * Recomp instalado que ainda não foi preparado: o botão Play da Biblioteca vira "Preparar" (chave de boca) e roda
 * o preparo do jogo, sem precisar abrir a aba Recomp da busca.
 */
export default function useRecompPrepare(recompId?: string) {
  const { showDialogModal } = useContext(ContextProvider)
  const [state, setState] = useState<RecompState>()
  const started = useRef(false)

  useEffect(() => {
    if (!recompId) return
    let alive = true
    window.api
      .recompGetState()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch(() => undefined)
    const stop = window.api.onRecompUpdated((_event, next) => setState(next))
    return () => {
      alive = false
      stop()
    }
  }, [recompId])

  const installed = recompId ? state?.installed[recompId] : undefined
  const job = recompId ? state?.jobs[recompId] : undefined
  const preparing = Boolean(job && !['done', 'error'].includes(job.status))
  const needsPrepare = Boolean(installed && !installed.prepared)

  useEffect(() => {
    if (!started.current || !job) return
    if (job.status === 'done') {
      started.current = false
      if (installed && !installed.prepared && job.message)
        showDialogModal({
          title: 'Recomp',
          message: job.message,
          buttons: [{ text: 'OK', onClick: () => {} }],
          type: 'MESSAGE'
        })
    } else if (job.status === 'error') {
      started.current = false
      showDialogModal({
        title: 'Recomp',
        message: job.error || 'A preparação falhou.',
        buttons: [{ text: 'OK', onClick: () => {} }],
        type: 'ERROR'
      })
    }
    // `started` garante um único aviso por preparo, mesmo com `job` mudando a cada progresso.
  }, [job, installed, showDialogModal])

  const prepare = async () => {
    if (!recompId || preparing) return
    started.current = true
    try {
      setState(await window.api.recompReapply(recompId))
    } catch (error) {
      started.current = false
      showDialogModal({
        title: 'Recomp',
        message: errorText(error),
        buttons: [{ text: 'OK', onClick: () => {} }],
        type: 'ERROR'
      })
    }
  }

  // O relógio anda sozinho enquanto trabalha: tempo na etapa e o aviso de "sem sinal" se o backend parar.
  const now = useTicker(preparing)
  const info = job && preparing ? recompProgressInfo(job, now) : undefined
  const progress = info?.percent
  const label = preparing
    ? `${info?.line || 'Preparando…'}${job?.message ? ` · ${job.message}` : ''}${job?.current ? ` · ${job.current}` : ''}`
    : 'Preparar o recomp (montar o jogo a partir da sua ROM)'

  // Tag do card na Biblioteca: o que está acontecendo agora, como no card de download.
  const phase = !job
    ? undefined
    : recompStepLabel(job, {
        queued: 'Na fila',
        downloading: 'Baixando',
        verifying: 'Conferindo',
        extracting: 'Instalando',
        preparing: 'Recompilando',
        done: '',
        error: ''
      }) || undefined
  const badge = preparing
    ? `${phase || 'Recompilando'}${progress !== undefined ? ` ${progress}%` : ''}`
    : needsPrepare
      ? 'Precisa preparar'
      : undefined
  // Segunda linha da tag: velocidade e tempo restante (ou o tempo na etapa), e o aviso se parou de responder.
  const badgeDetail = info
    ? info.stalled ||
      [info.speed, info.eta || info.elapsed].filter(Boolean).join(' · ') ||
      undefined
    : undefined

  return {
    needsPrepare,
    preparing,
    prepare,
    label,
    /** Recomp ainda não pronto para jogar: a capa fica cinza até o fim. */
    busy: preparing || needsPrepare,
    progress: preparing ? progress : undefined,
    badge,
    badgeDetail,
    /** Sem sinal do trabalho há muito tempo: a tag fica amarela. */
    stalled: Boolean(info?.stalled)
  }
}
